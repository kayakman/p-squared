import SwiftUI
import UniformTypeIdentifiers

struct EditorView: View {
    @Environment(Store.self) private var store
    @State private var name = ""
    @State private var showCopy = false
    @State private var showRestore = false

    private var configName: String {
        ((store.config?.file ?? "") as NSString).abbreviatingWithTildeInPath
    }

    var body: some View {
        let preset = store.preset!
        let writable = store.canWriteCurrent
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                Text(preset.slot).font(.system(size: 40, weight: .bold)).monospacedDigit()
                TextField("Nombre", text: $name)
                    .font(.title)
                    .textFieldStyle(.plain)
                    .disabled(!writable)
                    .onSubmit { Task { await store.save(name: name) } }
                if store.dirty { Text("sin guardar").font(.caption).padding(4).background(Palette.highlight, in: Capsule()) }
                Spacer()
                Button {
                    Task { await store.setLocked(preset.slot, writable) }
                } label: {
                    Image(systemName: writable ? "lock.open" : "lock.fill")
                }
                .buttonStyle(.borderless)
                .help(writable ? Text("Bloquear este preset") : Text("Desbloquear este preset"))
                Menu {
                    Button("Copiar en otro preset…") { showCopy = true }
                    Button("Restaurar desde una copia…") { showRestore = true }.disabled(!writable)
                } label: { Image(systemName: "ellipsis.circle") }
                    .menuStyle(.borderlessButton).fixedSize()
                let canSave = writable && (store.dirty || name != preset.name)
                Button("Guardar") { Task { await store.save(name: name) } }
                    .keyboardShortcut("s")
                    .buttonStyle(.borderedProminent)
                    .tint(canSave ? Palette.accent : .gray)
                    .disabled(!canSave)
            }
            if !writable {
                HStack {
                    Label("Preset bloqueado: solo lectura.", systemImage: "lock.fill")
                    Button("Desbloquear") { Task { await store.setLocked(preset.slot, false) } }
                        .buttonStyle(.link)
                }
                .font(.callout).foregroundStyle(.secondary)
                .help(configName)
            }
            ChainView(writable: writable)
            Divider()
            if let m = store.selectedModule {
                ModuleEditorView(module: m, writable: writable)
            } else {
                Text(preset.chain.isEmpty ? "Cadena vacía: añade un módulo con +" : "Selecciona un módulo")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .padding(20)
        .onAppear { name = preset.name }
        .onChange(of: preset) { _, p in name = p.name }
        .sheet(isPresented: $showCopy) { CopySheet(source: preset) }
        .fileImporter(isPresented: $showRestore, allowedContentTypes: [.json]) { result in
            if case .success(let url) = result { Task { await store.restore(from: url) } }
        }
    }
}

struct CopySheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let source: Preset
    @State private var dest: Int?

    var body: some View {
        let targets = store.names.filter { $0.index != source.index && (store.config?.canWrite($0.slot) ?? false) }
        VStack(alignment: .leading, spacing: 12) {
            Text("Copiar \(source.slot) \(source.name) en…").font(.headline)
            if targets.isEmpty {
                Text("No hay presets en los que se pueda escribir (revisa p2 config).").foregroundStyle(.secondary)
            } else {
                Picker("Destino", selection: $dest) {
                    Text("Elige…").tag(Int?.none)
                    ForEach(targets) { t in Text("\(t.slot)  \(t.name)").tag(Int?.some(t.index)) }
                }
                Text("Se sobrescribe el preset de destino (queda una instantánea en backups/auto).")
                    .font(.caption).foregroundStyle(.secondary)
            }
            HStack {
                Spacer()
                Button("Cancelar") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Copiar") {
                    if let d = targets.first(where: { $0.index == dest }) { Task { await store.copy(to: d) } }
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
                .disabled(dest == nil)
            }
        }
        .padding(20)
        .frame(width: 420)
    }
}

