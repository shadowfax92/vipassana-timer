import UIKit
import XCTest
@testable import DailyVipassana

/// Exercise the actual app resources so a broken Copy Bundle Resources phase
/// fails here even when the files exist in the source checkout.
@MainActor
final class BundledWebTests: XCTestCase {
    private func url(_ path: String) -> URL {
        URL(string: "app://daily-vipassana" + path)!
    }

    func testServesEntryPointAndAssetsWithWebMIMETypes() throws {
        let web = BundledWeb()
        let index = try web.resource(for: BundledWeb.startURL)
        XCTAssertEqual(index.response.mimeType, "text/html")
        XCTAssertEqual(index.response.textEncodingName, "utf-8")
        XCTAssertEqual(try web.resource(for: url("/")).data, index.data)
        XCTAssertEqual(try web.resource(for: url("/manifest.json")).response.mimeType, "application/json")
        XCTAssertEqual(try web.resource(for: url("/vite.svg")).response.mimeType, "image/svg+xml")

        // Vite hashes file names. Use this build's actual script and style URLs.
        let html = String(decoding: index.data, as: UTF8.self)
        let paths = html.components(separatedBy: "\"").filter { $0.hasPrefix("/assets/") }
        let script = try XCTUnwrap(paths.first { $0.hasSuffix(".js") })
        let style = try XCTUnwrap(paths.first { $0.hasSuffix(".css") })
        let scriptType = try XCTUnwrap(web.resource(for: url(script)).response.mimeType)
        XCTAssertTrue(["text/javascript", "application/javascript"].contains(scriptType), scriptType)
        XCTAssertEqual(try web.resource(for: url(style)).response.mimeType, "text/css")
    }

    func testServesMastheadImage() throws {
        let image = try BundledWeb().resource(for: url("/buddha-study.png"))
        XCTAssertEqual(image.response.mimeType, "image/png")
        XCTAssertNotNil(UIImage(data: image.data))
    }

    func testLaunchScreenUsesBothPageBackgrounds() throws {
        let launch = try XCTUnwrap(Bundle.main.infoDictionary?["UILaunchScreen"] as? [String: Any])
        let name = try XCTUnwrap(launch["UIColorName"] as? String)
        let color = try XCTUnwrap(UIColor(named: name))
        // These are the light and dark --bg values in cloudflare-app/src/index.css.
        for (style, rgb) in [(UIUserInterfaceStyle.light, [241, 242, 242]), (.dark, [27, 30, 32])] {
            let resolved = color.resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
            let components = try XCTUnwrap(resolved.cgColor.components)
            XCTAssertEqual(components.map { Int(($0 * 255).rounded()) }, rgb + [255])
        }
    }

    func testRejectsTraversalAndMissingFiles() {
        let web = BundledWeb()
        for path in ["/../Info.plist", "/assets/../index.html", "/%2e%2e/audio/gong.mp3", "/..%2FInfo.plist"] {
            XCTAssertThrowsError(try web.resource(for: url(path)), path) { error in
                XCTAssertEqual((error as? URLError)?.code, .noPermissionsToReadFile)
            }
        }
        XCTAssertThrowsError(try web.resource(for: url("/audio/gong.mp3")))
        XCTAssertThrowsError(try web.resource(for: url("/missing.html")))
    }

    func testRejectsLinkOutsideWebRoot() throws {
        let parent = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let root = parent.appendingPathComponent("web")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: parent) }
        let sibling = parent.appendingPathComponent("web-private")
        try Data("private".utf8).write(to: sibling)
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("link"), withDestinationURL: sibling)
        XCTAssertThrowsError(try BundledWeb(root: root).resource(for: url("/link")))
    }

    func testOnlyTheBundledOriginCanNavigateOrRequestResources() {
        XCTAssertTrue(BundledWeb.allowsNavigation(to: BundledWeb.startURL))
        XCTAssertFalse(BundledWeb.allowsNavigation(to: nil))
        for address in ["https://daily-vipassana/", "app://daily-vipassana.example/index.html",
                        "app://daily-vipassana:80/", "app://other@daily-vipassana/", "file:///index.html",
                        "dailyvipassana://test/", "shortcuts://run-shortcut"] {
            let external = URL(string: address)!
            XCTAssertFalse(BundledWeb.allowsNavigation(to: external), address)
            XCTAssertThrowsError(try BundledWeb().resource(for: external))
        }
    }
}
