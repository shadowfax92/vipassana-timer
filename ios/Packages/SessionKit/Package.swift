// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "SessionKit",
  platforms: [.iOS(.v17), .macOS(.v13)],
  products: [.library(name: "SessionKit", targets: ["SessionKit"])],
  targets: [
    .target(name: "SessionKit", resources: [.process("Resources")]),
    .testTarget(
      name: "SessionKitTests", dependencies: ["SessionKit"],
      resources: [.copy("Fixtures")]
    ),
  ],
  swiftLanguageModes: [.v5]
)
