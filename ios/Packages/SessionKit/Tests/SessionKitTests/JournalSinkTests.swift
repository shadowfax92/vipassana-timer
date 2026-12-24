import XCTest

@testable import SessionKit

/// Read the JSONL as a second process would, without access to the sink's
/// handle or a request to flush. The scripted driver never plays audio.
@MainActor final class JournalSinkTests: XCTestCase {
  private let directory = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)

  private func makeSink() -> JournalSink {
    let folder = directory
    addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
    return JournalSink(location: .folder(folder))
  }

  private func files() throws -> [URL] {
    try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
      .sorted { $0.lastPathComponent < $1.lastPathComponent }
  }

  private typealias Line = [String: Any]

  private func lines(_ file: URL) throws -> [Line] {
    let data = try Data(contentsOf: file)
    XCTAssertEqual(data.last, 0x0A)
    return try data.split(separator: 0x0A).map { bytes in
      let line = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(bytes)) as? Line)
      let time = try XCTUnwrap(line["time"] as? String)
      _ = try Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(time)
      XCTAssertNotNil(line["elapsedSeconds"] as? Double)
      XCTAssertNotNil(line["event"] as? String)
      return line
    }
  }

  func testJournalIsReadableBeforeObserversAndSurvivesAbandoningPlayer() async throws {
    let h = Harness()
    var player: SessionPlayer? = h.player(extraSinks: [makeSink()])
    var countAtStart: Int?
    let token = player?.addObserver { [self] _ in
      countAtStart = try? lines(XCTUnwrap(files().first)).count
    }
    await player?.start([silence(2), recording(), silence(60)])
    token?.cancel()
    XCTAssertEqual(countAtStart, 2)
    let file = try XCTUnwrap(files().first)
    XCTAssertEqual(file.lastPathComponent, "1970-01-01T00-16-40.000Z.jsonl")
    h.driver.tick(1)
    h.device.receive?(.enteredBackground)
    h.device.receive?(.locked)
    h.clock.advance(12)
    h.driver.tick(12)
    h.device.receive?(.unlocked)
    h.device.receive?(.becameActive)
    let expected = [
      "started", "spanEntered", "appBackgrounded", "deviceLocked",
      "spanEntered", "spanEntered", "deviceUnlocked", "appForegrounded",
    ]
    XCTAssertEqual(try lines(file).compactMap { $0["event"] as? String }, expected)
    player = nil
    XCTAssertTrue(h.driver.stopped)
    let records = try lines(file)
    XCTAssertEqual(records.compactMap { $0["event"] as? String }, expected)
    XCTAssertEqual(records.compactMap { $0["index"] as? Int }, [0, 1, 2])
    XCTAssertEqual(
      records.compactMap { $0["stepId"] as? String }, ["practice", "mono.mp3", "practice"])
    XCTAssertEqual(records.last?["elapsedSeconds"] as? Double, 12)
    XCTAssertEqual(records.last?["time"] as? String, "1970-01-01T00:16:52.000Z")
    XCTAssertEqual(try files().count, 1)
  }

  func testPlanPauseAndCompletionUseMeasuredMediaAndMonotonicTime() async throws {
    let h = Harness()
    let player = h.player(extraSinks: [makeSink()])
    await player.start([recording(), silence(10)])
    h.driver.tick(1)
    h.clock.advance(1)
    player.pause()
    h.clock.advance(3.5)
    h.clock.wallNow.addTimeInterval(-3600)
    player.recover()
    h.clock.advance(14.25)
    h.driver.onEvent?(.ended)
    player.stop()

    let records = try lines(XCTUnwrap(files().first))
    XCTAssertEqual(
      records.compactMap { $0["event"] as? String },
      ["started", "spanEntered", "gapBegan", "gapEnded", "spanEntered", "completed"]
    )
    let start = try XCTUnwrap(records.first)
    XCTAssertEqual(start["plannedSeconds"] as? Double, 15.25)
    let steps = try XCTUnwrap(start["steps"] as? [Line])
    XCTAssertEqual(steps.compactMap { $0["id"] as? String }, ["mono.mp3", "practice"])
    XCTAssertEqual(steps.compactMap { $0["label"] as? String }, ["Recording", "Silent practice"])
    XCTAssertEqual(steps.compactMap { $0["kind"] as? String }, ["recording", "silence"])
    XCTAssertEqual(steps.compactMap { $0["durationSeconds"] as? Double }, [5.25, 10])
    XCTAssertEqual(records.compactMap { $0["reason"] as? String }, ["pause", "pause"])
    XCTAssertEqual(records.compactMap { $0["gapSeconds"] as? Double }, [3.5])
    let end = try XCTUnwrap(records.last)
    XCTAssertEqual(end["actualSeconds"] as? Double, 18.75)
    XCTAssertEqual(end["plannedSeconds"] as? Double, 15.25)
    XCTAssertEqual(end["differenceSeconds"] as? Double, 3.5)
  }

  func testJournalCountsStallDetectionTimeEvenBeforeRecovery() async throws {
    let h = Harness()
    let player = h.player(extraSinks: [makeSink()])
    await player.start([silence(60)])
    h.clock.advance(10)
    h.driver.tick(10)
    h.clock.tick(5)
    let file = try XCTUnwrap(files().first)
    let detection = try XCTUnwrap(lines(file).last)
    XCTAssertEqual(detection["elapsedSeconds"] as? Double, 15)
    XCTAssertEqual(detection["gapStartSeconds"] as? Double, 10)
    h.clock.advance(1)
    h.driver.tick(10.25)
    XCTAssertEqual(try lines(file).compactMap { $0["gapSeconds"] as? Double }, [6])
  }

  func testGapReasonsAndClockAdjustmentsInOneDelivery() async throws {
    let h = Harness()
    let sink = makeSink()
    let player = h.player(extraSinks: [sink])
    await player.start([silence(1200)])
    let start = try XCTUnwrap(h.sink.updates.first)
    // Feed the same batch shape as an audio-session recovery. Gap handling
    // belongs to the player, so this test only specifies the sink contract.
    func deliver(_ events: [SessionEvent], at position: Double) {
      let update = SessionUpdate(
        events: events, snapshot: start.snapshot, timeline: start.timeline,
        position: seconds(position), now: h.clock.now, wallNow: h.clock.wallNow
      )
      sink.receive(update, from: player)
    }
    let reasons: [GapReason] = [.interruption, .routeLoss, .mediaServicesReset, .stall]
    for (index, reason) in reasons.enumerated() {
      let from = Double(index * 10)
      deliver([.gapBegan(reason: reason)], at: from)
      h.clock.advance(10)
      deliver(
        [.gapEnded(reason: reason), .clockAdjusted(from: from, to: from + 10)], at: from + 10)
    }
    let records = try lines(XCTUnwrap(files().first))
    for name in ["gapBegan", "gapEnded"] {
      let gaps = records.filter { $0["event"] as? String == name }
      XCTAssertEqual(gaps.compactMap { $0["reason"] as? String }, reasons.map(\.rawValue))
    }
    XCTAssertEqual(records.compactMap { $0["gapSeconds"] as? Double }, [10, 10, 10, 10])
    let changes = records.filter { $0["event"] as? String == "clockAdjusted" }
    XCTAssertEqual(changes.compactMap { $0["fromSeconds"] as? Double }, [0, 10, 20, 30])
    XCTAssertEqual(changes.compactMap { $0["toSeconds"] as? Double }, [10, 20, 30, 40])
  }

  func testReplacementSeparatesSameTimestampAndSkipCanFinishEarly() async throws {
    let h = Harness()
    let player = h.player(extraSinks: [makeSink()])
    await player.start([silence(60)])
    let first = try XCTUnwrap(files().first)
    await player.start([recording(), silence(5)])
    player.skip()
    player.skip()
    XCTAssertEqual(try files().count, 2)
    XCTAssertEqual(try lines(first).last?["event"] as? String, "stopped")
    let second = try lines(XCTUnwrap(files().first { $0 != first }))
    let skips = second.filter { $0["event"] as? String == "skipped" }
    XCTAssertEqual(skips.compactMap { $0["stepId"] as? String }, ["mono.mp3", "practice"])
    XCTAssertEqual(second.last?["differenceSeconds"] as? Double, -10.25)
  }

  func testPreparationAndPlaybackFailuresKeepTheirMessages() async throws {
    let h = Harness()
    let player = h.player(extraSinks: [makeSink()])
    await player.start([recording("missing.mp3")])
    let preparation = try lines(XCTUnwrap(files().first))
    XCTAssertEqual(preparation.count, 1)
    XCTAssertEqual(preparation.first?["event"] as? String, "failed")
    XCTAssertEqual(preparation.first?["message"] as? String, player.snapshot.errorMessage)
    XCTAssertNil(preparation.first?["plannedSeconds"])
    h.clock.advance(1)
    await player.start([silence(60)])
    let message = "Item failed\n\"Mettā\""
    h.replacement.onEvent?(.failed(message))
    let playback = try lines(XCTUnwrap(files().last))
    XCTAssertEqual(
      playback.compactMap { $0["event"] as? String }, ["started", "spanEntered", "failed"])
    XCTAssertEqual(playback.last?["message"] as? String, message)
  }

  func testLocationsAndStorageFailureDoNotAffectPlayback() async throws {
    XCTAssertEqual(
      JournalSink(location: .standard).directory?.path,
      URL.documentsDirectory.appendingPathComponent("Journal").path
    )
    let off = JournalSink(location: .off)
    XCTAssertNil(off.directory)
    let h = Harness()
    let player = h.player(extraSinks: [off, makeSink()])
    // A file in place of the directory fails consistently even as root.
    let original = Data("occupied".utf8)
    try original.write(to: directory)
    await player.start([silence(10)])
    h.driver.onEvent?(.ended)
    XCTAssertEqual(player.snapshot.status, .complete)
    XCTAssertEqual(try Data(contentsOf: directory), original)
    try FileManager.default.removeItem(at: directory)
    await player.start([recording()])
    h.replacement.onEvent?(.ended)
    XCTAssertEqual(try files().count, 1)
    XCTAssertEqual(try lines(XCTUnwrap(files().first)).last?["event"] as? String, "completed")
  }

  func testRetentionOnlyRemovesOlderJournals() async throws {
    let sink = makeSink()
    let other = directory.appendingPathComponent("notes.jsonl")
    let nested = directory.appendingPathComponent("1969-01-01T00-00-00.000Z.jsonl")
    try FileManager.default.createDirectory(at: nested, withIntermediateDirectories: true)
    try Data().write(to: other)
    for index in 0..<52 {
      let h = Harness()
      h.clock.advance(Double(index))
      let player = h.player(extraSinks: [sink])
      await player.start([silence(60)])
      player.stop()
    }
    let names = try files().map(\.lastPathComponent)
    XCTAssertEqual(names.count, 52)
    XCTAssertTrue(names.contains(other.lastPathComponent))
    XCTAssertTrue(names.contains(nested.lastPathComponent))
    XCTAssertFalse(names.contains("1970-01-01T00-16-40.000Z.jsonl"))
    XCTAssertFalse(names.contains("1970-01-01T00-16-41.000Z.jsonl"))
    XCTAssertTrue(names.contains("1970-01-01T00-16-42.000Z.jsonl"))
    XCTAssertTrue(names.contains("1970-01-01T00-17-31.000Z.jsonl"))
  }
}
