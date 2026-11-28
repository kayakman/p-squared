// Link to the pedal on Android, through the P2 Bridge app (android/bridge). The app owns
// the USB and Bluetooth connections (Android only lets apps reach them through its own
// APIs) and serves a local TCP socket on 127.0.0.1 for p2 running in Termux. Same bytes
// as the Mac's Bluetooth helper: AA 55 … packets both ways, no HID report wrapping.
//
// Any app on the phone can open a localhost socket, so the bridge only accepts clients
// that present the pairing code shown in the app (`p2 android pair <code>`).

import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { L } from "./i18n.js";

export const BRIDGE_PORT = 47212;
const HELLO = "P2BRIDGE1";

export function onAndroid() {
  return process.platform === "android" || (process.env.PREFIX ?? "").includes("com.termux");
}

function pairingFile() {
  return path.join(os.homedir(), ".config", "p2-editor", "android-bridge.json");
}

export function loadPairing(): { code: string; port: number } | null {
  try {
    const j = JSON.parse(fs.readFileSync(pairingFile(), "utf8"));
    return typeof j.code === "string" ? { code: j.code, port: Number(j.port) || BRIDGE_PORT } : null;
  } catch {
    return null;
  }
}

/** Stores the pairing code; without one, reads it from the clipboard (Termux:API). */
export async function pair(code?: string) {
  let c = (code ?? "").trim();
  if (!c) {
    try {
      c = execFileSync("termux-clipboard-get", { encoding: "utf8", timeout: 5000 }).trim();
      if (!c) throw new Error("empty clipboard");
    } catch {
      throw new Error(L(
        "Falta el código: p2 android pair <código> (lo muestra la app P2 Bridge; para leerlo del portapapeles hace falta la app Termux:API).",
        "Missing code: p2 android pair <code> (shown in the P2 Bridge app; reading it from the clipboard needs the Termux:API app).",
      ));
    }
  }
  if (!/^[A-Za-z0-9-]{8,64}$/.test(c)) throw new Error(L(`Código no válido: "${c}".`, `Invalid code: "${c}".`));
  const pairing = { code: c, port: BRIDGE_PORT };
  const status = await AndroidBridge.check(pairing);
  fs.mkdirSync(path.dirname(pairingFile()), { recursive: true });
  fs.writeFileSync(pairingFile(), JSON.stringify(pairing, null, 2) + "\n", { mode: 0o600 });
  return { file: pairingFile(), bridge: status };
}

export class AndroidBridge extends EventEmitter {
  private constructor(private socket: net.Socket) {
    super();
    socket.on("close", () => this.emit("error", new Error(L("Se cortó la conexión con P2 Bridge.", "The connection to P2 Bridge dropped."))));
  }

  /**
   * Opens the bridge: mode usb, ble or auto (USB when the pedal is plugged in, else Bluetooth).
   * Resolves once the app reports the pedal connected.
   */
  static connect(mode: string, timeoutMs = 30000): Promise<AndroidBridge> {
    const pairing = loadPairing();
    if (!pairing) {
      return Promise.reject(new Error(L(
        "p2 no está emparejado con la app P2 Bridge: abre la app y ejecuta p2 android pair <código>.",
        "p2 is not paired with the P2 Bridge app: open the app and run p2 android pair <code>.",
      )));
    }
    return AndroidBridge.handshake(pairing, mode, timeoutMs).then(({ socket, rest }) => {
      const b = new AndroidBridge(socket);
      socket.on("data", (d: Buffer) => b.emit("data", d));
      if (rest.length) setImmediate(() => b.emit("data", rest));
      return b;
    });
  }

  /** Checks that the app is running and accepts the code, without touching the pedal. */
  static async check(pairing: { code: string; port: number }) {
    const { socket, line } = await AndroidBridge.handshake(pairing, "check", 5000);
    socket.destroy();
    return line;
  }

  private static handshake(pairing: { code: string; port: number }, mode: string, timeoutMs: number) {
    return new Promise<{ socket: net.Socket; line: string; rest: Buffer }>((resolve, reject) => {
      const socket = net.connect(pairing.port, "127.0.0.1");
      let buf = Buffer.alloc(0);
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(L("P2 Bridge no encontró el pedal a tiempo (¿encendido, conectado y sin la app Prime?).", "P2 Bridge did not find the pedal in time (is it on, connected, and the Prime app closed?).")));
      }, timeoutMs);
      socket.on("error", (e: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(new Error(e.code === "ECONNREFUSED"
          ? L("No encuentro la app P2 Bridge: ábrela y pulsa Iniciar.", "Cannot reach the P2 Bridge app: open it and tap Start.")
          : e.message));
      });
      socket.on("connect", () => socket.write(`${HELLO} ${pairing.code} ${mode}\n`));
      const onData = (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        const nl = buf.indexOf(0x0a);
        if (nl < 0) return;
        clearTimeout(timer);
        socket.off("data", onData);
        const line = buf.subarray(0, nl).toString("utf8").trim();
        const rest = buf.subarray(nl + 1);
        if (line.startsWith("READY") || line.startsWith("OK")) resolve({ socket, line, rest });
        else {
          socket.destroy();
          reject(new Error(line.replace(/^ERROR\s*/, "P2 Bridge: ")));
        }
      };
      socket.on("data", onData);
    });
  }

  /** Takes an HID-style report ([report id, length, …packet bytes]) and sends the packet bytes. */
  write(report: number[]) {
    this.socket.write(Buffer.from(report.slice(2, 2 + report[1])));
    return report.length;
  }

  close() {
    this.socket.removeAllListeners("close");
    this.socket.destroy();
  }
}
