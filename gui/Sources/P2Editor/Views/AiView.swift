import SwiftUI

/// Presets from a description, made by Claude (`p2 ai`). Variants are tried in the active
/// preset, unsaved, like any edit.
struct AiView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var request = ""
    @AppStorage("aiInstrument") private var instrument = "bass"
    @AppStorage("aiVariants") private var count = 3
    @State private var fromCurrent = false
    @State private var confirmTry: Int?

    var body: some View {
        let slot = store.preset?.slot ?? ""
        VStack(spacing: 0) {
            Form {
                TextField("Describe el sonido", text: $request, prompt: Text("p. ej. Billie Jean: bajo de estudio de los 80, seco y con pegada"), axis: .vertical)
                    .lineLimit(2...4)
                Picker("Instrumento", selection: $instrument) {
                    Text("Bajo").tag("bass")
                    Text("Guitarra").tag("guitar")
                }
                .pickerStyle(.segmented)
                Stepper("Variantes: \(count)", value: $count, in: 1...5)
                Toggle("Partir de \(slot) y modificarlo", isOn: $fromCurrent)
            }
            .formStyle(.grouped)
            .fixedSize(horizontal: false, vertical: true)
            HStack {
                Text("Lo hace Claude, a través de Claude Code, y tarda alrededor de medio minuto. Usa tus IR y capturas. No se escribe nada en el pedal hasta que pruebes una variante.")
                    .font(.caption).foregroundStyle(.secondary)
                Spacer()
                if store.aiRunning { ProgressView().controlSize(.small) }
                Button("Crear") {
                    let text = request, inst = instrument, n = count, base = fromCurrent
                    Task { await store.aiGenerate(request: text, instrument: inst, count: n, fromCurrent: base) }
                }
                .keyboardShortcut(.defaultAction)
                .disabled(request.trimmingCharacters(in: .whitespaces).isEmpty || store.aiRunning)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 12)
            Divider()
            ScrollView {
                if let r = store.aiReply {
                    VStack(alignment: .leading, spacing: 14) {
                        if !r.pedal {
                            Label("Sin pedal: solo modelos del catálogo, sin tus IR ni capturas.", systemImage: "exclamationmark.triangle")
                                .font(.caption).foregroundStyle(.orange)
                        }
                        ForEach(Array(r.variants.enumerated()), id: \.offset) { i, v in variant(i, v, slot: slot) }
                        if !r.notes.isEmpty {
                            Text(r.notes).font(.callout).foregroundStyle(.secondary)
                        }
                    }
                    .padding(20)
                } else {
                    Text(store.aiRunning ? "Pidiendo presets a Claude…" : "Las variantes aparecerán aquí.")
                        .foregroundStyle(.secondary).padding(40)
                }
            }
            .frame(maxHeight: .infinity)
            Divider()
            HStack {
                if let error = store.error { Text(error).foregroundStyle(.red).lineLimit(2) }
                Spacer()
                Button("Cerrar") { dismiss() }
            }
            .padding()
        }
        .frame(width: 760, height: 680)
        .confirmationDialog("Hay cambios sin guardar en \(slot)", isPresented: Binding(get: { confirmTry != nil }, set: { if !$0 { confirmTry = nil } })) {
            let target = confirmTry // captured now: closing the dialog clears it
            Button("Probar y descartarlos", role: .destructive) { if let target { Task { await store.aiTry(target) } } }
        } message: {
            Text("Probar una variante sustituye la cadena actual (sin guardar).")
        }
    }

    private func variant(_ i: Int, _ v: AiReply.Variant, slot: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(v.name).font(.headline)
                Spacer()
                Button("Probar en \(slot)") {
                    if store.dirty { confirmTry = i } else { Task { await store.aiTry(i) } }
                }
                .disabled(!store.canWriteCurrent || store.busy)
                .help(store.canWriteCurrent ? "Carga la variante en \(slot), sin guardar" : "Desbloquea \(slot) (candado) para probar variantes en él")
            }
            Text(v.summary).font(.callout)
            ForEach(Array(v.lines.enumerated()), id: \.offset) { k, line in
                Text("\(k + 1). \(line)")
                    .font(.caption).foregroundStyle(v.chain[k].enabled == false ? .tertiary : .secondary)
                    .lineLimit(2)
            }
        }
        .padding(12)
        .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 8))
    }
}
