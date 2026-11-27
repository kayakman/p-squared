import AppKit
import SwiftUI

@main
struct P2EditorApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var store = Store()

    var body: some Scene {
        WindowGroup("P2 Editor") {
            ContentView()
                .environment(store)
                .frame(minWidth: 980, minHeight: 620)
                .preferredColorScheme(.dark)
                .tint(.orange)
                .onAppear { store.start() }
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
                    store.client.stop()
                }
        }
        .commands {
            CommandGroup(replacing: .saveItem) {
                Button("Guardar preset") { Task { await store.save(name: nil) } }
                    .keyboardShortcut("s")
                    .disabled(!store.canWriteCurrent)
            }
            CommandMenu("Pedal") {
                Button("Releer del pedal") { Task { await store.loadAll() } }
                    .keyboardShortcut("r")
                Button("Copia de seguridad de los 80 presets") { Task { await store.backup() } }
                    .keyboardShortcut("b", modifiers: [.command, .shift])
            }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        // Launched from a plain executable (swift run): behave like a regular app.
        NSApp.setActivationPolicy(.regular)
        NSApp.activate()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
