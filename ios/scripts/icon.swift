// Build the iOS asset from the web icon on each bootstrap. The store-sized
// image must be opaque even where the original artwork is transparent.
import Foundation
import CoreGraphics
import ImageIO

let catalog = URL(fileURLWithPath: "Generated/Icon.xcassets", isDirectory: true)
let icons = catalog.appendingPathComponent("AppIcon.appiconset", isDirectory: true)
try FileManager.default.createDirectory(at: icons, withIntermediateDirectories: true)
let info = #"{"author":"xcode","version":1}"#
try "{\"info\":\(info)}".write(to: catalog.appendingPathComponent("Contents.json"), atomically: true, encoding: .utf8)
let contents = """
{
  "images": [{"filename":"AppIcon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],
  "info": \(info)
}
"""
try contents.write(to: icons.appendingPathComponent("Contents.json"), atomically: true, encoding: .utf8)

let source = URL(fileURLWithPath: "Generated/web/icons/icon-512x512.png")
let output = icons.appendingPathComponent("AppIcon.png")
guard let input = CGImageSourceCreateWithURL(source as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(input, 0, nil),
      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0,
                              space: colorSpace, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
      let destination = CGImageDestinationCreateWithURL(output as CFURL, "public.png" as CFString, 1, nil)
else { throw CocoaError(.fileReadCorruptFile) }

let square = CGRect(x: 0, y: 0, width: 1024, height: 1024)
context.setFillColor(red: 241/255, green: 242/255, blue: 242/255, alpha: 1)
context.fill(square)
context.interpolationQuality = .high
context.draw(image, in: square.insetBy(dx: 64, dy: 64))
guard let icon = context.makeImage() else { throw CocoaError(.fileWriteUnknown) }
CGImageDestinationAddImage(destination, icon, nil)
guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown) }
