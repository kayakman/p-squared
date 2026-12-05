import fs from "node:fs";
import { L } from "./i18n.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { P2, WRITE_COMMANDS } from "./device.js";
import { MODULE_TYPES, moduleType, USER_FILE_MODEL, USER_FILE_TYPE, USER_SLOT_BASE } from "./models.js";
import { paramDefs, rawValue } from "./params.js";
import { decodeFiles, decodePreset, encodeModule, Module, Preset } from "./preset.js";

// All edits apply to the active preset's edit buffer; savePreset() stores it.

const norm = (s: string) => s.toLowerCase().replace(/[\s_.+-]/g, "");

// --- chain actions (0x2D) --------------------------------------------------
// Payload [seq, action, ...]. The pedal echoes seq in its 0x2E reply with a
// status byte (1 = done). Each action uses its own seq range, like the app.

const ACTIONS = {
  add: { code: 1, first: 0, last: 49 }, // [pos, type, model]: new module, enabled, default values
  replace: { code: 2, first: 100, last: 149 }, // [pos, type, model]: other model, enables it
  remove: { code: 3, first: 50, last: 99 }, // [pos]
  move: { code: 4, first: 150, last: 200 }, // [from, to]
} as const;

// The pedal ignores an action whose seq equals the previous one (it takes it for
// a retransmission, yet still answers OK), so the last seq is kept across runs.
const stateFile = () => process.env.P2_STATE ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".p2-state.json");

function nextSeq(kind: keyof typeof ACTIONS) {
  const a = ACTIONS[kind];
  let state: { seq?: Record<string, number> } = {};
  try {
    state = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
  } catch {}
  const last = state.seq?.[kind];
  const seq = last === undefined || last < a.first || last > a.last
    ? a.first + Math.floor(Math.random() * (a.last - a.first + 1)) // unknown history: avoid a fixed start
    : last >= a.last ? a.first : last + 1;
  state.seq = { ...state.seq, [kind]: seq };
  fs.writeFileSync(stateFile(), JSON.stringify(state));
  return seq;
}

/** Runs a chain action; `done` checks the result and triggers one retry with a fresh seq. */
async function chainAction(
  p2: P2, index: number, kind: keyof typeof ACTIONS, args: number[], done?: (p: Preset) => boolean,
) {
  const a = ACTIONS[kind];
  for (let attempt = 0; attempt < 2; attempt++) {
    const seq = nextSeq(kind);
    await p2.assertActive(index);
    const reply = await p2.request(WRITE_COMMANDS.chain, [seq, a.code, ...args], 0x2e, 3000);
    if (reply[0] !== seq || reply[1] !== 1) {
      throw new Error(L(`El pedal rechazó la acción "${kind}" (${[...reply].join(",")}).`, `The pedal rejected the "${kind}" action (${[...reply].join(",")}).`));
    }
    if (!done || done(await readActive(p2, index))) return;
  }
  throw new Error(L(`El pedal confirmó la acción "${kind}" pero no la aplicó.`, `The pedal confirmed the "${kind}" action but did not apply it.`));
}

async function writeRecord(p2: P2, index: number, position: number, type: number, values: number[]) {
  await p2.assertActive(index);
  const reply = await p2.request(WRITE_COMMANDS.setModule, encodeModule(position, type, values), 0x26);
  if (reply[0] !== 1) throw new Error(L(`El pedal rechazó el módulo de la posición ${position}.`, `The pedal rejected the module at position ${position}.`));
}

async function readActive(p2: P2, index: number) {
  return decodePreset(await p2.read("presetParams", [index]));
}

// --- module lookup -----------------------------------------------------------

/** Finds a module by position ("3") or by module/model name ("eq", "reverb", "Yellow Comp"). */
export function findModule(preset: Preset, selector: string): Module {
  if (/^\d+$/.test(selector)) {
    const m = preset.chain.find((x) => x.position === Number(selector));
    if (!m) throw new Error(L(`No hay módulo en la posición ${selector}.`, `There is no module at position ${selector}.`));
    return m;
  }
  const key = norm(selector);
  const hits = preset.chain.filter(
    (m) => norm(m.module) === key || norm(m.model) === key || moduleType(m.type)?.key === key,
  );
  if (hits.length === 1) return hits[0];
  const list = preset.chain.map((m) => `${m.position}=${m.module}/${m.model}`).join(", ");
  if (!hits.length) throw new Error(L(`No encuentro el módulo "${selector}". Módulos: ${list}`, `Cannot find module "${selector}". Modules: ${list}`));
  throw new Error(L(`"${selector}" es ambiguo (posiciones ${hits.map((h) => h.position).join(", ")}): usa el número de posición.`, `"${selector}" is ambiguous (positions ${hits.map((h) => h.position).join(", ")}): use the position number.`));
}

