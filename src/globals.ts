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

// The drum machine's grooves, as the pedal lists them (file type 7); stored 0-based.
export const DRUM_PATTERNS = [
  "POP01", "POP02", "POP03", "POP04", "POP05", "POP06", "FUNK01", "FUNK02", "FUNK03",
  "BLUES01", "BLUES02", "BLUES03", "BLUES04", "ROCK01", "ROCK02", "ROCK03", "ROCK04",
  "METAL01", "METAL02", "METAL03", "METAL04", "METAL05", "JAZZ01", "JAZZ02",
  "FUSION01", "FUSION02", "FUSION03", "PUNK01", "PUNK02", "PUNK03", "LATIN01", "LATIN02", "LATIN03",
  "COUNTRY01", "COUNTRY02", "COUNTRY03", "REGGAE01", "REGGAE02", "REGGAE03", "REGGAE04",
  ...Array.from({ length: 16 }, (_, i) => `WORLD${String(i + 1).padStart(2, "0")}`),
  "METRONOME01", "METRONOME02", "METRONOME03", "METRONOME04",
];

type Kind =
  | { kind: "switch" } // 0/1
  | { kind: "db"; min: number; max: number } // raw * 0.5 - 12
  | { kind: "knob" } // 0-100
  | { kind: "gain" } // index into INPUT_GAIN_STEPS
  | { kind: "fader" } // mixer faders: raw * 0.5 - 30 dB, raw 0-72 (60 = 0 dB)
  | { kind: "pan" } // 0-100, 50 = centre
  | { kind: "choice"; options: string[] } // index into options
  | { kind: "range"; min: number; max: number } // plain number
  | { kind: "hz"; base: number; max: number }; // tuner reference: base + raw Hz, raw 0..max

export type GlobalGroup = "general" | "mixer" | "drum" | "looper" | "tuner";

export interface GlobalDef {
  key: string; // CLI name: "geq 100", "comp level"...
  label: string;
  offset: number;
  u16: boolean;
  type: Kind;
  group: GlobalGroup;
}

const sw = { kind: "switch" } as const;
const db = { kind: "db", min: -12, max: 12 } as const;
const knob = { kind: "knob" } as const;
const fader = { kind: "fader" } as const;
const pan = { kind: "pan" } as const;

// Mixer channels: mute switch, fader and pan offsets in the globals.
export const MIXER_CHANNELS = [
  { key: "vocal", label: "Vocal", mute: 50, level: 51, pan: 88 },
  { key: "bluetooth", label: "Bluetooth", mute: 28, level: 29, pan: 89 },
  { key: "usb", label: "USB", mute: 30, level: 31, pan: 90 },
  { key: "instrument", label: "Instrument", mute: 32, level: 33, pan: 91 },
] as const;

const g = (group: GlobalGroup, defs: Omit<GlobalDef, "group">[]): GlobalDef[] => defs.map((d) => ({ ...d, group }));

export const GLOBAL_DEFS: GlobalDef[] = [
  ...g("general", [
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
  ]),
  // Mixer page: each source can be muted, has a fader and (in stereo) a pan.
  ...g("mixer", MIXER_CHANNELS.flatMap((c) => [
    { key: `${c.key} mute`, label: `${c.label} Mute`, offset: c.mute, u16: false, type: sw },
    { key: `${c.key} level`, label: `${c.label} Level`, offset: c.level, u16: false, type: fader },
    { key: `${c.key} pan`, label: `${c.label} Pan`, offset: c.pan, u16: false, type: pan },
  ])),
  ...g("mixer", [
    { key: "master mute", label: "Master Mute", offset: 34, u16: false, type: sw },
    { key: "master link", label: "Master L/R Link", offset: 35, u16: false, type: sw },
    { key: "master left", label: "Master L", offset: 36, u16: false, type: fader },
    { key: "master right", label: "Master R", offset: 37, u16: false, type: fader },
    { key: "output", label: "Output", offset: 38, u16: false, type: { kind: "choice", options: ["mono", "stereo"] } },
  ]),
  ...g("drum", [
    { key: "drum level", label: "Drum Level", offset: 39, u16: false, type: knob },
    { key: "drum bpm", label: "Drum BPM", offset: 40, u16: true, type: { kind: "range", min: 40, max: 260 } },
    { key: "drum pattern", label: "Drum Pattern", offset: 42, u16: false, type: { kind: "choice", options: DRUM_PATTERNS } },
  ]),
  ...g("looper", [
    { key: "looper sync", label: "Looper Sync", offset: 45, u16: false, type: sw },
    { key: "looper level", label: "Looper Level", offset: 46, u16: false, type: knob },
    { key: "looper song", label: "Looper Song", offset: 47, u16: false, type: { kind: "range", min: 1, max: 10 } },
  ]),
  ...g("tuner", [
    { key: "tuner ref", label: "Tuner Reference", offset: 43, u16: false, type: { kind: "hz", base: 430, max: 15 } },
    { key: "tuner mute", label: "Tuner Mute", offset: 44, u16: false, type: sw }, // silent tuning: output muted on the tuner page
  ]),
];

