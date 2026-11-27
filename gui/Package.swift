// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "P2Editor",
    platforms: [.macOS(.v15)],
    targets: [
        .executableTarget(
            name: "P2Editor",
            path: "Sources/P2Editor"
        ),
    ],
    swiftLanguageModes: [.v5]
)
