import AVFoundation
import XCTest

@testable import SessionKit

/// Decode the actual composition and mix into memory. Compare with an unfaded
/// render of the same media to separate ramp gain from the gong's natural decay.
final class CompositionTests: XCTestCase {
  private let rate = 8_000
  private let root = Bundle.module.resourceURL!.appendingPathComponent("Fixtures")

  private func render(_ session: ComposedSession, withFade: Bool) async throws -> [Float] {
    let tracks = try await session.composition.loadTracks(withMediaType: .audio)
    XCTAssertEqual(tracks.count, 1)
    let segments = try await XCTUnwrap(tracks.first).load(.segments)
    XCTAssertTrue(segments.allSatisfy { !$0.isEmpty })
    let reader = try AVAssetReader(asset: session.composition)
    let output = AVAssetReaderAudioMixOutput(
      audioTracks: tracks,
      audioSettings: [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true,
        AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
      ]
    )
    if withFade { output.audioMix = session.mix }
    reader.add(output)
    XCTAssertTrue(reader.startReading())
    var samples: [Float] = []
    while let sample = output.copyNextSampleBuffer() {
      let block = try XCTUnwrap(CMSampleBufferGetDataBuffer(sample))
      let bytes = CMBlockBufferGetDataLength(block)
      var frames = [Float](repeating: 0, count: bytes / MemoryLayout<Float>.size)
      let result = frames.withUnsafeMutableBytes { buffer in
        CMBlockBufferCopyDataBytes(
          block, atOffset: 0, dataLength: bytes, destination: buffer.baseAddress!
        )
      }
      XCTAssertEqual(result, kCMBlockBufferNoErr)
      samples.append(contentsOf: frames)
    }
    if let error = reader.error { throw error }
    XCTAssertEqual(reader.status, .completed)
    return samples
  }

  func testMonoAndStereoRenderBetweenSilentSpansWithFifteenSecondFade() async throws {
    let session = try await ComposedSession.build(
      [silence(1), recording("stereo.mp3"), silence(1), recording(fade: 15), silence(1)],
      resources: SessionResources(audioRoot: root)
    )
    let spans = session.timeline.spans
    let total = spans.reduce(CMTime.zero) { $0 + $1.duration }
    let duration = try await session.composition.load(.duration)
    XCTAssertEqual(duration.seconds, total.seconds, accuracy: 1 / 44_100)
    let mixed = try await render(session, withFade: true)
    let plain = try await render(session, withFade: false)
    XCTAssertEqual(mixed.count, plain.count)
    XCTAssertEqual(Double(mixed.count) / Double(rate), total.seconds, accuracy: 0.002)
    guard Double(mixed.count) / Double(rate) > total.seconds - 0.05, mixed.count == plain.count
    else { return }

    func energy(_ signal: [Float], from: Double, to: Double) -> Double {
      let window = signal[Int(from * Double(rate))..<Int(to * Double(rate))]
      return window.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(window.count)
    }

    // Allow for the resampling filter at each boundary.
    for span in spans {
      let power = energy(mixed, from: span.start.seconds + 0.05, to: span.end.seconds - 0.05)
      switch span.step.kind {
      case .silence: XCTAssertLessThan(power, 1e-9)
      case .recording: XCTAssertGreaterThan(power, 1e-7)
      }
    }
    let gains = [1.0, 5, 10, 14, 16].map { offset in
      let mid = spans[3].start.seconds + offset
      let power = energy(mixed, from: mid - 0.25, to: mid + 0.25)
      let reference = energy(plain, from: mid - 0.25, to: mid + 0.25)
      let gain = sqrt(power / reference)
      XCTAssertEqual(gain, min(1, offset / 15), accuracy: 0.04)
      return gain
    }
    print("Offline duration=\(duration.seconds), frames=\(mixed.count), gain=\(gains)")
  }

  @MainActor func testAnapanaPlaysThroughItsRecordedSilenceIntoTheNextPart() async throws {
    let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../../cloudflare-app/public/audio").standardizedFileURL
    try XCTSkipUnless(FileManager.default.fileExists(atPath: repo.path), "Repository audio absent")
    let name = "anapana-instructions-10min.mp3"
    let asset = AVURLAsset(
      url: repo.appendingPathComponent(name),
      options: [AVURLAssetPreferPreciseDurationAndTimingKey: true]
    )
    let tracks = try await asset.loadTracks(withMediaType: .audio)
    let measured = try await XCTUnwrap(tracks.first).load(.timeRange).duration
    XCTAssertEqual(measured.seconds, 600, accuracy: 0.1)

    // Keep both recordings full length. Seek into the quiet tail once, then
    // let AVPlayer cross the boundary without a timer, skip or second seek.
    let av = AVPlayer()
    let driver = AVPlaybackDriver(player: av)
    defer { driver.stop() }
    let scan = "body-scan/scan-first-20min.mp3"
    let timeline = try await driver.prepare(
      [recording(name), recording(scan)],
      resources: SessionResources(audioRoot: repo, rehearsal: .init(spanLimit: 3600, muted: true))
    )
    guard av.isMuted else { return XCTFail("Anapana playback must be muted") }
    let first = try XCTUnwrap(timeline.spans.first)
    let next = try XCTUnwrap(timeline.spans.last)
    XCTAssertEqual(first.duration, measured)
    XCTAssertEqual(next.start, first.end)
    XCTAssertEqual(timeline.snapshot(at: first.end, seq: 1).stepId, scan)
    print(
      "Anapana track=\(measured.seconds), span=\(first.duration.seconds), scan=\(next.start.seconds)"
    )

    let crossed = expectation(description: "Media advanced into the body scan")
    driver.onEvent = { event in
      if case .positionChanged = event, av.currentTime() > next.start {
        driver.onEvent = nil
        crossed.fulfill()
      }
    }
    driver.seek(to: first.end - seconds(1))
    driver.play()
    await fulfillment(of: [crossed], timeout: 5)
  }

