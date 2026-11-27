import SwiftUI

struct ModuleEditorView: View {
    @Environment(Store.self) private var store
    let module: Module
    let writable: Bool

    var body: some View {
        let type = store.catalog?.module(module.type)
        let scales = store.catalog?.scales(for: module) ?? []
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                Image(systemName: ModuleStyle.symbol(type?.key ?? ""))
                    .font(.title)
                    .foregroundStyle(ModuleStyle.color(type?.key ?? ""))
                Text(module.module).font(.title2.bold())
                modelPicker(type)
                Toggle("Encendido", isOn: Binding(
                    get: { module.enabled },
                    set: { on in Task { await store.setEnabled(module, on) } }
                ))
                .toggleStyle(.switch)
                .disabled(!writable)
                Spacer()
                Button(role: .destructive) {
                    Task { await store.remove(module) }
                } label: { Label("Quitar", systemImage: "trash") }
                    .disabled(!writable)
            }
            ScrollView {
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 12) {
                    ForEach(Array(zip(module.params.indices, module.params)), id: \.0) { i, p in
                        if i < scales.count {
                            ParamRow(module: module, param: p, scale: scales[i], writable: writable)
                        }
                    }
                }
                .padding(.trailing, 8)
            }
        }
    }

    @ViewBuilder
    private func modelPicker(_ type: ModuleType?) -> some View {
        if let type {
            let files = userFiles(type)
            Menu(module.displayModel) {
                ForEach(type.models, id: \.self) { m in
                    Button(m) { Task { await store.setModel(module, m) } }
                }
                if !files.isEmpty {
                    Divider()
                    ForEach(files, id: \.slot) { f in
                        Button("Fichero \(f.slot): \(f.name)") { Task { await store.setModel(module, "file:\(f.slot)") } }
                    }
                }
            }
            .fixedSize()
            .disabled(!writable)
        }
    }

    private func userFiles(_ t: ModuleType) -> [UserFile] {
        let kind = ["cab": "gir", "drive": "gnrDrive", "amp": "gnrPreamp", "entire": "gnrEntire"][t.key]
        return kind.flatMap { store.files[$0] }?.filter(\.used) ?? []
    }
}

/// One parameter: a slider in the pedal's own units, sent while it moves.
struct ParamRow: View {
    @Environment(Store.self) private var store
    let module: Module
    let param: Param
    let scale: Scale
    let writable: Bool

    @State private var local: Double = 0
    @State private var editing = false
    @State private var lastSent: String?

    var body: some View {
        GridRow {
            Text(param.name).frame(minWidth: 110, alignment: .leading)
            Slider(value: $local, in: scale.min...scale.max) { isEditing in
                editing = isEditing
                if !isEditing { send() }
            }
            .disabled(!writable || param.value.isOff)
            .onChange(of: local) { _, _ in if editing { send() } }
            Text(param.value.isOff ? "OFF" : scale.label((local / scale.step).rounded() * scale.step))
                .monospacedDigit()
                .frame(minWidth: 80, alignment: .trailing)
            if scale.off == true {
                Toggle("OFF", isOn: Binding(
                    get: { param.value.isOff },
                    set: { off in store.setParam(module, param.name, off ? "OFF" : scale.text(defaultOn)) }
                ))
                .disabled(!writable)
            } else {
                Color.clear.frame(width: 1, height: 1)
            }
        }
        .onAppear { sync() }
        .onChange(of: param) { _, _ in if !editing { sync() } }
    }

    private var defaultOn: Double { scale.name == "Low Cut" ? 80 : scale.name == "High Cut" ? 8000 : scale.min }

    private func sync() {
        local = param.value.number ?? scale.min
        lastSent = scale.text(local)
    }

    private func send() {
        let q = (local / scale.step).rounded() * scale.step // keep to the parameter's own steps
        let text = scale.text(q)
        guard text != lastSent else { return }
        lastSent = text
        store.setParam(module, param.name, text)
    }
}