/** Resolves "delay", "reverb"... to a module type, and a model name or id within it. */
export function resolveModel(moduleName: string | number, model: string | number): { type: number; modelId: number } {
  const t = typeof moduleName === "number"
    ? moduleType(moduleName)
    : MODULE_TYPES.find((m) => m.key === norm(moduleName) || norm(m.name) === norm(moduleName));
  if (!t || !t.models.length) throw new Error(L(`Módulo desconocido: "${moduleName}". Usa: ${MODULE_TYPES.filter((m) => m.models.length).map((m) => m.key).join(", ")}`, `Unknown module: "${moduleName}". Use: ${MODULE_TYPES.filter((m) => m.models.length).map((m) => m.key).join(", ")}`));
  let modelId = typeof model === "number" ? model : t.models.findIndex((n) => norm(n) === norm(model));
  if (modelId < 0 && typeof model === "string" && /^\d+$/.test(model)) modelId = Number(model); // id, if no model has that name
  if (modelId === USER_FILE_MODEL) throw new Error(L("Los ficheros de usuario (GIR/GNR) aún no se pueden asignar desde p2.", "User files (GIR/GNR) cannot be assigned this way; use file:<slot>."));
  if (modelId < 0 || modelId >= t.models.length) {
    throw new Error(L(`${t.name} no tiene el modelo "${model}". Modelos: ${t.models.join(", ")}`, `${t.name} has no model "${model}". Models: ${t.models.join(", ")}`));
  }
  return { type: t.type, modelId };
}

/**
 * Like resolveModel, but also accepts user files: model "file:3" (slot) or
 * "file:SVT810" (name), or a separate userFile (slot number or name).
 */
export async function resolveTarget(p2: P2, moduleName: string | number, model?: string | number, userFile?: string | number) {
  const spec = userFile ?? (typeof model === "string" && /^file:/i.test(model) ? model.slice(5) : undefined);
  if (spec === undefined) {
    if (model === undefined) throw new Error(L("Falta el modelo.", "Missing model."));
    return { ...resolveModel(moduleName, model), userFileName: undefined as string | undefined };
  }
  const t = typeof moduleName === "number"
    ? moduleType(moduleName)
    : MODULE_TYPES.find((m) => m.key === norm(moduleName) || norm(m.name) === norm(moduleName));
  const fileType = t && USER_FILE_TYPE[t.type];
  if (!t || !fileType) throw new Error(L(`El módulo "${moduleName}" no admite ficheros de usuario (solo cab, drive, amp, entire).`, `Module "${moduleName}" does not take user files (only cab, drive, amp, entire).`));
  const files = decodeFiles(await p2.read("fileInfo", [fileType, 1, 0, 10, 0]));
  const f = /^\d+$/.test(String(spec))
    ? files.find((x) => x.slot === Number(spec))
    : files.find((x) => x.used && norm(x.name) === norm(String(spec)));
  if (!f || !f.used) {
    throw new Error(`No hay fichero "${spec}" para ${t.name}. Disponibles: ${files.filter((x) => x.used).map((x) => `${x.slot}=${x.name}`).join(", ") || "ninguno"}`);
  }
  return { type: t.type, modelId: USER_SLOT_BASE + f.slot - 1, userFileName: f.name };
}

// --- single edits --------------------------------------------------------------

async function activeModule(p2: P2, index: number, selector: string) {
  await p2.armWrites(index);
  return findModule(await readActive(p2, index), selector);
}

function parseShown(shown: string | number): number | "OFF" {
  if (typeof shown === "number") return shown;
  if (/^off$/i.test(shown)) return "OFF";
  const n = Number(shown.replace(",", "."));
  if (Number.isNaN(n)) throw new Error(L(`"${shown}" no es un número.`, `"${shown}" is not a number.`));
  return n;
}

