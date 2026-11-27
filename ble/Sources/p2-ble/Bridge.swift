import CoreBluetooth
import Foundation

/// `p2-ble bridge`: connects to the P2 and pipes bytes: stdin → pedal, pedal notifications → stdout.
/// Prints "READY" on stderr once it can carry data; diagnostics also go to stderr.
final class Bridge: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private var central: CBCentralManager!
    private var peripheral: CBPeripheral?
    private var writeChar: CBCharacteristic?
    private var outbox = Data()
    private var writeType: CBCharacteristicWriteType = .withoutResponse
    private var inFlight = false
    private let wanted: String?
    private let cacheURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent(".config/p2-editor/ble-device")

    init(name: String?) {
        wanted = name?.lowercased()
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
    }

    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        switch c.state {
        case .poweredOn:
            // Reconnect straight away to the pedal used last time, if macOS still knows it.
            if let s = try? String(contentsOf: cacheURL, encoding: .utf8),
               let id = UUID(uuidString: s.trimmingCharacters(in: .whitespacesAndNewlines)),
               let known = c.retrievePeripherals(withIdentifiers: [id]).first {
                connect(known)
            } else {
                c.scanForPeripherals(withServices: nil)
            }
        case .unauthorized: fail("Sin permiso de Bluetooth para p2-ble (Ajustes del Sistema → Privacidad y seguridad → Bluetooth).")
        case .poweredOff: fail("El Bluetooth del Mac está apagado.")
        case .unsupported: fail("Este Mac no tiene Bluetooth LE.")
        default: break
        }
    }

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData ad: [String: Any], rssi: NSNumber) {
        let name = ((ad[CBAdvertisementDataLocalNameKey] as? String) ?? p.name ?? "").lowercased()
        let match = wanted.map { name.contains($0) } ?? (name.contains("p2") || name.contains("prime") || name.contains("mooer"))
        guard match else { return }
        c.stopScan()
        connect(p)
    }

    private func connect(_ p: CBPeripheral) {
        peripheral = p
        p.delegate = self
        central.connect(p)
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        try? FileManager.default.createDirectory(at: cacheURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? p.identifier.uuidString.write(to: cacheURL, atomically: true, encoding: .utf8)
        p.discoverServices(nil)
    }

    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        fail("No se pudo conectar con el pedal: \(error?.localizedDescription ?? "?")")
    }

    func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        fail("El pedal se desconectó.")
    }

    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        for s in p.services ?? [] { p.discoverCharacteristics(nil, for: s) }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error: Error?) {
        let chars = s.characteristics ?? []
        // The data channel: a service with something to notify on and something to write to.
        let notify = chars.filter { $0.properties.contains(.notify) || $0.properties.contains(.indicate) }
        let write = chars.first { $0.properties.contains(.writeWithoutResponse) } ?? chars.first { $0.properties.contains(.write) }
        guard writeChar == nil, !notify.isEmpty, let w = write, !Bridge.isStandard(s.uuid) else { return }
        writeChar = w
        writeType = w.properties.contains(.writeWithoutResponse) ? .withoutResponse : .withResponse
        for n in notify { p.setNotifyValue(true, for: n) }
        log("canal: servicio \(s.uuid.uuidString), escritura \(w.uuid.uuidString), notificación \(notify.map(\.uuid.uuidString).joined(separator: ","))")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            log("READY")
            self.readStdin()
        }
    }

    /// Generic Bluetooth services (battery, device info…) are not the data channel.
    static func isStandard(_ u: CBUUID) -> Bool {
        u.uuidString.count == 4 && ["180A", "180F", "1800", "1801"].contains(u.uuidString)
    }

    func peripheral(_ p: CBPeripheral, didUpdateValueFor ch: CBCharacteristic, error: Error?) {
        if let v = ch.value, !v.isEmpty { FileHandle.standardOutput.write(v) }
    }

    // MARK: writing

    private func readStdin() {
        FileHandle.standardInput.readabilityHandler = { [weak self] h in
            let d = h.availableData
            DispatchQueue.main.async {
                guard let self else { return }
                if d.isEmpty { exit(0) } // stdin closed: the CLI is done
                self.outbox.append(d)
                self.pump()
            }
        }
    }

    private func pump() {
        guard let p = peripheral, let ch = writeChar else { return }
        // The real link size is what fits in one write without response (ATT MTU − 3; 20 bytes
        // here). macOS reports 512 for writes with response, but that would need a "long write"
        // the pedal ignores; the official app also splits packets to the link size.
        let mtu = max(20, p.maximumWriteValueLength(for: .withoutResponse))
        while !outbox.isEmpty {
            if writeType == .withoutResponse {
                guard p.canSendWriteWithoutResponse else { return } // resumes in peripheralIsReady
            } else if inFlight { return } // resumes in didWriteValueFor
            let chunk = outbox.prefix(mtu)
            outbox.removeFirst(chunk.count)
            p.writeValue(Data(chunk), for: ch, type: writeType)
            if writeType == .withResponse { inFlight = true }
        }
    }

    func peripheralIsReady(toSendWriteWithoutResponse p: CBPeripheral) { pump() }

    func peripheral(_ p: CBPeripheral, didWriteValueFor ch: CBCharacteristic, error: Error?) {
        inFlight = false
        if let error { log("error de escritura: \(error.localizedDescription)") }
        pump()
    }

    private func fail(_ message: String) -> Never {
        log(message)
        exit(1)
    }
}
