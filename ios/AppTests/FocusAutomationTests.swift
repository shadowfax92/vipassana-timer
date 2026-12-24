import SessionKit
import XCTest
@testable import DailyVipassana

/// Capture exactly what would leave the app. Tests can return via a callback
/// before or after UIKit reports whether it managed to open the URL.
@MainActor
final class FakeShortcuts: ShortcutsOpening {
    var available = true
    var opens: Bool? = true
    private(set) var urls: [URL] = []
    private(set) var completions: [@MainActor (Bool) -> Void] = []

    func open(_ url: URL, completion: @escaping @MainActor (Bool) -> Void) {
        urls.append(url)
        completions.append(completion)
        if let opens { completion(opens) }
    }

    func parameter(_ name: String) throws -> String {
        let url = try XCTUnwrap(urls.last)
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        return try XCTUnwrap(query?.first { $0.name == name }?.value)
    }

    func callback(_ query: String, via branch: String = "success") throws -> URL {
        let base = try parameter("x-" + branch)
        return try XCTUnwrap(URL(string: base + query))
    }

    func result(_ value: String) throws -> URL { try callback("?result=" + value) }
}

@MainActor
final class FocusAutomationTests: XCTestCase {
    private let shortcuts = FakeShortcuts()
    private var now = Date(timeIntervalSince1970: 1_800_000_000)
    private let domain = "FocusTests-" + UUID().uuidString

    private func makeFocus(active: Bool = true, rehearse: Bool = false) throws -> FocusAutomation {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        addTeardownBlock { [domain] in defaults.removePersistentDomain(forName: domain) }
        let focus = FocusAutomation(defaults: defaults, rehearsal: rehearse, opener: rehearse ? nil : shortcuts,
                                    now: { [unowned self] in self.now })
        if active { focus.setActive(true) }
        return focus
    }

    private func start(_ focus: FocusAutomation) {
        focus.setEnabled(true)
        focus.willStart()
        focus.sessionChanged(.active, remaining: 60.01)
    }

    func testURLAndOnlyUnambiguousResponses() async throws {
        let request = FocusShortcut()
        let url = request.url(input: "1 & 2")
        XCTAssertTrue(url.absoluteString.hasPrefix("shortcuts://x-callback-url/run-shortcut?name=Daily%20Vipassana%20Focus&input=text&text=1%20%26%202&"))
        shortcuts.open(url) { _ in }
        for branch in ["success", "cancel", "error"] {
            XCTAssertEqual(try shortcuts.parameter("x-" + branch), "dailyvipassana://focus/\(request.id)/\(branch)")
        }
        XCTAssertEqual(request.response(to: try shortcuts.result("On")), .on)
        XCTAssertEqual(request.response(to: try shortcuts.result("KEpT")), .kept)
        XCTAssertEqual(request.response(to: try shortcuts.result("oFF")), .off)
        for query in ["", "?result=other", "?result=on&result=off"] {
            XCTAssertEqual(request.response(to: try shortcuts.callback(query)), .unexpected)
        }
        XCTAssertEqual(request.response(to: try shortcuts.callback("", via: "cancel")), .cancelled)
        XCTAssertEqual(request.response(to: try shortcuts.callback("?errorMessage=No%20shortcut", via: "error")),
                       .error("No shortcut"))
        XCTAssertEqual(FocusShortcut().response(to: try shortcuts.result("on")), .mismatch)
        XCTAssertNil(request.response(to: FocusShortcut.appURL))
    }

    func testRequiresConsentAndPlaybackAndOpensOnceForTheWholeSitting() async throws {
        let focus = try makeFocus()
        XCTAssertFalse(focus.state.enabled)
        focus.willStart()
        focus.sessionChanged(.active, remaining: 30)
        focus.setEnabled(true)
        focus.sessionChanged(.active, remaining: 22)
        focus.sessionChanged(.complete, remaining: 0)
        focus.willStart()
        focus.sessionChanged(.error, remaining: 0)
        focus.willStart()
        XCTAssertTrue(shortcuts.urls.isEmpty)
        focus.sessionChanged(.active, remaining: 60)
        XCTAssertEqual(try shortcuts.parameter("text"), "2")
        focus.sessionChanged(.active, remaining: 44)
        focus.test(.on)
        focus.test(.off)
        focus.openShortcuts()
        XCTAssertEqual(shortcuts.urls.count, 1)
        focus.receive(try shortcuts.result("kept"))
        focus.sessionChanged(.active, remaining: 12)
        focus.sessionChanged(.idle, remaining: 0)
        focus.test(.off)
        XCTAssertEqual(shortcuts.urls.count, 1)
    }

