import SwiftUI

struct ContentView: View {
    @Environment(Store.self) private var store
    @State private var showGlobals = false
    @State private var showFiles = false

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
                        Label(store.busy ? "Conectando con el pedal…" : "Sin pedal", systemImage: "cable.connector")
                    } description: {
                        Text(store.busy ? "" : "Conecta el Prime P2 por USB y cierra Prime Studio y la app Prime.")
                    } actions: {
                        Button("Reintentar") { Task { await store.loadAll() } }
                    }
                }
            }
        }
        .toolbar {
            ToolbarItemGroup {
                if store.busy || store.paramInFlight { ProgressView().controlSize(.small) }
                Button { showFiles = true } label: { Label("IR y capturas", systemImage: "waveform.badge.plus") }
                    .disabled(store.files.isEmpty)
                Button { showGlobals = true } label: { Label("Ajustes globales", systemImage: "gearshape") }
                    .disabled(store.globals == nil)
                Button { Task { await store.backup() } } label: { Label("Copia de seguridad", systemImage: "externaldrive.badge.timemachine") }
                Button { Task { await store.loadAll() } } label: { Label("Releer", systemImage: "arrow.clockwise") }
            }
        }
        .navigationSubtitle(subtitle)
        .sheet(isPresented: $showGlobals) { GlobalsView() }
        .sheet(isPresented: $showFiles) { FilesView() }
    }

    private var subtitle: String {
        guard let info = store.info else { return store.connected ? "" : "desconectado" }
        return "\(info.device) · \(info.version)" + (store.connected ? "" : " · desconectado")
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
    @State private var query = ""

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
            Task { await store.select(p) }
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
                if !writable { Image(systemName: "lock.fill").font(.caption).foregroundStyle(.secondary).help("Protegido en la configuración") }
                if active { Image(systemName: "speaker.wave.2.fill").foregroundStyle(.orange) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(active ? Color.orange.opacity(0.18) : Color.clear)
        .disabled(store.busy)
    }
}
