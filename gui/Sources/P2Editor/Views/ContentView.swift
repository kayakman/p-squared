import SwiftUI

struct ContentView: View {
    @Environment(Store.self) private var store
    @State private var showGlobals = false
    @State private var showFiles = false
    @State private var showTools = false
    @State private var showAi = false
    // Launch arguments used to stage screenshots (e.g. -demoSheet files).
    @AppStorage("demoSheet") private var demoSheet = ""

    var body: some View {
        NavigationSplitView {
            PresetListView()
                .navigationSplitViewColumnWidth(min: 230, ideal: 260)
        } detail: {
            VStack(spacing: 0) {
                if let error = store.error {
                    Banner(text: error, color: .red) { store.error = nil }
                } else if let message = store.message {
                    Banner(text: message, color: .green) { store.message = nil }
                }
                if store.preset != nil, store.catalog != nil {
                    EditorView()
                } else {
                    ContentUnavailableView {
                        if store.busy {
                            Label("Conectando con el pedal…", systemImage: "cable.connector")
                        } else {
                            Label("Sin pedal", systemImage: "cable.connector")
                        }
                    } description: {
                        if !store.busy { Text("Conecta el Prime P2 por USB o enciéndelo cerca del Mac (Bluetooth), y cierra Prime Studio y la app Prime.") }
                    } actions: {
                        Button("Reintentar") { Task { await store.loadAll() } }
                    }
                }
            }
        }
        .toolbar {
            ToolbarItemGroup {
                if store.busy || store.paramInFlight { ProgressView().controlSize(.small) }
                Button { showAi = true } label: { Label("Crear con IA", systemImage: "sparkles") }
                    .disabled(store.catalog == nil)
                Button { showFiles = true } label: { Label("IR y capturas", systemImage: "waveform.badge.plus") }
                    .disabled(store.files.isEmpty)
                Button { showTools = true } label: { Label("Mezclador, ritmos y looper", systemImage: "slider.vertical.3") }
                    .disabled(store.globals == nil)
                Button { showGlobals = true } label: { Label("Ajustes globales", systemImage: "gearshape") }
                    .disabled(store.globals == nil)
                Button { Task { await store.backup() } } label: { Label("Copia de seguridad", systemImage: "externaldrive.badge.timemachine") }
                Button { Task { await store.loadAll() } } label: { Label("Releer", systemImage: "arrow.clockwise") }
            }
        }
        .navigationSubtitle(subtitle)
        .task(id: store.catalog != nil && store.preset != nil) {
            guard store.catalog != nil, store.preset != nil, !demoSheet.isEmpty else { return }
            try? await Task.sleep(for: .seconds(1))
            switch demoSheet {
            case "files": showFiles = true
            case "globals": showGlobals = true
            case "mixer", "drum", "looper", "tuner": showTools = true
            case "ai": showAi = true
            default: break
            }
        }
        .sheet(isPresented: $showGlobals) { GlobalsView() }
        .sheet(isPresented: $showFiles) { FilesView() }
        .sheet(isPresented: $showAi) { AiView() }
        .sheet(isPresented: $showTools) { ToolsView(tab: ToolsView.Tab(rawValue: demoSheet) ?? .mixer) }
        .alert(unsavedTitle, isPresented: Binding(get: { store.switchRequest != nil }, set: { if !$0 { store.switchRequest = nil } })) {
            let target = store.switchRequest
            Button("Guardar y cambiar") { if let target { Task { await store.resolveSwitch(to: target, save: true) } } }
                .disabled(!store.canWriteCurrent)
            Button("Descartar y cambiar", role: .destructive) { if let target { Task { await store.resolveSwitch(to: target, save: false) } } }
            Button("Cancelar", role: .cancel) { store.switchRequest = nil }
        } message: {
            Text("Si cambias de preset sin guardar, el pedal descarta los cambios.")
        }
        .alert(lostTitle, isPresented: Binding(get: { store.lostEdits != nil }, set: { if !$0 { store.lostEdits = nil } })) {
            let lost = store.lostEdits
            Button("Recuperar y guardar") { if let lost { Task { await store.recoverLostEdits(lost) } } }
            Button("Descartar", role: .destructive) { store.lostEdits = nil }
        } message: {
            Text("Se ha cambiado de preset en el pedal y los cambios sin guardar se han perdido allí. La app los conserva y puede volver a escribirlos y guardarlos.")
        }
    }

