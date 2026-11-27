import SwiftUI

struct GlobalsView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section("General") {
                    toggle("cabsim")
                    gainPicker
                }
                Section("Global EQ") {
                    toggle("geq")
                    ForEach(["geq 100", "geq 350", "geq 1800", "geq 4000"], id: \.self) { slider($0, db: true) }
                }
                Section("EFX · Comp") {
                    toggle("comp")
                    slider("comp level", db: false)
                    slider("comp sensitivity", db: false)
                }
                Section("EFX · EQ") {
                    toggle("eq")
                    ForEach(["eq low", "eq mid", "eq high"], id: \.self) { slider($0, db: true) }
                }
                Section("EFX · Reverb") {
                    toggle("reverb")
                    ForEach(["reverb mix", "reverb decay", "reverb tone"], id: \.self) { slider($0, db: false) }
                }
            }
            .formStyle(.grouped)
            HStack {
                if let name = store.globals?.bluetoothName { Text("Bluetooth: \(name)").foregroundStyle(.secondary) }
                Spacer()
                Button("Cerrar") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            .padding()
        }
        .frame(width: 520, height: 640)
    }

    private func value(_ key: String) -> GlobalValue? { store.globals?.settings[key] }

    private func toggle(_ key: String) -> some View {
        Toggle(value(key)?.label ?? key, isOn: Binding(
            get: { if case .bool(let b) = value(key)?.value { return b }; return false },
            set: { on in Task { await store.setGlobal(key, on ? "on" : "off") } }
        ))
    }

    private var gainPicker: some View {
        Picker("Input Gain", selection: Binding(
            get: { value("gain")?.raw ?? 0 },
            set: { i in
                let steps = store.catalog?.inputGainSteps ?? []
                if i < steps.count { Task { await store.setGlobal("gain", steps[i]) } }
            }
        )) {
            ForEach(Array((store.catalog?.inputGainSteps ?? []).enumerated()), id: \.0) { i, s in
                Text(s == "-inf" ? "−∞ dB" : "\(s) dB").tag(i)
            }
        }
    }

    private func slider(_ key: String, db: Bool) -> some View {
        GlobalSlider(key: key, label: value(key)?.label ?? key, value: value(key)?.value.number ?? 0, db: db)
    }
}

struct GlobalSlider: View {
    @Environment(Store.self) private var store
    let key: String
    let label: String
    let value: Double
    let db: Bool
    @State private var local: Double = 0

    private var quantized: Double { db ? (local * 2).rounded() / 2 : local.rounded() }

    var body: some View {
        LabeledContent(label) {
            HStack {
                Slider(value: $local, in: db ? -12...12 : 0...100) { editing in
                    if !editing { Task { await store.setGlobal(key, db ? String(format: "%.1f", quantized) : String(Int(quantized))) } }
                }
                Text(db ? String(format: "%+.1f dB", quantized) : String(Int(quantized)))
                    .monospacedDigit().frame(width: 70, alignment: .trailing)
            }
        }
        .onAppear { local = value }
        .onChange(of: value) { _, v in local = v }
    }
}
