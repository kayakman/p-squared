// A simulated Prime P2 speaking the same protocol, for tests and for the demo mode
// (P2_TRANSPORT=sim). It models what the real one was seen doing: an edit buffer
// for the active preset, chain actions that ignore a repeated seq, save (also
// "save as"), user files and the 98-byte globals. Nothing in it comes from a real
// pedal: the demo presets and file names are made up.

import { EventEmitter } from "node:events";
import { demoSeed } from "./sim-demo.js";
import { DRUM_PATTERNS } from "./globals.js";
import { encodePacket, PacketReader } from "./protocol.js";

/** What P2 needs from the USB side (same shape as in device.ts, repeated to avoid a cycle). */
interface TransportLike {
  write(report: number[]): number;
  close(): void;
}

export interface SimSeed {
  presets: { name: string; chain: { type: number; values: number[] }[] }[]; // 80, index 1 first
  files: { type: number; slot: number; name: string }[];
  active: number;
  bluetoothName: string;
}

/** Minimal data for the automated tests. */
export function testSeed(): SimSeed {
  return {
    presets: Array.from({ length: 80 }, (_, i) => ({
      name: `Preset ${i + 1}`,
      chain: [{ type: 4, values: [1, 2, 20, 50, 0, 0] }, { type: 8, values: [0, 0, 20, 50, 30, 50] }],
    })),
    files: [1, 2, 3].map((slot) => ({ type: 1, slot, name: `IR ${slot}` })),
    active: 77,
    bluetoothName: "Test P2",
  };
}

const SLOTS: Record<number, number> = { 1: 3, 2: 6, 3: 3, 4: 4, 5: 4, 6: 4, 7: 5, 8: 4, 9: 15, 11: 6 };

interface Mod { type: number; values: number[] } // values = [enabled, model, ...slots]
interface StoredPreset { name: Buffer; chain: Mod[] }

export class SimP2 extends EventEmitter implements TransportLike {
  presets = new Map<number, StoredPreset>();
  globals = Buffer.alloc(98);
  buffer: Mod[] = [];
  lastSeq = -1;
  files = new Map<string, { name: string; data: Buffer }>(); // "type:slot"
  private upload: { key: string; name: string; chunks: Buffer[] } | null = null;
  sent: number[] = []; // command bytes received, for assertions
  private reader = new PacketReader();

  constructor(seed: SimSeed = testSeed()) {
    super();
    seed.presets.forEach((p, i) => {
      const name = Buffer.alloc(20);
      name.write(p.name.slice(0, 20), "latin1");
      this.presets.set(i + 1, { name, chain: structuredClone(p.chain) });
    });
    for (const f of seed.files) this.files.set(`${f.type}:${f.slot}`, { name: f.name, data: Buffer.alloc(4096, f.slot) });
    this.globals[0] = seed.active;
    this.globals[1] = 1; // cabsim on
    for (let i = 2; i <= 5; i++) this.globals[i] = 24; // global EQ bands at 0 dB
    this.globals[6] = 9; // input gain 0 dB
    this.globals.write(seed.bluetoothName, 8, "latin1");
    for (const [off, v] of [[52, 1], [54, 50], [56, 30], [58, 0], [60, 24], [62, 24], [64, 24], [66, 1], [68, 25], [70, 50], [72, 50]]) {
      this.globals.writeUInt16LE(v, off);
    }
    // Mixer (some faders and pans moved, vocal muted), drum machine and looper.
    for (const [off, v] of [[29, 48], [31, 54], [33, 63], [35, 1], [36, 60], [37, 60], [38, 1], [39, 50], [42, 13],
      [43, 10], [44, 1], [45, 1], [46, 60], [47, 1], [50, 1], [51, 60], [88, 50], [89, 35], [90, 65], [91, 50]]) {
      this.globals[off] = v;
    }
    this.globals.writeUInt16LE(100, 40); // drum BPM
    this.loadBuffer();
  }

  drumPlaying = false;
  looperStatus = 0;
  page = 0;
  private tunerTimer: ReturnType<typeof setInterval> | null = null;
  songs = new Map<number, string>(); // looper song slot -> name

