import fs from "node:fs";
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
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`No puedo leer ${file}: ${(e as Error).message}`);
  }
  const refs = (list: unknown, key: string) => {
    if (list === undefined) return null;
    if (!Array.isArray(list)) throw new Error(`${file}: "${key}" debe ser una lista de presets, p. ej. ["19A"].`);
    return list.map((r) => parsePresetRef(String(r)));
  };
  const fileRefs = (list: unknown, key: string) => {
    if (list === undefined) return null;
    if (!Array.isArray(list) || !list.every((r) => /^(gir|drive|preamp|entire):([1-9]|10)$/i.test(String(r)))) {
      throw new Error(`${file}: "files.${key}" debe ser una lista como ["gir:9", "drive:3"].`);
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
    throw new Error(`${indexToSlot(index)} está protegido en ${cfg.file}.`);
  }
  if (cfg.writable && !cfg.writable.includes(index)) {
    throw new Error(`${indexToSlot(index)} no está en la lista "writable" de ${cfg.file} (${cfg.writable.map(indexToSlot).join(", ")}).`);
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
  if (cfg.files.protected.includes(ref)) throw new Error(`El fichero ${ref} está protegido en ${cfg.file}.`);
  if (cfg.files.writable && !cfg.files.writable.includes(ref)) {
    throw new Error(`El fichero ${ref} no está en "files.writable" de ${cfg.file} (${cfg.files.writable.join(", ")}).`);
  }
}
