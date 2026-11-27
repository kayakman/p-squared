import { L } from "./i18n.js";
// Parameter names and scales per model (P2 firmware V2.5.0, as shown by the
// official Prime app). After [enabled, modelId], a module carries a fixed
// number of u16 slots per type; the first N are the model's parameters and
// the rest are unused padding.
//
// A raw value maps to what the pedal shows in one of two ways:
//   "value": the raw number is the value itself (0-100 knobs, ms, Hz).
//   "index": the raw number is a position on a scale: shown = min + raw * step.
// `off: true` means raw 0 is shown as OFF (cut filters).

export interface Scale {
  min: number;
  max: number;
  step: number;
  raw: "value" | "index";
  unit?: string;
  off?: boolean;
}

export interface ParamDef {
  name: string;
  scale: Scale;
}

const knob: Scale = { min: 0, max: 100, step: 1, raw: "value" };
const db16: Scale = { min: -16, max: 16, step: 0.5, raw: "index", unit: "dB" };
const semis: Scale = { min: -12, max: 12, step: 0.1, raw: "index" };
const ms2500: Scale = { min: 40, max: 2500, step: 1, raw: "value", unit: "ms" };
const preDelay: Scale = { min: 0, max: 200, step: 1, raw: "value", unit: "ms" };
const lowCut: Scale = { min: 20, max: 600, step: 1, raw: "value", unit: "Hz", off: true };
const highCut: Scale = { min: 2000, max: 20000, step: 1, raw: "value", unit: "Hz", off: true };
const q: Scale = { min: 0.2, max: 10, step: 0.1, raw: "index" };
const hz = (min: number, max: number): Scale => ({ min, max, step: 1, raw: "value", unit: "Hz" });

const p = (name: string, scale: Scale = knob): ParamDef => ({ name, scale });
const knobs = (...names: string[]) => names.map((n) => p(n));

const AMP = knobs("Gain", "Bass", "Mid", "Treble", "Presence", "Master");

const customEqBand = (band: number, lo: number, hi: number) => [
  p(`B${band} Gain`, db16), p(`B${band} Freq`, hz(lo, hi)), p(`B${band} Q`, q),
];

// Indexed by module type, then model id. Types whose models all share the same
// parameters use the `all` entry.
export const PARAMS: Record<number, { all?: ParamDef[]; byModel?: ParamDef[][] }> = {
  1: { all: knobs("Gain", "Tone", "Vol") }, // Drive
  2: { all: AMP }, // Pre-Amp
  3: { all: [p("Gain"), p("Low Cut", lowCut), p("High Cut", highCut)] }, // Cab
  4: {
    byModel: [
      knobs("Sensitivity", "Level"), // Red Comp
      knobs("Attack", "Ratio", "Threshold", "Level"), // Yellow Comp
      knobs("Threshold", "Level"), // Noise Killer
      knobs("Threshold", "Depth", "Level"), // Intel Reducer
    ],
  },
  5: {
    byModel: [
      knobs("Attack", "Peak", "Sensitivity", "Level"), // Touch Wah
      knobs("Rate", "Peak", "Range", "Level"), // Auto Wah
      knobs("Rate", "Q", "Mix"), // Q-Filter
    ],
  },
  6: {
    byModel: [
      knobs("Rate", "Level", "Depth"), // Phaser
      knobs("Rate", "Level", "Depth"), // Step Phaser
      knobs("Rate", "Mix", "Feedback"), // Flanger
      knobs("Rate", "Mix", "Feedback"), // Jet Flanger
      knobs("Rate", "Mix", "Tone"), // Tremolo
      knobs("Rate", "Mix", "Tone"), // Stutter
      knobs("Rate", "Mix", "Tone"), // Vibrato
      knobs("Rate", "Mix", "Tone"), // Rotary
      knobs("Rate", "Mix", "Tone"), // Ring
      [p("Mix"), p("Tone"), p("Pitch", semis)], // Pitch Shift
      knobs("Rate", "Mix", "Tone", "Depth"), // Ana Chorus
      knobs("Rate", "Mix", "Tone", "Depth"), // Tri Chorus
      knobs("Sample", "Mix", "Bit"), // Lofi
      knobs("Rise", "Level"), // Slow Gear
    ],
  },
  7: {
    byModel: [
      ...Array.from({ length: 7 }, () => [p("Level"), p("Feedback"), p("Time", ms2500)]),
      [p("Level"), p("Feedback"), p("Time", ms2500), p("Depth"), p("Rate")], // Crystal
      [p("Level"), p("Feedback"), p("Time", ms2500), p("Depth"), p("Rate")], // Rainbow
    ],
  },
  8: { all: [p("Pre Delay", preDelay), p("Level"), p("Decay"), p("Tone")] }, // Reverb
  9: {
    byModel: [
      [p("100Hz", db16), p("250Hz", db16), p("630Hz", db16), p("1.6kHz", db16), p("4kHz", db16), p("Level")],
      [
        ...customEqBand(1, 40, 600), ...customEqBand(2, 200, 2000), ...customEqBand(3, 600, 7000),
        ...customEqBand(4, 1500, 20000), p("Low Cut", lowCut), p("High Cut", highCut), p("Level"),
      ],
    ],
  },
  11: { all: AMP }, // Entire Amp
};

export function paramDefs(type: number, modelId: number): ParamDef[] {
  const t = PARAMS[type];
  if (!t) return [];
  return t.all ?? t.byModel?.[modelId] ?? [];
}

/** What the pedal shows for a raw value. */
export function displayValue(scale: Scale, raw: number): number | "OFF" {
  if (scale.off && raw === 0) return "OFF";
  if (scale.raw === "value") return raw;
  return Math.round((scale.min + raw * scale.step) * 1000) / 1000;
}

/** Inverse of displayValue; throws when out of range. */
export function rawValue(scale: Scale, shown: number | "OFF"): number {
  if (shown === "OFF") {
    if (!scale.off) throw new Error(L("Este parámetro no admite OFF.", "This parameter does not accept OFF."));
    return 0;
  }
  if (shown < scale.min - 1e-9 || shown > scale.max + 1e-9) {
    throw new Error(L(`Valor ${shown} fuera de rango (${scale.min}…${scale.max}${scale.unit ? " " + scale.unit : ""}).`, `Value ${shown} out of range (${scale.min}…${scale.max}${scale.unit ? " " + scale.unit : ""}).`));
  }
  if (scale.raw === "value") return Math.round(shown);
  return Math.round((shown - scale.min) / scale.step);
}
