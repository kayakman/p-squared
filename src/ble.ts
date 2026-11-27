// Bluetooth LE link to the pedal through the p2-ble helper (CoreBluetooth, Swift).
// The helper connects to the P2 and passes raw bytes both ways on stdin/stdout:
// the same AA 55 … packets as over USB, without the HID report wrapping.

import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { L } from "./i18n.js";

export function helperPath() {
  return process.env.P2_BLE ?? path.join(os.homedir(), ".local", "lib", "p2", "p2-ble");
}

export function bleAvailable() {
  try {
    fs.accessSync(helperPath(), fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export class BleTransport extends EventEmitter {
  private constructor(private child: ChildProcessWithoutNullStreams) {
    super();
    child.stdout.on("data", (d: Buffer) => this.emit("data", d));
    child.on("exit", () => this.emit("error", new Error(L("Se cortó la conexión Bluetooth con el pedal.", "The Bluetooth link to the pedal dropped."))));
  }

  /** Starts the helper and waits until it reports the pedal connected. */
  static connect(timeoutMs = 20000): Promise<BleTransport> {
    if (!bleAvailable()) {
      return Promise.reject(new Error(L(`No encuentro el puente Bluetooth (${helperPath()}).`, `Cannot find the Bluetooth helper (${helperPath()}).`)));
    }
    return new Promise((resolve, reject) => {
      const child = spawn(helperPath(), ["bridge"], { stdio: ["pipe", "pipe", "pipe"] });
      let err = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(L(
          "No encuentro el P2 por Bluetooth (¿encendido, cerca y sin la app Prime conectada?).",
          "Cannot find the P2 over Bluetooth (is it on, nearby, and not connected to the Prime app?).",
        )));
      }, timeoutMs);
      child.stderr.on("data", (d: Buffer) => {
        err += d.toString();
        if (/^READY/m.test(err)) {
          clearTimeout(timer);
          child.stderr.removeAllListeners("data");
          resolve(new BleTransport(child));
        }
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        const last = err.trim().split("\n").filter((l) => !l.startsWith("READY")).pop();
        reject(new Error(last || L(`El puente Bluetooth terminó (código ${code}).`, `The Bluetooth helper exited (code ${code}).`)));
      });
    });
  }

  /** Takes an HID-style report ([report id, length, …packet bytes]) and sends the packet bytes. */
  write(report: number[]) {
    const bytes = report.slice(2, 2 + report[1]);
    this.child.stdin.write(Buffer.from(bytes));
    return report.length;
  }

  close() {
    this.child.removeAllListeners("exit");
    this.child.stdin.end();
    this.child.kill();
  }
}
