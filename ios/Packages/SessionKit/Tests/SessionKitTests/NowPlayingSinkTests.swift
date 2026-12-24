import MediaPlayer
import XCTest

@testable import SessionKit

/// Keep every registration so duplicate handlers are visible across sittings.
@MainActor private final class RecordingCenter: NowPlayingCenter {
  private(set) var handlers: [RemoteCommandHandler] = []
  private(set) var publications: [NowPlayingInfo] = []
  private(set) var current: NowPlayingInfo?
  private(set) var clears = 0

  func install(_ handler: @escaping RemoteCommandHandler) {
    handlers.append(handler)
  }

  func publish(_ info: NowPlayingInfo) {
    publications.append(info)
    current = info
  }

  func clear() {
    clears += 1
    handlers.removeAll()
    current = nil
  }
}

@MainActor final class NowPlayingSinkTests: XCTestCase {
  private let closing = SessionStep(
    id: "closing", label: "Mettā", kind: .recording(path: "stereo.mp3"))

  func testStepSkipAndRemoteCommandsUseWholeSessionTime() async throws {
    let h = Harness()
    let center = RecordingCenter()
    let player = h.player(extraSinks: [NowPlayingSink(center: center)])
    await player.start([recording(), silence(10), closing])
    let send = try XCTUnwrap(center.handlers.first)
    func info(_ title: String, at elapsed: TimeInterval, rate: Double = 1) -> NowPlayingInfo {
      NowPlayingInfo(
        title: title, artist: "Daily Vipassana", duration: 17.25, elapsed: elapsed, rate: rate)
    }

    h.driver.tick(1.25)
    h.device.receive?(.enteredBackground)
    h.device.receive?(.locked)
    XCTAssertEqual(center.publications, [info("Recording", at: 0)])

    // The driver can cross the boundary before the next observer callback.
    h.driver.position = seconds(5.25)
    XCTAssertEqual(send(.pause), .commandFailed)
    h.driver.tick(5.75)
    XCTAssertEqual(center.current, info("Silent practice", at: 5.75))
    let quiet = player.snapshot
    XCTAssertEqual(send(.pause), .commandFailed)
    XCTAssertEqual(send(.toggle), .commandFailed)
    XCTAssertEqual(player.snapshot, quiet)
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertEqual(center.publications.count, 2)

    player.skip()
    XCTAssertEqual(center.current, info("Mettā", at: 15.25))
    h.driver.tick(16.5)
    XCTAssertEqual(send(.pause), .success)
    XCTAssertFalse(h.driver.isPlaying)
    XCTAssertEqual(player.snapshot.progress.recovery, .resume)
    XCTAssertEqual(center.current, info("Mettā", at: 16.5, rate: 0))
    XCTAssertEqual(send(.pause), .commandFailed)
    h.clock.advance(30)
    XCTAssertEqual(send(.play), .success)
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertNil(player.snapshot.progress.recovery)
    XCTAssertEqual(center.current, info("Mettā", at: 16.5))
    XCTAssertEqual(send(.play), .commandFailed)
    XCTAssertEqual(send(.toggle), .success)
    XCTAssertFalse(h.driver.isPlaying)
    XCTAssertEqual(center.current, info("Mettā", at: 16.5, rate: 0))
    XCTAssertEqual(send(.toggle), .success)
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertEqual(center.current, info("Mettā", at: 16.5))
    XCTAssertEqual(center.publications.count, 7)
    XCTAssertEqual(center.handlers.count, 1)

    h.driver.onEvent?(.ended)
    XCTAssertEqual(player.snapshot.status, .complete)
    XCTAssertNil(center.current)
    XCTAssertTrue(center.handlers.isEmpty)
    XCTAssertEqual(send(.play), .noActionableNowPlayingItem)
  }

  func testSkipFromPausePublishesOnceAndLastSkipClears() async {
    let h = Harness()
    let center = RecordingCenter()
    let player = h.player(extraSinks: [NowPlayingSink(center: center)])
    await player.start([recording(), silence(10)])
    player.pause()
    player.skip()
    XCTAssertEqual(center.publications.count, 3)
    XCTAssertEqual(
      center.current,
      NowPlayingInfo(
        title: "Silent practice", artist: "Daily Vipassana", duration: 15.25, elapsed: 5.25, rate: 1
      )
    )
    player.skip()
    XCTAssertNil(center.current)
    XCTAssertTrue(center.handlers.isEmpty)
    XCTAssertEqual(center.clears, 1)
  }

  func testReplacementRejectsOldCommandsAndStopRemovesNewOnes() async throws {
    let h = Harness()
    let center = RecordingCenter()
    let player = h.player(extraSinks: [NowPlayingSink(center: center)])
    await player.start([recording()])
    let stale = try XCTUnwrap(center.handlers.first)
    player.pause()
    await player.start([closing])
    XCTAssertEqual(center.clears, 1)
    XCTAssertEqual(center.handlers.count, 1)
    XCTAssertEqual(
      center.current,
      NowPlayingInfo(title: "Mettā", artist: "Daily Vipassana", duration: 2, elapsed: 0, rate: 1))
    XCTAssertEqual(stale(.pause), .noActionableNowPlayingItem)
    XCTAssertTrue(h.replacement.isPlaying)
    XCTAssertEqual(center.handlers.first?(.pause), .success)
    XCTAssertFalse(h.replacement.isPlaying)
    player.stop()
    XCTAssertEqual(center.clears, 2)
    XCTAssertNil(center.current)
    XCTAssertTrue(center.handlers.isEmpty)
  }

