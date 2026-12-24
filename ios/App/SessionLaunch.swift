import Foundation
import SessionKit

/// Only a debug simulator process can opt into rehearsal at launch. A URL
/// cannot enable it, change a span limit, or redirect the recording directory.
struct SessionLaunch {
    let resources: SessionResources
    let preferences: PreferencesStore

    enum TestCommand: String {
        case reload = "dailyvipassana://test/reload"
        case pause = "dailyvipassana://test/pause"
    }

    func testCommand(for url: URL) -> TestCommand? {
        guard resources.rehearsal != nil else { return nil }
        return TestCommand(rawValue: url.absoluteString)
    }

    init(environment: [String: String] = ProcessInfo.processInfo.environment,
         defaults: UserDefaults = .standard) {
        let bundle = Bundle.main.bundleURL
        #if DEBUG && targetEnvironment(simulator)
        let limit = environment["DV_REHEARSAL_SECONDS"]
        let seconds = limit.flatMap(Double.init)
        if limit == "full" || seconds.map({ (1...30).contains($0) }) == true {
            var audioRoot = bundle.appendingPathComponent("audio")
            if environment["DV_EMPTY_AUDIO"] == "1" {
                // Keep the production file lookup and failure path intact.
                // Even if creation fails, the test must never use the real root.
                audioRoot = FileManager.default.temporaryDirectory.appendingPathComponent("EmptyAudio")
                try? FileManager.default.createDirectory(at: audioRoot, withIntermediateDirectories: true)
            }
            resources = SessionResources(audioRoot: audioRoot,
                                         rehearsal: Rehearsal(spanLimit: seconds, muted: true))
            preferences = PreferencesStore(defaults: defaults, key: "rehearsalPreferences")
            if environment["DV_RESET_PREFERENCES"] == "1" { preferences.value = nil }
            return
        }
        #endif
        resources = SessionResources(audioRoot: bundle.appendingPathComponent("audio"))
        preferences = PreferencesStore(defaults: defaults, key: "sessionPreferences")
    }
}
