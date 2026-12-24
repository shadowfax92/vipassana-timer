import Foundation
import SessionKit

/// Decode only the planner fields the player consumes. The original object stays
/// with the sitting so a new page gets its outline and even future step fields.
struct BridgePlan {
    let original: [String: Any]
    let steps: [SessionStep]
    let totalSeconds: Double

    init(_ original: [String: Any]) throws {
        let data = try JSONSerialization.data(withJSONObject: original)
        let plan = try JSONDecoder().decode(Plan.self, from: data)
        // The page looks up each outline ID when it remounts. Reject broken
        // references before replacing the current sitting or saving a bad boot.
        let ids = Set(plan.steps.map(\.id))
        guard plan.outline?.allSatisfy(ids.contains) != false else { throw BridgeError.malformed }
        self.original = original
        totalSeconds = plan.totalSeconds
        // Never drop an unplayable step and play the rest. SessionKit rejects
        // an empty timeline before audio activation and publishes its usual error.
        self.steps = (try? plan.steps.map { try $0.sessionStep() }) ?? []
    }

    private struct Plan: Decodable {
        enum Mode: String, Decodable { case custom, guided }
        let mode: Mode
        let totalSeconds: Double
        let steps: [Step]
        let outline: [String]?
    }

    private struct Step: Decodable {
        let id: String
        let label: String
        let type: String
        let durationSeconds: Double
        let audioSrc: String?
        let fadeInSeconds: Double?

        func sessionStep() throws -> SessionStep {
            let kind: SessionStep.Kind
            switch type {
            case "timer":
                kind = .silence(seconds: durationSeconds)
            case "audio":
                let prefix = "/audio/"
                guard let audioSrc, audioSrc.hasPrefix(prefix) else { throw BridgeError.unplayable }
                let path = String(audioSrc.dropFirst(prefix.count))
                guard !path.contains("\0"),
                      path.split(separator: "/", omittingEmptySubsequences: false)
                        .allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." })
                else { throw BridgeError.unplayable }
                kind = .recording(path: path, fadeInSeconds: fadeInSeconds ?? 0)
            default:
                throw BridgeError.unplayable
            }
            return SessionStep(id: id, label: label, kind: kind)
        }
    }
}

enum BridgeError: Error {
    case malformed, unplayable
}

/// WebKit supplies Foundation JSON objects. Validate the entire command before
/// touching the player, Shortcuts or defaults.
enum BridgeRequest {
    enum Theme: String { case light, dark }
    enum FocusAction: String { case on, off }

    case start(BridgePlan), skip, stop, recover
    case save(String), appearance(Theme)
    case setFocusEnabled(Bool), testFocus(FocusAction), openShortcuts

    init(_ body: Any) throws {
        guard let message = body as? [String: Any], JSONSerialization.isValidJSONObject(message),
              let type = message["type"] as? String else { throw BridgeError.malformed }
        switch type {
        case "session.start":
            guard let plan = message["plan"] as? [String: Any] else { throw BridgeError.malformed }
            self = .start(try BridgePlan(plan))
        case "session.skip": self = .skip
        case "session.stop": self = .stop
        case "session.recover": self = .recover
        case "preferences.save":
            guard let value = message["value"] as? String else { throw BridgeError.malformed }
            self = .save(value)
        case "appearance.set":
            guard let name = message["theme"] as? String, let theme = Theme(rawValue: name)
            else { throw BridgeError.malformed }
            self = .appearance(theme)
        case "focus.setEnabled":
            // NSNumber(1) also casts to Bool, but the wire contract requires a boolean.
            guard let value = message["enabled"] as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID()
            else { throw BridgeError.malformed }
            self = .setFocusEnabled(value.boolValue)
        case "focus.test":
            guard let name = message["action"] as? String, let action = FocusAction(rawValue: name)
            else { throw BridgeError.malformed }
            self = .testFocus(action)
        case "focus.openShortcuts": self = .openShortcuts
        default: throw BridgeError.malformed
        }
    }
}

/// Public state is identical at boot and on changes. Callback identifiers and
/// the authority to turn off Do Not Disturb stay in the app shell.
struct BridgeFocus: Codable {
    var enabled = false
    var shortcutName: String { FocusShortcut.name }
    var lastOutcome: String?
    var lastError: String?
    var checkedAt: String?

    var json: [String: Any] {
        ["enabled": enabled, "shortcutName": shortcutName,
         "lastOutcome": lastOutcome as Any? ?? NSNull(), "lastError": lastError as Any? ?? NSNull(),
         "checkedAt": checkedAt as Any? ?? NSNull()]
    }
}

/// The same JSON snapshot (including explicit nulls) travels in events and boot.
enum BridgeContract {
    static func boot(preferences: String?, plan: BridgePlan?, snapshot: SessionSnapshot,
                     focus: BridgeFocus) throws -> [String: Any] {
        var session: Any = NSNull()
        if let plan {
            session = ["plan": plan.original, "snapshot": try encoded(snapshot)]
        }
        return ["contract": 1, "platform": "ios", "preferences": preferences as Any? ?? NSNull(),
                "session": session, "focus": focus.json]
    }

    static func sessionState(_ snapshot: SessionSnapshot) throws -> [String: Any] {
        ["type": "session.state", "snapshot": try encoded(snapshot)]
    }

    static func focusState(_ focus: BridgeFocus) -> [String: Any] {
        ["type": "focus.state", "focus": focus.json]
    }

    private static func encoded(_ snapshot: SessionSnapshot) throws -> Any {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(snapshot))
    }
}