  /** A simulated pedal with made-up demo presets and files (P2_TRANSPORT=sim). */
  static demo() {
    return new SimP2(demoSeed());
  }

  get active() {
    return this.globals[0];
  }

  private loadBuffer() {
    this.buffer = structuredClone(this.presets.get(this.active)!.chain);
  }

  private serialize(index: number) {
    const p = this.presets.get(index)!;
    const chain = index === this.active ? this.buffer : p.chain;
    const out = [index, ...p.name];
    for (let pos = 1; pos <= 20; pos++) {
      const m = chain[pos - 1];
      if (!m) out.push(pos, 0, 0);
      else {
        out.push(pos, m.type, m.values.length * 2);
        for (const v of m.values) out.push(v & 0xff, v >> 8);
      }
    }
    out.push(0, 0, 0, 0, 0);
    return out;
  }

  write(report: number[]) {
    const len = report[1];
    for (const pkt of this.reader.push(Buffer.from(report.slice(2, 2 + len)))) {
      this.sent.push(pkt.cmd);
      const reply = this.handle(pkt.cmd, [...pkt.payload]);
      if (reply) setImmediate(() => this.emit("data", Buffer.concat([encodePacket(reply[0], reply[1]), Buffer.alloc(16)])));
    }
    return report.length;
  }

  close() {
    this.setPage(0);
  }

  /** On the tuner page the pedal streams 0x45 [note, offset]: here an A that rings sharp and settles. */
  private setPage(page: number) {
    this.page = page;
    if (this.tunerTimer) clearInterval(this.tunerTimer);
    this.tunerTimer = null;
    if (page !== 2) return;
    let t = 0;
    this.tunerTimer = setInterval(() => {
      const phase = t++ % 40;
      const payload = phase >= 34 ? [0, 0] : [11, Math.max(10, 16 - Math.floor(phase / 4))];
      this.emit("data", Buffer.concat([encodePacket(0x45, payload), Buffer.alloc(16)]));
    }, 140);
    this.tunerTimer.unref();
  }

