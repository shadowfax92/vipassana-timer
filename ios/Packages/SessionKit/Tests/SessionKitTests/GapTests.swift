import CoreMedia
import XCTest

@testable import SessionKit

/// The media cursor, clock and notification sources are independent. A tick
/// of the manual clock simulates one wakeup after any length of suspension.
@MainActor final class GapTests: XCTestCase {
  private let started: [SessionEvent] = [.started, .spanEntered(index: 0)]

  // Rebuilds cross an async preparation boundary. Subscribe before yielding
  // the main actor, then assert the outcome independently of the wakeup.
  private func awaitRebuild(_ player: SessionPlayer) async {
    let completed = expectation(description: "Rebuild published its result")
    let token = player.addObserver { _ in completed.fulfill() }
    await fulfillment(of: [completed], timeout: 2)
    token.cancel()
  }

  private func assertDetached(_ h: Harness) {
    XCTAssertNil(h.driver.onEvent)
    XCTAssertNil(h.replacement.onEvent)
    XCTAssertNil(h.clock.pulse)
    XCTAssertNil(h.audio.receive)
    XCTAssertNil(h.device.receive)
    XCTAssertNil(h.gong.completion)
    XCTAssertEqual(h.audio.deactivations, 1)
  }

  func testLockAndBackgroundKeepPlayingWithoutAConnectedPage() async {
    let h = Harness()
    let player = h.player()
    var page: ObservationToken? = player.addObserver { _ in }
    await player.start([silence(60), recording()])
    h.device.receive?(.enteredBackground)
    h.device.receive?(.locked)
    page?.cancel()
    page = nil
    // No web observer or media callbacks for a minute. The player itself
    // has crossed the boundary, so a late watchdog tick must not restart it.
    h.driver.position = seconds(62)
    h.clock.tick(62)
    XCTAssertEqual(player.snapshot.stepIndex, 1)
    XCTAssertEqual(player.snapshot.progress.current, 2)
    XCTAssertEqual(h.driver.playCount, 1)
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertEqual(
      h.sink.events, started + [.appBackgrounded, .deviceLocked, .spanEntered(index: 1)])
  }

