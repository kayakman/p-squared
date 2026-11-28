import { L } from "./i18n.js";
import { execFileSync } from "node:child_process";
import { AndroidBridge, onAndroid } from "./android.js";
import { BleTransport, bleAvailable } from "./ble.js";
import { SimP2 } from "./sim.js";
import { assertFileWritable, assertWritable } from "./config.js";
import { indexToSlot } from "./preset.js";
import { encodePacket, Packet, PacketReader, toReports } from "./protocol.js";

export const VENDOR_ID = 0x34db; // 13531, Mooer
export const PRODUCT_ID = 0x0002; // Prime P2

// Commands this tool may send, with the command the device answers with.
// Anything not listed here is refused before it reaches the USB bus, so a typo
// can never turn into a firmware, delete or factory-reset command.
export const READ_COMMANDS: Record<string, { cmd: number; reply: number }> = {
  ping: { cmd: 0x91, reply: 0x92 }, // 145 -> 146
  deviceInfo: { cmd: 0xc3, reply: 0xc4 }, // 195 -> 196
  presetNames: { cmd: 0x29, reply: 0x2a }, // 41 -> 42
  presetParams: { cmd: 0x21, reply: 0x22 }, // 33 -> 34
  globals: { cmd: 0x11, reply: 0x12 }, // 17 -> 18
  fxTypes: { cmd: 0x2b, reply: 0x2c }, // 43 -> 44
  fileInfo: { cmd: 0x65, reply: 0x66 }, // 101 -> 102
  module: { cmd: 0x23, reply: 0x24 }, // 35 -> 36, one module of the active preset
  fileRead: { cmd: 0x63, reply: 0x64 }, // 99 -> 100, one frame of a user file (IR/GNR)
  deviceBackup: { cmd: 0xa3, reply: 0xa4 }, // 163 -> 164, one frame of the pedal's full backup
};

// Writes edit the *active* preset (and `save` stores it). They are refused
// unless armWrites() checked the target first.
export const WRITE_COMMANDS = {
  setModule: 0x25, // whole module record at a position of the active preset
  save: 0x2f, // store the active preset at an index, with a name (reply 0x30)
  chain: 0x2d, // [seq, action, ...]: add / replace model / delete / move (reply 0x2e)
};

// Global settings write: the same 98-byte layout as the 0x12 reply. Only used by
// selectPreset(), which resends the pedal's own values with another preset number.
const GLOBALS_WRITE = 0x13;


// Live controls: start/stop the drum machine (u16 state) and the looper transport
// ([action]). They change no preset or setting; the pedal answers with its new state.
export const LIVE_COMMANDS = {
  drum: { cmd: 0x47, reply: 0x48 }, // 71
  looper: { cmd: 0x4d, reply: 0x4e }, // 77
  page: { cmd: 0x41, reply: 0x42 }, // 65, [page]: the app's current screen (0 none, 1 drums, 2 tuner, 3 looper, 6 tempo sync)
};

// Looper song memory: [1, song, sync, name×20] stores the loop just recorded (reply 0x4c).
// Only sent by saveLoop(), which first checks that the song slot is empty.
const LOOPER_FILE = 0x4b;

// Never sent, whatever the caller asks: firmware/boot, delete, reset, restore.
export const FORBIDDEN_COMMANDS = new Set([
  0x03, 0x07, 0x2a, 0x37, 0x3c, 0x3d, 0x43, 0x9d, 0xa1, 0xa5, 0xad, 0xc1,
]);

const allowed = new Set<number>(Object.values(READ_COMMANDS).map((c) => c.cmd));
const writes = new Set<number>(Object.values(WRITE_COMMANDS));
const live = new Set<number>(Object.values(LIVE_COMMANDS).map((c) => c.cmd));

export class DeviceBusyError extends Error {}