function paramIndex(m: { type: number; modelId: number; model: string }, param: string) {
  const defs = paramDefs(m.type, m.modelId);
  const i = defs.findIndex((d) => norm(d.name) === norm(param));
  if (i < 0) throw new Error(L(`${m.model} no tiene "${param}". Parámetros: ${defs.map((d) => d.name).join(", ") || "ninguno conocido"}`, `${m.model} has no "${param}". Parameters: ${defs.map((d) => d.name).join(", ") || "none known"}`));
  return { i, def: defs[i] };
}

/** Changes one parameter in the edit buffer of the active preset. */
export async function setParam(p2: P2, index: number, selector: string, param: string, shown: string) {
  const m = await activeModule(p2, index, selector);
  const { i, def } = paramIndex(m, param);
  const values = [m.enabled ? 1 : 0, m.modelId, ...m.raw];
  values[2 + i] = rawValue(def.scale, parseShown(shown));
  await writeRecord(p2, index, m.position, m.type, values);
  const after = findModule(await readActive(p2, index), String(m.position));
  return { module: after, param: after.params[i], before: m.params[i] };
}

/** Turns a module on or off. */
export async function setEnabled(p2: P2, index: number, selector: string, on: boolean) {
  const m = await activeModule(p2, index, selector);
  await writeRecord(p2, index, m.position, m.type, [on ? 1 : 0, m.modelId, ...m.raw]);
  return findModule(await readActive(p2, index), String(m.position));
}

/** Changes the model of a module (same module type). The pedal turns it on. */
export async function setModel(p2: P2, index: number, selector: string, model: string) {
  const m = await activeModule(p2, index, selector);
  const want = await resolveTarget(p2, m.type, model);
  await chainAction(p2, index, "replace", [m.position, m.type, want.modelId], (p) => {
    const now = p.chain.find((x) => x.position === m.position);
    return !!now && sameModel(now, want);
  });
  return findModule(await readActive(p2, index), String(m.position));
}

/** Appends a module at the end of the chain (enabled, default values). */
export async function addModule(p2: P2, index: number, moduleName: string, model: string) {
  await p2.armWrites(index);
  const { type, modelId } = await resolveTarget(p2, moduleName, model);
  const preset = await readActive(p2, index);
  if (preset.chain.length >= 20) throw new Error(L("La cadena ya tiene 20 módulos.", "The chain already has 20 modules."));
  const position = preset.chain.length + 1;
  await chainAction(p2, index, "add", [position, type, modelId], (p) => p.chain.length === position);
  return findModule(await readActive(p2, index), String(position));
}

export async function removeModule(p2: P2, index: number, selector: string) {
  const m = await activeModule(p2, index, selector);
  const before = (await readActive(p2, index)).chain.length;
  await chainAction(p2, index, "remove", [m.position], (p) => p.chain.length === before - 1);
  return { removed: m, preset: await readActive(p2, index) };
}

export async function moveModule(p2: P2, index: number, selector: string, to: number) {
  const m = await activeModule(p2, index, selector);
  const preset = await readActive(p2, index);
  if (!Number.isInteger(to) || to < 1 || to > preset.chain.length) throw new Error(L(`Posición destino ${to} fuera de la cadena (1-${preset.chain.length}).`, `Target position ${to} outside the chain (1-${preset.chain.length}).`));
  const sig = (x: Module) => `${x.type}/${x.modelId}/${x.raw.join(",")}`;
  if (to !== m.position) {
    await chainAction(p2, index, "move", [m.position, to], (p) => {
      const at = p.chain.find((x) => x.position === to);
      return !!at && sig(at) === sig(m);
    });
  }
  return readActive(p2, index);
}

/** Stores the active preset (edit buffer) at its own index, optionally renamed. */
export async function savePreset(p2: P2, index: number, name?: string) {
  await p2.armWrites(index);
  let bytes: Buffer;
  if (name !== undefined) bytes = nameBytes(name);
  else bytes = (await p2.read("presetNames", [index, index])).subarray(2, 22);
  await p2.assertActive(index);
  const reply = await p2.request(WRITE_COMMANDS.save, [index, ...bytes], 0x30, 3000);
  if (reply[0] !== 1) throw new Error(L("El pedal no confirmó el guardado.", "The pedal did not confirm the save."));
  return readActive(p2, index);
}

