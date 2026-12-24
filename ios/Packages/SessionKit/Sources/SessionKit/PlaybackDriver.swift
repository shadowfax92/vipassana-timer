import AVFoundation
import Foundation

enum PlaybackEvent {
  case positionChanged
  case ended
  case failed(String)
}

/// One driver belongs to one playback attempt. Preparation may suspend but must
/// never output audio. Only the player that still owns the attempt may call play.
@MainActor protocol PlaybackDriver: AnyObject {
  var onEvent: ((PlaybackEvent) -> Void)? { get set }
  var position: CMTime { get }
  var isPlaying: Bool { get }
  func prepare(_ steps: [SessionStep], resources: SessionResources) async throws -> Timeline
  func play()
  func pause()
  func seek(to position: CMTime)
  func stop()
}

/// Plays a single item. Neither periodic updates nor span callbacks are involved
/// in advancing the audio, so a suspended UI cannot delay the next recording.
@MainActor final class AVPlaybackDriver: PlaybackDriver {
  var onEvent: ((PlaybackEvent) -> Void)?
  private let player: AVPlayer
  private var session: ComposedSession?
  private var timeObservers: [Any] = []
  private var notifications: [NSObjectProtocol] = []
  private var status: NSKeyValueObservation?
  private var pendingSeek: CMTime?
  private var seekID = 0
  private var playAfterSeek = false

  var isPlaying: Bool { playAfterSeek || player.timeControlStatus != .paused }

  init(player: AVPlayer = AVPlayer()) {
    self.player = player
  }

  var position: CMTime {
    // A second Skip during an asynchronous seek must advance from its target.
    if let pendingSeek { return pendingSeek }
    let time = player.currentTime()
    return time.isNumeric ? time : .zero
  }

  func prepare(_ steps: [SessionStep], resources: SessionResources) async throws -> Timeline {
    let session = try await ComposedSession.build(steps, resources: resources)
    self.session = session
    player.isMuted = resources.rehearsal?.muted == true
    player.automaticallyWaitsToMinimizeStalling = false
    return session.timeline
  }

  // Recovery seeks a fresh driver before ever requesting play. Attach the
  // paused item here so a seek cannot disappear into an empty AVPlayer.
  private func attachItem() {
    if player.currentItem == nil, let session {
      let item = AVPlayerItem(asset: session.composition)
      item.audioMix = session.mix
      observe(item, timeline: session.timeline)
      player.replaceCurrentItem(with: item)
    }
  }

  func play() {
    attachItem()
    if pendingSeek != nil {
      playAfterSeek = true
    } else {
      player.play()
    }
  }

  func pause() {
    playAfterSeek = false
    player.pause()
  }

  func seek(to position: CMTime) {
    attachItem()
    seekID += 1
    let request = seekID
    pendingSeek = position
    player.seek(to: position, toleranceBefore: .zero, toleranceAfter: .zero) {
      [weak self] finished in
      Task { @MainActor in
        // A newer seek cancels this completion. No callback from a
        // superseded seek may clear the newer target or resume playback.
        guard let self, self.seekID == request else { return }
        self.pendingSeek = nil
        if !finished {
          self.onEvent?(.failed("Could not seek to the requested position."))
        } else if self.playAfterSeek {
          self.playAfterSeek = false
          self.player.play()
        }
      }
    }
  }

  func stop() {
    onEvent = nil
    seekID += 1
    pendingSeek = nil
    pause()
    status = nil
    for token in notifications { NotificationCenter.default.removeObserver(token) }
    notifications.removeAll()
    for token in timeObservers { player.removeTimeObserver(token) }
    timeObservers.removeAll()
    player.replaceCurrentItem(with: nil)
    session = nil
  }

  private func observe(_ item: AVPlayerItem, timeline: Timeline) {
    // Sample currentTime on delivery. An enqueued time value may belong to
    // the old position after a seek, or precede a more recent boundary.
    let interval = CMTime(value: 1, timescale: 4)
    timeObservers.append(
      player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.onEvent?(.positionChanged) }
      }
    )
    let boundaries = timeline.spans.dropFirst().map { NSValue(time: $0.start) }
    if !boundaries.isEmpty {
      timeObservers.append(
        player.addBoundaryTimeObserver(forTimes: boundaries, queue: .main) { [weak self] in
          MainActor.assumeIsolated { self?.onEvent?(.positionChanged) }
        }
      )
    }

    let center = NotificationCenter.default
    notifications.append(
      center.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) {
        [weak self] _ in
        MainActor.assumeIsolated { self?.onEvent?(.ended) }
      }
    )
    notifications.append(
      center.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) {
        [weak self] note in
        let error = note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
        MainActor.assumeIsolated {
          self?.onEvent?(.failed(error?.localizedDescription ?? "Audio playback failed."))
        }
      }
    )
    // Failure to become ready does not produce a failed-to-end notification.
    status = item.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
      guard item.status == .failed else { return }
      let message = item.error?.localizedDescription ?? "Could not start audio playback."
      Task { @MainActor in self?.onEvent?(.failed(message)) }
    }
  }
}
