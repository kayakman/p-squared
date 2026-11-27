import CoreBluetooth
import Foundation

// p2-ble: Bluetooth LE link to the Mooer Prime P2.
//   p2-ble scan            list nearby BLE devices
//   p2-ble probe [name]    connect, list services/characteristics, send a ping (0x91)
//   p2-ble bridge [name]   connect and pipe bytes (stdin → pedal, notifications → stdout)

// macOS grants Bluetooth to the "responsible" process, which for a tool started from a
// shell or another app is that app (Terminal, the P-Squared app…), often without a
// Bluetooth usage description. Re-launch ourselves disclaiming that responsibility, so the
// permission belongs to p2-ble itself (it embeds NSBluetoothAlwaysUsageDescription).
// The child inherits stdin/stdout/stderr; the parent just waits and passes on the status.
func relaunchDisclaimed() {
    guard ProcessInfo.processInfo.environment["P2BLE_DISCLAIMED"] == nil,
          let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") else { return }
    typealias Disclaim = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
    let disclaim = unsafeBitCast(sym, to: Disclaim.self)
    var attr: posix_spawnattr_t?
    posix_spawnattr_init(&attr)
    _ = disclaim(&attr, 1)
    setenv("P2BLE_DISCLAIMED", "1", 1)
    let path = Bundle.main.executablePath ?? CommandLine.arguments[0]
    var argv: [UnsafeMutablePointer<CChar>?] = CommandLine.arguments.map { strdup($0) } + [nil]
    var pid: pid_t = 0
    guard posix_spawn(&pid, path, nil, &attr, &argv, environ) == 0 else { return }
    for sig in [SIGINT, SIGTERM, SIGHUP] { signal(sig) { s in kill(childPid, s) } }
    childPid = pid
    var status: Int32 = 0
    waitpid(pid, &status, 0)
    exit((status & 0x7f) == 0 ? (status >> 8) & 0xff : 128 + (status & 0x7f))
}
nonisolated(unsafe) var childPid: pid_t = 0
relaunchDisclaimed()

let args = CommandLine.arguments.dropFirst()
let mode = args.first ?? "scan"
let wanted = args.dropFirst().first?.lowercased()

func log(_ s: String) { FileHandle.standardError.write(Data((s + "\n").utf8)) }
func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }

// Same framing as over USB: AA 55 | len u16 LE | cmd | payload | CRC-16 (0x1021, init 0, xorout 0xFFFF, big-endian).
func packet(_ cmd: UInt8, _ payload: [UInt8] = []) -> Data {
    let len = UInt16(1 + payload.count)
    var body: [UInt8] = [UInt8(len & 0xff), UInt8(len >> 8), cmd] + payload
    var crc: UInt16 = 0
    for b in body {
        crc ^= UInt16(b) << 8
        for _ in 0..<8 { crc = (crc & 0x8000) != 0 ? (crc << 1) ^ 0x1021 : crc << 1 }
    }
    crc ^= 0xffff
    body = [0xaa, 0x55] + body + [UInt8(crc >> 8), UInt8(crc & 0xff)]
    return Data(body)
}

final class Probe: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    var central: CBCentralManager!
    var target: CBPeripheral?
    var seen = Set<UUID>()
    var pendingChars = 0
    var writable: [CBCharacteristic] = []

    override init() {
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
    }

    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        switch c.state {
        case .poweredOn:
            log("Bluetooth activo, buscando…")
            c.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        case .unauthorized: log("Sin permiso de Bluetooth para este programa."); exit(2)
        case .poweredOff: log("El Bluetooth del Mac está apagado."); exit(2)
        case .unsupported: log("Bluetooth LE no disponible."); exit(2)
        default: break
        }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData ad: [String: Any], rssi: NSNumber) {
        guard !seen.contains(p.identifier) else { return }
        seen.insert(p.identifier)
        let name = (ad[CBAdvertisementDataLocalNameKey] as? String) ?? p.name ?? "?"
        let services = (ad[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID])?.map(\.uuidString).joined(separator: ",") ?? ""
        let maker = (ad[CBAdvertisementDataManufacturerDataKey] as? Data).map(hex) ?? ""
        print("\(name)\t\(p.identifier)\trssi=\(rssi)\tservicios=\(services)\tfabricante=\(maker)")
        if mode == "probe", target == nil {
            let n = name.lowercased()
            let match = wanted.map { n.contains($0) } ?? (n.contains("p2") || n.contains("mooer") || n.contains("prime"))
            if match {
                target = p
                c.stopScan()
                log("Conectando con \(name)…")
                p.delegate = self
                c.connect(p)
            }
        }
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        log("Conectado. MTU escritura sin respuesta: \(p.maximumWriteValueLength(for: .withoutResponse)), con respuesta: \(p.maximumWriteValueLength(for: .withResponse))")
        p.discoverServices(nil)
    }

    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        log("No se pudo conectar: \(error?.localizedDescription ?? "?")"); exit(3)
    }

    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        for s in p.services ?? [] {
            print("servicio \(s.uuid.uuidString)")
            pendingChars += 1
            p.discoverCharacteristics(nil, for: s)
        }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        for ch in s.characteristics ?? [] {
            var props: [String] = []
            if ch.properties.contains(.read) { props.append("read") }
            if ch.properties.contains(.write) { props.append("write") }
            if ch.properties.contains(.writeWithoutResponse) { props.append("writeNoResp") }
            if ch.properties.contains(.notify) { props.append("notify") }
            if ch.properties.contains(.indicate) { props.append("indicate") }
            print("  característica \(ch.uuid.uuidString) [\(props.joined(separator: ","))] en \(s.uuid.uuidString)")
            if ch.properties.contains(.notify) || ch.properties.contains(.indicate) { p.setNotifyValue(true, for: ch) }
            if ch.properties.contains(.write) || ch.properties.contains(.writeWithoutResponse) { writable.append(ch) }
        }
        pendingChars -= 1
        if pendingChars == 0 {
            // Give subscriptions a moment, then ping through every writable characteristic.
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                for ch in self.writable {
                    let type: CBCharacteristicWriteType = ch.properties.contains(.writeWithoutResponse) ? .withoutResponse : .withResponse
                    log("ping (0x91) por \(ch.uuid.uuidString)")
                    p.writeValue(packet(0x91), for: ch, type: type)
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { log("fin"); exit(0) }
            }
        }
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor ch: CBCharacteristic, error: Error?) {
        print("  ← \(ch.uuid.uuidString): \(ch.value.map(hex) ?? "")")
    }
}

if mode == "bridge" {
    signal(SIGPIPE, SIG_IGN)
    let bridge = Bridge(name: wanted)
    withExtendedLifetime(bridge) { RunLoop.main.run() }
} else {
    let probe = Probe()
    DispatchQueue.main.asyncAfter(deadline: .now() + (mode == "scan" ? 8 : 25)) { log("tiempo agotado"); exit(mode == "scan" ? 0 : 4) }
    withExtendedLifetime(probe) { RunLoop.main.run() }
}