  func testInterruptionPausesOnceAndAHintRestoresTheRecordingWithoutSkipping() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(1)])
    h.driver.tick(2.75)
    h.audio.receive?(.interruptionBegan)
    h.audio.receive?(.interruptionBegan)
    XCTAssertFalse(h.driver.isPlaying)
    XCTAssertNil(player.snapshot.progress.recovery)
    XCTAssertEqual(h.sink.events, started + [.gapBegan(reason: .interruption)])
    h.clock.tick(7_200)
    XCTAssertEqual(player.snapshot.progress.current, 2.75)
    XCTAssertEqual(h.driver.playCount, 1)
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(h.driver.starts, [.zero, seconds(2.75)])
    XCTAssertEqual(h.audio.activations, 2)
    XCTAssertNil(player.snapshot.progress.recovery)
    XCTAssertEqual(player.snapshot.progress.current, 2.75)
    XCTAssertEqual(
      h.sink.events, started + [.gapBegan(reason: .interruption), .gapEnded(reason: .interruption)])
  }

  func testSilenceCountsDownThroughSleepAndWallClockChanges() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(1200), recording()])
    h.driver.tick(240)
    h.audio.receive?(.interruptionBegan)
    h.clock.wallNow.addTimeInterval(-86_400)
    h.clock.tick(60.25)
    XCTAssertEqual(player.snapshot.timeRemaining, 900)
    player.pause()
    player.recover()
    XCTAssertFalse(h.driver.isPlaying)
    h.clock.tick(119.75)
    XCTAssertEqual(player.snapshot.timeRemaining, 780)
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(player.snapshot.timeRemaining, 780)
    XCTAssertEqual(h.driver.seeks, [seconds(420)])
    XCTAssertEqual(h.driver.starts, [.zero, seconds(420)])
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .interruption), .gapEnded(reason: .interruption),
        .clockAdjusted(from: 240, to: 420),
      ])
  }

  func testExpiredSilenceHoldsAtZeroThenPlaysTheWholeNextRecording() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording("stereo.mp3"), silence(60), recording()])
    h.driver.tick(40)
    h.audio.receive?(.interruptionBegan)
    h.clock.tick(1_800)
    XCTAssertEqual(player.snapshot.stepIndex, 1)
    XCTAssertEqual(player.snapshot.timeRemaining, 0)
    XCTAssertEqual(h.driver.playCount, 1)
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(h.driver.seeks, [seconds(62)])
    XCTAssertEqual(player.snapshot.stepIndex, 2)
    XCTAssertEqual(player.snapshot.progress.current, 0)
    XCTAssertEqual(player.snapshot.progress.duration, 5.25)
    h.driver.tick(67.24)
    XCTAssertEqual(player.snapshot.status, .active)
    h.driver.onEvent?(.ended)
    XCTAssertEqual(player.snapshot.status, .complete)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .spanEntered(index: 1), .gapBegan(reason: .interruption), .gapEnded(reason: .interruption),
        .clockAdjusted(from: 40, to: 62), .spanEntered(index: 2), .completed,
      ])
    assertDetached(h)
  }

  func testExpiredTrailingSilenceCompletesInsteadOfStartingAnotherItem() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(30)])
    h.audio.receive?(.interruptionBegan)
    h.clock.advance(40)
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(player.snapshot.status, .complete)
    XCTAssertEqual(h.driver.playCount, 1)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .interruption), .gapEnded(reason: .interruption),
        .clockAdjusted(from: 0, to: 30), .completed,
      ])
    assertDetached(h)
  }

  func testNoHintOrMissingEndRequiresExplicitResumeForVoice() async {
    for sendsEnd in [true, false] {
      let h = Harness()
      let player = h.player()
      await player.start([recording()])
      h.driver.tick(1.25)
      h.audio.receive?(.interruptionBegan)
      if sendsEnd {
        h.audio.receive?(.interruptionEnded(shouldResume: false))
      } else {
        h.clock.tick(5)
      }
      XCTAssertEqual(player.snapshot.progress.recovery, .resume)
      h.device.receive?(.becameActive)
      h.clock.tick(500)
      XCTAssertFalse(h.driver.isPlaying)
      XCTAssertEqual(player.snapshot.progress.recovery, .resume)
      player.recover()
      XCTAssertNil(player.snapshot.progress.recovery)
      XCTAssertEqual(h.driver.starts, [.zero, seconds(1.25)])
      XCTAssertEqual(
        h.sink.events,
        started + [
          .gapBegan(reason: .interruption), .appForegrounded, .gapEnded(reason: .interruption),
        ])
    }
  }

  func testNoHintOrMissingEndResumesSilenceOnForegroundOnly() async {
    for sendsEnd in [true, false] {
      let h = Harness()
      let player = h.player()
      await player.start([silence(90)])
      h.driver.tick(10)
      h.audio.receive?(.interruptionBegan)
      if sendsEnd { h.audio.receive?(.interruptionEnded(shouldResume: false)) }
      h.clock.tick(20)
      h.device.receive?(.unlocked)
      XCTAssertEqual(player.snapshot.timeRemaining, 60)
      XCTAssertNil(player.snapshot.progress.recovery)
      XCTAssertFalse(h.driver.isPlaying)
      h.device.receive?(.becameActive)
      XCTAssertEqual(player.snapshot.timeRemaining, 60)
      XCTAssertEqual(h.driver.starts, [.zero, seconds(30)])
      XCTAssertEqual(
        h.sink.events,
        started + [
          .gapBegan(reason: .interruption), .deviceUnlocked, .appForegrounded,
          .gapEnded(reason: .interruption), .clockAdjusted(from: 10, to: 30),
        ])
    }
  }

  func testEndHintSurvivesDeniedForegroundActivationAndKeepsTheDeadline() async {
    for hintDuringActivation in [false, true] {
      let h = Harness()
      let player = h.player()
      await player.start([silence(1200), recording()])
      h.driver.tick(240)
      h.audio.receive?(.interruptionBegan)
      h.clock.tick(60)
      h.audio.activationError = PlanError.invalidPlan
      if hintDuringActivation {
        h.audio.duringActivation = { [weak h] in
          h?.audio.duringActivation = nil
          h?.audio.receive?(.interruptionEnded(shouldResume: true))
        }
      }
      h.device.receive?(.becameActive)
      if !hintDuringActivation { XCTAssertEqual(player.snapshot.progress.recovery, .retry) }
      XCTAssertFalse(h.driver.isPlaying)
      h.clock.tick(120)
      h.audio.activationError = nil
      if !hintDuringActivation {
        h.audio.receive?(.interruptionEnded(shouldResume: true))
        h.audio.receive?(.interruptionEnded(shouldResume: true))
      }
      await awaitRebuild(player)
      XCTAssertEqual(h.replacement.starts, [seconds(420)])
      XCTAssertEqual(player.snapshot.timeRemaining, 780)
      XCTAssertNil(player.snapshot.progress.recovery)
      XCTAssertEqual(
        h.sink.events,
        started + [
          .gapBegan(reason: .interruption), .appForegrounded, .gapEnded(reason: .interruption),
          .clockAdjusted(from: 240, to: 420),
        ])
    }
  }

  func testFailedHintIsSpentAndLateHintsCannotRestartAStoppedOrReplacedSitting() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(90), recording()])
    let previous = h.audio.receive
    h.audio.receive?(.interruptionBegan)
    h.audio.activationError = PlanError.invalidPlan
    h.device.receive?(.becameActive)
    previous?(.interruptionEnded(shouldResume: true))
    await awaitRebuild(player)
    XCTAssertEqual(player.snapshot.progress.recovery, .retry)
    XCTAssertTrue(h.replacement.stopped)
    h.audio.activationError = nil
    previous?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(player.snapshot.progress.recovery, .retry)
    player.stop()
    previous?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(player.snapshot.status, .idle)
    await player.start([recording()])
    h.audio.receive?(.interruptionBegan)
    previous?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(h.retry.starts, [.zero])
    XCTAssertFalse(h.retry.isPlaying)
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(h.retry.playCount, 2)
  }

  func testHintDuringRebuildWaitsForPreparationAndRetriesOnlyOnFailure() async {
    for fails in [false, true] {
      let h = Harness()
      let player = h.player()
      await player.start([silence(60), recording()])
      h.driver.tick(10)
      h.audio.receive?(.interruptionBegan)
      h.audio.receive?(.mediaServicesReset)
      let resumed = expectation(description: "The closing recording started")
      let token = player.addObserver { if $0.stepIndex == 1 { resumed.fulfill() } }
      h.replacement.preparing = { [weak h] in
        guard let h else { return }
        h.clock.advance(90)
        h.audio.receive?(.interruptionEnded(shouldResume: true))
        h.audio.receive?(.interruptionEnded(shouldResume: true))
        XCTAssertEqual(h.audio.activations, 1)
        XCTAssertFalse(h.replacement.isPlaying)
        if fails { h.replacement.durations = [:] }
      }
      h.device.receive?(.becameActive)
      await fulfillment(of: [resumed], timeout: 2)
      token.cancel()
      XCTAssertEqual(h.replacement.starts, fails ? [] : [seconds(60)])
      XCTAssertEqual(h.retry.starts, fails ? [seconds(60)] : [])
      XCTAssertEqual(h.audio.activations, 2)
      XCTAssertNil(player.snapshot.progress.recovery)
      XCTAssertEqual(player.snapshot.progress.current, 0)
    }
  }

  func testRouteLossContinuesAndOnlyRestartsASystemPause() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording()])
    h.driver.tick(1)
    h.audio.receive?(.routeLost)
    XCTAssertEqual(h.driver.playCount, 1)
    XCTAssertEqual(h.sink.events, started)
    h.driver.pause()
    h.audio.receive?(.routeLost)
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertEqual(h.driver.starts, [.zero, seconds(1)])
    XCTAssertNil(player.snapshot.progress.recovery)
    XCTAssertEqual(
      h.sink.events, started + [.gapBegan(reason: .routeLoss), .gapEnded(reason: .routeLoss)])
  }

  func testRemotePauseSurvivesRouteAndInterruptionUntilPlayAndIgnoresSilence() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(10)])
    h.driver.tick(1.5)
    player.pause()
    h.audio.receive?(.routeLost)
    h.audio.receive?(.interruptionBegan)
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    h.clock.tick(12)
    XCTAssertFalse(h.driver.isPlaying)
    XCTAssertEqual(player.snapshot.progress.recovery, .resume)
    player.recover()
    XCTAssertEqual(h.driver.starts, [.zero, seconds(1.5)])
    h.driver.tick(5.25)
    let quiet = player.snapshot
    player.pause()
    XCTAssertEqual(player.snapshot, quiet)
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertEqual(
      h.sink.events,
      started + [.gapBegan(reason: .pause), .gapEnded(reason: .pause), .spanEntered(index: 1)])
  }

  func testNewInterruptionInvalidatesInFlightResumeEvenOnTheSameDriver() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording()])
    player.pause()
    h.audio.duringActivation = { [weak h] in h?.audio.receive?(.interruptionBegan) }
    player.recover()
    XCTAssertFalse(h.driver.isPlaying)
    XCTAssertNil(player.snapshot.progress.recovery)
    h.audio.duringActivation = nil
    // A long call also surfaces the manual fallback. Its end hint must
    // still finish the Resume that was interrupted.
    h.clock.tick(6)
    XCTAssertEqual(player.snapshot.progress.recovery, .resume)
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(h.driver.playCount, 2)
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertEqual(h.sink.events, started + [.gapBegan(reason: .pause), .gapEnded(reason: .pause)])
  }

  func testSkipDuringResumeWaitsForActivationAndChargesTimeToNewSilence() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(30)])
    player.pause()
    h.audio.duringActivation = { [weak player, weak h] in
      player?.skip()
      XCTAssertEqual(h?.driver.playCount, 1)
      h?.clock.tick(4)
    }
    player.recover()
    XCTAssertEqual(h.driver.starts, [.zero, seconds(9.25)])
    XCTAssertEqual(player.snapshot.timeRemaining, 26)
    XCTAssertNil(player.snapshot.progress.recovery)
  }

  func testResetRestoresLastKnownPositionEvenWhenTheOldPlayerHasLostIt() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording()])
    let late = h.driver.onEvent
    h.driver.tick(3.125)
    let saved = h.driver.position
    h.driver.position = .zero
    h.audio.receive?(.mediaServicesReset)
    late?(.failed("old item"))
    XCTAssertTrue(h.driver.stopped)
    XCTAssertEqual(player.snapshot.progress.current, saved.seconds)
    h.clock.advance(1_000)
    await awaitRebuild(player)
    XCTAssertEqual(h.audio.activations, 2)
    XCTAssertEqual(h.replacement.starts, [saved])
    XCTAssertEqual(player.snapshot.progress.current, saved.seconds)
    XCTAssertNil(player.snapshot.progress.recovery)
    h.device.receive?(.locked)
    h.replacement.tick(4)
    XCTAssertEqual(player.snapshot.progress.current, 4)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .mediaServicesReset), .gapEnded(reason: .mediaServicesReset),
        .deviceLocked,
      ])
  }

  func testResetCountsRebuildTimeAgainstSilence() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(1200), recording()])
    h.driver.tick(240)
    h.audio.receive?(.mediaServicesReset)
    h.clock.tick(180)
    XCTAssertEqual(player.snapshot.timeRemaining, 780)
    await awaitRebuild(player)
    XCTAssertEqual(h.replacement.starts, [seconds(420)])
    XCTAssertEqual(player.snapshot.timeRemaining, 780)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .mediaServicesReset), .gapEnded(reason: .mediaServicesReset),
        .clockAdjusted(from: 240, to: 420),
      ])
  }

  func testFailedResetOffersRetryAndKeepsTheOriginalSilenceDeadline() async {
    for failsActivation in [false, true] {
      let h = Harness()
      let player = h.player()
      await player.start([silence(30), recording()])
      h.driver.tick(10)
      if failsActivation {
        h.audio.activationError = PlanError.invalidPlan
      } else {
        h.replacement.durations = [:]
      }
      h.audio.receive?(.mediaServicesReset)
      await awaitRebuild(player)
      XCTAssertTrue(h.replacement.stopped)
      XCTAssertEqual(player.snapshot.status, .active)
      XCTAssertEqual(player.snapshot.progress.recovery, .retry)
      h.clock.tick(11)
      XCTAssertEqual(player.snapshot.timeRemaining, 9)
      XCTAssertEqual(player.snapshot.progress.recovery, .retry)
      h.audio.activationError = nil
      player.recover()
      player.recover()
      h.clock.advance(25)
      await awaitRebuild(player)
      XCTAssertEqual(h.retry.starts, [seconds(30)])
      XCTAssertEqual(player.snapshot.stepIndex, 1)
      XCTAssertNil(player.snapshot.progress.recovery)
      XCTAssertEqual(
        h.sink.events,
        started + [
          .gapBegan(reason: .mediaServicesReset), .gapEnded(reason: .mediaServicesReset),
          .clockAdjusted(from: 10, to: 30), .spanEntered(index: 1),
        ])
    }
  }

  func testStallTriesPlayOnceThenRebuildsAtTheHeldPositionOnRetry() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording()])
    h.clock.tick(4)
    h.driver.tick(2)
    // Preserve the two floating-point clock increments down to the attosecond.
    let detectionDelay = Duration.seconds(4.99) + .seconds(0.01)
    h.clock.tick(4.99)
    XCTAssertEqual(h.driver.playCount, 1)
    h.driver.tick(2)
    h.clock.tick(0.01)
    XCTAssertEqual(h.driver.starts, [.zero, seconds(2)])
    XCTAssertNil(player.snapshot.progress.recovery)
    XCTAssertEqual(
      h.sink.events, started + [.gapBegan(reason: .stall, detectionDelay: detectionDelay)])
    h.clock.tick(4.99)
    XCTAssertNil(player.snapshot.progress.recovery)
    h.clock.tick(0.01)
    h.clock.tick(600)
    XCTAssertEqual(player.snapshot.progress.current, 2)
    XCTAssertEqual(player.snapshot.progress.recovery, .retry)
    XCTAssertEqual(h.driver.playCount, 2)
    player.recover()
    await awaitRebuild(player)
    XCTAssertTrue(h.driver.stopped)
    XCTAssertEqual(h.replacement.starts, [seconds(2)])
    XCTAssertNil(player.snapshot.progress.recovery)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .stall, detectionDelay: detectionDelay), .gapEnded(reason: .stall),
      ])
  }

  func testStallProbeEndsOnProgressAndChargesTheWholeGapToSilence() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(60)])
    h.driver.tick(10)
    h.clock.tick(5)
    XCTAssertEqual(player.snapshot.timeRemaining, 45)
    h.clock.advance(1)
    h.driver.tick(10.25)
    XCTAssertEqual(h.driver.playCount, 2)
    XCTAssertEqual(h.driver.seeks, [seconds(16)])
    XCTAssertEqual(player.snapshot.timeRemaining, 44)
    XCTAssertNil(player.snapshot.progress.recovery)
    h.clock.advance(5)
    h.driver.tick(21)
    XCTAssertEqual(h.driver.playCount, 2)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .stall, detectionDelay: .seconds(5)), .gapEnded(reason: .stall),
        .clockAdjusted(from: 10, to: 16),
      ])
  }

  func testFailedItemPlaysOneMutedRootGongEvenWithDuplicateCallbacks() async {
    let h = Harness()
    let player = h.player(rehearsal: Rehearsal(spanLimit: 1, muted: true))
    await player.start([recording()])
    let callback = h.driver.onEvent
    h.clock.tick(5)
    callback?(.failed("Decoder failed"))
    callback?(.failed("Second report"))
    callback?(.ended)
    XCTAssertEqual(player.snapshot.status, .error)
    XCTAssertEqual(player.snapshot.errorMessage, "Decoder failed")
    XCTAssertEqual(h.gong.requests, [h.root.appendingPathComponent("gong.mp3")])
    XCTAssertTrue(h.gong.muted)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .stall, detectionDelay: .seconds(5)), .gapEnded(reason: .stall),
        .failed("Decoder failed"),
      ])
    assertDetached(h)
  }

  func testUnplayableGongPreservesTheItemFailureAndReleasesAudio() async {
    let h = Harness()
    let player = SessionPlayer(
      resources: SessionResources(
        audioRoot: h.root.appendingPathComponent("absent"),
        rehearsal: .init(spanLimit: 1, muted: true)),
      makeDriver: { h.driver }, audioSession: h.audio, clock: h.clock,
      deviceEvents: h.device, sinks: [h.sink])
    await player.start([recording()])
    h.driver.onEvent?(.failed("Original error"))
    XCTAssertEqual(player.snapshot.status, .error)
    XCTAssertEqual(player.snapshot.errorMessage, "Original error")
    XCTAssertEqual(h.sink.events, started + [.failed("Original error")])
    assertDetached(h)
  }

  func testStartFailureIsSilentAndALateGongCannotReleaseTheNextSession() async {
    let h = Harness()
    h.gong.hold = true
    let player = h.player()
    await player.start([recording("missing.mp3")])
    XCTAssertEqual(player.snapshot.status, .error)
    XCTAssertTrue(h.gong.requests.isEmpty)
    await player.start([recording()])
    h.replacement.onEvent?(.failed("Broken item"))
    let late = h.gong.completion
    XCTAssertNotNil(late)
    XCTAssertEqual(h.audio.deactivations, 0)
    await player.start([silence(10)])
    late?()
    XCTAssertEqual(h.audio.deactivations, 1)
    XCTAssertTrue(h.retry.isPlaying)
    XCTAssertEqual(player.snapshot.status, .active)
    XCTAssertEqual(
      h.sink.events.suffix(3), [.failed("Broken item"), .started, .spanEntered(index: 0)])
  }

  func testSkipDuringAnInterruptionChangesTargetWithoutStartingAudio() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(30), recording("stereo.mp3")])
    h.audio.receive?(.interruptionBegan)
    h.clock.tick(6)
    XCTAssertEqual(player.snapshot.progress.recovery, .resume)
    player.skip()
    XCTAssertNil(player.snapshot.progress.recovery)
    h.clock.tick(10)
    XCTAssertEqual(player.snapshot.timeRemaining, 20)
    XCTAssertFalse(h.driver.isPlaying)
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    XCTAssertEqual(h.driver.starts, [.zero, seconds(15.25)])
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .interruption), .skipped(index: 0), .spanEntered(index: 1),
        .gapEnded(reason: .interruption), .clockAdjusted(from: 5.25, to: 15.25),
      ])
  }

  func testSkipIntoSilenceUsesTheForegroundReturnEvenWithoutAnEndNotification() async {
    for sendsEnd in [false, true] {
      let h = Harness()
      let player = h.player()
      await player.start([recording(), silence(60), recording("stereo.mp3")])
      h.driver.tick(1)
      h.audio.receive?(.interruptionBegan)
      h.clock.tick(30)
      if sendsEnd { h.audio.receive?(.interruptionEnded(shouldResume: false)) }
      h.device.receive?(.becameActive)
      XCTAssertEqual(player.snapshot.progress.recovery, .resume)
      player.skip()
      XCTAssertEqual(h.driver.starts, [.zero, seconds(5.25)])
      XCTAssertEqual(player.snapshot.timeRemaining, 60)
      XCTAssertNil(player.snapshot.progress.recovery)
      h.audio.receive?(.interruptionEnded(shouldResume: true))
      XCTAssertEqual(h.driver.playCount, 2)
      h.driver.tick(65.25)
      XCTAssertEqual(player.snapshot.stepIndex, 2)
      XCTAssertEqual(player.snapshot.progress.current, 0)
      XCTAssertTrue(h.driver.isPlaying)
    }
  }

  func testDeniedSkipKeepsRetryAndAnEndHintStartsClosingAfterSilenceExpires() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(60), recording("stereo.mp3")])
    h.audio.receive?(.interruptionBegan)
    h.device.receive?(.becameActive)
    h.audio.activationError = PlanError.invalidPlan
    player.skip()
    h.clock.tick(90)
    XCTAssertFalse(h.driver.isPlaying)
    XCTAssertEqual(player.snapshot.timeRemaining, 0)
    XCTAssertEqual(player.snapshot.progress.recovery, .retry)
    h.audio.activationError = nil
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    await awaitRebuild(player)
    XCTAssertEqual(h.replacement.starts, [seconds(65.25)])
    XCTAssertEqual(player.snapshot.stepIndex, 2)
    XCTAssertEqual(player.snapshot.progress.current, 0)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .interruption), .appForegrounded,
        .skipped(index: 0), .spanEntered(index: 1), .gapEnded(reason: .interruption),
        .clockAdjusted(from: 5.25, to: 65.25), .spanEntered(index: 2),
      ])
  }

  func testDelayedInterruptionAndForegroundInEitherOrderResumeSilenceWithoutAHint() async {
    for foregroundFirst in [true, false] {
      let h = Harness()
      let player = h.player()
      await player.start([silence(60), recording()])
      h.driver.tick(10)
      h.device.receive?(.enteredBackground)
      h.driver.pause()
      h.clock.advance(30)
      if foregroundFirst { h.device.receive?(.becameActive) }
      h.audio.receive?(.interruptionBegan)
      XCTAssertFalse(h.driver.isPlaying)
      h.audio.receive?(.interruptionEnded(shouldResume: false))
      if !foregroundFirst { h.device.receive?(.becameActive) }
      XCTAssertEqual(h.driver.starts, [.zero, seconds(40)])
      XCTAssertEqual(player.snapshot.timeRemaining, 20)
    }
  }

  func testSkipCannotUseAnEarlierForegroundOrPauseToPlayDuringACall() async {
    for paused in [false, true] {
      let h = Harness()
      let player = h.player()
      await player.start([recording(), silence(60), recording("stereo.mp3")])
      if paused { player.pause() }
      h.device.receive?(.becameActive)
      h.audio.receive?(.interruptionBegan)
      player.skip()
      XCTAssertFalse(h.driver.isPlaying)
      XCTAssertEqual(h.audio.activations, 1)
      h.clock.tick(10)
      h.audio.receive?(.interruptionEnded(shouldResume: true))
      XCTAssertEqual(h.driver.starts, [.zero, seconds(15.25)])
    }
  }

  func testDelayedInterruptionWithoutEndUsesTheReturnForAPausedSilence() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(60), recording()])
    h.driver.tick(10)
    h.device.receive?(.enteredBackground)
    h.driver.pause()
    h.clock.advance(30)
    h.device.receive?(.becameActive)
    h.audio.receive?(.interruptionBegan)
    h.clock.tick(1)
    XCTAssertEqual(h.driver.starts, [.zero, seconds(41)])
    XCTAssertEqual(player.snapshot.timeRemaining, 19)
  }

  func testStallProbeBeforeDelayedInterruptionKeepsTheForegroundReturnForSkip() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(60), recording("stereo.mp3")])
    h.device.receive?(.enteredBackground)
    h.driver.pause()
    h.clock.advance(15)
    h.device.receive?(.becameActive)
    h.clock.tick(1)
    h.audio.receive?(.interruptionBegan)
    h.clock.tick(5)
    XCTAssertEqual(player.snapshot.progress.recovery, .resume)
    player.skip()
    XCTAssertTrue(h.driver.isPlaying)
    XCTAssertEqual(h.driver.position, seconds(5.25))
  }

  func testExplicitResumeReleasesPauseButRetainsTheHintAcrossADeniedSkip() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), silence(60), recording("stereo.mp3")])
    player.pause()
    h.audio.receive?(.interruptionBegan)
    h.device.receive?(.becameActive)
    h.audio.duringActivation = { [weak player, weak h] in
      h?.audio.duringActivation = nil
      player?.skip()
    }
    h.audio.activationError = PlanError.invalidPlan
    player.recover()
    XCTAssertEqual(player.snapshot.progress.recovery, .retry)
    XCTAssertFalse(h.driver.isPlaying)
    h.clock.tick(10)
    h.audio.activationError = nil
    h.audio.receive?(.interruptionEnded(shouldResume: true))
    await awaitRebuild(player)
    XCTAssertEqual(h.replacement.starts, [seconds(15.25)])
    XCTAssertEqual(player.snapshot.timeRemaining, 50)
  }

  func testResetDoesNotOverrideUserPauseOrLoseTheNewSkipTarget() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording(), recording("stereo.mp3")])
    h.driver.tick(2)
    player.pause()
    h.audio.receive?(.mediaServicesReset)
    h.clock.tick(100)
    XCTAssertEqual(player.snapshot.progress.recovery, .resume)
    XCTAssertEqual(h.replacement.playCount, 0)
    player.recover()
    player.skip()
    await awaitRebuild(player)
    XCTAssertEqual(h.replacement.starts, [seconds(5.25)])
    XCTAssertEqual(player.snapshot.stepIndex, 1)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .pause), .skipped(index: 0), .spanEntered(index: 1),
        .gapEnded(reason: .pause),
      ])
  }

  func testLateInterruptionAndResetCountStationaryTimeAgainstSilence() async {
    for event in [AudioSessionEvent.interruptionBegan, .mediaServicesReset] {
      let h = Harness()
      let player = h.player()
      await player.start([silence(1200)])
      h.driver.tick(240)
      h.clock.advance(180)
      h.audio.receive?(event)
      XCTAssertEqual(player.snapshot.timeRemaining, 780)
      if event == .interruptionBegan {
        h.audio.receive?(.interruptionEnded(shouldResume: true))
        XCTAssertEqual(h.driver.seeks, [seconds(420)])
      } else {
        await awaitRebuild(player)
        XCTAssertEqual(h.replacement.starts, [seconds(420)])
      }
      XCTAssertEqual(player.snapshot.timeRemaining, 780)
    }
  }

  func testDelayedInterruptionAfterPartialProgressPreservesSilentDeadline() async {
    // On wake the watchdog, device event or audio notification may arrive first.
    for first in ["interruption", "watchdog", "unlock"] {
      let h = Harness()
      let player = h.player()
      await player.start([silence(1200)])
      h.driver.tick(240)
      // A tenth of a second played after the last delivered media sample.
      h.driver.position = seconds(240.1)
      h.driver.pause()
      h.clock.advance(180)
      if first == "watchdog" { h.clock.pulse?() }
      if first == "unlock" { h.device.receive?(.unlocked) }
      h.audio.receive?(.interruptionBegan)
      h.audio.receive?(.interruptionEnded(shouldResume: true))
      XCTAssertEqual(player.snapshot.timeRemaining, 780, first)
      XCTAssertEqual(h.driver.seeks, [seconds(420)], first)
    }
  }

  func testDelayedRouteLossCountsTimeWhileAPausedSilentItemWasStationary() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(60), recording()])
    h.driver.tick(10)
    h.driver.pause()
    h.clock.advance(2)
    h.audio.receive?(.routeLost)
    h.audio.receive?(.routeLost)
    XCTAssertEqual(h.driver.starts, [.zero, seconds(12)])
    XCTAssertEqual(player.snapshot.timeRemaining, 48)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .routeLoss, detectionDelay: .seconds(2)), .gapEnded(reason: .routeLoss),
        .clockAdjusted(from: 10, to: 12),
      ])
  }

  func testStopWhileWaitingForRetryReleasesSessionEvenWithoutAnItem() async {
    let h = Harness()
    let player = h.player()
    await player.start([recording()])
    h.clock.tick(5)
    h.clock.tick(5)
    XCTAssertEqual(player.snapshot.progress.recovery, .retry)
    player.stop()
    player.recover()
    XCTAssertEqual(player.snapshot.status, .idle)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .stall, detectionDelay: .seconds(5)), .gapEnded(reason: .stall), .stopped,
      ])
    assertDetached(h)
  }

  func testStopDetachesEverySourceAndClosesEachKindOfOpenGap() async {
    for reason in [GapReason.interruption, .pause, .mediaServicesReset, .stall] {
      let h = Harness()
      let player = h.player()
      await player.start([recording()])
      let audio = h.audio.receive
      let pulse = h.clock.pulse
      let device = h.device.receive
      let callback = h.driver.onEvent
      switch reason {
      case .interruption: audio?(.interruptionBegan)
      case .pause: player.pause()
      case .mediaServicesReset: audio?(.mediaServicesReset)
      case .stall: h.clock.tick(5)
      case .routeLoss: XCTFail("Route loss resumes synchronously")
      }
      player.stop()
      player.stop()
      h.clock.advance(10)
      audio?(.mediaServicesReset)
      callback?(.ended)
      device?(.becameActive)
      pulse?()
      player.recover()
      XCTAssertEqual(player.snapshot.status, .idle)
      XCTAssertTrue(h.driver.stopped)
      XCTAssertEqual(h.replacement.playCount, 0)
      XCTAssertEqual(
        h.sink.events,
        started + [
          .gapBegan(reason: reason, detectionDelay: reason == .stall ? .seconds(5) : .zero),
          .gapEnded(reason: reason), .stopped,
        ])
      assertDetached(h)
    }
  }

  func testStopWhileRebuildingCannotResurrectTheSitting() async {
    let h = Harness()
    let player = h.player()
    await player.start([silence(30)])
    h.replacement.preparing = { [weak player] in player?.stop() }
    h.audio.receive?(.mediaServicesReset)
    await awaitRebuild(player)
    XCTAssertEqual(player.snapshot.status, .idle)
    XCTAssertTrue(h.replacement.stopped)
    XCTAssertEqual(h.replacement.playCount, 0)
    XCTAssertEqual(
      h.sink.events,
      started + [
        .gapBegan(reason: .mediaServicesReset), .gapEnded(reason: .mediaServicesReset), .stopped,
      ])
    assertDetached(h)
  }
}
