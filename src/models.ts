// Module types and model ids as the P2 reports them in a preset (V2.5.0).
// Model lists follow the official Prime app (where it differs from Prime Studio:
// cab #2 is "Sonic 112", and Entire Amp has its own 26 models).
// A module's first two values are always [enabled, modelId]; modelId 200 means
// "user file" (GIR impulse response or GNR capture loaded into a slot).

export const USER_FILE_MODEL = 200; // file embedded in the stored preset (name in the preset trailer)
// In the edit buffer, choosing user file slot N (1-10) shows up as model 100 + N - 1.
export const USER_SLOT_BASE = 100;
export const userSlotOf = (modelId: number) =>
  modelId >= USER_SLOT_BASE && modelId < USER_SLOT_BASE + 10 ? modelId - USER_SLOT_BASE + 1 : null;

export interface ModuleType {
  type: number;
  key: string; // stable CLI name
  name: string;
  models: string[];
}

const DRIVE = [
  "Pure Boost", "Flex Boost", "Tube DR", "808", "Gold Clon", "D-Drive", "Jimmy OD", "Full DR",
  "Beebee Pre", "Beebee+", "Black Rat", "Grey Faze", "Muffy", "Full DS", "Shred", "Riet",
  "MTL Zone", "MTL Master", "Obsessive Dist", "Rumble Drive", "Solo", "Blues Mood", "Blues Crab",
  "Blade", "TS9 Boost", "ROD881", "Tethys 21", "TS Drive", "Blackglass X8",
];

const AMPS = [
  "65 US DLX", "65 US TW", "59 US Bass", "US Sonic", "US Blues CL", "US Blues OD", "E650 CL",
  "Powerbell CL", "Blacknight CL", "Mark III CL", "Mark V CL", "Tri Rec CL", "Rockvrb CL",
  "Dr Zee 18 JR", "Dr Zee Reck", "Jet 100H CL", "Jazz 120", "UK 30 CL", "UK 30 OD", "HWT 103",
  "PV5050 CL", "Regal Tone CL", "Regal Tone OD1", "Carol CL", "Cardeff", "EV 5050 CL",
  "HT Club CL", "Hugen CL", "Koche OD", "J800", "J900", "PLX 100", "E650 DS", "Powerbell DS",
  "Blacknight DS", "Mark III DS", "Mark V DS", "Tri Rec DS", "Rockvrb DS", "Citrus 30",
  "Citrus 50", "Slow 100 CR", "Slow 100 DS", "Jet 100H OD", "PV 5050 DS", "Regal Tone OD2",
  "Carol OD", "EV 5050 DS", "HT Club DS", "Hugen OD", "Hugen DS", "Koche DS", "AMPOG 2OD",
  "AMPOG B18 CL", "AMPOG SVT 4", "AMPOG SVT VALVE", "MVRKBASS 500", "MVRKBASS 501",
  "AKUILA 750 CL", "AKUILA 750 DS", "AKUILA 751", "BASSER CRUNCH",
];

const CABS = [
  "Regal Tone 110", "US DLX 112", "Sonic 112", "Blues 112", "Mark 112", "Dr Zee 112",
  "Cardeff 112", "US TW 212", "Citrus 212", "Dr Zee 212", "Jazz 212", "UK 212", "Tow Stones 212",
  "US Bass 410", "1960 412", "Eagle P412", "Eagle S412", "Rec 412", "Citrus 412", "Slow 412",
  "HWT 412", "PV 5050 412", "EV 5050 412", "HT 412", "Diesel 412", "CT-SupBMK112", "CT-FendS212",
  "CT-FendTW212", "CT-Fend67212", "CT-BritJV212", "CT-Brit412", "CT-BritJ412", "CT-Bogie212",
  "CT-BogieLS212", "CT-BogOS412", "CT-Vocs212", "CT-Barb212", "CT-Fram212", "CT-Kox212",
  "CT-Mgan212", "CT-Edd412", "CT-Fried412", "CT-Gas412", "CT-Hess212", "CT-Hess412", "CT-HW412",
  "CT-HK412", "CT-OR412", "CT-PvyIn212", "CT-Pvy50412", "CT-Revo412", "CT-River412",
  "CT-Sold412", "CT-VTH412", "CT-Win412", "SV810 U47", "SV810 121", "SV810 7B", "HK U47",
  "HK 7B", "HK 121", "HK 421", "Akuila U47", "Akuila 7B", "Akuila 121",
];

const ENTIRE_AMPS = [
  "55 US TD", "59 US Bass", "UK30 CL", "UK30 CR", "UK30 DS", "ODS 100 CL", "ODS 100 CR",
  "ODS 100 DS", "Dividers CL", "Dividers DS", "CAA OD100 CH1", "CAA OD100 CH2", "CAA OD100 CH3",
  "Rock Vrb CL", "Rock Vrb DS", "J800 CL", "J800 CR", "J800 DS", "PLX 100 CL", "PLX 100 DS",
  "EV 5050 CH1", "EV 5050 CH2", "EV 5050 CH3", "Cali BLD CL", "Cali BLD CR", "Cali BLD DS",
];

export const MODULE_TYPES: ModuleType[] = [
  { type: 1, key: "drive", name: "Drive", models: DRIVE },
  { type: 2, key: "amp", name: "Pre-Amp", models: AMPS },
  { type: 3, key: "cab", name: "Cab", models: CABS },
  { type: 4, key: "dyna", name: "Dyna", models: ["Red Comp", "Yellow Comp", "Noise Killer", "Intel Reducer"] },
  { type: 5, key: "filter", name: "Filter", models: ["Touch Wah", "Auto Wah", "Q-Filter"] },
  {
    type: 6, key: "mod", name: "Mod",
    models: [
      "Phaser", "Step Phaser", "Flanger", "Jet Flanger", "Tremolo", "Stutter", "Vibrato", "Rotary",
      "Ring", "Pitch Shift", "Ana Chorus", "Tri Chorus", "Lofi", "Slow Gear",
    ],
  },
  {
    type: 7, key: "delay", name: "Delay",
    models: ["Digital", "Analog", "Real Echo", "Tape", "Mod", "Reverse", "Ping Pong", "Crystal", "Rainbow"],
  },
  { type: 8, key: "reverb", name: "Reverb", models: ["Room", "Hall", "Plate", "Spring", "Mod", "Shimmer"] },
  { type: 9, key: "eq", name: "EQ", models: ["5 Bands EQ", "Custom EQ"] },
  { type: 10, key: "sim", name: "Guitar Sim", models: [] }, // acoustic firmware only
  { type: 11, key: "entire", name: "Entire Amp", models: ENTIRE_AMPS },
];

export function moduleType(type: number): ModuleType | undefined {
  return MODULE_TYPES.find((m) => m.type === type);
}

export function modelName(type: number, modelId: number): string {
  const m = moduleType(type);
  if (modelId === USER_FILE_MODEL) return "User file";
  const slot = userSlotOf(modelId);
  if (slot !== null && USER_FILE_TYPE[type]) return `User file ${slot}`;
  return m?.models[modelId] ?? `#${modelId}`;
}

// Which user-file section (see preset trailer) belongs to each module type.
export const USER_FILE_KIND: Record<number, string> = { 1: "gnrDrive", 2: "gnrPreamp", 3: "gir", 10: "guitarSim", 11: "gnrEntire" };
// File type for command 0x65 per module type.
export const USER_FILE_TYPE: Record<number, number> = { 3: 1, 1: 2, 2: 3, 11: 4 };
