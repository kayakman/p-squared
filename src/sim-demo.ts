// Made-up presets and user files for the demo mode (P2_TRANSPORT=sim): realistic
// chains, generic names, nothing taken from a real pedal.

import { moduleType, MODULE_TYPES } from "./models.js";
import { paramDefs, rawValue, Scale } from "./params.js";
import { parsePresetRef } from "./preset.js";
import type { SimSeed } from "./sim.js";

const SLOTS: Record<number, number> = { 1: 3, 2: 6, 3: 3, 4: 4, 5: 4, 6: 4, 7: 5, 8: 4, 9: 15, 11: 6 };

/** Raw default for a parameter scale when the preset doesn't say. */
function defaultRaw(s: Scale, name: string) {
  if (s.off) return name === "Low Cut" ? 80 : 8000;
  if (s.unit === "ms") return s.max > 1000 ? 420 : 20;
  if (s.raw === "index") return rawValue(s, s.unit === "dB" ? 0 : Math.max(s.min, Math.min(s.max, 1)));
  return 50;
}

type Mod = { type: number; values: number[] };

/** A module by module key and model name (or "file:<slot>"), with some shown values. */
function m(key: string, model: string, values: Record<string, number | "OFF"> = {}, on = true): Mod {
  const t = MODULE_TYPES.find((x) => x.key === key)!;
  const file = /^file:(\d+)$/.exec(model);
  const modelId = file ? 100 + Number(file[1]) - 1 : t.models.indexOf(model);
  if (modelId < 0) throw new Error(`demo: ${key} has no model ${model}`);
  const defs = paramDefs(t.type, file ? 0 : modelId);
  const raw = Array.from({ length: SLOTS[t.type] }, (_, i) => (defs[i] ? defaultRaw(defs[i].scale, defs[i].name) : 0));
  for (const [name, v] of Object.entries(values)) {
    const i = defs.findIndex((d) => d.name === name);
    if (i < 0) throw new Error(`demo: ${moduleType(t.type)!.name} ${model} has no ${name}`);
    raw[i] = rawValue(defs[i].scale, v);
  }
  return { type: t.type, values: [on ? 1 : 0, modelId, ...raw] };
}

const clean = (amp: string, cab: string, extra: Mod[] = []) => [
  m("dyna", "Yellow Comp", { Attack: 40, Ratio: 30, Threshold: 55, Level: 55 }),
  m("amp", amp, { Gain: 28, Bass: 55, Mid: 50, Treble: 60, Presence: 55, Master: 60 }),
  m("cab", cab, { "Low Cut": 80, "High Cut": 9000 }),
  ...extra,
  m("reverb", "Plate", { "Pre Delay": 15, Level: 32, Decay: 45, Tone: 55 }),
];
const crunch = (drive: string, amp: string, cab: string, extra: Mod[] = []) => [
  m("drive", drive, { Gain: 35, Tone: 55, Vol: 70 }),
  m("amp", amp, { Gain: 55, Bass: 55, Mid: 62, Treble: 58, Presence: 55, Master: 55 }),
  m("cab", cab, { "Low Cut": 90, "High Cut": 7500 }),
  m("eq", "5 Bands EQ", { "100Hz": -1.5, "630Hz": 1, "1.6kHz": 1.5, Level: 50 }),
  ...extra,
  m("reverb", "Room", { "Pre Delay": 10, Level: 25, Decay: 35, Tone: 50 }),
];
const highGain = (amp: string, cab: string, extra: Mod[] = []) => [
  m("dyna", "Noise Killer", { Threshold: 30, Level: 50 }),
  m("drive", "TS9 Boost", { Gain: 10, Tone: 60, Vol: 80 }),
  m("amp", amp, { Gain: 75, Bass: 60, Mid: 45, Treble: 62, Presence: 60, Master: 50 }),
  m("cab", cab, { "Low Cut": 100, "High Cut": 6500 }),
  m("eq", "5 Bands EQ", { "100Hz": 1, "250Hz": -2, "630Hz": -1.5, "4kHz": 1, Level: 50 }),
  ...extra,
];
const ambient = (amp: string, cab: string, delay: string, verb: string) => [
  m("amp", amp, { Gain: 30, Bass: 50, Mid: 50, Treble: 60, Presence: 50, Master: 60 }),
  m("cab", cab),
  m("mod", "Tri Chorus", { Rate: 30, Mix: 40, Tone: 55, Depth: 60 }),
  m("delay", delay, { Level: 45, Feedback: 55, Time: 520 }),
  m("reverb", verb, { "Pre Delay": 40, Level: 55, Decay: 80, Tone: 60 }),
];
const bass = (amp: string, cab: string, extra: Mod[] = []) => [
  m("dyna", "Red Comp", { Sensitivity: 45, Level: 60 }),
  m("amp", amp, { Gain: 35, Bass: 62, Mid: 48, Treble: 52, Presence: 45, Master: 60 }),
  m("cab", cab, { "Low Cut": 30, "High Cut": 6000 }),
  ...extra,
];

