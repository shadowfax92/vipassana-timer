import Foundation
import SessionKit

/// Observes one sitting at a time. It deliberately has no reference to the
/// player, start promise or page, so Shortcuts can never control playback.
@MainActor
final class FocusAutomation {
    /// Only a correlated "on" can grant permission to send "off". Count from
    /// dispatch, before the Shortcut computes its deadline, never from its reply.
    private struct Ownership: Codable {
        let started: Date
        let minutes: Int
        let test: Bool

        func valid(at now: Date) -> Bool {
            let elapsed = now.timeIntervalSince(started)
            return (1...181).contains(minutes) && (!test || minutes == 1)
                && elapsed >= 0 && elapsed < Double(minutes * 60)
        }
    }

    // Commit consent, outcome and ownership as one record. A process restart
    // ends playback and invalidates all callback IDs, but a confirmed switch
    // still needs cleanup on the next active scene, within its original limit.
    private struct Record: Codable {
        var state = BridgeFocus()
        var ownership: Ownership?
    }

    /// Constrain new reports to the v1 messages. The persisted value remains
    /// a string so an unfamiliar report never invalidates consent or cleanup.
    private enum Outcome: String {
        case waiting, on, kept, off, cancelled, error, unexpected, mismatch, noAnswer
        case unavailable, rehearsal, inactive, expired, unowned, busy
    }

    private enum Action {
        case turnOn(Ownership), turnOff, setup

        var expectsCallback: Bool {
            if case .setup = self { return false }
            return true
        }
    }

    private struct Pending {
        let shortcut = FocusShortcut()
        let action: Action
        let started: Date
        var superseded = false
        var mismatch = false
    }

    private let defaults: UserDefaults
    private let key: String
    private let opener: ShortcutsOpening?
    private let now: () -> Date
    private var record: Record
    private var pending: Pending?
    private var timeout: Task<Void, Never>?
    private var active = false
    private var inSession = false
    private var awaitingStart = false

    var state: BridgeFocus { record.state }
    var onChange: (() -> Void)?

