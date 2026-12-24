import UIKit
import WebKit

/// Owns the app's only web view. Only a bundled page may become its document.
final class WebViewHost: UIViewController, WKNavigationDelegate {
    let bridge: SessionBridge

    init(bridge: SessionBridge) {
        self.bridge = bridge
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        // UIKit may ask before loadView. Do not start navigation to answer it.
        let style = viewIfLoaded?.overrideUserInterfaceStyle ?? bridge.presentation.launchStyle
        return WebPresentation.statusBar(for: style)
    }

    override func loadView() {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(BundledWeb(), forURLScheme: BundledWeb.scheme)
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        bridge.attach(to: webView)
        bridge.presentation.configure(webView)
        webView.registerForTraitChanges([UITraitUserInterfaceStyle.self]) {
            [weak self] (_: WKWebView, _: UITraitCollection) in
            self?.setNeedsStatusBarAppearanceUpdate()
        }
        view = webView
        loadPage()
    }

    func open(_ url: URL) {
        bridge.open(url, reload: loadPage)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadPage()
    }

    // Use a fresh request even if the web process died before its first
    // navigation committed. Neither the bridge nor the player is recreated.
    private func loadPage() {
        (view as? WKWebView)?.load(URLRequest(url: BundledWeb.startURL))
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async
        -> WKNavigationActionPolicy {
        guard BundledWeb.allowsNavigation(to: navigationAction.request.url),
              navigationAction.targetFrame?.isMainFrame == true else { return .cancel }
        do {
            try await bridge.prepareDocument(in: webView)
            return .allow
        } catch {
            // A document without boot would select the browser audio engine.
            return .cancel
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        bridge.documentLoaded()
    }
}
