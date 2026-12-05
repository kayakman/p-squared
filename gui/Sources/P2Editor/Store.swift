import AppKit
import Foundation
import Observation

/// App state. Every change goes through the p2 CLI (serve mode) and is read back from the pedal.
@MainActor
@Observable
final class Store {
    let client = P2Client()

    var catalog: Catalog?
    var config: WriteConfig?
    var names: [PresetName] = []
    var preset: Preset?
    /// Contents of every preset, for searching inside them.
    var details: [Int: Preset] = [:]
    var globals: Globals?
    var files: [String: [UserFile]] = [:]
    var info: DeviceInfo?

    var selectedPosition: Int?
    var dirty = false
    /// A preset the user picked while there were unsaved changes (waiting for save/discard).
    var switchRequest: PresetName?
    /// The edited preset as it was when the pedal switched to another preset on its own:
    /// the pedal drops unsaved edits, the app can put them back.
    var lostEdits: Preset?
    static weak var current: Store?
    var busy = false
    var connected = false
    var message: String?
    var error: String?

    private var pollTask: Task<Void, Never>?
    private var releaseTask: Task<Void, Never>?

    var canWriteCurrent: Bool {
        guard let p = preset, let c = config else { return false }
        return c.canWrite(p.slot)
    }

    var selectedModule: Module? {
        preset?.chain.first { $0.position == selectedPosition }
    }

    // MARK: loading

