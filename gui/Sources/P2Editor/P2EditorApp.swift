import AppKit
import SwiftUI

@main
struct P2EditorApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var store = Store()
    @AppStorage("appearance") private var appearance = Appearance.auto

    var body: some Scene {
        // One pedal, one active preset: a single window (no "New Window").
        Window("P-Squared", id: "main") {
            ContentView()
                .environment(store)
                .frame(minWidth: 980, minHeight: 620)
                .tint(Palette.accent)
                .onAppear {
                    appearance.apply()
                    store.start()
                }
                .onChange(of: appearance) { _, a in a.apply() }
                .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
                    store.client.stop()
                }
        }
        .defaultSize(width: 1240, height: 780)
        .commands {
            CommandGroup(replacing: .newItem) {}
            CommandGroup(replacing: .saveItem) {
                Button("Guardar preset") { Task { await store.save(name: nil) } }
                    .keyboardShortcut("s")
                    .disabled(!store.canWriteCurrent)
            }
            CommandGroup(after: .toolbar) {
                Picker("Apariencia", selection: $appearance) {
                    Text("Automática (como el sistema)").tag(Appearance.auto)
                    Text("Clara").tag(Appearance.light)
                    Text("Oscura").tag(Appearance.dark)
                }
                .pickerStyle(.inline)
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

/// Light, dark, or whatever the system uses (macOS "Auto" switches with the time of day).
enum Appearance: String {
    case auto, light, dark

    @MainActor
    func apply() {
        switch self {
        case .auto: NSApp.appearance = nil
        case .light: NSApp.appearance = NSAppearance(named: .aqua)
        case .dark: NSApp.appearance = NSAppearance(named: .darkAqua)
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

    /// Quitting with unsaved edits: offer to save them in the pedal first.
    @MainActor
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let store = Store.current, store.dirty, let slot = store.preset?.slot else { return .terminateNow }
        let alert = NSAlert()
        alert.messageText = String(localized: "Hay cambios sin guardar en \(slot)")
        alert.informativeText = String(localized: "Si sales sin guardar, el pedal los mantiene hasta que cambies de preset.")
        alert.addButton(withTitle: String(localized: "Guardar"))
        alert.addButton(withTitle: String(localized: "Salir sin guardar"))
        alert.addButton(withTitle: String(localized: "Cancelar"))
        switch alert.runModal() {
        case .alertFirstButtonReturn:
            Task { @MainActor in
                await store.save(name: nil)
                sender.reply(toApplicationShouldTerminate: store.error == nil)
            }
            return .terminateLater
        case .alertSecondButtonReturn:
            return .terminateNow
        default:
            return .terminateCancel
        }
    }
}
