// Mixer, drum machine and looper. Their settings (levels, pattern, tempo, song…)
// live in the global settings; starting/stopping the drums and the looper's
// transport are separate live commands (see LIVE_COMMANDS in device.ts).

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
