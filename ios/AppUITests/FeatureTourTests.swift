import XCTest

#if DEBUG && targetEnvironment(simulator)
/// Drives the bundled page and the real player. The only injected inputs are
/// the bridge's muted rehearsal settings and its external pause command.
@MainActor
final class FeatureTourTests: XCTestCase {
    private let app = XCUIApplication()
    private var page: XCUIElement { app.webViews.firstMatch }
    private var done: XCUIElement { page.buttons["Done"] }
    private var start: XCUIElement { prefix("Start session", in: page.buttons) }
    private let silence = "Silent practice"
    private let anapana = "Anapana instructions"
    private let down = "Body scan · head to feet"
    private let up = "Body scan · feet to head"
    private let slow = "Vipassana · 2 slow body scans · 60 min"
    private let original = "Vipassana · original sitting · 57 min"
    private let built = "Build your own"
    private let hint = "You can lock your screen. Your session keeps playing."

    private func step<T>(_ name: String, _ body: () throws -> T) rethrows -> T {
        try XCTContext.runActivity(named: name) { _ in try body() }
    }

    private func expect(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.exists || element.waitForExistence(timeout: 12),
                      "Missing \(element)", file: file, line: line)
    }

    private func prefix(_ label: String, in query: XCUIElementQuery) -> XCUIElement {
        query.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
    }

    private func row(_ label: String) -> XCUIElement {
        prefix(label + " Customize", in: page.otherElements)
    }

    // A select and its visible label can have the same accessible name.
    private func choice(_ label: String, _ value: String) -> XCUIElement {
        page.otherElements.matching(NSPredicate(format: "label == %@ AND value == %@", label, value)).firstMatch
    }

    private func change(_ label: String, _ from: String, _ to: String) {
        choice(label, from).tap()
        app.buttons[to].tap()
        if to != "Other…" { expect(choice(label, to)) }
    }

    private func launch(reset: Bool = true, empty: Bool = false, seconds: Int = 30) {
        continueAfterFailure = false
        if !reset { app.terminate() }
        app.launchRehearsal(seconds: seconds, reset: reset, empty: empty)
        expect(page.staticTexts["Daily Vipassana"])
    }

    private func setTheme(_ theme: String) {
        let toggle = page.buttons["Switch to \(theme) theme"]
        if toggle.exists { toggle.tap() }
        expect(page.buttons[theme == "dark" ? "Switch to light theme" : "Switch to dark theme"])
    }

    private func editMinutes(_ value: Int, valid: Bool = true) {
        let field = page.textFields.firstMatch
        expect(field)
        // WebKit can autofocus with the caret BEFORE the old value. Touch
        // past all three digits before backspacing, including in Other….
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.83, dy: 0.5)).tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3) + String(value))
        XCTAssertEqual(field.value as? String, String(value))
        XCTAssertEqual(done.isEnabled, valid)
        if valid {
            done.tap()
            XCTAssertTrue(field.waitForNonExistence(timeout: 5))
        }
    }

    private func openMinutes() {
        // Both the mode and the third duration button can say Custom.
        page.switches.element(boundBy: 4).tap()
        expect(page.textFields.firstMatch)
    }

    func testCustomChoicesAndReference() throws {
        launch()
        step("Duration presets and 1–180 minute entry") {
            for minutes in [30, 60] {
                page.switches["\(minutes) min"].tap()
                XCTAssertEqual(start.label, "Start session \(minutes) min")
            }
            openMinutes()
            editMinutes(0, valid: false)
            editMinutes(181, valid: false)
            editMinutes(1)
        }
        step("Short duration explains why Start is disabled") {
            expect(prefix("Choose at least 12 minutes", in: page.staticTexts))
            XCTAssertFalse(start.isEnabled)
            XCTAssertFalse(page.buttons["View session details"].isEnabled)
            openMinutes()
            editMinutes(180)
            XCTAssertTrue(start.isEnabled)
            XCTAssertEqual(start.label, "Start session 180 min")
        }
        step("Saved choices and Custom tab survive relaunch") {
            openMinutes()
            editMinutes(45)
            setTheme("dark")
            launch(reset: false)
            expect(page.buttons["Start session 45 min"])
            expect(page.switches["45 min"])
            expect(page.buttons["Switch to light theme"])
        }
        step("Audio & gongs discards Close and commits Done") {
            let audio = row("Audio & gongs")
            audio.tap()
            change("Mettā", "Skip", "Play")
            page.buttons["Close Audio & gongs"].tap()
            XCTAssertTrue(audio.label.contains("Mettā off"))
            audio.tap()
            expect(choice("Mettā", "Skip"))
            for name in ["Opening gong", "Intro chanting", "Outro chanting"] { change(name, "Play", "Skip") }
            done.tap()
            XCTAssertTrue(audio.label.contains("Opening gong and chanting off"))
        }
        step("Instructions play Anapana or go straight to Meditation on Skip") {
            change("Instructions", "Vipassana", "Anapana")
            start.tap()
            confirmReminder()
            expect(page.staticTexts[anapana])
            page.buttons["End session"].tap()
            change("Instructions", "Anapana", "Skip")
            start.tap()
            expect(page.staticTexts["Meditation"])
            step("End session returns to setup") {
                page.buttons["End session"].tap()
                expect(page.buttons["Start session 45 min"])
                XCTAssertFalse(page.buttons["Skip silent practice"].exists)
            }
        }
        try step("Dark Custom 50 minutes with only intro chanting and Vipassana selected") {
            change("Instructions", "Skip", "Vipassana")
            openMinutes()
            editMinutes(50)
            row("Audio & gongs").tap()
            change("Intro chanting", "Skip", "Play")
            done.tap()
            launch(reset: false)
            expect(page.buttons["Switch to light theme"])
            expect(page.buttons["Start session 50 min"])
            expect(choice("Instructions", "Vipassana"))
            let audio = row("Audio & gongs").label
            XCTAssertTrue(audio.contains("Customize intro chanting on") && audio.contains("Mettā off"))
            try capture("dark-reference")
        }
    }

    func testLiveEstimate() {
        launch()
        step("Estimated finish follows the clock, including Tomorrow across midnight") {
            // Use the simulator clock without changing it. The WebKit tour
            // separately crosses midnight deterministically with Page.clock.
            let clock = prefix("If you start now", in: page.staticTexts)
            let first = clock.label
            let tick = page.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'If you start now' AND label != %@", first))
            XCTAssertTrue(tick.firstMatch.waitForExistence(timeout: 65))
            let now = Date()
            let end = now.addingTimeInterval(3600)
            let tomorrow = Calendar.current.isDate(now, inSameDayAs: end) ? "" : "Tomorrow, "
            let formatter = DateFormatter()
            formatter.setLocalizedDateFormatFromTemplate("jm")
            func normalized(_ s: String) -> String { s.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
            XCTAssertEqual(normalized(clock.label), "If you start now · " + normalized(formatter.string(from: now)))
            let labels = page.staticTexts.allElementsBoundByIndex.map { normalized($0.label) }
            XCTAssertTrue(labels.contains(tomorrow + normalized(formatter.string(from: end))), "\(labels)")
        }
    }

    private func confirmReminder() {
        expect(page.staticTexts["Before you start"])
        // The full reminder exceeds XCUITest's 128-character identifier limit.
        let warning = "Check your volume. If headphones disconnect, audio may play on the speaker. "
            + "You can lock your screen. Don’t swipe the app away or your session will end."
        expect(page.staticTexts.matching(NSPredicate(format: "label == %@", warning)).firstMatch)
        page.staticTexts["Don’t show this again"].tap()
        page.buttons["Start session"].tap()
    }

    func testNaturalTransitions() {
        // Unlike the order checks, let the player cross a recording and a
        // silence on its own. Both are capped and playback is muted.
        launch(seconds: 6)
        start.tap()
        confirmReminder()
        step("Recording follows media position until the rehearsal boundary") {
            expect(page.staticTexts["Starting Gong"])
            let progress = page.otherElements["Recording progress"]
            let before = progress.value as? String
            checkTick()
            XCTAssertNotEqual(progress.value as? String, before)
            expect(page.staticTexts["Intro Chanting"])
        }
        page.buttons["Skip recording"].tap()
        expect(page.staticTexts["Vipassana instructions"])
        page.buttons["Skip recording"].tap()
        step("Silent practice counts down to the next recording") {
            expect(page.staticTexts["Meditation"])
            checkTick()
            expect(page.staticTexts["Outro Chanting"])
        }
        page.buttons["End session"].tap()
    }

    func testGuidedSittings() throws {
        launch()
        page.switches["Guided"].tap()
        try step("Guided default, menu and gong choice") {
            expect(choice("Guided session", slow))
            choice("Guided session", slow).tap()
            for label in [slow, original, built] { expect(app.buttons[label]) }
            XCTAssertFalse(prefix("Vipassana · 3 body scans", in: app.buttons).exists)
            app.buttons[slow].tap()
            change("Opening gong", "Play", "Skip")
            XCTAssertEqual(start.label, "Start session 59 min")
            change("Opening gong", "Skip", "Play")
            let rows = try details(["Opening gong", "Settling on the breath", "Body scan 1 of 2", silence,
                                    "Body scan 2 of 2", silence, "Closing chant"])
            start.tap()
            confirmReminder()
            try follow(rows)
        }
        try step("Guided original sitting") {
            change("Guided session", slow, original)
            let rows = try details(["Opening gong", "Guided sitting"])
            start.tap()
            try follow(rows)
        }
    }

    private func openBuilder() {
        page.switches["Guided"].tap()
        change("Guided session", slow, built)
        XCTAssertFalse(start.isEnabled)
        row("Your session").tap()
    }

    func testBuilderLimits() {
        launch()
        openBuilder()
        step("Parts editor enforces both 180 minutes and 12 parts") {
            page.buttons[silence].tap()
            change("Minutes of Silent practice, part 1", "10 min", "Other…")
            editMinutes(180)
            let warning = prefix("Your session is longer than 180 minutes", in: page.staticTexts)
            expect(warning)
            done.tap()
            expect(warning)
            XCTAssertFalse(start.isEnabled)
            page.swipeUp()
            row("Your session").tap()
            page.buttons["Remove Silent practice, part 1"].tap()
            for _ in 0..<12 {
                let add = page.buttons[anapana]
                if add.frame.midY > app.frame.maxY - 50 { page.swipeUp() }
                add.tap()
            }
            expect(page.staticTexts["At most 12 parts."])
            for part in [anapana, silence, down, up] { XCTAssertFalse(page.buttons[part].isEnabled) }
            XCTAssertFalse(warning.exists)
            done.tap()
            XCTAssertTrue(start.isEnabled)
        }
    }

    func testDarkTour() throws { try tour("dark") }
    func testLightTour() throws { try tour("light") }

    private func tour(_ theme: String) throws {
        launch()
        try step("System theme, toggle and saved theme") {
            let system = XCUIDevice.shared.appearance == .dark ? "dark" : "light"
            expect(page.buttons[system == "dark" ? "Switch to light theme" : "Switch to dark theme"])
            setTheme(theme == "dark" ? "light" : "dark")
            setTheme(theme)
            launch(reset: false)
            expect(page.buttons[theme == "dark" ? "Switch to light theme" : "Switch to dark theme"])
            try step("Masthead clears the status area") {
                expect(page.staticTexts["In the tradition of S. N. Goenka"])
                let banner = page.otherElements["banner"].frame
                let top = prefix("Vertical scroll bar", in: page.otherElements).frame.minY
                XCTAssertGreaterThanOrEqual(banner.minY, top + 24)
                XCTAssertGreaterThan(top, 0)
                XCTAssertTrue(banner.contains(page.staticTexts["Daily Vipassana"].frame))
                try capture(theme + "-custom")
            }
        }
        try step("Minutes Done stays above the keyboard") {
            openMinutes()
            let keyboard = app.keyboards.firstMatch
            if !keyboard.exists { page.textFields.firstMatch.tap() }
            expect(keyboard)
            XCTAssertTrue(done.isHittable)
            XCTAssertLessThanOrEqual(done.frame.maxY, keyboard.frame.minY)
            try capture(theme + "-minutes")
            done.tap()
            XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        }
        row("Audio & gongs").tap()
        for name in ["Opening gong", "Intro chanting", "Outro chanting"] { expect(choice(name, "Play")) }
        change("Mettā", "Skip", "Play")
        try capture(theme + "-audio")
        done.tap()
        let rows = try details(["Starting Gong", "Intro Chanting", "Vipassana instructions", silence,
                                "Outro Chanting", "Metta", "Closing"], theme: theme)
        try step("Start reminder and Don’t show this again") {
            start.tap()
            expect(page.staticTexts["Before you start"])
            try capture(theme + "-reminder")
            confirmReminder()
        }
        try follow(rows, customTheme: theme)
        try step("Custom and Guided tabs") {
            page.switches["Guided"].tap()
            expect(choice("Guided session", slow))
            try capture(theme + "-guided")
            change("Guided session", slow, built)
        }
        try buildAndPlay(theme)
        try step("Session interrupted shows a message and Back to setup") {
            launch(reset: false, empty: true)
            start.tap()
            expect(page.staticTexts["Session interrupted"])
            expect(prefix("Could not read audio file", in: page.staticTexts))
            try capture(theme + "-interrupted")
            page.buttons["Back to setup"].tap()
            expect(choice("Guided session", built))
        }
    }

    private func buildAndPlay(_ theme: String) throws {
        for label in ["Opening prayer", "Closing prayer"] { change(label, "Skip", "Play") }
        row("Your session").tap()
        try step("Parts editor adds every kind, changes minutes, removes and reorders by touch") {
            for part in [silence, anapana, down, up, silence] { page.buttons[part].tap() }
            page.buttons["Remove Silent practice, part 5"].tap()
            change("Minutes of Silent practice, part 1", "10 min", "5 min")
            change("Minutes of Silent practice, part 1", "5 min", "Other…")
            editMinutes(7)
            change("Minutes of \(down), part 3", "20 min", "10 min")
            let from = page.buttons["Move \(anapana), part 2 of 4"]
            let to = page.buttons["Move \(silence), part 1 of 4"]
            from.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
                .press(forDuration: 0.3, thenDragTo: to.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)))
            expect(page.buttons["Move \(anapana), part 1 of 4"])
            expect(choice("Minutes of Silent practice, part 2", "7 min"))
            step("VIP-2 Anapana is fixed at 10 minutes") {
                expect(page.staticTexts["10 min"])
                XCTAssertFalse(prefix("Minutes of Anapana", in: page.otherElements).exists)
            }
            try capture(theme + "-editor")
            done.tap()
        }
        try step("Built list, prayers and sticky footer survive relaunch") {
            launch(reset: false)
            expect(choice("Guided session", built))
            for label in ["Opening prayer", "Closing prayer"] { expect(choice(label, "Play")) }
            let saved = try texts()
            let first = try XCTUnwrap(saved.firstIndex(of: anapana))
            XCTAssertEqual(Array(saved.dropFirst(first).prefix(8)),
                           [anapana, "10 min", silence, "7 min", down, "10 min", up, "20 min"])
            let pinned = start.frame
            let title = page.staticTexts["Guided session"]
            let before = title.frame.minY
            page.swipeUp()
            XCTAssertLessThan(title.frame.minY, before)
            XCTAssertEqual(start.frame.minY, pinned.minY, accuracy: 1)
            XCTAssertTrue(start.isHittable)
            XCTAssertLessThanOrEqual(start.frame.maxY, app.frame.maxY - 20)
            try capture(theme + "-built")
        }
        let rows = try details(["Opening gong", "Opening prayer", anapana, silence, down, up,
                                "Closing prayer", "Closing chant"])
        start.tap() // A relaunch must also have kept the confirmed reminder preference.
        try follow(rows, outline: [anapana, silence, down, up])
    }

    // Read one coherent accessibility tree. Querying live elements separately
    // can combine the heading of one step with the next step's outline.
    private func flatten(_ node: XCUIElementSnapshot) -> [XCUIElementSnapshot] {
        [node] + node.children.flatMap(flatten)
    }

    private func texts() throws -> [String] {
        try flatten(page.snapshot()).filter { $0.elementType == .staticText }.map(\.label)
    }

    /// Read what the owner was offered, independently of the contract fixtures.
    /// Include repeated labels (two silences) and the actual displayed rounding.
    private func details(_ expected: [String], theme: String? = nil) throws -> [String] {
        try step("View session details lists the steps and sums to the total") {
            page.buttons["View session details"].tap()
            expect(page.staticTexts["Total duration"])
            let labels = try texts()
            let total = try XCTUnwrap(labels.firstIndex(of: "Total duration"))
            XCTAssertEqual(total, 1 + 2 * expected.count, "\(labels)")
            func seconds(_ value: String) throws -> Int {
                let parts = value.split(separator: ":").compactMap { Int($0) }
                XCTAssertEqual(parts.count, 2, value)
                return try XCTUnwrap(parts.first) * 60 + XCTUnwrap(parts.last)
            }
            var sum = 0
            var names: [String] = []
            for i in stride(from: 1, to: total, by: 2) {
                names.append(labels[i])
                sum += try seconds(labels[i + 1])
            }
            XCTAssertEqual(names, expected)
            XCTAssertEqual(sum, try seconds(labels[total + 1]))
            if let theme {
                XCTAssertEqual(sum, 3600)
                try capture(theme + "-details")
            }
            done.tap()
            return names
        }
    }

    private func checkTick() {
        let timer = page.staticTexts.matching(NSPredicate(format: "label MATCHES '00:[0-9]{2}'")).firstMatch
        expect(timer)
        let earlier = NSPredicate(format: "label MATCHES '00:[0-9]{2}' AND label < %@", timer.label)
        XCTAssertTrue(page.staticTexts.matching(earlier).firstMatch.waitForExistence(timeout: 5))
    }

    /// One Skip per observed heading, then require completion immediately.
    /// This catches missing, extra and reordered steps without waiting for a
    /// full-length sitting. Only Custom renames the silent row during playback.
    private func follow(_ rows: [String], customTheme: String? = nil, outline: [String] = []) throws {
        for (index, row) in rows.enumerated() {
            let silent = row == silence
            let label = silent && customTheme != nil ? "Meditation" : row
            try step("Step \(index + 1) • \(label)") {
                // Built rows are already present in the outline. Wait for a
                // second copy, then check the heading itself in reading order.
                let matches = page.staticTexts.matching(NSPredicate(format: "label == %@", label))
                expect(matches.element(boundBy: outline.contains(label) ? 1 : 0))
                let labels = try texts()
                let subtitle = try XCTUnwrap(labels.firstIndex(of: "In the tradition of S. N. Goenka"))
                XCTAssertEqual(labels[subtitle + 1], label)
                let progress = page.otherElements["Recording progress"]
                XCTAssertEqual(progress.exists, !silent)
                if !outline.isEmpty {
                    try step("Outline retains upcoming parts and checks off finished ones") {
                        for (i, part) in outline.enumerated() {
                            XCTAssertTrue(labels.contains(part))
                            let finished = try XCTUnwrap(rows.firstIndex(of: part)) < index
                            XCTAssertEqual(labels.contains(String(i + 1)), !finished, part)
                        }
                    }
                }
                if let theme = customTheme, index == 0 {
                    try step("Recording label, countdown, progress and lock-screen hint") {
                        expect(page.staticTexts[hint])
                        checkTick()
                        try capture(theme + "-recording")
                    }
                    try step("Recording paused and Resume recording") {
                        XCUIDevice.shared.system.open(URL(string: "dailyvipassana://test/pause")!)
                        expect(page.staticTexts["Recording paused"])
                        try capture(theme + "-paused")
                        page.buttons["Resume recording"].tap()
                        checkTick()
                        XCTAssertFalse(page.staticTexts["Recording paused"].exists)
                    }
                }
                if let theme = customTheme, silent {
                    try step("Silence counts down without recording progress") {
                        checkTick()
                        try capture(theme + "-silence")
                    }
                }
                let skip = silent ? "Skip silent practice" : "Skip recording"
                step(skip) { page.buttons[skip].tap() }
            }
        }
        try step("Session complete and New session") {
            expect(page.staticTexts["Session complete"])
            expect(page.staticTexts["May all beings be happy."])
            if let theme = customTheme { try capture(theme + "-complete") }
            page.buttons["New session"].tap()
            expect(start)
        }
    }

    /// Export raw point frames alongside the full-resolution PNG. The comparison
    /// script pairs them with DOM boxes by accessible role and name, so neither
    /// an app-side inspector nor a second implementation of the layout is needed.
    private func capture(_ name: String) throws {
        let nodes = try flatten(page.snapshot())
        let frames: [[String: Any]] = nodes.filter { !$0.label.isEmpty && !$0.frame.isEmpty }.map { node in
            let role: String
            switch node.elementType {
            case .staticText: role = "text"
            case .button: role = "button"
            case .switch: role = "switch"
            case .textField: role = "field"
            default: role = "other"
            }
            let box = node.frame
            return ["role": role, "label": node.label, "value": node.value as? String ?? "",
                    "box": [box.minX, box.minY, box.width, box.height]]
        }
        let data = try JSONSerialization.data(withJSONObject: frames, options: [.sortedKeys])
        let png = XCUIScreen.main.screenshot().pngRepresentation
        for (bytes, type) in [(data, "public.json"), (png, "public.png")] {
            let attachment = XCTAttachment(data: bytes, uniformTypeIdentifier: type)
            attachment.name = "tour-" + name
            attachment.lifetime = .keepAlways
            add(attachment)
        }
    }
}
#endif
