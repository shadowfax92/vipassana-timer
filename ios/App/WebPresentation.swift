import WebKit

/// Keeps page appearance and scrolling independent of navigation and the bridge.
@MainActor
enum WebPresentation {
    static func apply(theme: UIUserInterfaceStyle, to webView: WKWebView) {
        webView.overrideUserInterfaceStyle = theme
        webView.isOpaque = false
        webView.backgroundColor = UIColor(named: "LaunchBackground")
        webView.underPageBackgroundColor = webView.backgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
    }
}