struct ChainView: View {
    @Environment(Store.self) private var store
    let writable: Bool

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 10) {
                ForEach(store.preset?.chain ?? []) { m in
                    ModuleCard(module: m, selected: m.position == store.selectedPosition, writable: writable)
                        .onTapGesture { store.selectedPosition = m.position }
                        .draggable(String(m.position))
                        .dropDestination(for: String.self) { items, _ in
                            guard writable, let from = items.first.flatMap(Int.init) else { return false }
                            Task { await store.move(position: from, to: m.position) }
                            return true
                        }
                }
                if writable, (store.preset?.chain.count ?? 0) < 20 { AddModuleMenu() }
            }
            .padding(.vertical, 4)
        }
        .scrollIndicators(.visible)
    }
}

struct ModuleCard: View {
    @Environment(Store.self) private var store
    let module: Module
    let selected: Bool
    let writable: Bool

    var body: some View {
        let key = store.catalog?.module(module.type)?.key ?? ""
        let color = ModuleStyle.color(key)
        VStack(spacing: 6) {
            HStack {
                Text("\(module.position)").font(.caption2).foregroundStyle(.secondary)
                Spacer()
                Button {
                    Task { await store.setEnabled(module, !module.enabled) }
                } label: {
                    Image(systemName: "power").foregroundStyle(module.enabled ? color : .secondary)
                }
                .buttonStyle(.plain)
                .disabled(!writable)
                .help(module.enabled ? Text("Apagar") : Text("Encender"))
            }
            Image(systemName: ModuleStyle.symbol(key))
                .font(.system(size: 26))
                .foregroundStyle(module.enabled ? color : .secondary)
            Text(module.module).font(.caption.bold())
            Text(module.displayModel).font(.caption2).lineLimit(1).foregroundStyle(.secondary)
        }
        .padding(8)
        .frame(width: 112, height: 112)
        .background(.quaternary.opacity(module.enabled ? 1 : 0.4), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(selected ? Palette.accent : .clear, lineWidth: 2))
        .opacity(module.enabled ? 1 : 0.7)
    }
}

struct AddModuleMenu: View {
    @Environment(Store.self) private var store
    @State private var open = UserDefaults.standard.bool(forKey: "demoAdd")
    @State private var type: Int? = UserDefaults.standard.integer(forKey: "demoAddType") > 0 ? UserDefaults.standard.integer(forKey: "demoAddType") : nil

    var body: some View {
        Button { open.toggle() } label: {
            VStack(spacing: 6) {
                Image(systemName: "plus").font(.system(size: 26))
                Text("Añadir").font(.caption.bold())
            }
            .frame(width: 112, height: 112)
            .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 10))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .popover(isPresented: $open, arrowEdge: .bottom) { picker }
    }

    /// Module types on the left, their models (and user files) on the right.
    private var picker: some View {
        let types = store.catalog?.modules ?? []
        let current = types.first { $0.type == (type ?? types.first?.type) }
        return HStack(spacing: 0) {
            List(types, selection: $type) { t in
                Label(t.name, systemImage: ModuleStyle.symbol(t.key))
                    .foregroundStyle(ModuleStyle.color(t.key))
                    .tag(t.type)
            }
            .frame(width: 170)
            Divider()
            List {
                if let t = current {
                    ForEach(t.models, id: \.self) { model in
                        Button(model) { add(t, model) }.buttonStyle(.plain)
                    }
                    let files = userFiles(for: t)
                    if !files.isEmpty {
                        Section("IR y capturas") {
                            ForEach(files, id: \.slot) { f in
                                Button("Fichero \(f.slot): \(f.name)") { add(t, "file:\(f.slot)") }.buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
            .frame(width: 240)
        }
        .frame(height: 360)
        .onAppear { if type == nil { type = types.first?.type } }
    }

    private func add(_ t: ModuleType, _ model: String) {
        open = false
        Task { await store.add(type: t, model: model) }
    }

    private func userFiles(for t: ModuleType) -> [UserFile] {
        let kind = ["cab": "gir", "drive": "gnrDrive", "amp": "gnrPreamp", "entire": "gnrEntire"][t.key]
        return kind.flatMap { store.files[$0] }?.filter(\.used) ?? []
    }
}
