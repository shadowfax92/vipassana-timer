import WebKit
import XCTest
@testable import DailyVipassana

@MainActor
final class WebPresentationTests: XCTestCase {
    private func makePreferences() throws -> PreferencesStore {
        let suite = "WebPresentationTests-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        addTeardownBlock { defaults.removePersistentDomain(forName: suite) }
        return PreferencesStore(defaults: defaults, key: "preferences")
    }

    func testSystemAppearanceBeforePageAndFullScreenScrolling() throws {
        let presentation = WebPresentation(preferences: try makePreferences())
        let webView = WKWebView()
        presentation.configure(webView)
        XCTAssertEqual(webView.overrideUserInterfaceStyle, .unspecified)
        XCTAssertEqual(WebPresentation.statusBar(for: .unspecified), .default)
        XCTAssertFalse(webView.isOpaque)
        XCTAssertFalse(webView.allowsLinkPreview)
        XCTAssertFalse(webView.allowsBackForwardNavigationGestures)
        XCTAssertEqual(webView.scrollView.contentInsetAdjustmentBehavior, .never)
        XCTAssertTrue(webView.scrollView.isScrollEnabled)
        XCTAssertFalse(webView.scrollView.bounces)
        XCTAssertFalse(webView.scrollView.bouncesZoom)
        XCTAssertFalse(webView.scrollView.pinchGestureRecognizer?.isEnabled ?? false)
    }

    func testStatusBarBeforeNavigationAndAfterToggle() throws {
        let defaults = try makePreferences().defaults
        let launch = SessionLaunch(environment: ["DV_REHEARSAL_SECONDS": "10"], defaults: defaults)
        launch.preferences.value = "opaque page data"
        let bridge = SessionBridge(launch: launch)
        bridge.presentation.apply(theme: .dark, to: WKWebView())

        let host = WebViewHost(bridge: bridge)
        XCTAssertEqual(host.preferredStatusBarStyle, .lightContent)
        XCTAssertFalse(host.isViewLoaded)
        let view = try XCTUnwrap(host.view as? WKWebView)
        XCTAssertEqual(host.preferredStatusBarStyle, .lightContent)
        bridge.presentation.apply(theme: .light, to: view)
        XCTAssertEqual(host.preferredStatusBarStyle, .darkContent)
    }

    func testEachAppearanceSurvivesLaunchWithOpaquePagePreferences() throws {
        let preferences = try makePreferences()
        preferences.value = "opaque page data"
        let presentation = WebPresentation(preferences: preferences)
        let webView = WKWebView()
        presentation.configure(webView)
        let themes: [(BridgeRequest.Theme, UIUserInterfaceStyle, UIStatusBarStyle, [Int])] = [
            (.dark, .dark, .lightContent, [27, 30, 32, 255]),
            (.light, .light, .darkContent, [241, 242, 242, 255]),
        ]
        for (theme, style, status, rgba) in themes {
            presentation.apply(theme: theme, to: webView)
            XCTAssertEqual(preferences.value, "opaque page data")

            // No page has loaded in this second view. It must already match
            // the running one, even with the opposite system appearance.
            let next = WKWebView()
            WebPresentation(preferences: preferences).configure(next)
            for view in [webView, next] {
                XCTAssertEqual(view.overrideUserInterfaceStyle, style)
                XCTAssertEqual(WebPresentation.statusBar(for: view.overrideUserInterfaceStyle), status)
                for color in [view.backgroundColor, view.underPageBackgroundColor] {
                    let components = try XCTUnwrap(color?.cgColor.components)
                    XCTAssertEqual(components.map { Int(($0 * 255).rounded()) }, rgba)
                }
            }
        }
        let other = PreferencesStore(defaults: preferences.defaults, key: "rehearsal")
        other.value = "separate page data"
        XCTAssertEqual(WebPresentation(preferences: other).launchStyle, .unspecified)
        preferences.value = nil
        XCTAssertEqual(presentation.launchStyle, .unspecified)
    }
}