const delay = (model: string, time: number, on = true) => m("delay", model, { Level: 30, Feedback: 35, Time: time }, on);
const chorus = (on = true) => m("mod", "Ana Chorus", { Rate: 35, Mix: 35, Tone: 55, Depth: 55 }, on);

/** 20 banks × 4 presets: [name, chain]. */
const PRESETS: [string, Mod[]][] = [
  ["Clean Sparkle", clean("65 US DLX", "US DLX 112", [chorus()])],
  ["Edge of Breakup", crunch("Pure Boost", "US Blues OD", "Blues 112")],
  ["Plexi Crunch", crunch("808", "PLX 100", "1960 412", [delay("Analog", 380)])],
  ["Lead Boost", crunch("TS Drive", "J800", "1960 412", [delay("Digital", 450)])],
  ["Glassy Strat", clean("US Sonic", "Sonic 112", [delay("Tape", 330)])],
  ["Funk Wah", [m("filter", "Auto Wah", { Rate: 55, Peak: 60, Range: 65, Level: 60 }), ...clean("Jazz 120", "Jazz 212")]],
  ["Brit Rhythm", crunch("Gold Clon", "UK 30 OD", "UK 212")],
  ["British Lead", crunch("Blues Mood", "J900", "Eagle P412", [delay("Digital", 480)])],
  ["Modern Metal", highGain("Tri Rec DS", "Rec 412")],
  ["Djent Tight", highGain("E650 DS", "Diesel 412", [m("reverb", "Room", { Level: 15, Decay: 20 })])],
  ["Thrash Machine", highGain("Mark III DS", "Mark 112")],
  ["Solo Scream", highGain("Mark V DS", "Mark 112", [delay("Digital", 420), m("reverb", "Hall", { Level: 30, Decay: 55 })])],
  ["Ambient Swells", [m("mod", "Slow Gear", { Rise: 60, Level: 70 }), ...ambient("65 US TW", "US TW 212", "Crystal", "Shimmer")]],
  ["Shimmer Pad", ambient("Dr Zee 18 JR", "Dr Zee 112", "Rainbow", "Shimmer")],
  ["Dream Echoes", ambient("US Blues CL", "Blues 112", "Ping Pong", "Hall")],
  ["Space Wash", ambient("Rockvrb CL", "US TW 212", "Mod", "Mod")],
  ["Blues Driver", crunch("Blues Crab", "US Blues OD", "Blues 112", [m("reverb", "Spring", { Level: 35 })])],
  ["Texas Shuffle", crunch("TS9 Boost", "65 US DLX", "US DLX 112")],
  ["Slow Blues Lead", crunch("Tube DR", "Cardeff", "Cardeff 112", [delay("Analog", 360)])],
  ["Jazz Box", clean("Jazz 120", "Jazz 212", [m("eq", "5 Bands EQ", { "4kHz": -3, Level: 50 })])],
  ["Fuzz Face Off", [m("drive", "Muffy", { Gain: 70, Tone: 45, Vol: 60 }), m("amp", "UK 30 CL"), m("cab", "UK 212"), m("reverb", "Room")]],
  ["Octave Rock", [m("drive", "Full DS", { Gain: 60, Tone: 55, Vol: 65 }), m("mod", "Pitch Shift", { Mix: 40, Tone: 50, Pitch: -12 }), m("amp", "Citrus 30"), m("cab", "Citrus 212")]],
  ["Rotary Organ", clean("Carol CL", "Tow Stones 212", [m("mod", "Rotary", { Rate: 60, Mix: 55, Tone: 50 })])],
  ["Tremolo Surf", clean("65 US TW", "US TW 212", [m("mod", "Tremolo", { Rate: 65, Mix: 60, Tone: 55 }), m("reverb", "Spring", { Level: 55, Decay: 60 })])],
  ["Bass Clean", bass("AMPOG B18 CL", "file:3")],
  ["Bass Drive", bass("AMPOG SVT VALVE", "file:3", [m("drive", "Rumble Drive", { Gain: 45, Tone: 50, Vol: 60 })])],
  ["Bass Slap", bass("MVRKBASS 500", "SV810 121", [m("eq", "5 Bands EQ", { "100Hz": 3, "630Hz": -3, "4kHz": 2, Level: 50 })])],
  ["Bass Synth", bass("AKUILA 751", "Akuila 121", [m("filter", "Q-Filter", { Rate: 45, Q: 70, Mix: 60 })])],
  ["Country Twang", clean("Hugen CL", "HT 412", [m("dyna", "Red Comp", { Sensitivity: 60, Level: 60 }), delay("Tape", 280)])],
  ["Chicken Pickin'", clean("US Sonic", "Sonic 112", [delay("Real Echo", 300)])],
  ["Rockabilly", clean("59 US Bass", "US Bass 410", [delay("Tape", 120), m("reverb", "Spring")])],
  ["Pedal Steel", clean("PV5050 CL", "PV 5050 412", [m("mod", "Slow Gear", { Rise: 40 }), m("reverb", "Hall")])],
  ["Hard Rock Rhythm", crunch("Pure Boost", "Jet 100H OD", "Eagle S412")],
  ["Arena Lead", crunch("TS Drive", "Slow 100 DS", "Slow 412", [delay("Digital", 500), m("reverb", "Hall", { Level: 35 })])],
  ["Stoner Fuzz", [m("drive", "Grey Faze", { Gain: 80, Tone: 40, Vol: 60 }), m("amp", "Citrus 50"), m("cab", "Citrus 412"), m("reverb", "Room")]],
  ["Doom", highGain("Koche DS", "Diesel 412")],
  ["Indie Jangle", clean("UK 30 CL", "UK 212", [chorus(), delay("Digital", 260)])],
  ["Shoegaze Wall", [m("drive", "Muffy", { Gain: 75 }), ...ambient("UK 30 OD", "UK 212", "Reverse", "Shimmer")]],
  ["Post-Rock Build", ambient("HT Club CL", "HT 412", "Analog", "Hall")],
  ["Lo-Fi Bedroom", clean("Dr Zee Reck", "Dr Zee 212", [m("mod", "Lofi", { Sample: 40, Mix: 50, Bit: 45 })])],
  ["Phaser Funk", clean("Powerbell CL", "Eagle P412", [m("mod", "Phaser", { Rate: 40, Level: 55, Depth: 60 })])],
  ["Flanger Jet", crunch("808", "PLX 100", "1960 412", [m("mod", "Jet Flanger", { Rate: 30, Mix: 50, Feedback: 60 })])],
  ["Vibrato Soul", clean("65 US DLX", "US DLX 112", [m("mod", "Vibrato", { Rate: 45, Mix: 50, Tone: 50 })])],
  ["Ring Mod Noise", [m("mod", "Ring", { Rate: 70, Mix: 50 }), m("amp", "Blacknight DS"), m("cab", "Rec 412")]],
  ["Acoustic Sim", clean("Jazz 120", "file:1", [m("eq", "5 Bands EQ", { "100Hz": -4, "4kHz": 3, Level: 50 })])],
  ["Unplugged Strum", clean("US Blues CL", "file:1", [m("reverb", "Hall", { Level: 30 })])],
  ["Touch Wah Funk", [m("filter", "Touch Wah", { Attack: 50, Peak: 60, Sensitivity: 55, Level: 60 }), ...clean("Mark V CL", "Mark 112")]],
  ["Clean Delay", clean("Mark III CL", "Mark 112", [delay("Digital", 375)])],
  ["Rhythm Crunch", crunch("Jimmy OD", "Regal Tone OD1", "Regal Tone 110")],
  ["Lead Crunch", crunch("Jimmy OD", "Regal Tone OD2", "Regal Tone 110", [delay("Analog", 410)])],
  ["Hot Rod", crunch("Beebee+", "HT Club DS", "HT 412")],
  ["Smooth Lead", crunch("Solo", "Hugen OD", "HT 412", [delay("Digital", 460), m("reverb", "Plate")])],
  ["Mesa Clean", clean("Mark V CL", "file:2")],
  ["Mesa Lead", highGain("Mark V DS", "file:2", [delay("Digital", 440)])],
  ["Recto Rhythm", highGain("Tri Rec DS", "file:2")],
  ["5150 Chug", highGain("EV 5050 DS", "EV 5050 412")],
  ["Telecaster Clean", clean("Regal Tone CL", "Regal Tone 110", [m("dyna", "Red Comp", { Sensitivity: 55 })])],
  ["Gospel Organ", clean("Carol CL", "Tow Stones 212", [m("mod", "Rotary", { Rate: 40 })])],
  ["Worship Swell", ambient("Dr Zee 18 JR", "Dr Zee 212", "Ping Pong", "Shimmer")],
  ["Worship Lead", [m("drive", "Blues Mood", { Gain: 40 }), ...ambient("Dr Zee Reck", "Dr Zee 212", "Digital", "Hall")]],
  ["Reggae Skank", clean("Jazz 120", "Jazz 212", [m("eq", "5 Bands EQ", { "100Hz": -6, "4kHz": 3, Level: 50 }), delay("Tape", 300)])],
  ["Ska Upstroke", clean("US Sonic", "Sonic 112", [m("eq", "5 Bands EQ", { "250Hz": -3, "1.6kHz": 2, Level: 50 })])],
  ["Punk Power", crunch("Full DR", "J900", "1960 412")],
  ["Grunge", [m("drive", "Black Rat", { Gain: 70, Tone: 50, Vol: 60 }), m("amp", "UK 30 OD"), m("cab", "Eagle S412"), m("reverb", "Room")]],
  ["Nu Metal Drop", highGain("Blacknight DS", "Rec 412", [m("mod", "Pitch Shift", { Mix: 100, Pitch: -2 })])],
  ["Prog Lead", highGain("Powerbell DS", "Eagle P412", [delay("Mod", 480), m("reverb", "Hall")])],
  ["Fusion Lead", crunch("TS9 Boost", "Mark III DS", "Mark 112", [delay("Digital", 400), m("reverb", "Plate")])],
  ["Neo Soul", clean("Mark V CL", "Mark 112", [chorus(), m("reverb", "Plate")])],
  ["Volume Swells", [m("mod", "Slow Gear", { Rise: 70, Level: 70 }), ...clean("65 US DLX", "US DLX 112", [delay("Digital", 600)])]],
  ["Practice Clean", clean("UK 30 CL", "UK 212")],
  ["Practice Crunch", crunch("808", "UK 30 OD", "UK 212")],
  ["Practice Lead", crunch("TS Drive", "J800", "1960 412")],
  ["Live Clean", clean("65 US TW", "US TW 212", [chorus(false), delay("Digital", 420, false)])],
  ["Live Crunch", crunch("Pure Boost", "PLX 100", "1960 412", [delay("Analog", 380, false)])],
  ["Live Lead", crunch("TS Drive", "J800", "1960 412", [delay("Digital", 450)])],
  ["Live Ambient", ambient("Dr Zee 18 JR", "Dr Zee 212", "Crystal", "Shimmer")],
  ["Demo Clean", clean("65 US DLX", "US DLX 112")],
  ["Demo Crunch", crunch("Gold Clon", "PLX 100", "1960 412")],
  ["Demo Metal", highGain("Tri Rec DS", "Rec 412")],
  ["Demo Ambient", ambient("Dr Zee 18 JR", "Dr Zee 112", "Rainbow", "Shimmer")],
];

export function demoSeed(): SimSeed {
  return {
    presets: PRESETS.map(([name, chain]) => ({ name, chain })),
    files: [
      { type: 1, slot: 1, name: "Acoustic Body Dread" },
      { type: 1, slot: 2, name: "Boogie 4x12 V30" },
      { type: 1, slot: 3, name: "Bass 8x10 Classic" },
      { type: 1, slot: 4, name: "Green 2x12 Room" },
      { type: 1, slot: 5, name: "Alnico Blue 1x12" },
      { type: 2, slot: 1, name: "Green Overdrive" },
      { type: 2, slot: 2, name: "Purple Fuzz" },
      { type: 3, slot: 1, name: "Tweed Bassman" },
      { type: 3, slot: 2, name: "Studio Bass DI" },
      { type: 4, slot: 1, name: "Hot Plexi Full" },
      { type: 4, slot: 2, name: "Boutique Clean" },
    ],
    // 0C Plexi Crunch, or the preset in $P2_SIM_ACTIVE (e.g. 5A) to stage a screenshot.
    active: process.env.P2_SIM_ACTIVE ? parsePresetRef(process.env.P2_SIM_ACTIVE) : 3,
    bluetoothName: "Prime P2",
  };
}
