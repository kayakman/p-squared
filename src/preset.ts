import { modelName, moduleType, USER_FILE_KIND, USER_FILE_MODEL, USER_FILE_TYPE, userSlotOf } from "./models.js";
import { L } from "./i18n.js";
import { displayValue, paramDefs } from "./params.js";

// The P2 numbers presets by bank 0-19 and letter A-D (manual, "Saving a preset").
// On the wire a preset is an index 1-80: index = bank * 4 + letter + 1.
export const BANKS = 20;
export const PER_BANK = 4;
export const PRESET_COUNT = BANKS * PER_BANK;

export function slotToIndex(slot: string): number {
  const m = /^(\d{1,2})([A-Da-d])$/.exec(slot.trim());
  if (!m) throw new Error(L(`Preset "${slot}" no válido: usa banco 0-19 y letra A-D, p. ej. 10D.`, `Invalid preset "${slot}": use bank 0-19 and letter A-D, e.g. 10D.`));
  const bank = Number(m[1]);
  if (bank >= BANKS) throw new Error(L(`El banco ${bank} no existe: el P2 tiene bancos 0-19.`, `Bank ${bank} does not exist: the P2 has banks 0-19.`));
  return bank * PER_BANK + "ABCD".indexOf(m[2].toUpperCase()) + 1;
}

export function indexToSlot(index: number): string {
  if (!Number.isInteger(index) || index < 1 || index > PRESET_COUNT) throw new Error(L(`Índice ${index} fuera de rango.`, `Index ${index} out of range.`));
  return `${Math.floor((index - 1) / PER_BANK)}${"ABCD"[(index - 1) % PER_BANK]}`;
}

/** Parses "19A" or a raw index "77". */
export function parsePresetRef(ref: string): number {
  if (/^#?\d+$/.test(ref)) {
    const n = Number(ref.replace("#", ""));
    indexToSlot(n);
    return n;
  }
  return slotToIndex(ref);
}

const cstr = (b: Buffer) => {
  const end = b.indexOf(0);
  return b.subarray(0, end < 0 ? b.length : end).toString("latin1").trimEnd();
};

export interface Module {
  position: number; // 1-20, signal flows from 1 to 20
  type: number;
  module: string;
  enabled: boolean;
  modelId: number;
  model: string;
  userFile?: string; // name of the GIR/GNR (embedded when modelId is 200)
  userSlot?: number; // user file slot 1-10 chosen in the edit buffer (modelId 100-109)
  params: Param[];
  raw: number[]; // every u16 slot after [enabled, modelId], padding included
}

export interface Param {
  name: string;
  value: number | "OFF"; // as shown on the pedal / Prime app
  unit?: string;
  raw: number;
}

export interface Preset {
  slot: string;
  index: number;
  name: string;
  chain: Module[];
}

// Reply to command 0x21: index, name[20], 20 x (position, type, byteLen, u16 LE values),
// then five user-file sections: count, count x (position, name[50]).
export function decodePreset(buf: Buffer): Preset {
  if (buf.length < 21) throw new Error(L("Respuesta de preset vacía.", "Empty preset reply."));
  const index = buf[0];
  const name = cstr(buf.subarray(1, 21));
  let o = 21;
  const raw: { position: number; type: number; values: number[] }[] = [];
  for (let i = 0; i < 20 && o + 3 <= buf.length; i++) {
    const position = buf[o], type = buf[o + 1], len = buf[o + 2];
    o += 3;
    const values: number[] = [];
    for (let j = 0; j + 1 < len; j += 2) values.push(buf.readUInt16LE(o + j));
    o += len;
    raw.push({ position, type, values });
  }
  const files: Record<string, Map<number, string>> = {};
  for (const kind of ["gir", "gnrPreamp", "gnrEntire", "guitarSim", "gnrDrive"]) {
    const map = (files[kind] = new Map());
    if (o >= buf.length) continue;
    const count = buf[o++];
    for (let i = 0; i < count && o + 51 <= buf.length; i++) {
      map.set(buf[o], cstr(buf.subarray(o + 1, o + 51)));
      o += 51;
    }
  }
  const chain: Module[] = raw
    .filter((m) => m.type !== 0)
    .map((m) => {
      const [enabled = 0, modelId = 0, ...raw] = m.values;
      const defs = paramDefs(m.type, modelId);
      const params: Param[] = defs.slice(0, raw.length).map((d, i) => ({
        name: d.name,
        value: displayValue(d.scale, raw[i]),
        ...(d.scale.unit ? { unit: d.scale.unit } : {}),
        raw: raw[i],
      }));
      const mod: Module = {
        position: m.position,
        type: m.type,
        module: moduleType(m.type)?.name ?? `Type ${m.type}`,
        enabled: enabled === 1,
        modelId,
        model: modelName(m.type, modelId),
        params,
        raw,
      };
      if (modelId === USER_FILE_MODEL) {
        const f = files[USER_FILE_KIND[m.type]]?.get(m.position);
        if (f) mod.userFile = f;
      }
      const slot = userSlotOf(modelId);
      if (slot !== null && USER_FILE_TYPE[m.type]) mod.userSlot = slot;
      return mod;
    });
  return { slot: indexToSlot(index), index, name, chain };
}

// Reply to 0x29 [first, last]: first, last, then 20-byte names.
export function decodeNames(buf: Buffer): { index: number; name: string }[] {
  const first = buf[0], last = buf[1];
  const out = [];
  for (let i = first; i <= last; i++) {
    const o = 2 + (i - first) * 20;
    if (o + 20 > buf.length) break;
    out.push({ index: i, name: cstr(buf.subarray(o, o + 20)) });
  }
  return out;
}

// Reply to 0xc3.
export function decodeDeviceInfo(b: Buffer) {
  return {
    device: cstr(b.subarray(0, 32)),
    mode: b[32] === 0x41 ? "application" : "bootloader",
    firmwareType: ({ 1: "Electric Guitar", 2: "Bass", 3: "Acoustic" } as Record<number, string>)[b[33]] ?? `#${b[33]}`,
    version: cstr(b.subarray(34, 41)),
    presets: b[42],
    girSlots: b[43],
    gnrSlots: b[44],
    drumPatterns: b[45],
    loopSlots: b[46],
  };
}

export const FILE_TYPES: Record<string, number> = { gir: 1, gnrDrive: 2, gnrPreamp: 3, gnrEntire: 4 };

// Reply to 0x65 [type, first u16, last u16]: 59-byte records
// (type, id u16, used, ?, name[50], 4 more bytes).
export function decodeFiles(b: Buffer) {
  const out = [];
  for (let o = 0; o + 59 <= b.length; o += 59) {
    out.push({ slot: b.readUInt16LE(o + 1), used: b[o + 3] === 1, name: cstr(b.subarray(o + 5, o + 55)) });
  }
  return out;
}

/** Module record as sent with 0x25 (same layout as inside a 0x22 reply). */
export function encodeModule(position: number, type: number, values: number[]): number[] {
  const out = [position, type, values.length * 2];
  for (const v of values) {
    if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new Error(L(`Valor crudo ${v} no cabe en u16.`, `Raw value ${v} does not fit in u16.`));
    out.push(v & 0xff, v >> 8);
  }
  return out;
}
