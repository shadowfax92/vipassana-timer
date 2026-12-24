import UIKit
import WebKit

/// Owns the app's only web view. Only a bundled page may become its document.
final class WebViewHost: UIViewController, WKNavigationDelegate {
    override func loadView() {
        let webView = WKWebView(frame: .zero, configuration: makeConfiguration())
        webView.navigationDelegate = self
        WebPresentation.apply(theme: .unspecified, to: webView)
        view = webView
        webView.load(URLRequest(url: BundledWeb.startURL))
    }

    private func makeConfiguration() -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(BundledWeb(), forURLScheme: BundledWeb.scheme)
        // Install the bridge message handler and document-start script together
        // here, before WebKit copies the configuration and loads the first page.
        return configuration
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async
        -> WKNavigationActionPolicy {
        BundledWeb.allowsNavigation(to: navigationAction.request.url) ? .allow : .cancel
    }
}
