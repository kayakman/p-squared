import SwiftUI

/// Mixer, drum machine, looper and tuner: the "Mixer" and "Tools" pages of the Prime app.
struct ToolsView: View {
    enum Tab: String { case mixer, drum, looper, tuner }

    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var tab: Tab = .mixer

    var body: some View {
        VStack(spacing: 0) {
            Picker("", selection: $tab) {
                Text("Mezclador").tag(Tab.mixer)
                Text("Caja de ritmos").tag(Tab.drum)
                Text("Looper").tag(Tab.looper)
                Text("Afinador").tag(Tab.tuner)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .frame(width: 520)
            .padding()
            Divider()
            Group {
                switch tab {
                case .mixer: MixerPanel()
                case .drum: DrumPanel()
                case .looper: LooperPanel()
                case .tuner: TunerPanel()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            HStack {
                if let error = store.error { Text(error).foregroundStyle(.red).lineLimit(2) }
                Spacer()
                Button("Cerrar") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            .padding()
        }
        .frame(width: 760, height: 560)
    }
}

// MARK: helpers shared by the panels

private extension Store {
    func raw(_ key: String) -> Int { globals?.settings[key]?.raw ?? 0 }
    func isOn(_ key: String) -> Bool { raw(key) == 1 }
}

/// Fader position (0-72) to dB as the pedal shows it.
private func faderDb(_ raw: Double) -> Double { raw * 0.5 - 30 }

private func faderText(_ raw: Double) -> String {
    let db = faderDb(raw.rounded())
    return db == 0 ? "0 dB" : String(format: "%+.1f dB", db)
}

private func panText(_ raw: Int) -> String {
    raw == 50 ? "C" : raw < 50 ? "L\(50 - raw)" : "R\(raw - 50)"
}

/// A vertical fader that only writes to the pedal when released.
struct VerticalFader: View {
    let value: Int
    let range: ClosedRange<Double>
    var disabled = false
    let commit: (Int) -> Void
    @State private var local: Double?

    var body: some View {
        GeometryReader { geo in
            let h = geo.size.height - 22
            let v = local ?? Double(value)
            let y = h * (1 - (v - range.lowerBound) / (range.upperBound - range.lowerBound))
            // 0 dB mark
            let zero = h * (1 - (60 - range.lowerBound) / (range.upperBound - range.lowerBound))
            ZStack(alignment: .top) {
                Capsule().fill(.quaternary).frame(width: 6).frame(maxHeight: .infinity).padding(.vertical, 11)
                Capsule().fill(disabled ? AnyShapeStyle(.tertiary) : AnyShapeStyle(Palette.accent))
                    .frame(width: 6, height: max(0, h - y)).offset(y: y + 11)
                Rectangle().fill(.secondary).frame(width: 18, height: 1).offset(y: zero + 11)
                RoundedRectangle(cornerRadius: 4)
                    .fill(.background)
                    .shadow(radius: 1.5)
                    .overlay(Rectangle().fill(.secondary).frame(height: 1))
                    .frame(width: 34, height: 22)
                    .offset(y: y)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { g in
                guard !disabled else { return }
                let frac = 1 - min(max((g.location.y - 11) / h, 0), 1)
                local = (range.lowerBound + frac * (range.upperBound - range.lowerBound)).rounded()
            }.onEnded { _ in
                if let l = local, Int(l) != value { commit(Int(l)) }
                local = nil
            })
        }
        .opacity(disabled ? 0.5 : 1)
    }

    var shown: Double { local ?? Double(value) }
}

// MARK: mixer

struct MixerPanel: View {
    @Environment(Store.self) private var store

    private let channels: [(key: String, label: LocalizedStringKey, icon: String)] = [
        ("vocal", "Voz", "mic"),
        ("bluetooth", "Bluetooth", "dot.radiowaves.left.and.right"),
        ("usb", "USB", "cable.connector"),
        ("instrument", "Instrumento", "guitars"),
    ]

    var body: some View {
        let stereo = store.raw("output") == 1
        HStack(alignment: .top, spacing: 14) {
            ForEach(channels, id: \.key) { c in
                ChannelStrip(key: c.key, label: c.label, icon: c.icon, stereo: stereo)
            }
            Divider()
            MasterStrip(stereo: stereo)
        }
        .padding(20)
    }
}

private struct ChannelStrip: View {
    @Environment(Store.self) private var store
    let key: String
    let label: LocalizedStringKey
    let icon: String
    let stereo: Bool
    @State private var dragging: Int?

    var body: some View {
        let muted = store.isOn("\(key) mute")
        let level = store.raw("\(key) level")
        VStack(spacing: 10) {
            Label(label, systemImage: icon).font(.headline).labelStyle(.titleAndIcon)
            Text(faderText(Double(level))).monospacedDigit().foregroundStyle(muted ? .secondary : .primary)
            VerticalFader(value: level, range: 0...72, disabled: muted) { v in
                Task { await store.setGlobal("\(key) level", String(format: "%.1f", faderDb(Double(v)))) }
            }
            .frame(width: 60)
            MuteButton(muted: muted) { Task { await store.setGlobal("\(key) mute", muted ? "off" : "on") } }
            PanControl(value: store.raw("\(key) pan"), enabled: stereo) { v in
                Task { await store.setGlobal("\(key) pan", String(v)) }
            }
        }
        .frame(width: 104)
    }
}

private struct MasterStrip: View {
    @Environment(Store.self) private var store
    let stereo: Bool

    var body: some View {
        let muted = store.isOn("master mute")
        let linked = store.isOn("master link")
        VStack(spacing: 10) {
            Label("Master", systemImage: "speaker.wave.3").font(.headline)
            HStack(spacing: 4) {
                fader("left", "L", muted: muted, linked: linked)
                fader("right", "R", muted: muted || !stereo, linked: linked)
            }
            HStack {
                MuteButton(muted: muted) { Task { await store.setGlobal("master mute", muted ? "off" : "on") } }
                Toggle(isOn: Binding(get: { linked }, set: { on in Task { await store.setGlobal("master link", on ? "on" : "off") } })) {
                    Image(systemName: "link")
                }
                .toggleStyle(.button)
                .help("Enlaza los faders L y R")
            }
            Picker("", selection: Binding(get: { stereo ? 1 : 0 }, set: { v in Task { await store.setGlobal("output", v == 1 ? "stereo" : "mono") } })) {
                Text("Mono").tag(0)
                Text("Estéreo").tag(1)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .frame(width: 150)
        }
        .frame(width: 170)
    }

    private func fader(_ side: String, _ label: String, muted: Bool, linked: Bool) -> some View {
        let value = store.raw("master \(side)")
        return VStack(spacing: 6) {
            Text(faderText(Double(value))).font(.caption).monospacedDigit()
            VerticalFader(value: value, range: 0...72, disabled: muted) { v in
                let db = String(format: "%.1f", faderDb(Double(v)))
                // Linked faders move together, as on the Prime app.
                Task {
                    if linked && stereo { await store.mixer(["master", db]) } else { await store.setGlobal("master \(side)", db) }
                }
            }
            .frame(width: 60)
            Text(label).font(.caption).foregroundStyle(.secondary)
        }
    }
}

private struct MuteButton: View {
    let muted: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: muted ? "speaker.slash.fill" : "speaker.wave.2")
                .frame(width: 22)
        }
        .tint(muted ? .red : nil)
        .buttonStyle(.bordered)
        .help(muted ? "Silenciado: pulsa para activar" : "Silenciar")
    }
}

private struct PanControl: View {
    let value: Int
    let enabled: Bool
    let commit: (Int) -> Void
    @State private var local: Double = 50

    var body: some View {
        VStack(spacing: 2) {
            Slider(value: $local, in: 0...100) { editing in
                if !editing, Int(local.rounded()) != value { commit(Int(local.rounded())) }
            }
            .controlSize(.mini)
            Text("Pan \(panText(Int(local.rounded())))").font(.caption).monospacedDigit().foregroundStyle(.secondary)
        }
        .disabled(!enabled)
        .help(enabled ? "Panorama" : "El panorama solo se aplica en estéreo")
        .onAppear { local = Double(value) }
        .onChange(of: value) { _, v in local = Double(v) }
    }
}

// MARK: drum machine

struct DrumPanel: View {
    @Environment(Store.self) private var store
    @State private var taps: [Date] = []

    var body: some View {
        let patterns = store.catalog?.drumPatterns ?? []
        let pattern = store.raw("drum pattern")
        let bpm = store.raw("drum bpm")
        VStack(spacing: 24) {
            HStack(spacing: 16) {
                Button { Task { await store.drum(play: true) } } label: {
                    Label("Play", systemImage: "play.fill").frame(width: 90)
                }
                .controlSize(.large)
                .buttonStyle(.borderedProminent)
                .tint(store.drumPlaying == true ? .green : Palette.accent)
                Button { Task { await store.drum(play: false) } } label: {
                    Label("Stop", systemImage: "stop.fill").frame(width: 90)
                }
                .controlSize(.large)
                .buttonStyle(.bordered)
            }
            Text("Los ritmos 57 a 60 son metrónomos. En el pedal: B+C a la vez entra en modo Drummer & Looper; D arranca y para, C marca el tempo.")
                .font(.caption).foregroundStyle(.secondary).frame(width: 520)
            Form {
                Picker("Ritmo", selection: Binding(get: { pattern }, set: { i in Task { await store.setGlobal("drum pattern", String(i + 1)) } })) {
                    ForEach(Array(patterns.enumerated()), id: \.0) { i, name in
                        Text("\(i + 1) · \(name)").tag(i)
                    }
                }
                LabeledContent("Tempo") {
                    HStack {
                        Stepper(value: Binding(get: { bpm }, set: { v in Task { await store.setGlobal("drum bpm", String(v)) } }), in: 40...260) {
                            Text("\(bpm) BPM").monospacedDigit().frame(width: 80, alignment: .trailing)
                        }
                        Button("Tap") { tap() }
                            .help("Pulsa al ritmo (al menos 3 veces) para fijar el tempo")
                    }
                }
                GlobalSlider(key: "drum level", label: String(localized: "Volumen"), value: Double(store.raw("drum level")), db: false)
            }
            .formStyle(.grouped)
            .frame(width: 520)
        }
        .padding(.top, 20)
    }

    /// Tap tempo: average of the last taps, sent once there are at least three.
    private func tap() {
        let now = Date()
        taps = taps.filter { now.timeIntervalSince($0) < 3 } + [now]
        guard taps.count >= 3 else { return }
        let gaps = zip(taps.dropFirst(), taps).map { $0.timeIntervalSince($1) }
        let bpm = Int((60 / (gaps.reduce(0, +) / Double(gaps.count))).rounded())
        Task { await store.setGlobal("drum bpm", String(min(max(bpm, 40), 260))) }
    }
}

// MARK: looper

struct LooperPanel: View {
    @Environment(Store.self) private var store
    @State private var confirmClear = false
    @State private var saving = false

    var body: some View {
        let song = store.raw("looper song")
        VStack(spacing: 22) {
            HStack(spacing: 12) {
                transport("rec", "Grabar / Doblar", "record.circle", tint: .red)
                transport("play", "Reproducir", "play.fill")
                transport("stop", "Parar", "stop.fill")
                transport("undo", "Deshacer", "arrow.uturn.backward")
                Button { confirmClear = true } label: {
                    VStack { Image(systemName: "trash").font(.title2); Text("Borrar loop").font(.caption) }.frame(width: 84, height: 54)
                }
                .buttonStyle(.bordered)
            }
            Text("Hasta 8 minutos por loop y 10 canciones. En el pedal (modo Drummer & Looper): A graba, reproduce y dobla; B para y, mantenido, borra.")
                .font(.caption).foregroundStyle(.secondary).frame(width: 520)
            if let a = store.looperAction {
                Text("Última orden: \(actionName(a))").font(.caption).foregroundStyle(.secondary)
            }
            Form {
                Picker("Canción", selection: Binding(get: { song }, set: { v in Task { await store.setGlobal("looper song", String(v)) } })) {
                    ForEach(1...10, id: \.self) { n in
                        let s = store.songs.first { $0.slot == n }
                        Text(s?.used == true ? "S\(n % 10) · \(s!.name)" : "S\(n % 10) · —").tag(n)
                    }
                }
                Toggle("Sincronizar con la caja de ritmos", isOn: Binding(get: { store.isOn("looper sync") }, set: { on in Task { await store.setGlobal("looper sync", on ? "on" : "off") } }))
                    .help("Con la sincronización, al grabar la caja de ritmos cuenta un compás y arranca con el loop")
                GlobalSlider(key: "looper level", label: String(localized: "Volumen"), value: Double(store.raw("looper level")), db: false)
                LabeledContent("Guardar lo grabado") {
                    Button("Guardar en una canción…") { saving = true }
                        .disabled(!store.songs.contains { !$0.used })
                }
            }
            .formStyle(.grouped)
            .frame(width: 520)
        }
        .padding(.top, 20)
        .task { await store.reloadSongs() }
        .confirmationDialog("¿Borrar el loop grabado?", isPresented: $confirmClear) {
            Button("Borrar", role: .destructive) { Task { await store.looper("clear") } }
        } message: {
            Text("Se pierde lo que haya en el looper. Las canciones guardadas no se tocan.")
        }
        .sheet(isPresented: $saving) { SaveLoopSheet() }
    }

    private func transport(_ action: String, _ label: LocalizedStringKey, _ icon: String, tint: Color? = nil) -> some View {
        Button { Task { await store.looper(action) } } label: {
            VStack { Image(systemName: icon).font(.title2).foregroundStyle(tint ?? .primary); Text(label).font(.caption) }
                .frame(width: 84, height: 54)
        }
        .buttonStyle(.bordered)
    }

    private func actionName(_ a: String) -> String {
        switch a {
        case "rec": return String(localized: "Grabar / Doblar")
        case "play": return String(localized: "Reproducir")
        case "stop": return String(localized: "Parar")
        case "undo": return String(localized: "Deshacer")
        case "clear": return String(localized: "Borrar loop")
        default: return a
        }
    }
}

// MARK: tuner

struct TunerPanel: View {
    @Environment(Store.self) private var store

    var body: some View {
        let ref = 430 + store.raw("tuner ref")
        VStack(spacing: 22) {
            TunerDisplay(reading: store.tuner)
                .frame(width: 520, height: 180)
            if let w = store.tunerWarning {
                Label(w, systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(.orange).frame(width: 520)
            }
            Text("Toca una cuerda al aire. Mientras este panel está abierto, el pedal muestra su afinador; la nota llega por Bluetooth, aunque el pedal esté conectado por USB. En el pedal: mantén pulsado cualquier pedal para afinar y púlsalo otra vez para salir.")
                .font(.caption).foregroundStyle(.secondary).frame(width: 520)
            Form {
                LabeledContent("Referencia (La)") {
                    Stepper(value: Binding(get: { ref }, set: { v in Task { await store.setGlobal("tuner ref", String(v)) } }), in: 430...445) {
                        Text("\(ref) Hz").monospacedDigit().frame(width: 70, alignment: .trailing)
                    }
                }
                Toggle("Silenciar al afinar", isOn: Binding(get: { store.isOn("tuner mute") }, set: { on in Task { await store.setGlobal("tuner mute", on ? "on" : "off") } }))
                    .help("La salida del pedal se silencia mientras el afinador está en pantalla")
            }
            .formStyle(.grouped)
            .frame(width: 520)
        }
        .padding(.top, 20)
        .task { await store.runTuner() }
    }
}

/// Nearest note and a row of 21 marks from -50 to +50 cents, as the pedal reports them.
private struct TunerDisplay: View {
    let reading: TunerReading?

    var body: some View {
        let on = reading?.signal == true
        let offset = reading?.offset ?? 10
        let tint: Color = !on ? .secondary : reading!.inTune ? .green : abs(offset - 10) <= 2 ? .yellow : .orange
        VStack(spacing: 14) {
            Text(on ? (reading!.note ?? "").replacingOccurrences(of: "#", with: "♯") : "—")
                .font(.system(size: 72, weight: .semibold, design: .rounded))
                .foregroundStyle(tint)
                .frame(height: 84)
            HStack(spacing: 5) {
                ForEach(0...20, id: \.self) { i in
                    RoundedRectangle(cornerRadius: 2)
                        .fill(on && i == offset ? AnyShapeStyle(tint) : i == 10 ? AnyShapeStyle(.secondary) : AnyShapeStyle(.quaternary))
                        .frame(width: 14, height: i == 10 ? 34 : on && i == offset ? 30 : 20)
                }
            }
            .animation(.easeOut(duration: 0.12), value: offset)
            HStack {
                Text("♭")
                Spacer()
                Text(status).font(.headline).foregroundStyle(on ? tint : .secondary)
                Spacer()
                Text("♯")
            }
            .font(.title3)
            .foregroundStyle(.secondary)
            .frame(width: 400)
        }
    }

    private var status: String {
        guard let r = reading, r.signal, let c = r.cents else { return String(localized: "Sin señal: toca una cuerda") }
        return r.inTune ? String(localized: "Afinado") : String(format: "%+d cents", c)
    }
}

private struct SaveLoopSheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var slot = 0
    @State private var name = ""

    var body: some View {
        let free = store.songs.filter { !$0.used }
        Form {
            Picker("Canción", selection: $slot) {
                ForEach(free, id: \.slot) { s in Text("S\(s.slot % 10)").tag(s.slot) }
            }
            TextField("Nombre", text: $name)
                .onChange(of: name) { _, n in if n.count > 20 { name = String(n.prefix(20)) } }
            Text("Solo se ofrecen canciones vacías: una guardada no se sobrescribe.").font(.caption).foregroundStyle(.secondary)
            HStack {
                Spacer()
                Button("Cancelar", role: .cancel) { dismiss() }
                Button("Guardar") {
                    let target = slot, title = name
                    dismiss()
                    Task { await store.saveLoop(slot: target, name: title) }
                }
                .keyboardShortcut(.defaultAction)
                .disabled(slot == 0 || name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .formStyle(.grouped)
        .frame(width: 380)
        .onAppear { slot = free.first?.slot ?? 0 }
    }
}