    func testOnlyConfirmedSessionOnGrantsOneOffForAllTerminalStatuses() async throws {
        for terminal in [SessionSnapshot.Status.complete, .idle, .error] {
            let focus = try makeFocus()
            start(focus)
            XCTAssertEqual(try shortcuts.parameter("text"), "3")
            focus.receive(try shortcuts.result("ON"))
            let count = shortcuts.urls.count
            focus.sessionChanged(terminal, remaining: 0)
            XCTAssertEqual(try shortcuts.parameter("text"), "off")
            focus.receive(try shortcuts.result("OFF"))
            XCTAssertEqual(focus.state.lastOutcome, "off")
            focus.sessionChanged(.idle, remaining: 0)
            focus.setActive(false)
            focus.setActive(true)
            XCTAssertEqual(shortcuts.urls.count, count + 1)
        }
    }

    func testDeferredUntilActiveAndNoRetryAfterUncertainOff() async throws {
        let focus = try makeFocus()
        start(focus)
        focus.setActive(false)
        focus.receive(try shortcuts.result("on"))
        focus.sessionChanged(.complete, remaining: 0)
        XCTAssertEqual(shortcuts.urls.count, 1)
        focus.setActive(true)
        XCTAssertEqual(try shortcuts.parameter("text"), "off")
        focus.receive(try shortcuts.callback("", via: "cancel"))
        XCTAssertEqual(focus.state.lastOutcome, "cancelled")
        _ = try makeFocus()
        XCTAssertEqual(shortcuts.urls.count, 2)
    }

    func testOnlyConfirmedUnexpiredOwnershipSurvivesRestart() async throws {
        let first = try makeFocus()
        start(first)
        first.receive(try shortcuts.result("on"))
        let restarted = try makeFocus(active: false)
        XCTAssertTrue(restarted.state.enabled)
        XCTAssertEqual(restarted.state.lastOutcome, "on")
        XCTAssertEqual(shortcuts.urls.count, 1)
        now.addTimeInterval(179)
        restarted.setActive(true)
        XCTAssertEqual(try shortcuts.parameter("text"), "off")
        // The app died during cleanup. A new process cannot spend the grant again.
        let next = try makeFocus()
        XCTAssertEqual(next.state.lastOutcome, "noAnswer")
        next.receive(try shortcuts.result("on"))
        XCTAssertEqual(shortcuts.urls.count, 2)
    }

    func testExpiredAndBackwardsClockNeverAllowOffEvenOnRelaunch() async throws {
        for delta in [180.0, 3_600, -1] {
            let focus = try makeFocus()
            start(focus)
            focus.receive(try shortcuts.result("on"))
            let count = shortcuts.urls.count
            now.addTimeInterval(delta)
            let next = try makeFocus()
            XCTAssertEqual(next.state.lastOutcome, "expired")
            next.test(.off)
            XCTAssertEqual(shortcuts.urls.count, count)
        }
    }

    func testReplacementRevocationAndLateCallbacksCannotTransferOwnership() async throws {
        let focus = try makeFocus()
        start(focus)
        let stale = try shortcuts.result("on")
        focus.sessionChanged(.idle, remaining: 0)
        focus.receive(stale)
        start(focus)
        focus.receive(stale)
        XCTAssertEqual(focus.state.lastOutcome, "mismatch")
        focus.receive(try shortcuts.result("kept"))
        focus.receive(try shortcuts.result("on"))
        XCTAssertEqual(focus.state.lastOutcome, "kept")
        focus.sessionChanged(.idle, remaining: 0)
        start(focus)
        focus.setEnabled(false)
        focus.setEnabled(true)
        focus.receive(try shortcuts.result("on"))
        focus.sessionChanged(.error, remaining: 0)
        start(focus)
        now.addTimeInterval(60)
        focus.receive(try shortcuts.result("on"))
        focus.sessionChanged(.complete, remaining: 0)
        XCTAssertEqual(shortcuts.urls.count, 4)
    }

    func testLockDuringPreparationDoesNotOpenAShortcutMidSession() async throws {
        let focus = try makeFocus(active: false)
        start(focus)
        XCTAssertEqual(focus.state.lastOutcome, "inactive")
        focus.setActive(true)
        focus.sessionChanged(.active, remaining: 20)
        focus.sessionChanged(.complete, remaining: 0)
        XCTAssertTrue(shortcuts.urls.isEmpty)
    }

    func testExpiredDeferredCleanupAndDisabledAutomationDoNotSwitchOff() async throws {
        let focus = try makeFocus()
        start(focus)
        focus.receive(try shortcuts.result("on"))
        focus.setActive(false)
        focus.sessionChanged(.complete, remaining: 0)
        now.addTimeInterval(180)
        focus.setActive(true)
        XCTAssertEqual(focus.state.lastOutcome, "expired")
        start(focus)
        focus.receive(try shortcuts.result("on"))
        focus.setEnabled(false)
        focus.setEnabled(true)
        focus.sessionChanged(.idle, remaining: 0)
        XCTAssertEqual(shortcuts.urls.count, 2)
    }

