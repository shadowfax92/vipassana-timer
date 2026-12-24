import SessionKit
import XCTest
@testable import DailyVipassana

/// The web planner regenerates these examples. Load the checked-in directory
/// from the test bundle and the actual audio directory from the installed app.
enum ContractExamples {
    static let bundle = Bundle(for: BridgeContractTests.self)

    static func read(_ name: String) throws -> [String: Any] {
        let file = try XCTUnwrap(bundle.url(forResource: name, withExtension: "json", subdirectory: "contract"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
    }
}

@MainActor
final class BridgeContractTests: XCTestCase {
    func testRequestExamples() throws {
        let examples = ["session.skip", "session.stop", "session.recover", "preferences.save",
                        "appearance.set", "focus.setEnabled", "focus.test", "focus.openShortcuts"]
        for name in examples {
            let body = try ContractExamples.read(name)
            switch (name, try BridgeRequest(body)) {
            case ("session.skip", .skip), ("session.stop", .stop), ("session.recover", .recover),
                 ("appearance.set", .appearance(.dark)), ("focus.setEnabled", .setFocusEnabled(true)),
                 ("focus.test", .testFocus(.on)), ("focus.openShortcuts", .openShortcuts):
                break
            case ("preferences.save", .save(let value)):
                XCTAssertEqual(value, body["value"] as? String)
            default: XCTFail("Wrong command for \(name)")
            }
        }
    }

    func testEveryStartMapsAllStepsInOrderToInstalledRecordingsAndExactSilences() throws {
        let root = SessionLaunch(environment: [:]).resources.audioRoot
        let files = ContractExamples.bundle.urls(forResourcesWithExtension: "json", subdirectory: "contract") ?? []
        let plans = Set(files.map { $0.deletingPathExtension().lastPathComponent }.filter { $0.hasPrefix("session.start") })
        XCTAssertTrue(plans.isSuperset(of: ["session.start.custom", "session.start.build-your-own",
                                          "session.start.original-sitting", "session.start.two-slow-body-scans"]))
        for name in plans {
            let message = try ContractExamples.read(name)
            guard case .start(let plan) = try BridgeRequest(message) else { return XCTFail(name) }
            let raw = try XCTUnwrap(message["plan"] as? [String: Any])
            let steps = try XCTUnwrap(raw["steps"] as? [[String: Any]])
            XCTAssertEqual(plan.original as NSDictionary, raw as NSDictionary)
            XCTAssertEqual(plan.steps.count, steps.count, name)
            for (input, output) in zip(steps, plan.steps) {
                XCTAssertEqual(output.id, input["id"] as? String)
                XCTAssertEqual(output.label, input["label"] as? String)
                switch output.kind {
                case .recording(let path, let fade):
                    XCTAssertEqual(input["type"] as? String, "audio")
                    XCTAssertEqual(input["audioSrc"] as? String, "/audio/" + path)
                    XCTAssertEqual(input["fadeInSeconds"] as? Double ?? 0, fade)
                    XCTAssertTrue(FileManager.default.isReadableFile(atPath: root.appendingPathComponent(path).path), path)
                case .silence(let seconds):
                    XCTAssertEqual(input["type"] as? String, "timer")
                    XCTAssertEqual(try XCTUnwrap(input["durationSeconds"] as? Double), seconds, accuracy: 1e-10)
                }
            }
        }
    }

    func testAnapanaMarkerLeavesOneRecordingFollowedByTheFadedChant() async throws {
        let message = try ContractExamples.read("session.start.anapana")
        guard case .start(let plan) = try BridgeRequest(message) else { return XCTFail("Expected start") }
        let steps = try XCTUnwrap(plan.original["steps"] as? [[String: Any]])
        XCTAssertEqual(steps.first?["endsInSilentPractice"] as? Bool, true)
        XCTAssertEqual(plan.steps.map(\.kind), [
            .recording(path: "anapana-instructions-10min.mp3"),
            .recording(path: "outro-fade-in.mp3")
        ])

        // Observe progress on both sides of the shortened handoff. A successful
        // start alone would miss a skipped step or a stall before the chant.
        let resources = SessionResources(audioRoot: SessionLaunch(environment: [:]).resources.audioRoot,
                                         rehearsal: Rehearsal(spanLimit: 2, muted: true))
        let player = SessionPlayer(resources: resources, journal: .off)
        let ended = expectation(description: "Anapana and closing chant finished")
        var played: [String] = []
        let token = player.addObserver { snapshot in
            if let id = snapshot.stepId, snapshot.progress.current > 0, played.last != id {
                played.append(id)
            }
            if snapshot.status == .complete || snapshot.status == .error { ended.fulfill() }
        }
        defer {
            token.cancel()
            player.stop()
        }
        await player.start(plan.steps)
        await fulfillment(of: [ended], timeout: 10)
        XCTAssertEqual(player.snapshot.status, .complete, player.snapshot.errorMessage ?? "")
        XCTAssertEqual(played, ["part_1", "closing"])
    }

    func testBootAndBothEvents() async throws {
        let player = SessionPlayer(resources: SessionResources(
            audioRoot: SessionLaunch(environment: [:]).resources.audioRoot,
            rehearsal: Rehearsal(spanLimit: 489, muted: true)), journal: .off)
        defer { player.stop() }
        let boot = try BridgeContract.boot(preferences: nil, plan: nil, snapshot: player.snapshot,
                                           focus: BridgeFocus())
        XCTAssertEqual(boot as NSDictionary, try ContractExamples.read("boot") as NSDictionary)
        let focus = BridgeContract.focusState(BridgeFocus(enabled: true, lastOutcome: "on",
                                                          checkedAt: "2026-12-24T12:00:00Z"))
        XCTAssertEqual(focus as NSDictionary, try ContractExamples.read("focus.state") as NSDictionary)

        let body = try ContractExamples.read("session.start.build-your-own")
        guard case .start(let plan) = try BridgeRequest(body) else { return XCTFail() }
        await player.start(plan.steps)
        for _ in 0..<3 { player.skip() }
        let snapshot = player.snapshot
        let event = try BridgeContract.sessionState(snapshot)
        // Only the counter depends on how many ticks this real player has emitted.
        var expected = try ContractExamples.read("session.state")
        var fields = try XCTUnwrap(expected["snapshot"] as? [String: Any])
        XCTAssertGreaterThan(snapshot.seq, 0)
        fields["seq"] = snapshot.seq
        expected["snapshot"] = fields
        XCTAssertEqual(event as NSDictionary, expected as NSDictionary)
    }

    func testInvalidStepNeverShortensAPlanToItsPlayablePrefix() throws {
        let body = try ContractExamples.read("session.start.custom")
        var raw = try XCTUnwrap(body["plan"] as? [String: Any])
        var steps = try XCTUnwrap(raw["steps"] as? [[String: Any]])
        for invalid in ["https://example.com/a.mp3", "/audio/../a.mp3", "/audio//a.mp3", "/audio/"] {
            steps[steps.count - 1]["audioSrc"] = invalid
            raw["steps"] = steps
            XCTAssertTrue(try BridgePlan(raw).steps.isEmpty, invalid)
        }
    }

    #if DEBUG && targetEnvironment(simulator)
    func testFullLengthRehearsalMutesWithoutTrimmingAnyStep() throws {
        let launch = SessionLaunch(environment: ["DV_REHEARSAL_SECONDS": "full"])
        let rehearsal = try XCTUnwrap(launch.resources.rehearsal)
        XCTAssertTrue(rehearsal.muted)
        XCTAssertNil(rehearsal.spanLimit)
        XCTAssertEqual(launch.resources.audioRoot.lastPathComponent, "audio")
    }
    #endif

    func testNormalLaunchIgnoresTestSettingsAndURLs() {
        var limits = ["", "0", "-1", "nan", "inf", "31"]
        #if !DEBUG || !targetEnvironment(simulator)
        // Even valid rehearsal requests must be inert outside Debug Simulator.
        limits += ["3", "full"]
        #endif
        for limit in limits {
            let launch = SessionLaunch(environment: ["DV_REHEARSAL_SECONDS": limit, "DV_EMPTY_AUDIO": "1"])
            XCTAssertNil(launch.resources.rehearsal)
            XCTAssertEqual(launch.resources.audioRoot.lastPathComponent, "audio")
            for command in ["reload", "pause", "reload?DV_REHEARSAL_SECONDS=3"] {
                XCTAssertNil(launch.testCommand(for: URL(string: "dailyvipassana://test/" + command)!))
            }
        }
    }
}