/** Prime Studio and the Prime app talk to the same HID interface. */
export function conflictingApps(): string[] {
  try {
    const out = execFileSync("/bin/ps", ["-axo", "comm="], { encoding: "utf8" });
    const found = new Set<string>();
    for (const line of out.split("\n")) {
      if (line.includes("Prime Studio For P2.app")) found.add("Prime Studio For P2");
      else if (line.includes("/Prime.app/")) found.add("Prime");
    }
    return [...found];
  } catch {
    return [];
  }
}

/** What P2 needs from the USB side (node-hid's HID object fits; tests use a fake pedal). */
export interface Transport {
  write(report: number[]): number;
  on(event: "data", cb: (d: Buffer) => void): unknown;
  on(event: "error", cb: (e: unknown) => void): unknown;
  close(): void;
}

export class P2 {
  private hid: Transport;
  private reader = new PacketReader();
  private waiters: { reply: number; resolve: (p: Packet) => void }[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  /** Unsolicited packets (the pedal reports knob turns, preset changes...). */
  events: Packet[] = [];
  debug = false;
  private armed: number | null = null;
  private globalsWriteAllowed = false;
  private fileWriteAllowed = false;
  private looperSaveAllowed = false;

  constructor(hid: Transport, readonly transport: "usb" | "ble" | "sim" | "test" | "android" = "test") {
    this.hid = hid;
    this.hid.on("data", (d: Buffer) => this.onData(d));
    this.hid.on("error", () => {});
  }

  static async open(): Promise<P2> {
    if ((process.env.P2_TRANSPORT ?? "").toLowerCase() === "sim") return new P2(SimP2.demo() as unknown as Transport, "sim");
    const apps = conflictingApps();
    if (apps.length) {
      throw new DeviceBusyError(
        L(`Cierra ${apps.join(" y ")} antes de usar p2: comparten la conexión USB con el pedal.`, `Quit ${apps.join(" and ")} before using p2: they share the USB connection with the pedal.`),
      );
    }
    // Transport: $P2_TRANSPORT = usb | ble | auto (default: USB when plugged in, else Bluetooth).
    const mode = (process.env.P2_TRANSPORT ?? "auto").toLowerCase();
    // On Android (Termux) both go through the P2 Bridge app.
    if (onAndroid()) return new P2(await AndroidBridge.connect(mode), "android");
    if (mode === "ble") return new P2(await BleTransport.connect(), "ble");
    if (mode === "sim") return new P2(SimP2.demo() as unknown as Transport, "sim"); // demo pedal, made-up data
    // Loaded here so the rest of p2 works where node-hid is not installed (Android).
    const HID = (await import("node-hid")).default;
    const info = HID.devices().find((d) => d.vendorId === VENDOR_ID && d.productId === PRODUCT_ID);
    if (!info?.path) {
      if (mode === "auto" && bleAvailable()) return new P2(await BleTransport.connect(), "ble");
      throw new Error(L("No encuentro el Prime P2 por USB.", "Cannot find the Prime P2 on USB."));
    }
    // macOS keeps the device exclusive for a few ms after another handle closes
    // (our own previous run, the GUI, or another p2 process): retry for a moment.
    const deadline = Date.now() + 1500;
    for (;;) {
      try {
        return new P2(new HID.HID(info.path), "usb");
      } catch (e) {
        if (Date.now() > deadline) {
          throw new DeviceBusyError(L(`El pedal está ocupado por otro programa (¿la app P-Squared u otro p2?): ${(e as Error).message}`, `The pedal is busy with another program (the P-Squared app or another p2?): ${(e as Error).message}`));
        }
        await new Promise((r) => setTimeout(r, 50)); // lets node-hid finish releasing the old handle
      }
    }
  }

  /**
   * A second link over Bluetooth, only to listen: the pedal sends its tuner reports
   * over Bluetooth and not over USB.
   */
  static async openBluetooth(): Promise<P2 | null> {
    if (!bleAvailable()) return null;
    return new P2(await BleTransport.connect(), "ble");
  }

  close() {
    try {
      this.hid.close();
    } catch {}
  }

  private onData(d: Buffer) {
    for (const p of this.reader.push(d)) {
      if (this.debug) console.error(`<- ${hex(p.cmd)} [${p.payload.length}] ${p.payload.toString("hex")}`);
      const i = this.waiters.findIndex((w) => w.reply === p.cmd);
      if (i >= 0) this.waiters.splice(i, 1)[0].resolve(p);
      else this.events.push(p);
    }
  }

  /** Sends a whitelisted command and waits for its reply. Requests are serialized. */
  request(cmd: number, payload: number[], reply: number, timeoutMs = 2000): Promise<Buffer> {
    const fileOk = (cmd === 0x61 || cmd === 0x67) && this.fileWriteAllowed;
    if (FORBIDDEN_COMMANDS.has(cmd) || !(allowed.has(cmd) || fileOk || (writes.has(cmd) && this.armed !== null))) {
      return Promise.reject(new Error(L(`Orden ${hex(cmd)} no permitida.`, `Command ${hex(cmd)} not allowed.`)));
    }
    const run = () =>
      new Promise<Buffer>((resolve, reject) => {
        const waiter = { reply, resolve: (p: Packet) => (clearTimeout(t), resolve(p.payload)) };
        const t = setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          reject(new Error(L(`Sin respuesta del pedal a la orden ${hex(cmd)}.`, `No response from the pedal to command ${hex(cmd)}.`)));
        }, timeoutMs);
        this.waiters.push(waiter);
        const pkt = encodePacket(cmd, payload);
        if (this.debug) console.error(`-> ${pkt.toString("hex")}`);
        for (const r of toReports(pkt)) this.hid.write(r);
      });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  /** Sends without waiting for a specific reply; resolves with what arrived meanwhile. */
  send(cmd: number, payload: number[], settleMs = 150): Promise<Packet[]> {
    const globalsOk = cmd === GLOBALS_WRITE && this.globalsWriteAllowed;
    const looperOk = cmd === LOOPER_FILE && this.looperSaveAllowed;
    if (FORBIDDEN_COMMANDS.has(cmd) || !(allowed.has(cmd) || live.has(cmd) || globalsOk || looperOk || (writes.has(cmd) && this.armed !== null))) {
      return Promise.reject(new Error(L(`Orden ${hex(cmd)} no permitida.`, `Command ${hex(cmd)} not allowed.`)));
    }
    const run = () =>
      new Promise<Packet[]>((resolve) => {
        const before = new Set(this.events); // not an index: takeEvents() may drop packets meanwhile
        const pkt = encodePacket(cmd, payload);
        if (this.debug) console.error(`-> ${pkt.toString("hex")}`);
        for (const r of toReports(pkt)) this.hid.write(r);
        setTimeout(() => resolve(this.events.filter((e) => !before.has(e))), settleMs);
      });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  /** Removes and returns the unsolicited packets of one command received so far. */
  takeEvents(cmd: number): Packet[] {
    const out = this.events.filter((e) => e.cmd === cmd);
    if (out.length) this.events = this.events.filter((e) => e.cmd !== cmd);
    return out;
  }

  /** Drum machine / looper transport. Returns the state the pedal reports back, if it does. */
  async live(name: keyof typeof LIVE_COMMANDS, payload: number[]) {
    const c = LIVE_COMMANDS[name];
    const ev = await this.send(c.cmd, payload, 300);
    return ev.filter((e) => e.cmd === c.reply).pop()?.payload ?? null;
  }

  /** Stores the loop in memory into an empty song slot (1-10). */
  async saveLoop(song: number, sync: number, name: string) {
    const bytes = [...Buffer.from(name, "latin1").subarray(0, 20)];
    while (bytes.length < 20) bytes.push(0);
    this.looperSaveAllowed = true;
    try {
      const ev = await this.send(LOOPER_FILE, [1, song, sync, ...bytes], 1500);
      return ev.filter((e) => e.cmd === LOOPER_FILE + 1).pop()?.payload ?? null;
    } finally {
      this.looperSaveAllowed = false;
    }
  }

  /** Allows writes to `index` if the user's config permits it and it is the active preset. */
  async armWrites(index: number) {
    assertWritable(index);
    await this.assertActive(index);
    this.armed = index;
  }

  /**
   * For "save as": the active preset is stored at another index. Only the
   * destination needs to be writable; it does not have to be active.
   */
  armSaveAs(index: number) {
    assertWritable(index);
    this.armed = index;
  }

  /** Allows uploading/deleting (0x61/0x67) in one user file slot, if the configuration permits it. */
  armFileWrite(kind: string, slot: number) {
    assertFileWritable(kind, slot);
    this.fileWriteAllowed = true;
  }

  disarmFileWrite() {
    this.fileWriteAllowed = false;
  }

  /** The pedal applies edits to whatever preset is active: check before every write. */
  async assertActive(index: number) {
    const active = (await this.read("globals"))[0];
    if (active !== index) {
      this.armed = null;
      const now = active >= 1 && active <= 80 ? indexToSlot(active) : "#" + active;
      throw new Error(L(
        `El preset activo en el pedal es ${now}, no ${indexToSlot(index)}: selecciónalo en el pedal o repite con --select.`,
        `The active preset on the pedal is ${now}, not ${indexToSlot(index)}: select it on the pedal or retry with --select.`,
      ));
    }
  }

  /**
   * Rewrites the global settings (0x13 takes the same 98 bytes that 0x12 returns).
   * `edit` changes a copy of the values just read; afterwards the pedal must report
   * exactly that copy. If anything else moved, the original values are written back.
   */
  async writeGlobals(edit: (b: Buffer) => void) {
    const before = await this.read("globals");
    if (before.length !== 98) throw new Error(L(`Globales de ${before.length} bytes (se esperaban 98): no me arriesgo a reescribirlos.`, `Globals of ${before.length} bytes (98 expected): not risking a rewrite.`));
    const want = Buffer.from(before);
    edit(want);
    if (want.equals(before)) return { changed: false, before, after: before };
    const sendGlobals = async (b: Buffer) => {
      this.globalsWriteAllowed = true;
      try {
        const ev = await this.send(GLOBALS_WRITE, [...b], 400);
        const ok = ev.find((e) => e.cmd === 0x14);
        if (ok && ok.payload[0] !== 1) throw new Error(L("El pedal rechazó los ajustes globales.", "The pedal rejected the global settings."));
      } finally {
        this.globalsWriteAllowed = false;
      }
    };
    await sendGlobals(want);
    const after = await this.read("globals");
    if (!after.equals(want)) {
      const fix = Buffer.from(before);
      fix[0] = after[0]; // keep whatever preset is active now
      await sendGlobals(fix);
      const fixed = await this.read("globals");
      const restored = fixed.subarray(1).equals(before.subarray(1));
      throw new Error(
        L(
          "Los ajustes globales no quedaron como se pidió; se han reescrito los originales " +
            (restored ? "(comprobado)." : "¡pero NO coinciden! Revisa los globales."),
          "The global settings did not end up as requested; the original values were written back " +
            (restored ? "(verified)." : "but they do NOT match! Check the global settings."),
        ) + ` antes=${before.toString("hex")} pedido=${want.toString("hex")} después=${after.toString("hex")}`,
      );
    }
    return { changed: true, before, after };
  }

  /**
   * Makes `index` the active preset. The pedal has no dedicated command: the app
   * rewrites the global settings with a new preset number, and so do we.
   */
  async selectPreset(index: number) {
    if (!Number.isInteger(index) || index < 1 || index > 80) throw new Error(L(`Índice ${index} fuera de rango.`, `Index ${index} out of range.`));
    return this.writeGlobals((b) => {
      b[0] = index;
    });
  }

  get armedIndex() {
    return this.armed;
  }

  read(name: keyof typeof READ_COMMANDS, payload: number[] = [], timeoutMs?: number) {
    const c = READ_COMMANDS[name];
    return this.request(c.cmd, payload, c.reply, timeoutMs);
  }
}

export function hex(n: number) {
  return "0x" + n.toString(16).padStart(2, "0");
}
