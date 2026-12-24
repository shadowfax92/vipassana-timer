import XCTest

#if DEBUG && targetEnvironment(simulator)
/// Full-screen captures include the system status bar and the number keyboard.
/// Always start the real player in muted rehearsal, including after relaunch.
@MainActor
final class PresentationTests: XCTestCase {
    private let app = XCUIApplication()
    private var page: XCUIElement { app.webViews.firstMatch }

    private func control(_ prefix: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = "simulator-" + name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func launch() {
        continueAfterFailure = false
        app.launchEnvironment["DV_REHEARSAL_SECONDS"] = "30"
        app.launchEnvironment["DV_RESET_PREFERENCES"] = "1"
        app.launch()
        XCTAssertTrue(page.staticTexts["Meditation duration"].waitForExistence(timeout: 15))
    }

    func testGesturesDoNotZoomOrShowSelection() {
        launch()
        let title = page.staticTexts["Daily Vipassana"]
        let original = title.frame
        title.doubleTap()
        XCTAssertEqual(title.frame.width, original.width, accuracy: 1)
        page.pinch(withScale: 2, velocity: 2)
        XCTAssertEqual(title.frame.width, original.width, accuracy: 1)
        title.press(forDuration: 1)
        XCTAssertFalse(app.menuItems["Copy"].exists)
        XCTAssertEqual(title.frame.minY, original.minY, accuracy: 1)
    }

    func testLightPresentation() { exercise(theme: "light") }
    func testDarkPresentation() { exercise(theme: "dark") }

    private func checkFocusSheet(theme: String) {
        // The bell and theme control share the masthead. Verify symmetry
        // after restoration and exercise the tall sheet without opting in.
        let bell = control("Do Not Disturb during sessions")
        let toggle = control("Switch to")
        XCTAssertTrue(bell.isHittable)
        XCTAssertEqual(bell.frame.minY, toggle.frame.minY, accuracy: 1)
        XCTAssertEqual(bell.frame.minX, app.frame.maxX - toggle.frame.maxX, accuracy: 1)
        XCTAssertGreaterThanOrEqual(bell.frame.width, 44)
        XCTAssertGreaterThanOrEqual(bell.frame.height, 44)
        bell.tap()
        let close = page.buttons["Close Do Not Disturb"]
        XCTAssertTrue(close.waitForExistence(timeout: 5))
        let done = page.buttons["Done"]
        let top = close.frame.minY
        let bottom = done.frame.maxY
        XCTAssertTrue(done.isHittable)
        XCTAssertLessThanOrEqual(bottom, app.frame.maxY - 24)
        capture(theme + "-focus")
        page.swipeUp()
        XCTAssertEqual(close.frame.minY, top, accuracy: 1)
        XCTAssertEqual(done.frame.maxY, bottom, accuracy: 1)
        XCTAssertTrue(page.buttons["Test: off"].isHittable)
        XCTAssertTrue(done.isHittable)
        capture(theme + "-focus-actions")
        done.tap()
    }

    private func exercise(theme: String) {
        launch()
        let toggle = control("Switch to")
        // Exercise the change in both directions, then capture the same
        // theme after a cold launch with the saved rehearsal preferences.
        if !toggle.label.contains(theme) { toggle.tap() }
        toggle.tap()
        let savedLabel = theme == "dark" ? "Switch to light theme" : "Switch to dark theme"
        XCTAssertTrue(page.buttons[savedLabel].waitForExistence(timeout: 5))
        capture(theme + "-toggle")
        app.terminate()
        app.launchEnvironment.removeValue(forKey: "DV_RESET_PREFERENCES")
        app.launch()
        XCTAssertTrue(page.buttons[savedLabel].waitForExistence(timeout: 15))
        capture(theme + "-setup")
        checkFocusSheet(theme: theme)

        control("Audio & gongs Customize").tap()
        let done = page.buttons["Done"]
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        XCTAssertTrue(done.isHittable)
        capture(theme + "-sheet")
        done.tap()

        // Both the tab and the duration preset expose "Custom" as a switch.
        let custom = page.switches.matching(identifier: "Custom").element(boundBy: 1)
        let before = custom.frame
        custom.tap()
        let field = page.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        if !app.keyboards.firstMatch.exists { field.tap() }
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        capture(theme + "-minutes")
        XCTAssertTrue(field.isHittable)
        XCTAssertTrue(done.isHittable)
        XCTAssertLessThanOrEqual(done.frame.maxY, keyboard.frame.minY)
        done.tap()
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        XCTAssertEqual(custom.frame.minY, before.minY, accuracy: 1)

        let start = control("Start session")
        if start.frame.maxY > app.frame.maxY { page.swipeUp() }
        XCTAssertLessThanOrEqual(start.frame.maxY, app.frame.maxY - 20)
        capture(theme + "-start")
        start.tap()
        XCTAssertTrue(page.staticTexts["Before you start"].waitForExistence(timeout: 5))
        page.buttons["Start session"].tap()
        let end = page.buttons["End session"]
        XCTAssertTrue(end.waitForExistence(timeout: 10))
        capture(theme + "-active")
        end.tap()

        page.switches["Guided"].tap()
        let menu = NSPredicate(format: "label == 'Guided session' AND value BEGINSWITH 'Vipassana'")
        page.otherElements.matching(menu).firstMatch.tap()
        app.buttons["Build your own"].tap()
        // On the SE the sticky footer initially covers the editor trigger.
        // WebKit reports it as hittable even when the footer intercepts taps.
        page.swipeUp()
        control("Your session Customize").tap()
        for _ in 0..<6 { page.buttons["Anapana instructions"].tap() }
        done.tap()
        page.swipeDown()
        let pinned = start.frame
        let heading = page.staticTexts["Guided session"]
        let beforeScroll = heading.frame.minY
        XCTAssertTrue(start.isHittable)
        page.swipeUp()
        XCTAssertLessThan(heading.frame.minY, beforeScroll)
        XCTAssertEqual(start.frame.minY, pinned.minY, accuracy: 1)
        XCTAssertLessThanOrEqual(start.frame.maxY, app.frame.maxY - 20)
        capture(theme + "-built")
    }
}
#endif
