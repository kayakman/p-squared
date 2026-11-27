// Global settings: the 98-byte structure read with 0x11 (reply 0x12) and written
// back whole with 0x13. Offsets as used by the official Prime app.

import { indexToSlot, PRESET_COUNT } from "./preset.js";
import { L } from "./i18n.js";

export const GLOBALS_LENGTH = 98;

// Input gain is a list of steps, not a linear scale.
export const INPUT_GAIN_STEPS = [
  "-inf", "-60", "-45", "-35", "-30", "-25", "-20", "-10", "-5", "0",
  "0.5", "1.0", "1.5", "2.0", "2.5", "3.0", "3.5", "4.0", "4.5", "5.0", "5.5", "6.0",
];

type Kind =
  | { kind: "switch" } // 0/1
  | { kind: "db"; min: number; max: number } // raw * 0.5 - 12
  | { kind: "knob" } // 0-100
  | { kind: "gain" }; // index into INPUT_GAIN_STEPS

export interface GlobalDef {
  key: string; // CLI name: "geq 100", "comp level"...
  label: string;
  offset: number;
  u16: boolean;
  type: Kind;
}

const sw = { kind: "switch" } as const;
const db = { kind: "db", min: -12, max: 12 } as const;
const knob = { kind: "knob" } as const;

export const GLOBAL_DEFS: GlobalDef[] = [
  { key: "cabsim", label: "Cabsim", offset: 1, u16: false, type: sw },
  { key: "gain", label: "Input Gain", offset: 6, u16: false, type: { kind: "gain" } },
  { key: "geq", label: "Global EQ", offset: 48, u16: false, type: sw },
  { key: "geq 100", label: "Global EQ 100Hz", offset: 2, u16: false, type: db },
  { key: "geq 350", label: "Global EQ 350Hz", offset: 3, u16: false, type: db },
  { key: "geq 1800", label: "Global EQ 1800Hz", offset: 4, u16: false, type: db },
  { key: "geq 4000", label: "Global EQ 4000Hz", offset: 5, u16: false, type: db },
  // EFX page (global effects)
  { key: "comp", label: "EFX Comp", offset: 52, u16: true, type: sw },
  { key: "comp level", label: "EFX Comp Level", offset: 54, u16: true, type: knob },
  { key: "comp sensitivity", label: "EFX Comp Sensitivity", offset: 56, u16: true, type: knob },
  { key: "eq", label: "EFX EQ", offset: 58, u16: true, type: sw },
  { key: "eq low", label: "EFX EQ Low", offset: 60, u16: true, type: db },
  { key: "eq mid", label: "EFX EQ Mid", offset: 62, u16: true, type: db },
  { key: "eq high", label: "EFX EQ High", offset: 64, u16: true, type: db },
  { key: "reverb", label: "EFX Reverb", offset: 66, u16: true, type: sw },
  { key: "reverb mix", label: "EFX Reverb Mix", offset: 68, u16: true, type: knob },
  { key: "reverb decay", label: "EFX Reverb Decay", offset: 70, u16: true, type: knob },
  { key: "reverb tone", label: "EFX Reverb Tone", offset: 72, u16: true, type: knob },
];

const rawAt = (b: Buffer, d: GlobalDef) => (d.u16 ? b.readUInt16LE(d.offset) : b[d.offset]);

export function shownValue(d: GlobalDef, raw: number): string | number | boolean {
  switch (d.type.kind) {
    case "switch": return raw === 1;
    case "db": return raw * 0.5 - 12;
    case "knob": return raw;
    case "gain": return INPUT_GAIN_STEPS[raw] ?? `#${raw}`;
  }
}

export function decodeGlobals(b: Buffer) {
  const values: Record<string, { label: string; value: string | number | boolean; unit?: string; raw: number }> = {};
  for (const d of GLOBAL_DEFS) {
    const raw = rawAt(b, d);
    values[d.key] = {
      label: d.label,
      value: shownValue(d, raw),
      ...(d.type.kind === "db" || d.type.kind === "gain" ? { unit: "dB" } : {}),
      raw,
    };
  }
  const nameEnd = b.subarray(8, 28).indexOf(0);
  return {
    currentPreset: b[0] >= 1 && b[0] <= PRESET_COUNT ? indexToSlot(b[0]) : null,
    currentIndex: b[0],
    bluetoothName: b.subarray(8, nameEnd < 0 ? 28 : 8 + nameEnd).toString("latin1"),
    settings: values,
    hex: b.toString("hex"),
  };
}

export function findGlobal(key: string): GlobalDef {
  const k = key.toLowerCase().replace(/\s+/g, " ").replace(/hz$/, "").trim();
  const d = GLOBAL_DEFS.find((x) => x.key === k);
  if (!d) throw new Error(L(`Ajuste global desconocido: "${key}". Ajustes: ${GLOBAL_DEFS.map((x) => x.key).join(", ")}`, `Unknown global setting: "${key}". Settings: ${GLOBAL_DEFS.map((x) => x.key).join(", ")}`));
  return d;
}

export function rawGlobal(d: GlobalDef, shown: string): number {
  const s = shown.trim().toLowerCase().replace(",", ".");
  switch (d.type.kind) {
    case "switch":
      if (["on", "1", "true", "si", "sí"].includes(s)) return 1;
      if (["off", "0", "false", "no"].includes(s)) return 0;
      throw new Error(L(`${d.label}: usa on u off.`, `${d.label}: use on or off.`));
    case "knob": {
      const n = Number(s);
      if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error(L(`${d.label}: valor entero de 0 a 100.`, `${d.label}: whole number from 0 to 100.`));
      return n;
    }
    case "db": {
      const n = Number(s);
      if (Number.isNaN(n) || n < d.type.min || n > d.type.max || !Number.isInteger(n * 2)) {
        throw new Error(L(`${d.label}: de ${d.type.min} a ${d.type.max} dB en pasos de 0.5.`, `${d.label}: ${d.type.min} to ${d.type.max} dB in 0.5 steps.`));
      }
      return Math.round((n + 12) * 2);
    }
    case "gain": {
      const norm = (x: string) => (x === "-inf" || x === "-∞" ? "-inf" : String(Number(x)));
      const i = INPUT_GAIN_STEPS.findIndex((x) => norm(x) === norm(s));
      if (i < 0) throw new Error(L(`${d.label}: valores posibles ${INPUT_GAIN_STEPS.join(", ")} (dB).`, `${d.label}: possible values ${INPUT_GAIN_STEPS.join(", ")} (dB).`));
      return i;
    }
  }
}

export function setGlobal(b: Buffer, d: GlobalDef, raw: number) {
  if (d.u16) b.writeUInt16LE(raw, d.offset);
  else b[d.offset] = raw;
}
