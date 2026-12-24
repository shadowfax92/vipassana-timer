import XCTest

@testable import SessionKit

@MainActor final class SessionPlayerTests: XCTestCase {
  func testOnlyMediaProgressCanConfirmPlaybackForAnExternalHandoff() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(30)])
    XCTAssertNil(player.confirmedPosition)
    player.skip()
    XCTAssertNil(player.confirmedPosition)
    h.driver.tick(5.5)
    XCTAssertEqual(player.confirmedPosition, 5.5)
    player.stop()
    XCTAssertNil(player.confirmedPosition)
  }

  func testPauseRecoverAndNaturalCompletion() async throws {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(5), recording("stereo.mp3")])
    XCTAssertEqual(player.snapshot.status, .active)
    XCTAssertEqual(player.snapshot.stepIndex, 0)
    XCTAssertEqual(player.snapshot.progress.duration, 5.25)
    XCTAssertEqual(h.audio.activations, 1)
    h.driver.tick(2.5)
    player.pause()
    XCTAssertFalse(h.driver.isPlaying)
    XCTAssertEqual(player.snapshot.progress.recovery, .resume)
    let paused = player.snapshot
    h.clock.advance(30)
    player.pause()
    XCTAssertEqual(player.snapshot, paused)
    player.recover()
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertNil(player.snapshot.progress.recovery)
    XCTAssertEqual(player.snapshot.progress.current, 2.5)
    XCTAssertTrue(h.driver.seeks.isEmpty)
    h.driver.tick(5.25)
    let quiet = player.snapshot
    XCTAssertEqual(quiet.stepId, "practice")
    XCTAssertEqual(quiet.timeRemaining, 5)
    XCTAssertEqual(quiet.progress, .zero)
    player.pause()
    player.recover()
    XCTAssertEqual(player.snapshot, quiet)
    XCTAssertTrue(h.driver.isPlaying)
    h.driver.tick(6.75)
    XCTAssertEqual(player.snapshot.timeRemaining, 4)
    h.driver.tick(10.25)
    XCTAssertEqual(player.snapshot.stepIndex, 2)
    XCTAssertEqual(player.snapshot.timeRemaining, 0)
    XCTAssertEqual(player.snapshot.progress.current, 0)
    h.driver.onEvent?(.ended)
    XCTAssertEqual(player.snapshot.status, .complete)
    XCTAssertNil(player.snapshot.stepId)
    XCTAssertTrue(h.driver.stopped)
    XCTAssertNil(h.device.receive)
    XCTAssertEqual(h.audio.deactivations, 1)
    XCTAssertEqual(
      h.sink.events,
      [
        .started, .spanEntered(index: 0), .gapBegan(reason: .pause),
        .gapEnded(reason: .pause), .spanEntered(index: 1), .spanEntered(index: 2), .completed,
      ]
    )
    player.stop()
    XCTAssertEqual(player.snapshot.status, .idle)
    XCTAssertEqual(h.audio.deactivations, 1)
  }

  func testSkipFromPauseAndSilenceThenLastStep() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(9), recording("stereo.mp3")])
    h.driver.tick(1)
    player.pause()
    player.skip()
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertEqual(player.snapshot.timeRemaining, 9)
    XCTAssertEqual(player.snapshot.progress, .zero)
    player.skip()
    XCTAssertEqual(h.driver.seeks, [seconds(5.25), seconds(14.25)])
    XCTAssertEqual(player.snapshot.stepIndex, 2)
    XCTAssertEqual(player.snapshot.progress.current, 0)
    player.skip()
    XCTAssertEqual(player.snapshot.status, .complete)
    XCTAssertTrue(h.driver.stopped)
    XCTAssertEqual(h.audio.deactivations, 1)
    XCTAssertEqual(
      h.sink.events.suffix(3), [.spanEntered(index: 2), .skipped(index: 2), .completed]
    )
  }

  func testDeviceEventsAndDelayedPositionReachBothSinksInOrder() async throws {
    let h = Harness()
    let second = RecordingSink()
    let player = h.player(extraSinks: [second])
    await player.start([silence(1), recording(), silence(50)])
    let start = try XCTUnwrap(h.sink.updates.first)
    XCTAssertEqual(start.timeline?.duration, seconds(56.25))
    h.device.receive?(.enteredBackground)
    h.device.receive?(.locked)
    h.clock.advance(12)
    h.driver.tick(12)
    h.device.receive?(.unlocked)
    h.device.receive?(.becameActive)
    XCTAssertEqual(player.snapshot.timeRemaining, 45)
    XCTAssertEqual(h.driver.playCount, 1)
    XCTAssertEqual(h.sink.updates.last?.now, start.now.advanced(by: .seconds(12)))
    XCTAssertEqual(h.sink.updates.last?.wallNow, start.wallNow.addingTimeInterval(12))
    let delayedEvent = h.device.receive
    player.stop()
    delayedEvent?(.locked)
    XCTAssertEqual(
      h.sink.events,
      [
        .started, .spanEntered(index: 0), .appBackgrounded, .deviceLocked,
        .spanEntered(index: 1), .spanEntered(index: 2), .deviceUnlocked, .appForegrounded, .stopped,
      ]
    )
    XCTAssertEqual(second.events, h.sink.events)
    XCTAssertEqual(second.updates.map(\.snapshot), h.sink.updates.map(\.snapshot))
  }

  func testObserversCanIssueCommandsCancelAndRelease() async {
    let h = Harness()
    let player = h.player()
    var first: [Int] = []
    var second: [Int] = []
    let token = player.addObserver { snapshot in
      MainActor.preconditionIsolated()
      first.append(snapshot.seq)
      if snapshot.seq == 1 { player.pause() }
    }
    var other: ObservationToken? = player.addObserver { second.append($0.seq) }
    await player.start([recording()])
    XCTAssertEqual(first, [1, 2])
    XCTAssertEqual(second, first)
    token.cancel()
    player.recover()
    for n in 1...4 { h.driver.tick(Double(n) / 4) }
    XCTAssertNotNil(other)
    other = nil
    player.stop()
    XCTAssertEqual(first, [1, 2])
    XCTAssertEqual(second, Array(1...7))
    XCTAssertEqual(player.snapshot.seq, 8)
    XCTAssertEqual(h.sink.updates.map(\.snapshot.seq), Array(1...8))
  }

  func testReplacementInvalidatesQueuedCallbacksAndStopReleasesEverything() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(60)])
    let callback = h.driver.onEvent
    let device = h.device.receive
    await player.start([recording()])
    callback?(.ended)
    callback?(.failed("old"))
    device?(.locked)
    XCTAssertTrue(h.driver.stopped)
    XCTAssertTrue(h.replacement.isPlaying)
    XCTAssertEqual(player.snapshot.stepId, "mono.mp3")
    XCTAssertEqual(h.audio.activations, 2)
    XCTAssertEqual(h.audio.deactivations, 1)
    XCTAssertEqual(
      h.sink.events, [.started, .spanEntered(index: 0), .stopped, .started, .spanEntered(index: 0)])
    player.stop()
    player.stop()
    XCTAssertEqual(player.snapshot.status, .idle)
    XCTAssertTrue(h.replacement.stopped)
    XCTAssertNil(h.replacement.onEvent)
    XCTAssertNil(h.device.receive)
    XCTAssertEqual(h.audio.deactivations, 2)
  }

  func testStopDuringPreparationPreventsLateStart() async {
    let h = Harness()
    let player = h.player()
    h.driver.preparing = { [weak player] in player?.stop() }
    await player.start([recording()])
    XCTAssertTrue(h.driver.stopped)
    XCTAssertEqual(h.driver.playCount, 0)
    XCTAssertEqual(h.audio.activations, 0)
    XCTAssertEqual(player.snapshot.status, .idle)
  }

  func testStopDuringActivationReleasesAudioAndPreventsLatePlayback() async {
    let h = Harness()
    let player = h.player()
    h.audio.duringActivation = { [weak player] in player?.stop() }
    await player.start([recording()])
    XCTAssertEqual(player.snapshot.status, .idle)
    XCTAssertEqual(h.driver.playCount, 0)
    XCTAssertEqual(h.audio.deactivations, 1)
    XCTAssertTrue(h.sink.events.isEmpty)
    XCTAssertNil(h.clock.pulse)
  }

  func testLatePreparationFailureCannotReplaceNewSitting() async {
    let h = Harness()
    let player = h.player()
    h.driver.preparing = { [weak player] in await player?.start([silence(60)]) }
    await player.start([recording("bad.mp3")])
    XCTAssertEqual(player.snapshot.status, .active)
    XCTAssertEqual(player.snapshot.stepId, "practice")
    XCTAssertTrue(h.replacement.isPlaying)
    XCTAssertEqual(h.audio.activations, 1)
    XCTAssertEqual(h.driver.playCount, 0)
  }

  func testActivationAndItemFailures() async {
    let h = Harness()
    let player = h.player()
    h.audio.activationError = PlanError.invalidPlan
    await player.start([recording()])
    XCTAssertEqual(player.snapshot.status, .error)
    XCTAssertEqual(h.driver.playCount, 0)
    XCTAssertEqual(h.audio.deactivations, 0)
    h.audio.activationError = nil
    await player.start([recording()])
    h.replacement.onEvent?(.failed("Playback failed"))
    XCTAssertEqual(player.snapshot.status, .error)
    XCTAssertEqual(player.snapshot.errorMessage, "Playback failed")
    XCTAssertEqual(h.sink.events.last, .failed("Playback failed"))
    XCTAssertTrue(h.replacement.stopped)
    XCTAssertEqual(h.audio.deactivations, 1)
    player.stop()
    XCTAssertEqual(player.snapshot.status, .idle)
    XCTAssertNil(player.snapshot.errorMessage)
  }

  func testReleasingPlayerWhileActiveCleansUp() async {
    let h = Harness()
    var player: SessionPlayer? = h.player()
    await player?.start([recording()])
    player = nil
    XCTAssertTrue(h.driver.stopped)
    XCTAssertNil(h.device.receive)
    XCTAssertEqual(h.audio.deactivations, 1)
  }

  func testBridgeNullsAreExplicit() async throws {
    let h = Harness()
    let player = h.player()
    await player.start([silence(3)])
    let data = try JSONEncoder().encode(player.snapshot)
    let json = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(json["status"] as? String, "active")
    XCTAssertEqual(json["stepId"] as? String, "practice")
    XCTAssertEqual(json["seq"] as? Int, 1)
    XCTAssertTrue(json["errorMessage"] is NSNull)
    let progress = try XCTUnwrap(json["progress"] as? [String: Any])
    XCTAssertTrue(progress["recovery"] is NSNull)
  }
}
