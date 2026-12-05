import Foundation

// Shapes of the JSON produced by `p2 … --json` (see src/cli.ts).

/// A JSON scalar that can be a number, a string ("OFF", "0.5") or a bool.
enum Scalar: Decodable, Hashable {
    case number(Double)
    case string(String)
    case bool(Bool)

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else { self = .string(try c.decode(String.self)) }
    }

    var number: Double? { if case .number(let n) = self { return n }; return nil }
    var isOff: Bool { if case .string(let s) = self { return s == "OFF" }; return false }

    var text: String {
        switch self {
        case .number(let n): return Scalar.format(n)
        case .string(let s): return s
        case .bool(let b): return b ? "on" : "off"
        }
    }

    static func format(_ n: Double) -> String {
        n == n.rounded() ? String(Int(n)) : String(format: "%g", n)
    }
}

struct PresetName: Decodable, Identifiable, Hashable {
    let slot: String
    let index: Int
    let name: String
    var id: Int { index }
    var bank: Int { (index - 1) / 4 }
}

struct Param: Decodable, Hashable {
    let name: String
    let value: Scalar
    let unit: String?
    let raw: Int
}

struct Module: Decodable, Identifiable, Hashable {
    let position: Int
    let type: Int
    let module: String
    let enabled: Bool
    let modelId: Int
    let model: String
    let userFile: String?
    let userSlot: Int?
    let params: [Param]
    let raw: [Int]
    var id: Int { position }

    var displayModel: String {
        if let f = userFile { return f }
        if let s = userSlot { return "Fichero \(s)" }
        return model
    }
    var usesUserFile: Bool { modelId == 200 || userSlot != nil }
}

struct Preset: Decodable, Hashable {
    let slot: String
    let index: Int
    let name: String
    let chain: [Module]
}

struct Scale: Decodable, Hashable {
    let name: String
    let min: Double
    let max: Double
    let step: Double
    let raw: String
    let unit: String?
    let off: Bool?
}

struct ModuleType: Decodable, Hashable, Identifiable {
    let type: Int
    let key: String
    let name: String
    let models: [String]
    let userFiles: Bool
    let params: [[Scale]]
    let userFileParams: [Scale]
    var id: Int { type }
}

struct GlobalDef: Decodable, Hashable {
    let key: String
    let label: String
    let kind: String // switch, db, knob, gain, fader, pan, choice, range
    let group: String? // general, mixer, drum, looper
}

struct Catalog: Decodable {
    let modules: [ModuleType]
    let globals: [GlobalDef]
    let inputGainSteps: [String]
    let drumPatterns: [String]?

    func module(_ type: Int) -> ModuleType? { modules.first { $0.type == type } }

    /// Parameter scales for a module as it is in the pedal.
    func scales(for m: Module) -> [Scale] {
        guard let t = module(m.type) else { return [] }
        if m.usesUserFile { return t.userFileParams }
        return m.modelId < t.params.count ? t.params[m.modelId] : []
    }
}

struct GlobalValue: Decodable, Hashable {
    let label: String
    let value: Scalar
    let unit: String?
    let raw: Int
}

struct Globals: Decodable {
    let currentPreset: String?
    let currentIndex: Int
    let bluetoothName: String
    let settings: [String: GlobalValue]
}

struct FileProtection: Decodable {
    let `protected`: [String]
    let writable: [String]?
}

struct WriteConfig: Decodable {
    let file: String
    let exists: Bool
    let `protected`: [String]
    let writable: [String]?
    let files: FileProtection?

    /// kind: gir, drive, preamp, entire.
    func canWriteFile(_ kind: String, _ slot: Int) -> Bool {
        let ref = "\(kind):\(slot)"
        guard let f = files else { return true }
        if f.protected.contains(ref) { return false }
        if let w = f.writable { return w.contains(ref) }
        return true
    }

    func canWrite(_ slot: String) -> Bool {
        if `protected`.contains(slot) { return false }
        if let w = writable { return w.contains(slot) }
        return true
    }
}

struct UserFile: Decodable, Hashable {
    let slot: Int
    let used: Bool
    let name: String
}

struct DeviceInfo: Decodable {
    let device: String
    let version: String
    let firmwareType: String
    let transport: String? // "usb" or "ble"
}

struct LooperSong: Decodable, Hashable {
    let slot: Int
    let used: Bool
    let name: String
}

struct DrumReply: Decodable {
    let playing: Bool
}

struct LooperReply: Decodable {
    let action: String
    let status: Int?
}

/// One tuner report: the nearest note and how far off it is (offset 0-20, 10 = in tune).
struct TunerReading: Decodable, Equatable {
    let signal: Bool
    let note: String?
    let offset: Int?
    let cents: Int?
    let inTune: Bool
}

struct TunerReply: Decodable {
    let reading: TunerReading?
}

/// `readings` is false when the pedal's reports cannot be received (they only come over Bluetooth).
struct TunerOnReply: Decodable {
    let readings: Bool?
    let warning: String?
}

/// `p2 ai`: presets made by Claude, already checked and saved as JSON files.
struct AiReply: Decodable {
    struct Module: Decodable {
        let enabled: Bool?
    }
    struct Variant: Decodable {
        let name: String
        let summary: String
        let chain: [Module]
        /// Each module as text, parameters in the pedal's order.
        let lines: [String]
    }
    let variants: [Variant]
    let notes: String
    let files: [String]
    let rejected: [String]
    let pedal: Bool
}
