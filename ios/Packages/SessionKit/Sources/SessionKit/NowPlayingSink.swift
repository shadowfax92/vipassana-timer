import CoreMedia
import Foundation
import MediaPlayer

/// A sitting is one media item. Only its title changes at a step boundary.
struct NowPlayingInfo: Equatable {
  let title: String
  let artist: String
  let duration: TimeInterval
  let elapsed: TimeInterval
  let rate: Double
}

enum RemoteCommand: Sendable {
  case play, pause, toggle
}

typealias RemoteCommandHandler =
  @MainActor @Sendable (RemoteCommand) -> MPRemoteCommandHandlerStatus

/// The two system centers share one lifetime, from playback start to teardown.
@MainActor protocol NowPlayingCenter: AnyObject {
  func install(_ handler: @escaping RemoteCommandHandler)
  func publish(_ info: NowPlayingInfo)
  func clear()
}

/// Publishes timeline transitions and routes external controls back through
/// the player so the UI, journal and Lock Screen all see the same outcome.
@MainActor final class NowPlayingSink: SessionSink {
  private let center: NowPlayingCenter
  private var startSequence: Int?
  private var gaps: Set<GapReason> = []

  convenience init() {
    self.init(center: SystemNowPlayingCenter())
  }

  init(center: NowPlayingCenter) {
    self.center = center
  }

  isolated deinit {
    // Releasing an active player tears down its driver without a final update.
    end()
  }

  func receive(_ update: SessionUpdate, from player: SessionPlayer) {
    guard update.snapshot.status == .active, let timeline = update.timeline else {
      end()
      return
    }

    // A single seek can close a gap and cross multiple spans. Publish only
    // the final position. MediaPlayer advances elapsed time between events.
    var changed = false
    for event in update.events {
      switch event {
      case .started:
        begin(sequence: update.snapshot.seq, player: player)
      case .gapBegan(let reason, _):
        gaps.insert(reason)
      case .gapEnded(let reason):
        gaps.remove(reason)
      case .spanEntered, .skipped, .clockAdjusted:
        break
      case .appBackgrounded, .appForegrounded, .deviceLocked, .deviceUnlocked,
        .stopped, .completed, .failed:
        continue
      }
      changed = true
    }
    guard changed else { return }
    let step = timeline.spans[update.snapshot.stepIndex].step
    center.publish(
      NowPlayingInfo(
        title: step.label, artist: "Daily Vipassana",
        duration: timeline.duration.seconds, elapsed: update.position.seconds,
        rate: gaps.isEmpty && update.snapshot.progress.recovery == nil ? 1 : 0
      )
    )
  }

  private func begin(sequence: Int, player: SessionPlayer) {
    startSequence = sequence
    center.install { [weak self, weak player] command in
      // A callback already in flight when its target was removed must not
      // pause the next sitting on the same player.
      guard let self, let player, self.startSequence == sequence else {
        return .noActionableNowPlayingItem
      }
      let canRecover = player.snapshot.progress.recovery != nil
      if command == .play || (command == .toggle && canRecover) {
        guard canRecover else { return .commandFailed }
        player.recover()
        return .success
      }

      guard self.gaps.isEmpty, !canRecover else { return .commandFailed }
      // Only the driver knows whether we crossed into silence since the
      // last snapshot. pause() checks it and synchronously publishes Resume.
      player.pause()
      return player.snapshot.progress.recovery == .resume ? .success : .commandFailed
    }
  }

  private func end() {
    guard startSequence != nil else { return }
    startSequence = nil
    gaps.removeAll()
    center.clear()
  }
}
