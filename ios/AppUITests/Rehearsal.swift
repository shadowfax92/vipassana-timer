import XCTest

#if DEBUG && targetEnvironment(simulator)
extension XCUIApplication {
    /// Keep real playback muted across launches. An invalid numeric cap would
    /// start the normal app, so reject it before a test can tap Start.
    @MainActor
    func launchRehearsal(seconds: Int? = 30, reset: Bool = true, empty: Bool = false) {
        if let seconds { precondition((1...30).contains(seconds)) }
        launchEnvironment = [
            "DV_REHEARSAL_SECONDS": seconds.map(String.init) ?? "full",
            "DV_RESET_PREFERENCES": reset ? "1" : "0",
            "DV_EMPTY_AUDIO": empty ? "1" : "0"
        ]
        launch()
    }
}
#endif
