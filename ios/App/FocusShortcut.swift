import UIKit

/// The only boundary that can leave the app. Rehearsals get no opener unless
/// a test supplies a fake. Opening a URL says nothing about the Shortcut result.
@MainActor
protocol ShortcutsOpening {
    var available: Bool { get }
    func open(_ url: URL, completion: @escaping @MainActor (Bool) -> Void)
}

struct SystemShortcuts: ShortcutsOpening {
    var available: Bool { UIApplication.shared.canOpenURL(FocusShortcut.appURL) }

    func open(_ url: URL, completion: @escaping @MainActor (Bool) -> Void) {
        UIApplication.shared.open(url, options: [:], completionHandler: completion)
    }
}

/// Apple appends result or errorMessage to the return URL. Put the one-use
/// identifier in the path so the callback has no query of its own to merge.
struct FocusShortcut {
    static let name = "Daily Vipassana Focus"
    static let appURL = URL(string: "shortcuts://")!
    let id = UUID()

    func url(input: String) -> URL {
        var parts = URLComponents(string: "shortcuts://x-callback-url/run-shortcut")!
        parts.queryItems = [
            URLQueryItem(name: "name", value: Self.name),
            URLQueryItem(name: "input", value: "text"),
            URLQueryItem(name: "text", value: input)
        ] + ["success", "cancel", "error"].map {
            URLQueryItem(name: "x-" + $0, value: "dailyvipassana://focus/\(id)/\($0)")
        }
        return parts.url!
    }

    enum Response: Equatable {
        case on, kept, off, cancelled, error(String?), unexpected, mismatch
    }

    /// Other apps can send this scheme. A mismatched URL must not consume
    /// the real response, and ambiguous output must never confer ownership.
    func response(to url: URL) -> Response? {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "dailyvipassana", parts.host == "focus" else { return nil }
        guard parts.user == nil, parts.password == nil, parts.port == nil, parts.fragment == nil
        else { return .mismatch }
        let items = parts.queryItems ?? []
        switch parts.percentEncodedPath {
        case "/\(id)/cancel": return .cancelled
        case "/\(id)/error":
            let message = items.first { $0.name == "errorMessage" }?.value
            return .error(message.map { String($0.prefix(240)) })
        case "/\(id)/success":
            let results = items.filter { $0.name == "result" }
            guard results.count == 1 else { return .unexpected }
            switch results[0].value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            case "on": return .on
            case "kept": return .kept
            case "off": return .off
            default: return .unexpected
            }
        default: return .mismatch
        }
    }
}
