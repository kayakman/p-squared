// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "p2-ble",
    platforms: [.macOS(.v15)],
    targets: [
        .executableTarget(
            name: "p2-ble",
            path: "Sources/p2-ble",
            linkerSettings: [
                // Bluetooth needs a usage description, also for a command-line tool.
                .unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", "Info.plist"]),
            ]
        ),
    ],
    swiftLanguageModes: [.v5]
)