  func testFailureAndPlayerReleaseLeaveNoRemoteControls() async {
    let h = Harness()
    let center = RecordingCenter()
    var player: SessionPlayer? = h.player(extraSinks: [NowPlayingSink(center: center)])
    await player?.start([recording()])
    h.driver.onEvent?(.failed("Playback failed"))
    XCTAssertNil(center.current)
    XCTAssertTrue(center.handlers.isEmpty)
    XCTAssertEqual(center.clears, 1)

    await player?.start([silence(30)])
    XCTAssertEqual(center.handlers.count, 1)
    player = nil
    XCTAssertNil(center.current)
    XCTAssertTrue(center.handlers.isEmpty)
    XCTAssertEqual(center.clears, 2)
  }

  func testGapHoldsRateUntilClockCorrectionAndNewSpanArriveTogether() async throws {
    let h = Harness()
    let center = RecordingCenter()
    let sink = NowPlayingSink(center: center)
    let player = h.player(extraSinks: [sink])
    await player.start([silence(10), closing])
    let timeline = try XCTUnwrap(h.sink.updates.first?.timeline)

    // Inject interruption events at the same seam as the player's pause events.
    var sequence = player.snapshot.seq
    func deliver(_ events: [SessionEvent], at position: TimeInterval) {
      sequence += 1
      let time = seconds(position)
      sink.receive(
        SessionUpdate(
          events: events, snapshot: timeline.snapshot(at: time, seq: sequence),
          timeline: timeline, position: time, now: h.clock.now, wallNow: h.clock.wallNow),
        from: player)
    }
    deliver([.gapBegan(reason: .interruption)], at: 4)
    let held = NowPlayingInfo(
      title: "Silent practice", artist: "Daily Vipassana", duration: 12, elapsed: 4, rate: 0)
    XCTAssertEqual(center.current, held)
    h.clock.advance(8)
    deliver([], at: 4)
    XCTAssertEqual(center.publications.count, 2)
    deliver([.gapBegan(reason: .routeLoss)], at: 4)
    deliver([.gapEnded(reason: .routeLoss)], at: 4)
    XCTAssertEqual(center.current, held)
    deliver(
      [.clockAdjusted(from: 4, to: 10), .gapEnded(reason: .interruption), .spanEntered(index: 1)],
      at: 10)
    XCTAssertEqual(center.publications.count, 5)
    XCTAssertEqual(
      center.current,
      NowPlayingInfo(title: "Mettā", artist: "Daily Vipassana", duration: 12, elapsed: 10, rate: 1))
  }

  #if os(macOS)
    func testSystemCentersWithScriptedPlayback() async throws {
      let h = Harness()
      let player = h.player(extraSinks: [NowPlayingSink()])
      defer { player.stop() }
      let center = MPNowPlayingInfoCenter.default()
      let commands = MPRemoteCommandCenter.shared()
      await player.start([silence(10), closing])
      XCTAssertTrue(commands.playCommand.isEnabled)
      XCTAssertTrue(commands.pauseCommand.isEnabled)
      XCTAssertTrue(commands.togglePlayPauseCommand.isEnabled)
      XCTAssertFalse(commands.nextTrackCommand.isEnabled)
      XCTAssertFalse(commands.previousTrackCommand.isEnabled)
      XCTAssertFalse(commands.skipForwardCommand.isEnabled)
      XCTAssertFalse(commands.skipBackwardCommand.isEnabled)
      XCTAssertFalse(commands.seekForwardCommand.isEnabled)
      XCTAssertFalse(commands.seekBackwardCommand.isEnabled)
      XCTAssertFalse(commands.changePlaybackPositionCommand.isEnabled)
      XCTAssertFalse(commands.changePlaybackRateCommand.isEnabled)
      XCTAssertFalse(commands.stopCommand.isEnabled)

      h.driver.tick(11.25)
      player.pause()
      let info = try XCTUnwrap(center.nowPlayingInfo)
      XCTAssertEqual(info[MPMediaItemPropertyTitle] as? String, "Mettā")
      XCTAssertEqual(info[MPMediaItemPropertyArtist] as? String, "Daily Vipassana")
      XCTAssertEqual(info[MPMediaItemPropertyPlaybackDuration] as? Double, 12)
      XCTAssertEqual(info[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double, 11.25)
      XCTAssertEqual(info[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 0)
      XCTAssertEqual(center.playbackState, .paused)
      player.recover()
      XCTAssertEqual(center.nowPlayingInfo?[MPNowPlayingInfoPropertyPlaybackRate] as? Double, 1)
      XCTAssertEqual(center.playbackState, .playing)
      player.stop()
      XCTAssertNil(center.nowPlayingInfo)
      XCTAssertEqual(center.playbackState, .stopped)
    }
  #endif
}