function nameBytes(name: string) {
  if (!/^[\x20-\x7e]{1,20}$/.test(name)) throw new Error(L("El nombre debe tener de 1 a 20 caracteres ASCII.", "The name must have 1 to 20 ASCII characters."));
  const b = Buffer.alloc(20);
  b.write(name, "latin1");
  return b;
}

// --- whole preset ----------------------------------------------------------------

/**
 * A preset as accepted by apply: the `p2 get --json` output works as is.
 * Per module: `module` (or `type`), `model` (or `modelId`), `enabled` (default
 * true), and either `raw` (every slot, exact) or `params` (by name, as shown on
 * the pedal; unspecified ones keep the pedal's default for that model).
 */
export interface TargetModule {
  module?: string;
  type?: number;
  model?: string;
  modelId?: number;
  userFile?: string | number; // GIR/GNR by name or slot (cab, drive, amp, entire)
  enabled?: boolean;
  raw?: number[];
  params?: { name: string; value: number | string }[] | Record<string, number | string>;
}

export interface TargetPreset {
  name?: string;
  chain: TargetModule[];
}

export async function normalizeTarget(p2: P2, t: TargetPreset) {
  if (!Array.isArray(t.chain)) throw new Error(L('El JSON necesita un "chain" con la lista de módulos.', 'The JSON needs a "chain" with the list of modules.'));
  if (t.chain.length > 20) throw new Error(L("Una cadena admite como máximo 20 módulos.", "A chain takes at most 20 modules."));
  if (t.name !== undefined) nameBytes(t.name);
  const out = [];
  for (const [i, m] of t.chain.entries()) {
    const where = L(`módulo ${i + 1}`, `module ${i + 1}`);
    const mod = m.type ?? m.module;
    let model: string | number | undefined = m.modelId ?? m.model;
    // "p2 get --json" output: an embedded file (200) is re-chosen by name, a slot (100-109) by number.
    let userFile = m.userFile;
    if (typeof model === "number" && model >= USER_SLOT_BASE && model < USER_SLOT_BASE + 10) {
      userFile ??= model - USER_SLOT_BASE + 1;
      model = undefined;
    }
    if (mod === undefined || (model === undefined && userFile === undefined)) throw new Error(L(`${where}: falta "module" o "model".`, `${where}: missing "module" or "model".`));
    if (model === USER_FILE_MODEL || model === "User file") model = undefined;
    const { type, modelId, userFileName } = await resolveTarget(p2, mod, model, userFile);
    const params = Array.isArray(m.params)
      ? m.params.map((p) => {
          if (typeof p !== "object" || typeof p.name !== "string") throw new Error(L(`${where}: "params" debe ser {"Nombre": valor} o [{"name", "value"}].`, `${where}: "params" must be {"Name": value} or [{"name", "value"}].`));
          return [p.name, p.value] as const;
        })
      : Object.entries(m.params ?? {});
    // Validate names and ranges now, before touching the pedal.
    const fake = { type, modelId, model: moduleType(type)!.models[modelId] };
    const setters = params.map(([name, value]) => {
      const { i, def } = paramIndex(fake, name);
      return { i, raw: rawValue(def.scale, parseShown(value as string | number)) };
    });
    out.push({ type, modelId, userFileName, enabled: m.enabled ?? true, raw: m.raw, setters });
  }
  return out;
}

/** True when the module in the pedal already is the wanted model (or the wanted user file, embedded). */
function sameModel(have: Module, w: { type: number; modelId: number; userFileName?: string }) {
  if (have.type !== w.type) return false;
  if (have.modelId === w.modelId) return true;
  return !!w.userFileName && have.modelId === USER_FILE_MODEL && have.userFile === w.userFileName;
}

/**
 * Makes the active preset match `target`. If the chain layout (types and models
 * per position) already matches, only values are written; otherwise the chain is
 * emptied and rebuilt in order. Optionally saves (with target.name if given).
 */
