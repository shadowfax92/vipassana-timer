import XCTest

final class LaunchTests: XCTestCase {
    @MainActor
    func testOpensDailyVipassanaSetup() {
        let app = XCUIApplication()
        app.launch()
        let page = app.webViews.firstMatch
        let title = page.staticTexts["Daily Vipassana"]
        // The button's accessible label also includes the selected duration.
        let start = page.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Start session")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15))
        XCTAssertTrue(start.waitForExistence(timeout: 5))

        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = "Daily Vipassana setup"
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }
}
