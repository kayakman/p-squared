import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { indexToSlot, parsePresetRef } from "./preset.js";

// Optional write protection, chosen by the user (not hard-coded):
//   ~/.config/p2-editor/config.json   (or the file in $P2_CONFIG)
//   { "protected": ["19A", "19B"],   presets that are never written
//     "writable": ["10D"] }          if present, the only presets that may be written
// Without the file every preset can be edited.

export const configFile = () => process.env.P2_CONFIG ?? path.join(os.homedir(), ".config", "p2-editor", "config.json");

export interface WriteConfig {
  file: string;
  exists: boolean;
  protected: number[];
  writable: number[] | null;
}

export function loadConfig(): WriteConfig {
  let raw: { protected?: string[]; writable?: string[] } = {};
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
  return { file, exists, protected: refs(raw.protected, "protected") ?? [], writable: refs(raw.writable, "writable") };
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
