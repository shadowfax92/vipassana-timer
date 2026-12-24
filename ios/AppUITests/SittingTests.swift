import XCTest

#if DEBUG && targetEnvironment(simulator)
/// Drive the shipped React UI and the real muted player. Each test starts
/// with clean rehearsal choices, separate from the normal app's defaults.
@MainActor
final class SittingTests: XCTestCase {
    private let app = XCUIApplication()
    private var page: XCUIElement { app.webViews.firstMatch }

    private func launch(seconds: Int = 12, empty: Bool = false) {
        continueAfterFailure = false
        app.launchEnvironment["DV_REHEARSAL_SECONDS"] = String(seconds)
        app.launchEnvironment["DV_EMPTY_AUDIO"] = empty ? "1" : "0"
        app.launchEnvironment["DV_RESET_PREFERENCES"] = "1"
        app.launch()
        expect(page.staticTexts["Meditation duration"])
    }

    private func expect(_ element: XCUIElement, timeout: TimeInterval = 10,
                        file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.exists || element.waitForExistence(timeout: timeout), "Missing \(element)", file: file, line: line)
    }

    private func button(_ prefix: String) -> XCUIElement {
        page.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    private func tap(_ prefix: String) {
        let control = button(prefix)
        expect(control)
        control.tap()
    }

    private func start(hideReminder: Bool = false) {
        tap("Start session")
        expect(page.staticTexts["Before you start"])
        if hideReminder { page.staticTexts["Don’t show this again"].tap() }
        page.buttons["Start session"].tap()
    }

    #if DV_BACKGROUND_HOUR
    /// Leave the app alone from the opening gong through completion. Check
    /// the exported journal separately for timing, gaps and background events.
    func testBackgroundHour() async throws {
        continueAfterFailure = false
        app.launchEnvironment = ["DV_REHEARSAL_SECONDS": "full", "DV_RESET_PREFERENCES": "1"]
        app.launch()
        expect(page.buttons["Start session 60 min"])
        start()
        expect(page.staticTexts["Starting Gong"])
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
        try await Task.sleep(for: .seconds(3610))
        XCTAssertTrue([.runningBackground, .runningBackgroundSuspended].contains(app.state))
        app.activate()
        expect(page.staticTexts["Session complete"])
    }
    #endif

    func testCustomRunsToCompletion() {
        launch(seconds: 3)
        start()
        for label in ["Starting Gong", "Intro Chanting", "Vipassana instructions", "Meditation",
                      "Outro Chanting", "Closing", "Session complete"] {
            expect(page.staticTexts[label], timeout: 7)
        }
        tap("New session")
        expect(page.staticTexts["Meditation duration"])
    }

    func testBuiltSessionMarksEachPartDoneAcrossAnapana() {
        launch(seconds: 4)
        page.switches["Guided"].tap()
        choice("Guided session", value: "Vipassana").tap()
        app.buttons["Build your own"].tap()
        customize("Your session")
        let parts = ["Silent practice", "Anapana instructions", "Body scan · head to feet"]
        for label in parts { tap(label) }
        tap("Done")
        start()

        expect(page.staticTexts["Opening gong"])
        for (index, label) in (parts + ["Closing chant"]).enumerated() {
            // Wait for the heading as well as the outline label. The chant
            // is outside the outline, so it only appears once.
            let copies = page.staticTexts.matching(NSPredicate(format: "label == %@", label))
            expect(copies.element(boundBy: index < parts.count ? 1 : 0))

            // Done rows keep their labels but replace their numbers with
            // checkmarks. The icons are aria-hidden, so retain a visual check.
            for (row, part) in parts.enumerated() {
                if row < index { XCTAssertTrue(page.staticTexts[part].exists, label) }
                XCTAssertEqual(page.staticTexts[String(row + 1)].exists, row >= index, label)
            }
            let outline = XCTAttachment(screenshot: app.screenshot())
            outline.name = "Outline during " + label
            outline.lifetime = .keepAlways
            add(outline)
        }
        expect(page.staticTexts["Session complete"])
    }

    func testSkipBothKindsAndEnd() {
        launch()
        start()
        for label in ["Starting Gong", "Intro Chanting", "Vipassana instructions"] {
            expect(page.staticTexts[label])
            tap("Skip recording")
        }
        expect(page.staticTexts["Meditation"])
        tap("Skip silent practice")
        expect(page.staticTexts["Outro Chanting"])
        tap("End session")
        expect(page.staticTexts["Meditation duration"])
    }

    private var timer: XCUIElement {
        page.staticTexts.matching(NSPredicate(format: "label MATCHES '00:[0-9]{2}'")).firstMatch
    }

    private func expectTimeBelow(_ before: String) {
        expect(page.staticTexts.matching(NSPredicate(format: "label MATCHES '00:[0-9]{2}' AND label < %@", before))
            .firstMatch, timeout: 5)
    }

    func testReloadAndPause() {
        launch(seconds: 25)
        start()
        expect(page.staticTexts["Starting Gong"])
        expectTimeBelow("00:24")
        let before = timer.label
        // XCUIApplication.open launches a new process. Send these as external
        // URLs to the running scene so the sitting itself must survive.
        XCUIDevice.shared.system.open(URL(string: "dailyvipassana://test/reload")!)
        expect(page.staticTexts["Starting Gong"])
        expect(timer)
        XCTAssertLessThanOrEqual(timer.label, before)
        expectTimeBelow(timer.label)
        XCUIDevice.shared.system.open(URL(string: "dailyvipassana://test/pause")!)
        expect(page.staticTexts["Recording paused"])
        let paused = timer.label
        tap("Resume recording")
        expectTimeBelow(paused)
        XCTAssertFalse(page.staticTexts["Recording paused"].exists)
        tap("End session")
        expect(page.staticTexts["Meditation duration"])
    }

    func testMissingRecording() {
        launch(empty: true)
        start()
        expect(page.staticTexts["Session interrupted"])
        tap("Back to setup")
        expect(page.staticTexts["Meditation duration"])
    }

    func testNormalLaunchIgnoresCommands() {
        continueAfterFailure = false
        app.launch()
        // An open dialog is transient. A real reload would dismiss it. Never
        // start a recording in a test without the muted rehearsal setting.
        tap("View session details")
        expect(page.buttons["Done"])
        for command in ["pause", "reload"] {
            XCUIDevice.shared.system.open(URL(string: "dailyvipassana://test/" + command)!)
        }
        tap("Done")
    }

    private func choice(_ label: String, value: String) -> XCUIElement {
        page.otherElements.matching(NSPredicate(format: "label == %@ AND value BEGINSWITH %@", label, value)).firstMatch
    }

    private func customize(_ label: String) {
        let row = page.descendants(matching: .any).matching(
            NSPredicate(format: "label BEGINSWITH %@", label + " Customize")
        ).firstMatch
        expect(row)
        row.tap()
    }

    func testRememberEveryGroup() {
        launch()
        let toggle = button("Switch to")
        let newTheme = toggle.label.contains("dark") ? "light" : "dark"
        toggle.tap()
        page.switches["30 min"].tap()
        choice("Instructions", value: "Vipassana").tap()
        app.buttons["Anapana"].tap()
        page.switches["Guided"].tap()
        choice("Guided session", value: "Vipassana").tap()
        app.buttons["Build your own"].tap()
        choice("Opening gong", value: "Play").tap()
        app.buttons["Skip"].tap()
        customize("Your session")
        tap("Anapana instructions")
        tap("Done")
        start(hideReminder: true)
        expect(page.buttons["End session"])
        app.terminate()

        app.launchEnvironment.removeValue(forKey: "DV_RESET_PREFERENCES")
        app.launch()
        expect(page.staticTexts["Guided session"])
        expect(choice("Guided session", value: "Build your own"))
        expect(choice("Opening gong", value: "Skip"))
        expect(page.staticTexts["Anapana instructions"])
        expect(page.buttons["Switch to " + newTheme + " theme"])
        page.switches["Custom"].firstMatch.tap()
        expect(page.buttons["Start session 30 min"])
        expect(choice("Instructions", value: "Anapana"))
        tap("Start session")
        // Skipping the reminder and opening gong takes us straight to Intro.
        expect(page.staticTexts["Intro Chanting"])
        tap("End session")
    }
}
#endif
