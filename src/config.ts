import fs from "node:fs";
import { L } from "./i18n.js";
import os from "node:os";
import path from "node:path";
import { indexToSlot, parsePresetRef } from "./preset.js";

// Optional write protection, chosen by the user (not hard-coded):
//   ~/.config/p2-editor/config.json   (or the file in $P2_CONFIG)
//   { "protected": ["19A", "19B"],   presets that are never written
//     "writable": ["10D"],           if present, the only presets that may be written
//     "files": { "protected": ["gir:1"], "writable": ["gir:9", "gir:10"] } }   same for IR/GNR slots
// Without the file every preset and file slot can be edited.

export const configFile = () => process.env.P2_CONFIG ?? path.join(os.homedir(), ".config", "p2-editor", "config.json");

export interface WriteConfig {
  file: string;
  exists: boolean;
  protected: number[];
  writable: number[] | null;
  files: { protected: string[]; writable: string[] | null };
}

export function loadConfig(): WriteConfig {
  let raw: { protected?: string[]; writable?: string[]; files?: { protected?: string[]; writable?: string[] } } = {};
  let exists = false;
  const file = configFile();
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
    exists = true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(L(`No puedo leer ${file}: ${(e as Error).message}`, `Cannot read ${file}: ${(e as Error).message}`));
  }
  const refs = (list: unknown, key: string) => {
    if (list === undefined) return null;
    if (!Array.isArray(list)) throw new Error(L(`${file}: "${key}" debe ser una lista de presets, p. ej. ["19A"].`, `${file}: "${key}" must be a list of presets, e.g. ["19A"].`));
    return list.map((r) => parsePresetRef(String(r)));
  };
  const fileRefs = (list: unknown, key: string) => {
    if (list === undefined) return null;
    if (!Array.isArray(list) || !list.every((r) => /^(gir|drive|preamp|entire):([1-9]|10)$/i.test(String(r)))) {
      throw new Error(L(`${file}: "files.${key}" debe ser una lista como ["gir:9", "drive:3"].`, `${file}: "files.${key}" must be a list like ["gir:9", "drive:3"].`));
    }
    return list.map((r) => String(r).toLowerCase());
  };
  return {
    file, exists,
    protected: refs(raw.protected, "protected") ?? [],
    writable: refs(raw.writable, "writable"),
    files: { protected: fileRefs(raw.files?.protected, "protected") ?? [], writable: fileRefs(raw.files?.writable, "writable") },
  };
}

/** Throws if the configuration forbids writing `index`. */
export function assertWritable(index: number, cfg = loadConfig()) {
  if (cfg.protected.includes(index)) {
    throw new Error(L(`${indexToSlot(index)} está protegido en ${cfg.file}.`, `${indexToSlot(index)} is protected in ${cfg.file}.`));
  }
  if (cfg.writable && !cfg.writable.includes(index)) {
    throw new Error(L(`${indexToSlot(index)} no está en la lista "writable" de ${cfg.file} (${cfg.writable.map(indexToSlot).join(", ")}).`, `${indexToSlot(index)} is not in the "writable" list of ${cfg.file} (${cfg.writable.map(indexToSlot).join(", ")}).`));
  }
}

export function canWrite(index: number, cfg = loadConfig()) {
  try {
    assertWritable(index, cfg);
    return true;
  } catch {
    return false;
  }
}

/** Throws if the configuration forbids writing user file slot `kind:slot` (e.g. gir:9). */
export function assertFileWritable(kind: string, slot: number, cfg = loadConfig()) {
  const ref = `${kind.toLowerCase()}:${slot}`;
  if (cfg.files.protected.includes(ref)) throw new Error(L(`El fichero ${ref} está protegido en ${cfg.file}.`, `File ${ref} is protected in ${cfg.file}.`));
  if (cfg.files.writable && !cfg.files.writable.includes(ref)) {
    throw new Error(L(`El fichero ${ref} no está en "files.writable" de ${cfg.file} (${cfg.files.writable.join(", ")}).`, `File ${ref} is not in "files.writable" of ${cfg.file} (${cfg.files.writable.join(", ")}).`));
  }
}

/**
 * Locks (protects) or unlocks presets in the configuration file, keeping the rest of it.
 * Unlocking also adds the preset to "writable" when that list exists, so that unlocked
 * really means writable.
 */
export function setLocked(indices: number[], locked: boolean) {
  const file = configFile();
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(L(`No puedo leer ${file}: ${(e as Error).message}`, `Cannot read ${file}: ${(e as Error).message}`));
  }
  const toIndex = (r: unknown) => parsePresetRef(String(r));
  const order = (list: number[]) => [...new Set(list)].sort((a, b) => a - b).map(indexToSlot);
  let prot = ((raw.protected as unknown[]) ?? []).map(toIndex);
  let writable = Array.isArray(raw.writable) ? (raw.writable as unknown[]).map(toIndex) : null;
  if (locked) {
    prot = [...prot, ...indices];
    if (writable) writable = writable.filter((i) => !indices.includes(i));
  } else {
    prot = prot.filter((i) => !indices.includes(i));
    if (writable) writable = [...writable, ...indices];
  }
  raw.protected = order(prot);
  if (writable) raw.writable = order(writable);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + "\n");
  return loadConfig();
}
