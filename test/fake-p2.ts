// A simulated Prime P2 speaking the same HID protocol, for tests that must not
// touch the real pedal. It models what the real one was seen doing: an edit
// buffer for the active preset, chain actions that ignore a repeated seq, save
// (also "save as"), and the 98-byte globals.

import { EventEmitter } from "node:events";
import { encodePacket, PacketReader } from "../src/protocol.ts";
import type { Transport } from "../src/device.ts";

const SLOTS: Record<number, number> = { 1: 3, 2: 6, 3: 3, 4: 4, 5: 4, 6: 4, 7: 5, 8: 4, 9: 15, 11: 6 };

interface Mod { type: number; values: number[] } // values = [enabled, model, ...slots]
interface StoredPreset { name: Buffer; chain: Mod[] }

export class FakeP2 extends EventEmitter implements Transport {
  presets = new Map<number, StoredPreset>();
  globals = Buffer.alloc(98);
  buffer: Mod[] = [];
  lastSeq = -1;
  sent: number[] = []; // command bytes received, for assertions
  private reader = new PacketReader();

  constructor() {
    super();
    for (let i = 1; i <= 80; i++) {
      const name = Buffer.alloc(20);
      name.write(`Preset ${i}`, "latin1");
      this.presets.set(i, { name, chain: [{ type: 4, values: [1, 2, 20, 50, 0, 0] }, { type: 8, values: [0, 0, 20, 50, 30, 50] }] });
    }
    this.globals[0] = 77;
    this.globals[1] = 1;
    this.globals.write("Test P2", 8, "latin1");
    this.loadBuffer();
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

  close() {}

  private handle(cmd: number, d: number[]): [number, number[]] | null {
    switch (cmd) {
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
        for (let slot = d[1]; slot <= d[3]; slot++) {
          const name = Buffer.alloc(50);
          if (slot <= 3) name.write(`IR ${slot}`, "latin1");
          out.push(d[0], slot, 0, slot <= 3 ? 1 : 0, 0, ...name, 0, 0, 0, 0);
        }
        return [0x66, out];
      }
      default:
        return null; // unknown or forbidden: the real pedal may do anything, we just stay silent
    }
  }
}