    init(defaults: UserDefaults, rehearsal: Bool, opener: ShortcutsOpening?, now: @escaping () -> Date = Date.init) {
        self.defaults = defaults
        self.opener = opener
        self.now = now
        key = rehearsal ? "rehearsalFocus" : "sessionFocus"
        record = defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(Record.self, from: $0) } ?? Record()
        if state.lastOutcome == Outcome.waiting.rawValue { report(.noAnswer) }
    }

    func setEnabled(_ enabled: Bool) {
        if enabled && !available() { return }
        record.state.enabled = enabled
        if !enabled {
            awaitingStart = false
            // Revoking consent during the hop must also revoke a late "on".
            if case .turnOn(let grant) = pending?.action, !grant.test { pending?.superseded = true }
            if record.ownership?.test == false { record.ownership = nil }
        }
        publish()
    }

    func openShortcuts() {
        dispatch(.setup)
    }

    func test(_ action: BridgeRequest.FocusAction) {
        guard pending == nil else { return }
        guard !inSession else { return report(.busy) }
        switch action {
        case .on:
            dispatch(.turnOn(Ownership(started: now(), minutes: 1, test: true)))
        case .off:
            // The Shortcut's off branch is unconditional. Never let a test
            // clear a prior Focus or spend a session's cleanup permission.
            guard record.ownership?.test == true else { return report(.unowned) }
            turnOff()
        }
    }

    /// Called before stopping the previous player for a replacement Start.
    /// Its idle notification must never switch Focus off under a new session.
    func willStart() {
        inSession = true
        awaitingStart = state.enabled
        pending?.superseded = true
        if record.ownership != nil {
            record.ownership = nil
            save()
        }
    }

    func sessionChanged(_ status: SessionSnapshot.Status, remaining: TimeInterval) {
        switch status {
        case .active:
            guard awaitingStart else { return }
            awaitingStart = false
            guard state.enabled, pending == nil else { return }
            // The web planner caps a sitting at three hours. Reject outliers
            // before converting untrusted JSON numbers to Int.
            guard remaining > 0, remaining <= 180 * 60 else { return report(.unexpected) }
            let minutes = Int(ceil(remaining / 60)) + 1
            dispatch(.turnOn(Ownership(started: now(), minutes: minutes, test: false)))
        case .complete, .idle, .error:
            inSession = false
            awaitingStart = false
            if case .turnOn(let grant) = pending?.action, !grant.test { pending?.superseded = true }
            cleanUpIfNeeded()
        }
    }

    func setActive(_ value: Bool) {
        guard value != active else { return }
        active = value
        guard active else { return }
        if let pending {
            // UIKit can deliver the URL on either side of sceneDidBecomeActive.
            // Allow that delivery to win, then retire this exact request.
            expire(pending.shortcut.id, after: .seconds(1))
        } else if state.enabled && available() {
            cleanUpIfNeeded()
        }
    }

    private func cleanUpIfNeeded() {
        guard active, !inSession, pending == nil, state.enabled, record.ownership?.test == false else { return }
        turnOff()
    }

    private func turnOff() {
        guard let grant = record.ownership else { return }
        // Spend the grant before leaving the process. An error, crash or lost
        // reply cannot safely distinguish a failed switch from a successful one.
        record.ownership = nil
        guard grant.valid(at: now()) else { return report(.expired) }
        dispatch(.turnOff)
    }

    private func available() -> Bool {
        guard opener?.available == true else {
            record.state.enabled = false
            record.ownership = nil
            report(opener == nil ? .rehearsal : .unavailable)
            return false
        }
        return true
    }

    private func dispatch(_ action: Action) {
        guard pending == nil else { return }
        // Do not open another app unexpectedly halfway through a sitting if
        // the phone locked while preparing. Only cleanup waits for activation.
        guard active else { return report(.inactive) }
        guard available(), let opener else { return }
        let request = Pending(action: action, started: now())
        let url: URL
        switch action {
        case .turnOn(let grant):
            record.ownership = nil
            url = request.shortcut.url(input: String(grant.minutes))
        case .turnOff: url = request.shortcut.url(input: "off")
        case .setup: url = FocusShortcut.appURL
        }
        pending = request
        let id = request.shortcut.id
        expire(id, after: .seconds(60))
        if action.expectsCallback { report(.waiting) }
        opener.open(url) { [weak self] opened in
            // The callback can arrive even before UIKit reports success.
            guard let self, self.pending?.shortcut.id == id else { return }
            if !opened {
                self.retire()
                self.record.ownership = nil
                self.record.state.enabled = false
                self.report(.unavailable)
            } else if case .setup = action {
                self.retire()
                self.cleanUpIfNeeded()
            }
        }
    }

    func receive(_ url: URL) {
        guard let request = pending, request.action.expectsCallback,
              let response = request.shortcut.response(to: url) else { return }
        let age = now().timeIntervalSince(request.started)
        guard !request.superseded, age >= 0, age < 60 else {
            retire()
            return report(.noAnswer)
        }
        if response == .mismatch {
            pending?.mismatch = true
            return report(.mismatch)
        }
        retire()
        switch (request.action, response) {
        case (.turnOn(let grant), .on) where grant.valid(at: now()):
            record.ownership = grant
            report(.on)
        case (.turnOn, .kept): report(.kept)
        case (.turnOff, .off): report(.off)
        case (_, .cancelled): report(.cancelled)
        case (_, .error(let message)): report(.error, error: message)
        default: report(.unexpected)
        }
    }

    private func expire(_ id: UUID, after delay: Duration) {
        timeout?.cancel()
        timeout = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled, let self, let request = self.pending, request.shortcut.id == id else { return }
            self.retire()
            if request.action.expectsCallback && !request.mismatch { self.report(.noAnswer) }
            self.cleanUpIfNeeded()
        }
    }

    private func retire() {
        timeout?.cancel()
        timeout = nil
        pending = nil
    }

    private func report(_ outcome: Outcome, error: String? = nil) {
        record.state.lastOutcome = outcome.rawValue
        record.state.lastError = error
        record.state.checkedAt = now().ISO8601Format()
        publish()
    }

    private func save() {
        defaults.set(try? JSONEncoder().encode(record), forKey: key)
    }

    private func publish() {
        save()
        onChange?()
    }
}
