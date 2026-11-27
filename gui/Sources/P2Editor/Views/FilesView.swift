import SwiftUI
import UniformTypeIdentifiers

/// IR and capture slots in the pedal, like Mooer Studio's file manager.
struct FilesView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var kind = "gir"
    @State private var renaming: UserFile?
    @State private var newName = ""
    @State private var deleting: UserFile?
    @State private var uploadSlot: Int?
    @State private var pendingUpload: (slot: Int, url: URL)?
    @State private var uploadName = ""

    var body: some View {
        let entry = Store.fileKinds.first { $0.kind == kind }!
        let slots = store.files[entry.listKey] ?? []
        VStack(spacing: 0) {
            Picker("", selection: $kind) {
                ForEach(Store.fileKinds, id: \.kind) { Text($0.label).tag($0.kind) }
            }
            .pickerStyle(.segmented)
            .padding()
            List(slots, id: \.slot) { f in row(f) }
            HStack {
                Text("Antes de sustituir, renombrar o borrar se guarda una copia en backups/auto/files.")
                    .font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button("Cerrar") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            .padding()
        }
        .frame(width: 620, height: 560)
        .overlay { if store.busy { ProgressView().controlSize(.large) } }
        .fileImporter(isPresented: Binding(get: { uploadSlot != nil }, set: { if !$0 { uploadSlot = nil } }),
                      allowedContentTypes: kind == "gir" ? [.wav, UTType(filenameExtension: "gir") ?? .data] : [UTType(filenameExtension: "gnr") ?? .data]) { result in
            if case .success(let url) = result, let slot = uploadSlot {
                pendingUpload = (slot, url)
                uploadName = url.deletingPathExtension().lastPathComponent
            }
            uploadSlot = nil
        }
        .alert("Nombre del fichero", isPresented: Binding(get: { pendingUpload != nil }, set: { if !$0 { pendingUpload = nil } })) {
            TextField("Nombre", text: $uploadName)
            let upload = pendingUpload // captured now: closing the alert clears pendingUpload
            Button("Subir") {
                if let upload { Task { await store.uploadFile(kind: kind, slot: upload.slot, from: upload.url, name: uploadName) } }
                pendingUpload = nil
            }
            Button("Cancelar", role: .cancel) { pendingUpload = nil }
        } message: {
            if let p = pendingUpload, slots.first(where: { $0.slot == p.slot })?.used == true {
                Text("Sustituye a \"\(slots.first { $0.slot == p.slot }!.name)\" en el hueco \(p.slot).")
            }
        }
        .alert("Renombrar", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Nombre", text: $newName)
            let target = renaming
            Button("Renombrar") {
                if let target { Task { await store.renameFile(kind: kind, slot: target.slot, to: newName) } }
                renaming = nil
            }
            Button("Cancelar", role: .cancel) { renaming = nil }
        }
        .confirmationDialog("¿Borrar \"\(deleting?.name ?? "")\" del hueco \(deleting?.slot ?? 0)?",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
            let target = deleting
            Button("Borrar", role: .destructive) {
                if let target { Task { await store.deleteFile(kind: kind, slot: target.slot) } }
                deleting = nil
            }
        } message: {
            Text("Los presets guardados que lo usan llevan su propia copia incrustada.")
        }
    }

    private func row(_ f: UserFile) -> some View {
        let writable = store.config?.canWriteFile(kind, f.slot) ?? false
        return HStack {
            Text("\(f.slot)").monospacedDigit().frame(width: 24, alignment: .trailing).foregroundStyle(.secondary)
            Text(f.used ? f.name : "—").foregroundStyle(f.used ? .primary : .secondary).lineLimit(1)
            Spacer()
            if !writable { Image(systemName: "lock.fill").font(.caption).foregroundStyle(.secondary).help("Protegido en la configuración") }
            if f.used {
                Button { save(f) } label: { Image(systemName: "arrow.down.circle") }.help("Bajar al Mac")
                Button { newName = f.name; renaming = f } label: { Image(systemName: "pencil") }.help("Renombrar").disabled(!writable)
                Button { deleting = f } label: { Image(systemName: "trash") }.help("Borrar").disabled(!writable)
            }
            Button { uploadSlot = f.slot } label: { Image(systemName: "arrow.up.circle") }
                .help(f.used ? Text("Sustituir subiendo otro fichero") : Text("Subir un fichero"))
                .disabled(!writable)
        }
        .buttonStyle(.borderless)
        .disabled(store.busy)
    }

    private func save(_ f: UserFile) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "\(f.name).\(kind == "gir" ? "bin" : "gnr")"
        if panel.runModal() == .OK, let url = panel.url {
            Task { await store.downloadFile(kind: kind, slot: f.slot, to: url) }
        }
    }
}