    func start() {
        Store.current = self
        Task { await loadAll() }
        let nc = NotificationCenter.default
        nc.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.becameActive() }
        }
        nc.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.resignedActive() }
        }
        startPolling()
    }

    func loadAll() async {
        await perform(quiet: true) {
            if self.catalog == nil { self.catalog = try await self.client.decode(Catalog.self, ["catalog"]) }
            self.config = try await self.client.decode(WriteConfig.self, ["config"])
            self.info = try await self.client.decode(DeviceInfo.self, ["info"])
            self.names = try await self.client.decode([PresetName].self, ["list"])
            self.files = try await self.client.decode([String: [UserFile]].self, ["files"])
            try await self.reloadActive()
            self.connected = true
        }
        await loadDetails()
    }

    func loadDetails() async {
        guard let all = try? await client.decode([Preset].self, ["dump"]) else { return }
        details = Dictionary(uniqueKeysWithValues: all.map { ($0.index, $0) })
        if let p = preset { details[p.index] = p }
    }

    /// Reads the active preset from the pedal (the editor always shows the active preset).
    func reloadActive() async throws {
        let g = try await client.decode(Globals.self, ["globals"])
        globals = g
        guard let slot = g.currentPreset else { return }
        let p = try await client.decode(Preset.self, ["get", slot])
        let demo = UserDefaults.standard.integer(forKey: "demoModule") // launch arguments arrive as text
        if preset == nil, demo > 0 {
            selectedPosition = demo // screenshots: start with a given module selected
        }
        if p.index != preset?.index, preset != nil {
            // Switched away (on the pedal) with unsaved edits: keep them so they can be recovered.
            if dirty, let old = preset, switchRequest == nil { lostEdits = old }
            selectedPosition = p.chain.first?.position
            dirty = false
        }
        preset = p
        details[p.index] = p
        if selectedModule == nil { selectedPosition = p.chain.first?.position }
    }

    private func reloadNames() async throws {
        names = try await client.decode([PresetName].self, ["list"])
    }

    // MARK: pedal following and USB release

    private func startPolling() {
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                guard let self, NSApplication.shared.isActive, !self.busy, self.paramInFlight == false else { continue }
                // The preset may have been changed on the pedal itself.
                if let g = try? await self.client.decode(Globals.self, ["globals"]) {
                    self.globals = g
                    self.connected = true
                    if g.currentIndex != self.preset?.index { try? await self.reloadActive() }
                } else {
                    self.connected = false
                }
            }
        }
    }

    private func becameActive() {
        releaseTask?.cancel()
        Task { try? await reloadActive() }
    }

    /// When the app is in the background for a while, let go of the USB device
    /// so another p2 process can talk to the pedal.
    private func resignedActive() {
        releaseTask?.cancel()
        releaseTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(15))
            guard let self, !Task.isCancelled, !NSApplication.shared.isActive else { return }
            await self.client.releaseDevice()
        }
    }

    // MARK: actions

    /// Runs an operation showing progress and errors; reloads the active preset afterwards.
    func perform(quiet: Bool = false, reload: Bool = false, _ op: @escaping () async throws -> Void) async {
        busy = true
        defer { busy = false }
        do {
            try await op()
            if reload { try await reloadActive() }
            error = nil
        } catch {
            self.error = error.localizedDescription
            if !quiet { try? await reloadActive() }
        }
    }

    /// Asks before leaving a preset with unsaved changes.
    func requestSelect(_ name: PresetName) {
        if dirty { switchRequest = name } else { Task { await select(name) } }
    }

    /// `target` is captured when the button is pressed: the alert clears `switchRequest` as it closes.
    func resolveSwitch(to target: PresetName, save: Bool) async {
        switchRequest = nil
        if save {
            await self.save(name: nil)
            guard error == nil else { return } // not saved: stay on the edited preset
        }
        await select(target)
    }

    /// Writes the edits the pedal dropped back into their preset and saves it.
    func recoverLostEdits(_ p: Preset) async {
        lostEdits = nil
        await perform(reload: true) {
            struct M: Encodable { let type: Int; let modelId: Int?; let userFile: String?; let enabled: Bool; let raw: [Int] }
            struct T: Encodable { let chain: [M] }
            let chain = p.chain.map { m in
                m.modelId == 200
                    ? M(type: m.type, modelId: nil, userFile: m.userFile, enabled: m.enabled, raw: m.raw)
                    : M(type: m.type, modelId: m.modelId, userFile: nil, enabled: m.enabled, raw: m.raw)
            }
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("p2-recover-\(p.slot).json")
            try JSONEncoder().encode(T(chain: chain)).write(to: url)
            _ = try await self.client.run(["apply", p.slot, url.path, "--select", "--save"])
            self.dirty = false
            self.message = String(localized: "Cambios de \(p.slot) recuperados y guardados")
        }
    }

    func select(_ name: PresetName) async {
        await perform(reload: true) {
            _ = try await self.client.run(["select", name.slot])
            self.dirty = false
        }
    }

    func setEnabled(_ m: Module, _ on: Bool) async {
        guard let p = preset else { return }
        await perform(reload: true) {
            _ = try await self.client.run([on ? "on" : "off", p.slot, String(m.position)])
            self.dirty = true
        }
    }

    func setModel(_ m: Module, _ model: String) async {
        guard let p = preset else { return }
        await perform(reload: true) {
            _ = try await self.client.run(["model", p.slot, String(m.position), model])
            self.dirty = true
        }
    }

    func add(type: ModuleType, model: String) async {
        guard let p = preset else { return }
        await perform(reload: true) {
            _ = try await self.client.run(["add", p.slot, type.key, model])
            self.dirty = true
            self.selectedPosition = p.chain.count + 1
        }
    }

    func remove(_ m: Module) async {
        guard let p = preset else { return }
        await perform(reload: true) {
            _ = try await self.client.run(["rm", p.slot, String(m.position)])
            self.dirty = true
            self.selectedPosition = max(1, m.position - 1)
        }
    }

    func move(position: Int, to: Int) async {
        guard let p = preset, position != to else { return }
        await perform(reload: true) {
            _ = try await self.client.run(["move", p.slot, String(position), String(to)])
            self.dirty = true
            self.selectedPosition = to
        }
    }

    func save(name: String?) async {
        guard let p = preset else { return }
        await perform(reload: true) {
            var args = ["save", p.slot]
            if let n = name, n != p.name { args += ["--name", n] }
            _ = try await self.client.run(args)
            self.dirty = false
            try await self.reloadNames()
            self.message = String(localized: "\(p.slot) guardado")
        }
    }

    func copy(to dest: PresetName) async {
        guard let p = preset else { return }
        await perform(reload: true) {
            _ = try await self.client.run(["copy", p.slot, dest.slot])
            try await self.reloadNames()
            self.details[dest.index] = try await self.client.decode(Preset.self, ["get", dest.slot])
            self.message = String(localized: "\(p.slot) copiado en \(dest.slot)")
        }
    }

    func restore(from url: URL) async {
        guard let p = preset else { return }
        await perform(reload: true) {
            _ = try await self.client.run(["restore", p.slot, url.path])
            self.dirty = false
            try await self.reloadNames()
            self.message = String(localized: "\(p.slot) restaurado desde \(url.lastPathComponent)")
        }
    }

    func backup() async {
        await perform {
            struct R: Decodable { let file: String; let presets: Int; let missingFileNames: [String] }
            let r = try await self.client.decode(R.self, ["backup"])
            let where_ = (r.file as NSString).abbreviatingWithTildeInPath
            self.message = String(localized: "Copia de \(r.presets) presets en \(where_)") +
                (r.missingFileNames.isEmpty ? "" : " " + String(localized: "Sin nombre del IR incrustado: \(r.missingFileNames.joined(separator: ", "))"))
        }
    }

    // MARK: locking presets (configuration file, no pedal involved)

    func setLocked(_ slot: String, _ locked: Bool) async {
        await perform {
            _ = try await self.client.run([locked ? "lock" : "unlock", slot])
            self.config = try await self.client.decode(WriteConfig.self, ["config"])
            self.message = locked ? String(localized: "\(slot) bloqueado") : String(localized: "\(slot) desbloqueado")
        }
    }

    // MARK: user files (IR / GNR)

    /// CLI kind → key in the `p2 files` result.
    static let fileKinds: [(kind: String, listKey: String, label: String)] = [
        ("gir", "gir", "IR (GIR)"), ("drive", "gnrDrive", "GNR Drive"),
        ("preamp", "gnrPreamp", "GNR Pre-Amp"), ("entire", "gnrEntire", "GNR Entire"),
    ]

    func reloadFiles() async throws {
        files = try await client.decode([String: [UserFile]].self, ["files"])
    }

    func downloadFile(kind: String, slot: Int, to url: URL) async {
        await perform {
            _ = try await self.client.run(["file", "get", kind, String(slot), url.path])
            self.message = String(localized: "Guardado en \(url.path)")
        }
    }

    func uploadFile(kind: String, slot: Int, from url: URL, name: String) async {
        await perform {
            struct R: Decodable { let verified: Bool }
            let r = try await self.client.decode(R.self, ["file", "put", kind, String(slot), url.path, "--name", name])
            try await self.reloadFiles()
            self.message = r.verified ? String(localized: "\(name) subido al hueco \(slot) (comprobado)") : String(localized: "Subido, pero la comprobación no coincide")
        }
    }

    func renameFile(kind: String, slot: Int, to name: String) async {
        await perform {
            _ = try await self.client.run(["file", "rename", kind, String(slot), name])
            try await self.reloadFiles()
            self.message = String(localized: "Hueco \(slot) renombrado a \(name)")
        }
    }

    func deleteFile(kind: String, slot: Int) async {
        await perform {
            _ = try await self.client.run(["file", "rm", kind, String(slot)])
            try await self.reloadFiles()
            self.message = String(localized: "Hueco \(slot) borrado (queda una copia en backups/auto/files)")
        }
    }

    func setGlobal(_ key: String, _ value: String) async {
        await perform {
            _ = try await self.client.run(["global"] + key.split(separator: " ").map(String.init) + [value])
            self.globals = try await self.client.decode(Globals.self, ["globals"])
        }
    }

    // MARK: mixer, drum machine and looper

    /// What the pedal last reported (it does not say on request, only when it changes).
    var drumPlaying: Bool?
    var looperStatus: Int?
    var looperAction: String?
    var songs: [LooperSong] = []

    /// Mixer shortcuts that touch several settings at once (e.g. both master faders).
    func mixer(_ args: [String]) async {
        await perform {
            _ = try await self.client.run(["mixer"] + args)
            self.globals = try await self.client.decode(Globals.self, ["globals"])
        }
    }

    func drum(play: Bool) async {
        await perform(quiet: true) {
            let r = try await self.client.decode(DrumReply.self, ["drum", play ? "play" : "stop"])
            self.drumPlaying = r.playing
        }
    }

    func looper(_ action: String) async {
        await perform(quiet: true) {
            let r = try await self.client.decode(LooperReply.self, ["looper", action])
            self.looperAction = r.action
            self.looperStatus = r.status
        }
    }

    func reloadSongs() async {
        await perform(quiet: true) {
            self.songs = try await self.client.decode([LooperSong].self, ["looper", "songs"])
        }
    }

    func saveLoop(slot: Int, name: String) async {
        await perform(quiet: true) {
            _ = try await self.client.run(["looper", "save", String(slot), name])
            self.songs = try await self.client.decode([LooperSong].self, ["looper", "songs"])
            self.message = String(localized: "Loop guardado en la canción \(slot)")
        }
    }

    // MARK: AI presets

    var aiReply: AiReply?
    var aiRunning = false

    /// Asks `p2 ai` for presets (it can take half a minute); nothing is written to the pedal.
    func aiGenerate(request: String, instrument: String, count: Int, fromCurrent: Bool) async {
        aiRunning = true
        defer { aiRunning = false }
        var args = ["ai", request, "--variants", String(count), "--instrument", instrument]
        if fromCurrent, let p = preset { args += ["--from", p.slot] }
        do {
            aiReply = try await client.decode(AiReply.self, args)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Loads a variant into the active preset, unsaved, as an edit would.
    func aiTry(_ i: Int) async {
        guard let r = aiReply, i < r.files.count, let p = preset else { return }
        await perform(reload: true) {
            _ = try await self.client.run(["apply", p.slot, r.files[i]])
            self.dirty = true
            self.message = String(localized: "\(r.variants[i].name) cargado en \(p.slot), sin guardar")
        }
    }

    // MARK: tuner

    /// Latest tuner report while the tuner panel is open.
    var tuner: TunerReading?
    /// Why there are no tuner reports, if the CLI could not get them.
    var tunerWarning: String?
    /// The pedal shows the tuner because this app asked it to.
    private var tunerShown = false

    /// Whether the app left something running on the pedal (see stopLiveTools).
    var hasLiveTools: Bool {
        tunerShown || drumPlaying == true || looperAction == "rec" || looperAction == "play"
    }

    /// On quit: stops what this app started on the pedal (drum machine, looper) and leaves
    /// the tuner screen. What was started from the footswitches is left alone.
    func stopLiveTools() async {
        if tunerShown { _ = try? await client.run(["tuner", "off"]); tunerShown = false }
        if drumPlaying == true { _ = try? await client.run(["drum", "stop"]); drumPlaying = false }
        if looperAction == "rec" || looperAction == "play" { _ = try? await client.run(["looper", "stop"]); looperAction = "stop" }
    }

    /// Shows the tuner page on the pedal and follows its readings until cancelled.
    /// In the background the pedal goes back to its home screen, so the USB device can be released
    /// (the simulated pedal of the demo copy keeps going: it has no USB device to share).
    func runTuner() async {
        let simulated = ProcessInfo.processInfo.environment["P2_TRANSPORT"] == "sim"
        var shown = false
        var lastReport = Date()
        while !Task.isCancelled {
            if simulated || NSApplication.shared.isActive {
                // The pedal reports several times a second while its tuner is on screen (even
                // with no signal); a silence means it left it (a footswitch, a reconnection).
                if !shown || (tunerWarning == nil && Date().timeIntervalSince(lastReport) > 2) {
                    let r = try? await client.decode(TunerOnReply.self, ["tuner", "on"])
                    shown = r != nil
                    tunerShown = shown
                    tunerWarning = r?.readings == false ? r?.warning : nil
                    lastReport = Date()
                    if !shown { try? await Task.sleep(for: .seconds(1)); continue }
                }
                if let r = try? await client.decode(TunerReply.self, ["tuner", "read"]), let reading = r.reading {
                    tuner = reading
                    lastReport = Date()
                }
                try? await Task.sleep(for: .milliseconds(80))
            } else {
                if shown { _ = try? await client.run(["tuner", "off"]); shown = false; tunerShown = false }
                try? await Task.sleep(for: .milliseconds(500))
            }
        }
        if shown, tunerShown { _ = try? await client.run(["tuner", "off"]); tunerShown = false }
        tuner = nil
        tunerWarning = nil
    }

    // MARK: parameters (coalesced while a slider moves)

    private var pendingParams: [String: (position: Int, name: String, value: String)] = [:]
    private(set) var paramInFlight = false

    /// Queues a parameter change; only the latest value per parameter is sent.
    func setParam(_ m: Module, _ name: String, _ value: String) {
        guard let p = preset else { return }
        pendingParams["\(m.position)/\(name)"] = (m.position, name, value)
        guard !paramInFlight else { return }
        paramInFlight = true
        Task {
            while let (key, change) = pendingParams.first {
                pendingParams.removeValue(forKey: key)
                do {
                    _ = try await client.run(["set", p.slot, String(change.position), change.name, change.value])
                    dirty = true
                    error = nil
                } catch {
                    self.error = error.localizedDescription
                }
            }
            paramInFlight = false
            try? await reloadActive()
        }
    }
}
