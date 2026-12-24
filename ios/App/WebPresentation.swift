import WebKit

/// Presents the bundled page from the first frame through live theme changes.
/// The page owns the opaque preferences record. Only appearance.set can update
/// the small launch cache, scoped to the same store as the current rehearsal or app.
@MainActor
struct WebPresentation {
    let preferences: PreferencesStore

    private var appearance: PreferencesStore {
        PreferencesStore(defaults: preferences.defaults, key: preferences.key + ".appearance")
    }

    var launchStyle: UIUserInterfaceStyle {
        // Resetting rehearsal clears the page record. An old appearance must
        // not override the system default for that fresh page's matchMedia.
        guard preferences.value != nil, let saved = appearance.value,
            let theme = BridgeRequest.Theme(rawValue: saved)
        else { return .unspecified }
        return theme.interfaceStyle
    }

    static func statusBar(for style: UIUserInterfaceStyle) -> UIStatusBarStyle {
        switch style {
        case .dark: return .lightContent
        case .light: return .darkContent
        default: return .default
        }
    }

    func configure(_ webView: WKWebView) {
        webView.isOpaque = false
        webView.allowsLinkPreview = false
        webView.allowsBackForwardNavigationGestures = false
        let scroll = webView.scrollView
        // CSS owns all safe-area spacing. Insetting the entire page leaves
        // undimmed strips beyond a modal backdrop and moves the sticky footer.
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.bounces = false
        scroll.bouncesZoom = false
        scroll.pinchGestureRecognizer?.isEnabled = false

        // Set the trait before navigation. The native HTML reads it via
        // prefers-color-scheme before the shared stylesheet first paints.
        paint(launchStyle, on: webView)
    }

    func apply(theme: BridgeRequest.Theme, to webView: WKWebView) {
        appearance.value = theme.rawValue
        paint(theme.interfaceStyle, on: webView)
    }

    private func paint(_ style: UIUserInterfaceStyle, on webView: WKWebView) {
        webView.overrideUserInterfaceStyle = style
        // Share the static launch screen's two sRGB colours. Resolve explicitly
        // for WebKit, which can cache the under-page colour across trait changes.
        let color = UIColor(named: "LaunchBackground") ?? .systemBackground
        let traits = UITraitCollection(userInterfaceStyle: style)
        let background = style == .unspecified ? color : color.resolvedColor(with: traits)
        webView.backgroundColor = background
        webView.underPageBackgroundColor = background
    }
}

extension BridgeRequest.Theme {
    fileprivate var interfaceStyle: UIUserInterfaceStyle { self == .dark ? .dark : .light }
}
