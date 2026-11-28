// Mixer, drum machine, looper and tuner. Their settings (levels, pattern, tempo, song,
// tuner reference…) live in the global settings; starting/stopping the drums, the
// looper's transport and the tuner page are separate live commands (see LIVE_COMMANDS
// in device.ts).

import { P2 } from "./device.js";
import { decodeGlobals, GLOBAL_DEFS, GlobalGroup } from "./globals.js";
import { L } from "./i18n.js";

// Looper buttons, as the Prime app sends them (0x4d [action]).
export const LOOPER_ACTIONS: Record<string, number> = { rec: 1, stop: 2, undo: 3, clear: 4, play: 5 };

export const LOOPER_SONGS = 10;
const EMPTY_SONG = "no record";

/** The settings of one group (mixer, drum, looper) with their current values. */
export async function groupSettings(p2: P2, group: GlobalGroup) {
  const g = decodeGlobals(await p2.read("globals"));
  return Object.fromEntries(GLOBAL_DEFS.filter((d) => d.group === group).map((d) => [d.key, g.settings[d.key]]));
}

/** Song slots of the looper (file type 6: 29-byte records, name in the last 20 bytes). */
export async function looperSongs(p2: P2) {
  const b = await p2.read("fileInfo", [6, 1, 0, LOOPER_SONGS, 0]);
  const songs = [];
  for (let o = 0; o + 29 <= b.length; o += 29) {
    const name = b.subarray(o + 9, o + 29).toString("latin1").replace(/\0.*$/s, "").trim();
    songs.push({ slot: b[o + 1], used: name !== "" && name !== EMPTY_SONG, name: name === EMPTY_SONG ? "" : name });
  }
  return songs;
}

/** The drum grooves as the pedal names them (file type 7). */
export async function drumPatterns(p2: P2) {
  const b = await p2.read("fileInfo", [7, 1, 0, 60, 0]);
  const out: string[] = [];
  for (let o = 0; o + 59 <= b.length; o += 59) out.push(b.subarray(o + 5, o + 55).toString("latin1").replace(/\0.*$/s, ""));
  return out;
}

export async function drum(p2: P2, play: boolean) {
  const reply = await p2.live("drum", [play ? 1 : 0, 0]);
  return { playing: play, reply: reply ? [...reply] : null };
}

export async function looper(p2: P2, action: string) {
  const n = LOOPER_ACTIONS[action];
  if (!n) throw new Error(L(`Acción del looper desconocida: ${action}. Acciones: ${Object.keys(LOOPER_ACTIONS).join(", ")}`, `Unknown looper action: ${action}. Actions: ${Object.keys(LOOPER_ACTIONS).join(", ")}`));
  const reply = await p2.live("looper", [n]);
  return { action, status: reply ? reply[0] : null, reply: reply ? [...reply] : null };
}

/** Keeps the loop just recorded in a song slot. Refuses to overwrite a stored song. */
export async function saveLoop(p2: P2, slot: number, name: string) {
  if (!Number.isInteger(slot) || slot < 1 || slot > LOOPER_SONGS) throw new Error(L(`Canción ${slot} fuera de rango (1-${LOOPER_SONGS}).`, `Song ${slot} out of range (1-${LOOPER_SONGS}).`));
  const clean = name.replace(/[^\x20-\x7e]/g, "").trim().slice(0, 20);
  if (!clean) throw new Error(L("Falta el nombre de la canción.", "The song needs a name."));
  const songs = await looperSongs(p2);
  const current = songs.find((s) => s.slot === slot);
  if (current?.used) throw new Error(L(`La canción ${slot} ya tiene "${current.name}": no la sobrescribo.`, `Song ${slot} already holds "${current.name}": not overwriting it.`));
  const sync = (await p2.read("globals"))[45];
  const reply = await p2.saveLoop(slot, sync, clean);
  const after = (await looperSongs(p2)).find((s) => s.slot === slot);
  return { slot, name: after?.name ?? clean, saved: !!after?.used, reply: reply ? [...reply] : null };
}

// Tuner. On the tuner page (0x41 [2]) the pedal sends 0x45 [note, offset] about seven
// times a second, until another page is set, but only over Bluetooth: over USB it shows
// the tuner and sends nothing. So with a USB link the reports are read from a second,
// listen-only Bluetooth link. Note: index into TUNER_NOTES, as the Prime app lists them
// (0 = no signal). Offset: 0-20, 10 = in tune, about 5 cents a step.
export const TUNER_NOTES = ["", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#"];
const TUNER_REPORT = 0x45;
const PAGE_TUNER = 2;
const PAGE_NONE = 0; // what the Prime app sends when it closes a tool screen
const RETRY_BLUETOOTH_MS = 30_000;

let listener: P2 | null = null;
let listenerFailedAt = 0;

export function decodeTuner(b: Buffer) {
  const note = TUNER_NOTES[b[0]] || null;
  if (!note || b.length < 2) return { signal: false, note: null, offset: null, cents: null, inTune: false };
  const offset = Math.min(b[1], 20);
  return { signal: true, note, offset, cents: (offset - 10) * 5, inTune: offset === 10 };
}

/** Where tuner reports arrive: the link itself, unless it is USB. */
const reportsFrom = (p2: P2) => (p2.transport === "usb" ? listener : p2);

/**
 * Shows the tuner page. With "tuner mute" on, the pedal's output is silent meanwhile.
 * `readings` is false when they cannot be received (USB link and no Bluetooth).
 */
export async function tunerOn(p2: P2) {
  await p2.live("page", [PAGE_TUNER]);
  let error: string | undefined;
  if (p2.transport === "usb" && !listener && Date.now() - listenerFailedAt > RETRY_BLUETOOTH_MS) {
    try {
      listener = await P2.openBluetooth();
      if (!listener) error = L("No está instalado el puente Bluetooth (p2-ble).", "The Bluetooth bridge (p2-ble) is not installed.");
    } catch (e) {
      error = (e as Error).message;
    }
    if (!listener) listenerFailedAt = Date.now();
  }
  reportsFrom(p2)?.takeEvents(TUNER_REPORT);
  const readings = !!reportsFrom(p2);
  return {
    tuner: true,
    readings,
    ...(readings ? {} : {
      warning: L(
        `El pedal solo envía la nota por Bluetooth, y no he podido conectar por Bluetooth${error ? `: ${error}` : "."}`,
        `The pedal only sends the note over Bluetooth, and Bluetooth could not connect${error ? `: ${error}` : "."}`,
      ),
    }),
  };
}

/** Leaves the tuner and closes the Bluetooth listener, if any. */
export async function tunerOff(p2: P2) {
  await p2.live("page", [PAGE_NONE]);
  closeTunerListener();
  p2.takeEvents(TUNER_REPORT);
  return { tuner: false };
}

export function closeTunerListener() {
  listener?.close();
  listener = null;
  listenerFailedAt = 0;
}

/**
 * The latest tuner report since the previous call, waiting up to `waitMs` for one.
 * `reading` is null when none arrived (the tuner page is not shown).
 */
export async function tunerRead(p2: P2, waitMs = 250) {
  const from = reportsFrom(p2);
  if (!from) return { reading: null, reports: 0 };
  let got = from.takeEvents(TUNER_REPORT);
  if (!got.length) {
    await new Promise((r) => setTimeout(r, waitMs));
    got = from.takeEvents(TUNER_REPORT);
  }
  const last = got.at(-1);
  return { reading: last ? decodeTuner(last.payload) : null, reports: got.length };
}