export async function applyPreset(p2: P2, index: number, target: TargetPreset, opts: { save: boolean }) {
  await p2.armWrites(index);
  const want = await normalizeTarget(p2, target);
  let current = await readActive(p2, index);
  const sameLayout =
    current.chain.length === want.length &&
    want.every((w, i) => sameModel(current.chain[i], w));
  const log: string[] = [];
  if (!sameLayout) {
    for (let pos = current.chain.length; pos >= 1; pos--) {
      await chainAction(p2, index, "remove", [pos], (p) => p.chain.length === pos - 1);
    }
    for (let i = 0; i < want.length; i++) {
      await chainAction(p2, index, "add", [i + 1, want[i].type, want[i].modelId], (p) => p.chain.length === i + 1);
    }
    log.push(`cadena reconstruida (${current.chain.length} → ${want.length} módulos)`);
    current = await readActive(p2, index);
  }
  for (let i = 0; i < want.length; i++) {
    const w = want[i], have = current.chain[i];
    if (!have || !sameModel(have, w)) {
      throw new Error(L(`Tras reconstruir, la posición ${i + 1} no coincide; deteniendo.`, `After rebuilding, position ${i + 1} does not match; stopping.`));
    }
    let slots = w.raw ? [...w.raw] : [...have.raw];
    if (slots.length !== have.raw.length) throw new Error(L(`Módulo ${i + 1}: "raw" debe tener ${have.raw.length} valores.`, `Module ${i + 1}: "raw" must have ${have.raw.length} values.`));
    for (const s of w.setters) slots[s.i] = s.raw;
    const values = [w.enabled ? 1 : 0, have.modelId, ...slots]; // keep 200 if the file is already embedded
    const now = [have.enabled ? 1 : 0, have.modelId, ...have.raw];
    if (values.some((v, k) => v !== now[k])) {
      await writeRecord(p2, index, i + 1, w.type, values);
      log.push(`posición ${i + 1} (${w.userFileName ?? moduleType(w.type)!.models[w.modelId]}) actualizada`);
    }
  }
  let saved = false;
  const currentName = (await p2.read("presetNames", [index, index])).subarray(2, 22);
  const renamed = target.name !== undefined && !nameBytes(target.name).equals(currentName);
  if (opts.save && (log.length || renamed)) {
    await savePreset(p2, index, target.name);
    saved = true;
  }
  return { preset: await readActive(p2, index), log, saved };
}

/** Brings the active preset back to a 0x22 reply captured in a backup, and saves it. */
export async function restorePreset(p2: P2, index: number, target: Buffer) {
  if (target[0] !== index) throw new Error(L(`La copia es del preset #${target[0]}, no del #${index}.`, `The backup is of preset #${target[0]}, not #${index}.`));
  const t = decodePreset(target);
  const raw = target.subarray(1, 21);
  const end = raw.indexOf(0);
  const r = await applyPreset(p2, index, {
    name: raw.subarray(0, end < 0 ? 20 : end).toString("latin1"),
    chain: t.chain.map((m) =>
      m.modelId === USER_FILE_MODEL || m.userSlot
        ? { type: m.type, userFile: m.userFile ?? m.userSlot, enabled: m.enabled, raw: m.raw }
        : { type: m.type, modelId: m.modelId, enabled: m.enabled, raw: m.raw }),
  }, { save: true });
  const after = await p2.read("presetParams", [index]);
  return { ...r, identical: after.equals(target) };
}

/**
 * Copies preset `from` onto `to` the way the pedal does it: make `from` active and
 * store it at `to` (embedded user files included). The pedal ends on `to`.
 */
export async function copyPreset(p2: P2, from: number, to: number, name?: string) {
  if (from === to) throw new Error(L("Origen y destino son el mismo preset.", "Source and destination are the same preset."));
  p2.armSaveAs(to); // checks the configuration before anything is sent
  await p2.selectPreset(from);
  const source = await readActive(p2, from);
  const bytes = name !== undefined ? nameBytes(name) : (await p2.read("presetNames", [from, from])).subarray(2, 22);
  const active = (await p2.read("globals"))[0];
  if (active !== from) throw new Error(L("El preset de origen no quedó activo; no copio.", "The source preset did not become active; not copying."));
  p2.armSaveAs(to);
  const reply = await p2.request(WRITE_COMMANDS.save, [to, ...bytes], 0x30, 3000);
  if (reply[0] !== 1) throw new Error(L("El pedal no confirmó el guardado.", "The pedal did not confirm the save."));
  const result = decodePreset(await p2.read("presetParams", [to]));
  const sig = (p: Preset) => JSON.stringify(p.chain.map((m) => [m.position, m.type, m.enabled, m.modelId, m.raw, m.userFile ?? null]));
  return { source, result, identical: sig(source) === sig(result), active: (await p2.read("globals"))[0] };
}
