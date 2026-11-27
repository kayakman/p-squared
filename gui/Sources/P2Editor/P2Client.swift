import Foundation

struct P2Error: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Talks to `p2 serve`: one JSON request per line on stdin, one reply per line on stdout.
/// All protocol knowledge and safety checks live in the CLI; this only transports requests.
final class P2Client: @unchecked Sendable {
    private let lock = NSLock()
    private var process: Process?
    private var stdin: FileHandle?
    private var buffer = Data()
    private var nextId = 1
    private var pending: [Int: CheckedContinuation<Data, Error>] = [:]

    /// The p2 launcher: $P2_PATH, ~/.local/bin/p2 or the repository copy.
    static func executable() -> URL? {
        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser.path
        let candidates = [
            ProcessInfo.processInfo.environment["P2_PATH"],
            UserDefaults.standard.string(forKey: "p2Path"),
            "\(home)/.local/bin/p2",
            "\(home)/dev/p2-editor/bin/p2",
        ].compactMap { $0 }
        return candidates.first { fm.isExecutableFile(atPath: $0) }.map { URL(fileURLWithPath: $0) }
    }

    private func start() throws {
        guard let exe = P2Client.executable() else {
            throw P2Error(message: String(localized: "No encuentro el programa p2 (~/.local/bin/p2)."))
        }
        let p = Process()
        p.executableURL = exe
        p.arguments = ["serve"]
        // CLI messages (errors shown in the app) in the language the app is displayed in.
        var env = ProcessInfo.processInfo.environment
        env["P2_LANG"] = Bundle.main.preferredLocalizations.first?.hasPrefix("es") == true ? "es" : "en"
        p.environment = env
        let inPipe = Pipe(), outPipe = Pipe(), errPipe = Pipe()
        p.standardInput = inPipe
        p.standardOutput = outPipe
        p.standardError = errPipe
        outPipe.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            if data.isEmpty { return }
            self?.received(data)
        }
        errPipe.fileHandleForReading.readabilityHandler = { h in
            let data = h.availableData
            if !data.isEmpty, let s = String(data: data, encoding: .utf8) { NSLog("p2 serve: %@", s) }
        }
        p.terminationHandler = { [weak self] _ in self?.terminated() }
        try p.run()
        process = p
        stdin = inPipe.fileHandleForWriting
    }

    private func received(_ data: Data) {
        lock.lock()
        buffer.append(data)
        var replies: [(CheckedContinuation<Data, Error>, Result<Data, Error>)] = []
        while let nl = buffer.firstIndex(of: 0x0A) {
            let line = buffer.subdata(in: buffer.startIndex..<nl)
            buffer.removeSubrange(buffer.startIndex...nl)
            guard let obj = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
                  let id = obj["id"] as? Int, let cont = pending.removeValue(forKey: id) else { continue }
            if obj["ok"] as? Bool == true {
                let payload = obj["data"].flatMap { $0 is NSNull ? nil : $0 } ?? NSNull()
                let data = (try? JSONSerialization.data(withJSONObject: payload, options: [.fragmentsAllowed])) ?? Data("null".utf8)
                replies.append((cont, .success(data)))
            } else {
                replies.append((cont, .failure(P2Error(message: obj["error"] as? String ?? String(localized: "Error desconocido")))))
            }
        }
        lock.unlock()
        for (cont, result) in replies { cont.resume(with: result) }
    }

    private func terminated() {
        lock.lock()
        let waiting = pending
        pending = [:]
        process = nil
        stdin = nil
        buffer = Data()
        lock.unlock()
        for (_, c) in waiting { c.resume(throwing: P2Error(message: String(localized: "El proceso p2 se cerró."))) }
    }

    /// Runs a p2 command (without "p2" and without --json) and returns the JSON of its result.
    func run(_ args: [String]) async throws -> Data {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Data, Error>) in
            lock.lock()
            do {
                if process == nil { try start() }
                let id = nextId
                nextId += 1
                pending[id] = cont
                let line = try JSONSerialization.data(withJSONObject: ["id": id, "args": args]) + Data("\n".utf8)
                stdin?.write(line)
                lock.unlock()
            } catch {
                lock.unlock()
                cont.resume(throwing: error)
            }
        }
    }

    func decode<T: Decodable>(_ type: T.Type, _ args: [String]) async throws -> T {
        try JSONDecoder().decode(T.self, from: try await run(args))
    }

    /// Releases the USB device (p2 serve keeps running and reopens it on the next request),
    /// so other programs, such as another p2 process, can use the pedal.
    func releaseDevice() async {
        _ = try? await run(["close"])
    }

    func stop() {
        lock.lock()
        let p = process
        lock.unlock()
        p?.terminate()
    }
}
