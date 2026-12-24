import WebKit
import XCTest
@testable import DailyVipassana

#if DEBUG && targetEnvironment(simulator)
/// Exercise the real promise, page receiver and boot script in the bundled
/// document. No test-only handler or fake player sits on either side.
@MainActor
final class SessionBridgeTests: XCTestCase {
    private func makeHost(shortcuts: ShortcutsOpening? = nil) throws -> WebViewHost {
        let domain = "BridgeTests-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        addTeardownBlock { defaults.removePersistentDomain(forName: domain) }
        let launch = SessionLaunch(environment: ["DV_REHEARSAL_SECONDS": "10"], defaults: defaults)
        XCTAssertEqual(launch.resources.rehearsal?.muted, true)
        let bridge = SessionBridge(launch: launch, shortcuts: shortcuts)
        bridge.setActive(true)
        return WebViewHost(bridge: bridge)
    }

    private func waitForPage(_ view: WKWebView) async throws {
        // The React entry point chooses its engine once at import time. The
        // native marker and receiver prove boot ran before that decision.
        for _ in 0..<100 {
            if !view.isLoading, let ready = try? await view.evaluateJavaScript("""
                !window.oldPage && document.documentElement.dataset.host === 'ios' &&
                typeof window.__dvNativeReceive === 'function' && !!document.querySelector('main')
                """) as? Bool, ready { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        throw URLError(.timedOut)
    }

    private func post(_ request: [String: Any], to view: WKWebView) async throws -> Any? {
        try await view.callAsyncJavaScript("""
            return await window.webkit.messageHandlers.dailyVipassana.postMessage(request)
            """, arguments: ["request": request], in: nil, contentWorld: .page)
    }

    func testRejectionsHaveNoSideEffectsAndPreferencesAreOpaque() async throws {
        let host = try makeHost()
        defer { withExtendedLifetime(host) {} }
        let view = try XCTUnwrap(host.view as? WKWebView)
        try await waitForPage(view)
        let value = "unchanged: \"'\\\n</script>\u{2028}🪷"
        let saved = try await post(["type": "preferences.save", "value": value], to: view)
        XCTAssertTrue(saved is NSNull)
        _ = try await post(["type": "appearance.set", "theme": "dark"], to: view)
        XCTAssertEqual(view.overrideUserInterfaceStyle, .dark)
        _ = try await view.evaluateJavaScript("window.received = []; window.__dvNativeReceive = e => received.push(e); true")
        let invalid: [[String: Any]] = [
            ["type": "unknown"], ["type": "session.start", "plan": ["steps": [false]]],
            ["type": "preferences.save", "value": 123], ["type": "appearance.set", "theme": "auto"],
            ["type": "focus.setEnabled", "enabled": 1], ["type": "focus.test", "action": "toggle"]
        ]
        for body in invalid {
            do {
                _ = try await post(body, to: view)
                XCTFail("Unexpected success for \(body)")
            } catch {
                XCTAssertEqual((error as NSError).domain, WKError.errorDomain)
            }
        }
        XCTAssertEqual(view.overrideUserInterfaceStyle, .dark)
        let count = try await view.evaluateJavaScript("window.oldPage = true; received.length")
        XCTAssertEqual(count as? Int, 0)
        view.reload()
        try await waitForPage(view)
        let boot = try await view.evaluateJavaScript("window.__DV_NATIVE__") as? [String: Any]
        XCTAssertEqual(boot?["preferences"] as? String, value)
        XCTAssertTrue(boot?["session"] is NSNull)
    }

    func testRehearsalReportsDisabledWithoutAnOpener() async throws {
        let host = try makeHost()
        defer { withExtendedLifetime(host) {} }
        let view = try XCTUnwrap(host.view as? WKWebView)
        try await waitForPage(view)
        _ = try await view.evaluateJavaScript("window.received = []; window.__dvNativeReceive = e => received.push(e); true")
        for name in ["focus.openShortcuts", "focus.setEnabled", "focus.test"] {
            let reply = try await post(ContractExamples.read(name), to: view)
            XCTAssertTrue(reply is NSNull)
        }
        let disabled = try await view.evaluateJavaScript("""
            received.length === 3 && received.every(e => e.type === 'focus.state' &&
                !e.focus.enabled && e.focus.lastOutcome === 'rehearsal')
            """)
        XCTAssertEqual(disabled as? Bool, true)
    }

    func testFocusRequestsAndCallbackDuringBackgroundReachNewBoot() async throws {
        let shortcuts = FakeShortcuts()
        let host = try makeHost(shortcuts: shortcuts)
        let view = try XCTUnwrap(host.view as? WKWebView)
        try await waitForPage(view)
        _ = try await view.evaluateJavaScript("window.events = []; window.__dvNativeReceive = e => events.push(e); true")
        for name in ["focus.openShortcuts", "focus.setEnabled", "focus.test"] {
            let reply = try await post(ContractExamples.read(name), to: view)
            XCTAssertTrue(reply is NSNull)
        }
        XCTAssertEqual(shortcuts.urls.first, FocusShortcut.appURL)
        XCTAssertEqual(try shortcuts.parameter("text"), "1")
        host.bridge.setActive(false)
        host.bridge.setBackgrounded(true)
        host.open(try shortcuts.result("oN"))
        host.bridge.setBackgrounded(false)
        host.bridge.setActive(true)
        let events = try await view.evaluateJavaScript("events.map(e => e.focus.lastOutcome || String(e.focus.enabled))")
        XCTAssertEqual(events as? [String], ["true", "waiting", "on"])
        _ = try await view.evaluateJavaScript("window.oldPage = true")
        view.reload()
        try await waitForPage(view)
        let boot = try await view.evaluateJavaScript("window.__DV_NATIVE__.focus") as? [String: Any]
        XCTAssertEqual(boot?["enabled"] as? Bool, true)
        XCTAssertEqual(boot?["lastOutcome"] as? String, "on")
        XCTAssertNotNil(boot?["checkedAt"] as? String)
        _ = try await post(["type": "focus.test", "action": "off"], to: view)
        XCTAssertEqual(try shortcuts.parameter("text"), "off")
        host.open(try shortcuts.result("off"))
    }

    func testHandoffOutcomesNeverInterruptAMutedPlayingSession() async throws {
        let shortcuts = FakeShortcuts()
        let host = try makeHost(shortcuts: shortcuts)
        let view = try XCTUnwrap(host.view as? WKWebView)
        try await waitForPage(view)
        let start = try ContractExamples.read("session.start.custom")
        _ = try await view.evaluateJavaScript("""
            window.events = []
            const receive = window.__dvNativeReceive
            window.__dvNativeReceive = e => { events.push(e); receive(e) }
            true
            """)
        for expected in ["on", "kept", "cancelled", "error", "unexpected", "mismatch", "noAnswer", "unavailable"] {
            shortcuts.opens = expected != "unavailable"
            _ = try await post(ContractExamples.read("focus.setEnabled"), to: view)
            _ = try await view.evaluateJavaScript("events.length = 0")
            let previous = shortcuts.urls.count
            let reply = try await post(start, to: view)
            XCTAssertTrue(reply is NSNull)
            let first = try await view.evaluateJavaScript("events[0].snapshot.status")
            XCTAssertEqual(first as? String, "active")
            // "active" alone only confirms a request to play. The page must
            // see the gong advance before the app hands off to Shortcuts.
            for _ in 0..<60 where shortcuts.urls.count == previous {
                try await Task.sleep(for: .milliseconds(50))
            }
            XCTAssertEqual(shortcuts.urls.count, previous + 1)
            let progressed = try await view.evaluateJavaScript("""
                (() => {
                    const handoff = events.findIndex(e => e.focus?.lastOutcome === 'waiting')
                    return handoff > 0 && events.slice(0, handoff).some(e => e.snapshot?.progress.current > 0)
                })()
                """)
            XCTAssertEqual(progressed as? Bool, true, expected)
            XCTAssertEqual(try shortcuts.parameter("text"), "61")
            let count = shortcuts.urls.count
            switch expected {
            case "cancelled": host.open(try shortcuts.callback("", via: "cancel"))
            case "error": host.open(try shortcuts.callback("?errorMessage=Missing", via: "error"))
            case "unexpected": host.open(try shortcuts.result("off"))
            case "mismatch", "noAnswer":
                if expected == "mismatch" { host.open(URL(string: "dailyvipassana://focus/old/success?result=on")!) }
                host.bridge.setActive(false)
                host.bridge.setActive(true)
                try await Task.sleep(for: .milliseconds(1150))
                host.open(try shortcuts.result("on"))
            case "unavailable": break
            default: host.open(try shortcuts.result(expected))
            }
            // A playing session must keep advancing in its original span
            // without a pause, recovery offer or a second Start.
            try await Task.sleep(for: .milliseconds(500))
            let advancing = try await view.evaluateJavaScript("""
                (() => {
                    const snapshots = events.filter(e => e.snapshot).map(e => e.snapshot)
                    return snapshots.every(s => s.status === 'active' && s.stepId === 'gong' &&
                        !s.progress.recovery) && snapshots.at(-1).progress.current > 0
                })()
                """)
            XCTAssertEqual(advancing as? Bool, true, expected)
            let last = try await view.evaluateJavaScript("events.filter(e => e.focus).at(-1).focus.lastOutcome")
            XCTAssertEqual(last as? String, expected)
            _ = try await post(["type": "session.stop"], to: view)
            XCTAssertEqual(shortcuts.urls.count, count + (expected == "on" ? 1 : 0))
            if expected == "on" {
                XCTAssertEqual(try shortcuts.parameter("text"), "off")
                host.open(try shortcuts.result("off"))
            }
        }
    }

    func testUnknownStepFieldPlaysAndBothReloadPathsRestoreTheOriginalPlan() async throws {
        let host = try makeHost()
        let view = try XCTUnwrap(host.view as? WKWebView)
        try await waitForPage(view)
        let body = try ContractExamples.read("session.start.build-your-own")
        var plan = try XCTUnwrap(body["plan"] as? [String: Any])
        var steps = try XCTUnwrap(plan["steps"] as? [[String: Any]])
        steps[0]["futureField"] = ["notUnderstood": true]
        plan["steps"] = steps
        let outcome = try await startAndObserve(plan, in: view)
        XCTAssertEqual(outcome, "active")
        _ = try await post(["type": "session.skip"], to: view)

        // Use the real delegate entry and the URL entry. A new JS global
        // distinguishes a true restoration from a command that did nothing.
        for system in [true, false] {
            _ = try await view.evaluateJavaScript("window.oldPage = true")
            if system {
                host.webViewWebContentProcessDidTerminate(view)
            } else {
                host.open(URL(string: "dailyvipassana://test/reload")!)
            }
            try await waitForPage(view)
            let session = try await view.evaluateJavaScript("window.__DV_NATIVE__.session") as? [String: Any]
            XCTAssertEqual(session?["plan"] as? NSDictionary, plan as NSDictionary)
            let snapshot = try XCTUnwrap(session?["snapshot"] as? [String: Any])
            XCTAssertEqual(snapshot["stepId"] as? String, "opening_prayer")
            XCTAssertEqual(snapshot["status"] as? String, "active")
        }
        _ = try await post(["type": "session.stop"], to: view)
    }

    private func startAndObserve(_ plan: [String: Any], in view: WKWebView) async throws -> String? {
        // Observe the outcome at the exact Promise continuation, without
        // waiting for a later tick to hide a reply sent too soon.
        try await view.callAsyncJavaScript("""
            window.changes = []
            const receive = window.__dvNativeReceive
            window.__dvNativeReceive = e => { changes.push(e.snapshot); receive(e) }
            const reply = await window.webkit.messageHandlers.dailyVipassana.postMessage({ type: 'session.start', plan })
            return reply === null && changes[0]?.status
            """, arguments: ["plan": plan], in: nil, contentWorld: .page) as? String
    }

    func testBadLastRecordingFailsBeforeReplyWithoutPlayingTheFirst() async throws {
        let host = try makeHost()
        let view = try XCTUnwrap(host.view as? WKWebView)
        try await waitForPage(view)
        let body = try ContractExamples.read("session.start.original-sitting")
        var plan = try XCTUnwrap(body["plan"] as? [String: Any])
        var steps = try XCTUnwrap(plan["steps"] as? [[String: Any]])
        steps[1]["audioSrc"] = "/audio/missing.mp3"
        plan["steps"] = steps
        let outcome = try await startAndObserve(plan, in: view)
        XCTAssertEqual(outcome, "error")
        _ = try await view.evaluateJavaScript("window.oldPage = true")
        host.webViewWebContentProcessDidTerminate(view)
        try await waitForPage(view)
        let status = try await view.evaluateJavaScript("window.__DV_NATIVE__.session.snapshot.status")
        XCTAssertEqual(status as? String, "error")
    }

    func testReloadAtStartAndAfterCompletionAndStop() async throws {
        let host = try makeHost()
        defer { withExtendedLifetime(host) {} }
        let view = try XCTUnwrap(host.view as? WKWebView)
        try await waitForPage(view)
        let request = try ContractExamples.read("session.start.original-sitting")
        // Leave before the promise resolves. The new document has no React
        // state from the previous page and must get the outcome from boot.
        _ = try await view.callAsyncJavaScript("""
            window.oldPage = true
            window.webkit.messageHandlers.dailyVipassana.postMessage(request)
            location.reload()
            """, arguments: ["request": request], in: nil, contentWorld: .page)
        try await waitForPage(view)
        let first = try await view.evaluateJavaScript("window.__DV_NATIVE__.session.snapshot.status")
        XCTAssertEqual(first as? String, "active")

        for _ in 0..<2 { _ = try await post(["type": "session.skip"], to: view) }
        _ = try await view.evaluateJavaScript("window.oldPage = true")
        view.reload()
        try await waitForPage(view)
        let completed = try await view.evaluateJavaScript("window.__DV_NATIVE__.session.snapshot.status")
        XCTAssertEqual(completed as? String, "complete")

        _ = try await post(["type": "session.stop"], to: view)
        _ = try await view.evaluateJavaScript("window.oldPage = true")
        view.reload()
        try await waitForPage(view)
        let idle = try await view.evaluateJavaScript("window.__DV_NATIVE__.session === null")
        XCTAssertEqual(idle as? Bool, true)
    }

    func testLiveSequenceKeepsIncreasingThroughStop() async throws {
        let host = try makeHost()
        let view = try XCTUnwrap(host.view as? WKWebView)
        try await waitForPage(view)
        let body = try ContractExamples.read("session.start.custom")
        let plan = try XCTUnwrap(body["plan"] as? [String: Any])
        let outcome = try await startAndObserve(plan, in: view)
        XCTAssertEqual(outcome, "active")
        try await Task.sleep(for: .seconds(2))
        let count = try await view.evaluateJavaScript("changes.length") as? Int
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(count), 6)

        // The player can change while the page is suspended. A pause has
        // no next periodic tick, so foregrounding must push it immediately.
        host.bridge.setBackgrounded(true)
        host.open(URL(string: "dailyvipassana://test/pause")!)
        host.bridge.setBackgrounded(false)
        _ = try await post(["type": "session.stop"], to: view)
        let changes = try await view.evaluateJavaScript("changes") as? [[String: Any]]
        let updates = try XCTUnwrap(changes)
        let seq = updates.compactMap { $0["seq"] as? Int }
        XCTAssertEqual(seq.count, updates.count)
        XCTAssertTrue(zip(seq, seq.dropFirst()).allSatisfy(<))
        let paused = updates.dropLast().last?["progress"] as? [String: Any]
        XCTAssertEqual(paused?["recovery"] as? String, "resume")
        XCTAssertEqual(updates.last?["status"] as? String, "idle")
        XCTAssertEqual(updates.last?["stepIndex"] as? Int, 0)
        XCTAssertTrue(updates.last?["stepId"] is NSNull)
    }
}
#endif