  func testThreeHoursWithRepositorySitting() async throws {
    let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../../cloudflare-app/public/audio").standardizedFileURL
    try XCTSkipUnless(FileManager.default.fileExists(atPath: repo.path), "Repository audio absent")
    let measured = 3419.193
    let started = ContinuousClock.now
    let session = try await ComposedSession.build(
      [recording("guided/vipassana-iphone-sitting.mp3"), silence(10_800 - measured)],
      resources: SessionResources(audioRoot: repo)
    )
    let elapsed = started.duration(to: .now)
    XCTAssertLessThan(elapsed, .seconds(1))
    let sitting = try XCTUnwrap(session.timeline.spans.first)
    XCTAssertEqual(sitting.duration.seconds, measured, accuracy: 0.005)
    let duration = try await session.composition.load(.duration)
    XCTAssertEqual(duration.seconds, 10_800, accuracy: 0.005)
    let tracks = try await session.composition.loadTracks(withMediaType: .audio)
    let segments = try await XCTUnwrap(tracks.first).load(.segments)
    XCTAssertGreaterThanOrEqual(segments.count, 14)
    XCTAssertTrue(segments.allSatisfy { !$0.isEmpty })
    print(
      "Sitting duration=\(sitting.duration.seconds), total=\(duration.seconds), build=\(elapsed)")
  }

  @MainActor func testInvalidClosingRecordingFailsBeforeActivation() async throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    try Data().write(to: dir.appendingPathComponent("empty.mp3"))
    try Data("unreadable audio".utf8).write(to: dir.appendingPathComponent("bad.mp3"))
    let audio = FakeAudioSession()
    let player = SessionPlayer(
      resources: SessionResources(audioRoot: dir, rehearsal: Rehearsal(spanLimit: 1, muted: true)),
      makeDriver: { AVPlaybackDriver() }, audioSession: audio, clock: ManualClock(),
      deviceEvents: FakeDeviceEvents(), sinks: []
    )
    for name in ["missing.mp3", "bad.mp3", "empty.mp3", "../outside.mp3"] {
      await player.start([silence(30), recording(name)])
      XCTAssertEqual(player.snapshot.status, .error)
      XCTAssertTrue(player.snapshot.errorMessage?.contains(name) == true)
      XCTAssertEqual(audio.activations, 0)
    }
  }

  @MainActor func testDriverMutesBeforePlayAndSeeksToMeasuredBoundary() async throws {
    let av = AVPlayer()
    let driver = AVPlaybackDriver(player: av)
    defer { driver.stop() }
    let resources = SessionResources(
      audioRoot: root, rehearsal: Rehearsal(spanLimit: 4, muted: true)
    )
    let plan = try await driver.prepare(
      [recording("stereo.mp3"), silence(60)], resources: resources)
    XCTAssertEqual(plan.spans[1].duration, seconds(4))
    XCTAssertFalse(av.automaticallyWaitsToMinimizeStalling)
    guard av.isMuted else { return XCTFail("Rehearsal must mute before playback starts") }

    let advancing = expectation(description: "Media advancing")
    advancing.assertForOverFulfill = false
    driver.onEvent = { event in
      if case .positionChanged = event, av.currentTime().seconds > 0 { advancing.fulfill() }
    }
    driver.play()
    await fulfillment(of: [advancing], timeout: 5)
    driver.pause()
    let target = plan.spans[1].start
    let jumped = expectation(forNotification: .AVPlayerItemTimeJumped, object: av.currentItem)
    driver.seek(to: target)
    await fulfillment(of: [jumped], timeout: 5)
    // Check AVPlayer itself, independent of the driver's pending seek target.
    XCTAssertEqual(av.currentTime().seconds, target.seconds, accuracy: 1 / 44_100)
    XCTAssertTrue(av.isMuted)
    print("Seek target=\(target.seconds), landed=\(av.currentTime().seconds)")
  }

  @MainActor func testMutedPlaybackCrossesBoundaryAndEndsByNotification() async {
    let resources = SessionResources(
      audioRoot: root, rehearsal: Rehearsal(spanLimit: 1, muted: true)
    )
    let player = SessionPlayer(resources: resources, journal: .off)
    let ended = expectation(description: "Player published terminal status")
    let notification = expectation(
      forNotification: .AVPlayerItemDidPlayToEndTime, object: nil
    )
    var snapshots: [SessionSnapshot] = []
    let token = player.addObserver { snapshot in
      snapshots.append(snapshot)
      if snapshot.status == .complete || snapshot.status == .error { ended.fulfill() }
    }
    defer {
      token.cancel()
      player.stop()
    }
    await player.start([recording(), silence(60)])
    XCTAssertEqual(player.snapshot.status, .active, player.snapshot.errorMessage ?? "")
    XCTAssertEqual(player.snapshot.progress.duration, 1)
    await fulfillment(of: [notification, ended], timeout: 8)
    XCTAssertEqual(player.snapshot.status, .complete, player.snapshot.errorMessage ?? "")
    XCTAssertTrue(snapshots.contains { $0.stepIndex == 1 && $0.timeRemaining == 1 })
    let progress = snapshots.filter { $0.progress.current > 0 }
    XCTAssertGreaterThanOrEqual(progress.count, 2)
    print("Muted playback ticks=\(snapshots.count), recording=\(progress.map(\.progress.current))")
  }
}