  private handle(cmd: number, d: number[]): [number, number[]] | null {
    switch (cmd) {
      case 0xc3: {
        const info = Buffer.alloc(47);
        info.write("PrimeP2", 0, "latin1");
        info[32] = 0x41; // application mode
        info[33] = 1; // electric guitar firmware
        info.write("V2.5.0", 34, "latin1");
        info[42] = 80; info[43] = 10; info[44] = 10; info[45] = 60; info[46] = 10;
        return [0xc4, [...info]];
      }
      case 0x91: return [0x92, [0x64, 0x02]];
      case 0x11: return [0x12, [...this.globals]];
      case 0x13: {
        const old = this.active;
        this.globals = Buffer.from(d);
        if (this.active !== old) this.loadBuffer();
        return [0x14, [1]];
      }
      case 0x21: return this.presets.has(d[0]) ? [0x22, this.serialize(d[0])] : [0x22, [0]];
      case 0x29: {
        const out = [d[0], d[1]];
        for (let i = d[0]; i <= d[1]; i++) out.push(...this.presets.get(i)!.name);
        return [0x2a, out];
      }
      case 0x23: {
        const m = this.buffer[d[0] - 1];
        return [0x24, m ? [d[0], m.type, m.values.length * 2, ...m.values.flatMap((v) => [v & 0xff, v >> 8])] : [d[0], 0, 0]];
      }
      case 0x25: {
        const [pos, type, n] = d;
        const m = this.buffer[pos - 1];
        if (!m || m.type !== type || n !== m.values.length * 2) return [0x26, [0]];
        m.values = Array.from({ length: n / 2 }, (_, i) => d[3 + 2 * i] | (d[4 + 2 * i] << 8));
        return [0x26, [1]];
      }
      case 0x2d: {
        const [seq, action, a, b, c] = d;
        if (seq === this.lastSeq) return [0x2e, [seq, 1]]; // taken as a retransmission
        this.lastSeq = seq;
        if (action === 1) this.buffer.push({ type: b, values: [1, c, ...Array(SLOTS[b]).fill(10)] });
        else if (action === 2) this.buffer[a - 1].values.splice(0, 2, 1, c);
        else if (action === 3) this.buffer.splice(a - 1, 1);
        else if (action === 4) this.buffer.splice(b - 1, 0, ...this.buffer.splice(a - 1, 1));
        return [0x2e, [seq, 1]];
      }
      case 0x2f: {
        this.presets.set(d[0], { name: Buffer.from(d.slice(1, 21)), chain: structuredClone(this.buffer) });
        return [0x30, [1]];
      }
      case 0x65: {
        const out: number[] = [];
        if (d[0] === 7) { // drum grooves
          DRUM_PATTERNS.forEach((n, i) => {
            const name = Buffer.alloc(50);
            name.write(n, "latin1");
            out.push(7, i + 1, 0, 1, 1, ...name, 0, 0, 0, 0);
          });
          return [0x66, out];
        }
        if (d[0] === 6) { // looper songs
          for (let slot = 1; slot <= 10; slot++) {
            const name = Buffer.alloc(20);
            name.write(this.songs.get(slot) ?? "no record", "latin1");
            out.push(6, slot, 0, 0, 0, 0, 0, 0, 0, ...name);
          }
          return [0x66, out];
        }
        for (let slot = d[1]; slot <= d[3]; slot++) {
          const f = this.files.get(`${d[0]}:${slot}`);
          const name = Buffer.alloc(50);
          if (f) name.write(f.name, "latin1");
          out.push(d[0], slot, 0, f ? 1 : 0, 0, ...name, 0, 0, 0, 0);
        }
        return [0x66, out];
      }
      case 0x63: {
        const f = this.files.get(`${d[0]}:${d[1] | (d[2] << 8)}`);
        const frame = d[3] | (d[4] << 8);
        const head = (status: number, total: number, body: number[]) => {
          const h = Buffer.alloc(14);
          h[0] = d[0]; h.writeUInt16LE(d[1] | (d[2] << 8), 1); h[3] = status;
          h.writeUInt32LE(total, 4); h.writeUInt32LE(frame, 8); h.writeUInt16LE(body.length, 12);
          return [...h, ...body];
        };
        if (!f) return [0x64, head(0, 0, [])];
        const total = Math.ceil(f.data.length / 400) + 1;
        const body = frame === 0 ? [...Buffer.from(f.name, "latin1")] : [...f.data.subarray((frame - 1) * 400, frame * 400)];
        return [0x64, head(1, total, body)];
      }
      case 0x61: {
        const b = Buffer.from(d);
        const key = `${b[0]}:${b.readUInt16LE(1)}`, total = b.readUInt32LE(3), frame = b.readUInt32LE(7);
        const body = b.subarray(13, 13 + b.readUInt16LE(11));
        if (frame === 0) this.upload = { key, name: body.toString("latin1"), chunks: [] };
        else this.upload!.chunks.push(Buffer.from(body));
        if (frame === total - 1) {
          this.files.set(key, { name: this.upload!.name, data: Buffer.concat(this.upload!.chunks) });
          this.upload = null;
        }
        return [0x62, [1]];
      }
      case 0x67: {
        const key = `${d[0]}:${d[1] | (d[2] << 8)}`;
        const ok = this.files.delete(key);
        return [0x68, [d[0], d[1], d[2], ok ? 1 : 0]];
      }
      case 0x47:
        this.drumPlaying = d[0] === 1;
        return [0x48, [d[0], 0]];
      case 0x41:
        this.setPage(d[0]);
        return [0x42, [1]];
      case 0x4d:
        this.looperStatus = d[0];
        return [0x4e, [d[0]]];
      case 0x4b: {
        if (d[0] !== 1) return [0x4c, [d[0], 0]];
        this.songs.set(d[1], Buffer.from(d.slice(3, 23)).toString("latin1").replace(/\0.*$/s, ""));
        return [0x4c, [1, 1]];
      }
      default:
        return null; // unknown or forbidden: the real pedal may do anything, we just stay silent
    }
  }
}
