import AppKit
import SwiftUI

@MainActor
final class PanelDelegate: NSObject, NSApplicationDelegate {
    let model = PanelModel()
    private var terminating = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(willSleep),
            name: NSWorkspace.willSleepNotification, object: nil)
    }

    @objc private func willSleep(_ notification: Notification) {
        model.stop()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if !terminating {
            terminating = true
            Task {
                await model.closeWindow().value
                sender.reply(toApplicationShouldTerminate: true)
            }
        }
        return .terminateLater
    }
}

@main
struct CompanionPanelApp: App {
    @NSApplicationDelegateAdaptor(PanelDelegate.self) private var delegate

    var body: some Scene {
        Window("Companion Control", id: "control") {
            PanelView(model: delegate.model)
        }
        .defaultSize(width: 720, height: 690)
    }
}
