// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "CompanionControl",
    platforms: [.macOS(.v13)],
    products: [.executable(name: "CompanionPanel", targets: ["CompanionPanel"])],
    targets: [.executableTarget(name: "CompanionPanel")]
)