    private var unsavedTitle: String {
        String(localized: "Hay cambios sin guardar en \(store.preset?.slot ?? "")")
    }

    private var lostTitle: String {
        String(localized: "Cambios sin guardar en \(store.lostEdits?.slot ?? "")")
    }

    private var subtitle: String {
        let off = String(localized: "desconectado")
        guard let info = store.info else { return store.connected ? "" : off }
        let link = info.transport == "ble" ? "Bluetooth" : info.transport == "sim" ? "Demo" : "USB"
        return "\(info.device) · \(info.version) · \(link)" + (store.connected ? "" : " · " + off)
    }
}

struct Banner: View {
    let text: String
    let color: Color
    let close: () -> Void

    var body: some View {
        HStack(alignment: .top) {
            Text(text).textSelection(.enabled)
            Spacer()
            Button(action: close) { Image(systemName: "xmark") }.buttonStyle(.plain)
        }
        .padding(10)
        .background(color.opacity(0.25))
    }
}

struct PresetListView: View {
    @Environment(Store.self) private var store
    @State private var query = UserDefaults.standard.string(forKey: "demoSearch") ?? ""

    var body: some View {
        let results = store.names.compactMap { p -> (PresetName, [Module])? in
            let r = PresetSearch.match(p, detail: store.details[p.index], catalog: store.catalog, query: query)
            return r.matches ? (p, r.why) : nil
        }
        ScrollViewReader { proxy in
            List {
                ForEach(results, id: \.0.index) { p, why in row(p, why: why).id(p.index) }
            }
            .listStyle(.sidebar)
            .overlay {
                if results.isEmpty && !query.isEmpty {
                    ContentUnavailableView.search(text: query)
                }
            }
            .onChange(of: store.preset?.index) { _, i in
                if let i, query.isEmpty { withAnimation { proxy.scrollTo(i, anchor: .center) } }
            }
            .onAppear {
                if let i = store.preset?.index { proxy.scrollTo(i, anchor: .center) }
            }
        }
        .searchable(text: $query, placement: .sidebar, prompt: "Nombre, ampli, filtro, IR…")
    }

    private func row(_ p: PresetName, why: [Module]) -> some View {
        let active = store.preset?.index == p.index
        let writable = store.config?.canWrite(p.slot) ?? false
        return Button {
            guard !active else { return }
            store.requestSelect(p)
        } label: {
            HStack {
                Text(p.slot).monospacedDigit().frame(width: 34, alignment: .leading).foregroundStyle(.secondary)
                VStack(alignment: .leading, spacing: 1) {
                    Text(p.name.isEmpty ? "—" : p.name).lineLimit(1)
                    if !why.isEmpty {
                        Text(why.map { "\($0.module): \($0.displayModel)" }.joined(separator: " · "))
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer()
                if !writable { Image(systemName: "lock.fill").font(.caption).foregroundStyle(.secondary).help("Bloqueado") }
                if active { Image(systemName: "speaker.wave.2.fill").foregroundStyle(Palette.accent) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            if writable {
                Button { Task { await store.setLocked(p.slot, true) } } label: { Label("Bloquear \(p.slot)", systemImage: "lock") }
            } else {
                Button { Task { await store.setLocked(p.slot, false) } } label: { Label("Desbloquear \(p.slot)", systemImage: "lock.open") }
            }
        }
        .listRowBackground(active ? Palette.highlight : Color.clear)
        .disabled(store.busy)
    }
}