const rawAt = (b: Buffer, d: GlobalDef) => (d.u16 ? b.readUInt16LE(d.offset) : b[d.offset]);

export function shownValue(d: GlobalDef, raw: number): string | number | boolean {
  switch (d.type.kind) {
    case "switch": return raw === 1;
    case "db": return raw * 0.5 - 12;
    case "knob": return raw;
    case "gain": return INPUT_GAIN_STEPS[raw] ?? `#${raw}`;
    case "fader": return raw * 0.5 - 30;
    case "pan": return raw === 50 ? "C" : raw < 50 ? `L${50 - raw}` : `R${raw - 50}`;
    case "choice": return d.type.options[raw] ?? `#${raw}`;
    case "range": return raw;
    case "hz": return d.type.base + raw;
  }
}

export function decodeGlobals(b: Buffer) {
  const values: Record<string, { label: string; value: string | number | boolean; unit?: string; raw: number }> = {};
  for (const d of GLOBAL_DEFS) {
    const raw = rawAt(b, d);
    values[d.key] = {
      label: d.label,
      value: shownValue(d, raw),
      ...(d.type.kind === "db" || d.type.kind === "gain" || d.type.kind === "fader" ? { unit: "dB" } : d.type.kind === "hz" ? { unit: "Hz" } : {}),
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
    case "fader": {
      const n = Number(s);
      if (Number.isNaN(n) || n < -30 || n > 6 || !Number.isInteger(n * 2)) {
        throw new Error(L(`${d.label}: de -30 a +6 dB en pasos de 0.5.`, `${d.label}: -30 to +6 dB in 0.5 steps.`));
      }
      return Math.round((n + 30) * 2);
    }
    case "pan": {
      // C, L1…L50, R1…R50 (as the app shows it) or the raw 0-100.
      const m = /^([lr])\s*(\d+)$/.exec(s);
      const n = s === "c" ? 50 : m ? (m[1] === "l" ? 50 - Number(m[2]) : 50 + Number(m[2])) : /^\d+$/.test(s) ? Number(s) : NaN;
      if (!(n >= 0 && n <= 100)) throw new Error(L(`${d.label}: C, L1…L50 o R1…R50.`, `${d.label}: C, L1…L50 or R1…R50.`));
      return n;
    }
    case "choice": {
      const opts = d.type.options;
      const byName = opts.findIndex((o) => o.toLowerCase() === s);
      if (byName >= 0) return byName;
      const n = Number(s); // 1-based number, as the pedal shows it
      if (opts === DRUM_PATTERNS && Number.isInteger(n) && n >= 1 && n <= opts.length) return n - 1;
      throw new Error(L(`${d.label}: ${opts === DRUM_PATTERNS ? `1-${opts.length} o un nombre (POP01…)` : opts.join(" o ")}.`, `${d.label}: ${opts === DRUM_PATTERNS ? `1-${opts.length} or a name (POP01…)` : opts.join(" or ")}.`));
    }
    case "range": {
      const n = Number(s);
      if (!Number.isInteger(n) || n < d.type.min || n > d.type.max) throw new Error(L(`${d.label}: entero de ${d.type.min} a ${d.type.max}.`, `${d.label}: whole number from ${d.type.min} to ${d.type.max}.`));
      return n;
    }
    case "hz": {
      const n = Number(s.replace(/\s*hz$/, ""));
      const lo = d.type.base, hi = d.type.base + d.type.max;
      if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(L(`${d.label}: de ${lo} a ${hi} Hz.`, `${d.label}: ${lo} to ${hi} Hz.`));
      return n - lo;
    }
  }
}

export function setGlobal(b: Buffer, d: GlobalDef, raw: number) {
  if (d.u16) b.writeUInt16LE(raw, d.offset);
  else b[d.offset] = raw;
}
