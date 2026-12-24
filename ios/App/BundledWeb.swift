import UniformTypeIdentifiers
import WebKit

/// Serves only the Vite build. Native recordings and other bundle resources
/// are siblings of web/ and must never be addressable from a page.
final class BundledWeb: NSObject, WKURLSchemeHandler {
    static let scheme = "app"
    static let startURL = URL(string: "app://daily-vipassana/index.html")!

    private let root: URL

    init(root: URL = Bundle.main.bundleURL.appendingPathComponent("web", isDirectory: true)) {
        self.root = root.resolvingSymlinksInPath()
    }

    static func allowsNavigation(to url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == scheme && url.host == startURL.host && url.port == nil
            && url.user == nil && url.password == nil
    }

    func resource(for url: URL) throws -> (response: URLResponse, data: Data) {
        guard Self.allowsNavigation(to: url),
              let path = url.path(percentEncoded: true).removingPercentEncoding,
              !path.contains("\0"), !path.split(separator: "/").contains("..") else {
            throw URLError(.noPermissionsToReadFile)
        }

        let relative = path.isEmpty || path == "/" ? "index.html" : String(path.dropFirst())
        let file = root.appendingPathComponent(relative).resolvingSymlinksInPath()
        guard file.path.hasPrefix(root.path + "/") else {
            throw URLError(.noPermissionsToReadFile)
        }

        let data = try Data(contentsOf: file)
        let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let response = URLResponse(url: url, mimeType: mime, expectedContentLength: data.count,
                                   textEncodingName: mime.hasPrefix("text/") ? "utf-8" : nil)
        return (response, data)
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        do {
            guard let url = urlSchemeTask.request.url else { throw URLError(.badURL) }
            let resource = try resource(for: url)
            urlSchemeTask.didReceive(resource.response)
            urlSchemeTask.didReceive(resource.data)
            urlSchemeTask.didFinish()
        } catch {
            urlSchemeTask.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Only small local UI assets are served. Each load finishes synchronously
        // in start, leaving no pending work that could call WebKit after stop.
    }
}