    func testOldSuccessCannotReplaceOrConsumeCurrentResponse() async throws {
        let focus = try makeFocus()
        start(focus)
        let old = try shortcuts.result("on")
        focus.receive(try shortcuts.result("kept"))
        focus.sessionChanged(.idle, remaining: 0)
        start(focus)
        let current = try shortcuts.result("on")
        XCTAssertNotEqual(old, current)
        focus.receive(old)
        XCTAssertEqual(focus.state.lastOutcome, "mismatch")
        focus.receive(current)
        XCTAssertEqual(focus.state.lastOutcome, "on")
        focus.sessionChanged(.idle, remaining: 0)
        XCTAssertEqual(try shortcuts.parameter("text"), "off")
        focus.receive(old)
        focus.receive(try shortcuts.result("off"))
        XCTAssertEqual(focus.state.lastOutcome, "off")
        XCTAssertEqual(shortcuts.urls.count, 3)
    }

    func testPendingOnIsNotRestoredOnRelaunch() async throws {
        let focus = try makeFocus()
        start(focus)
        let next = try makeFocus(active: false)
        next.receive(try shortcuts.result("on"))
        next.setActive(true)
        XCTAssertEqual(next.state.lastOutcome, "noAnswer")
        XCTAssertEqual(shortcuts.urls.count, 1)
    }

    func testNewSessionSupersedesDeferredCleanupEvenIfPreparationFails() async throws {
        let focus = try makeFocus()
        start(focus)
        focus.receive(try shortcuts.result("on"))
        focus.setActive(false)
        focus.sessionChanged(.complete, remaining: 0)
        focus.willStart()
        focus.setActive(true)
        focus.sessionChanged(.error, remaining: 0)
        XCTAssertEqual(shortcuts.urls.count, 1)
    }

    func testTestOffRequiresAMatchingOneMinuteTestAndNeverRunsAutomatically() async throws {
        let focus = try makeFocus()
        focus.test(.off)
        XCTAssertTrue(shortcuts.urls.isEmpty)
        focus.test(.on)
        XCTAssertEqual(try shortcuts.parameter("text"), "1")
        focus.receive(try shortcuts.result("kept"))
        focus.test(.off)
        XCTAssertEqual(shortcuts.urls.count, 1)
        focus.test(.on)
        focus.receive(try shortcuts.result("on"))
        focus.setActive(false)
        focus.setActive(true)
        XCTAssertEqual(shortcuts.urls.count, 2)
        now.addTimeInterval(60)
        focus.test(.off)
        XCTAssertEqual(focus.state.lastOutcome, "expired")
        XCTAssertEqual(shortcuts.urls.count, 2)
        focus.test(.on)
        focus.receive(try shortcuts.result("on"))
        focus.test(.off)
        XCTAssertEqual(try shortcuts.parameter("text"), "off")
        focus.receive(try shortcuts.result("on"))
        XCTAssertEqual(focus.state.lastOutcome, "unexpected")
        focus.test(.off)
        XCTAssertEqual(shortcuts.urls.count, 4)
        XCTAssertFalse(focus.state.enabled)
    }

    func testRehearsalMissingShortcutsAndFailedOpens() async throws {
        let rehearsal = try makeFocus(rehearse: true)
        start(rehearsal)
        rehearsal.openShortcuts()
        XCTAssertFalse(rehearsal.state.enabled)
        XCTAssertEqual(rehearsal.state.lastOutcome, "rehearsal")
        shortcuts.available = false
        let focus = try makeFocus()
        start(focus)
        XCTAssertFalse(focus.state.enabled)
        XCTAssertEqual(focus.state.lastOutcome, "unavailable")
        XCTAssertTrue(shortcuts.urls.isEmpty)
        shortcuts.available = true
        shortcuts.opens = false
        start(focus)
        focus.receive(try shortcuts.result("on"))
        XCTAssertFalse(focus.state.enabled)
        XCTAssertEqual(focus.state.lastOutcome, "unavailable")
        focus.sessionChanged(.idle, remaining: 0)
        XCTAssertEqual(shortcuts.urls.count, 1)
    }

    func testLateOpenCompletionAndReturnBeforeURL() async throws {
        let focus = try makeFocus()
        shortcuts.opens = nil
        start(focus)
        focus.setActive(false)
        focus.setActive(true)
        focus.receive(try shortcuts.result("on"))
        focus.sessionChanged(.idle, remaining: 0)
        shortcuts.completions[0](false)
        focus.receive(try shortcuts.result("off"))
        XCTAssertTrue(focus.state.enabled)
        XCTAssertEqual(focus.state.lastOutcome, "off")
    }
}
