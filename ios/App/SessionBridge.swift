import SessionKit
import WebKit

/// The app owns one player across scene and web process lifetimes. WebKit
/// retains its message handler, so only point weakly back to the current view.
@MainActor
final class SessionBridge: NSObject, WKScriptMessageHandlerWithReply {
    private let player: SessionPlayer
    private let launch: SessionLaunch
    var presentation: WebPresentation { WebPresentation(preferences: launch.preferences) }
    private weak var webView: WKWebView?
    private var observation: ObservationToken?
    private var plan: BridgePlan?

    private typealias Reply = @MainActor (Any?, String?) -> Void
    private var startReply: Reply?
    private var preparation: Task<Void, Never>?
    private var lastSent = 0
    private var loading = false
    private var backgrounded = false

    init(launch: SessionLaunch = SessionLaunch()) {
        player = SessionPlayer(resources: launch.resources)
        self.launch = launch
        super.init()
        // SessionKit owns the sequence, boundary notifications and 4 Hz clock.
        // Retain the token across reloads, even while there is no receiver.
        observation = player.addObserver { [weak self] snapshot in
            self?.changed(snapshot)
        }
    }

    func attach(to view: WKWebView) {
        webView = view
        view.configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: "dailyVipassana"
        )
    }

    /// Called before allowing each main-frame navigation, including a page
    /// reload. This controller owns one boot script. Values are JSON data,
    /// never interpolated as executable source from preferences or the plan.
    func prepareDocument(in view: WKWebView) async throws {
        // A replacement document has no pending Start promise. If termination
        // raced asset loading, wait for the result instead of booting a new
        // plan paired with the previous idle snapshot.
        await preparation?.value
        let snapshot = player.snapshot
        let boot = try BridgeContract.boot(preferences: launch.preferences.value, plan: plan,
                                           snapshot: snapshot, focus: BridgeFocus())
        let data = try JSONSerialization.data(withJSONObject: boot)
        let literal = try JSONEncoder().encode(String(decoding: data, as: UTF8.self))
        let script = "window.__DV_NATIVE__ = JSON.parse(\(String(decoding: literal, as: UTF8.self)));"
        let controller = view.configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart,
                                               forMainFrameOnly: true))
        loading = true
        lastSent = snapshot.seq
    }

    func documentLoaded() {
        loading = false
        // A boundary, pause or even completion can race the module script.
        changed(player.snapshot)
    }

    func setBackgrounded(_ value: Bool) {
        backgrounded = value
        if !value { changed(player.snapshot) }
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        guard message.webView === webView, message.frameInfo.isMainFrame,
              BundledWeb.allowsNavigation(to: message.frameInfo.request.url),
              let request = try? BridgeRequest(message.body) else {
            replyHandler(nil, "Invalid Daily Vipassana request.")
            return
        }

        switch request {
        case .start(let next):
            // A Stop can arrive during asynchronous asset loading or even
            // before this task runs. Never start an already cancelled attempt.
            stop()
            plan = next
            startReply = replyHandler
            preparation = Task { [player] in
                guard !Task.isCancelled else { return }
                await player.start(next.steps)
            }
            return
        case .skip: player.skip()
        case .stop: stop()
        case .recover: player.recover()
        case .save(let value): launch.preferences.value = value
        case .appearance(let theme):
            if let webView {
                presentation.apply(theme: theme, to: webView)
            }
        case .setFocusEnabled, .testFocus, .openShortcuts:
            replyHandler(nil, "Focus automation is unavailable.")
            return
        }
        // WebKit maps nil to undefined. The contract promises an explicit null.
        replyHandler(NSNull(), nil)
    }

    private func stop() {
        preparation?.cancel()
        preparation = nil
        startReply?(nil, "Session start cancelled.")
        startReply = nil
        plan = nil
        player.stop()
    }

    private func changed(_ snapshot: SessionSnapshot) {
        // Don't queue ticks in a suspended page. On return, replay only the
        // latest state. A pending Start still needs its outcome before its reply.
        guard snapshot.seq > lastSent,
              startReply != nil || (!loading && !backgrounded) else { return }
        if startReply != nil && snapshot.status != .active && snapshot.status != .error { return }
        let reply = startReply
        startReply = nil
        preparation = nil
        guard let webView else {
            reply?(nil, "Page disconnected.")
            return
        }
        lastSent = snapshot.seq

        do {
            let event = try BridgeContract.sessionState(snapshot)
            // WebKit orders the calls. Complete Start only once the page has
            // applied active/error, otherwise React can briefly return to setup.
            webView.callAsyncJavaScript("window.__dvNativeReceive(event); return null", arguments: ["event": event],
                                        in: nil, in: .page) { result in
                switch result {
                case .success: reply?(NSNull(), nil)
                case .failure(let error): reply?(nil, error.localizedDescription)
                }
            }
        } catch {
            reply?(nil, error.localizedDescription)
        }
    }

    /// All URLs come from outside the app. Only a process already launched in
    /// rehearsal accepts these exact commands. Nothing here can start audio.
    func open(_ url: URL, reload: () -> Void) {
        switch launch.testCommand(for: url) {
        case .reload: reload()
        case .pause: player.pause()
        case nil: break
        }
    }
}
