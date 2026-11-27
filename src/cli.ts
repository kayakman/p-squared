import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canWrite, loadConfig } from "./config.js";
import { decodeGlobals, findGlobal, GLOBAL_DEFS, rawGlobal, setGlobal, shownValue } from "./globals.js";
import { DeviceBusyError, P2 } from "./device.js";
import { USER_FILE_TYPE } from "./models.js";
import {
  addModule, applyPreset, copyPreset, moveModule, removeModule, restorePreset, savePreset, setEnabled, setModel, setParam,
} from "./write.js";
import {
  decodeDeviceInfo, decodeFiles, decodeNames, decodePreset, FILE_TYPES,
  indexToSlot, parsePresetRef, Preset, PRESET_COUNT,
} from "./preset.js";

const HELP = `p2 — editor del Mooer Prime P2 por USB

Uso:
  p2 info                      Aparato, firmware y capacidad
  p2 list [--json]             Nombres de los 80 presets (bancos 0-19, A-D)
  p2 get <preset> [--json]     Cadena de efectos de un preset (p. ej. 19A, o #77)
  p2 globals [--json]          Ajustes globales (cabsim, Global EQ, input gain, EFX) y preset activo
  p2 global <ajuste> <valor>   Cambia un ajuste global: p2 global geq 100 -1.5 · p2 global gain 0.5
                               p2 global cabsim off · p2 global reverb mix 30 (lista: p2 globals)
  p2 files [--json]            Ficheros de usuario en el pedal (GIR, GNR)
  p2 backup [carpeta]          Copia de los 80 presets a JSON (por defecto backups/<fecha>)
  p2 select <preset>           Cambia el preset activo del pedal (descarta cambios sin guardar)
  p2 config                    Muestra qué presets están protegidos contra escritura

Edición (actúa sobre el preset activo del pedal: selecciónalo o usa --select):
  p2 set <preset> <módulo> <parámetro> <valor> [--save]
                               p. ej. p2 set 10D reverb decay 60 · p2 set 10D 3 "Pre Delay" 40
  p2 on|off <preset> <módulo> [--save]
  p2 model <preset> <módulo> <modelo> [--save]      p. ej. p2 model 10D 4 hall
  p2 add <preset> <tipo> <modelo> [--save]          añade al final: p2 add 10D delay tape
  p2 rm <preset> <módulo> [--save]
  p2 move <preset> <módulo> <posición> [--save]
  p2 apply <preset> <fichero.json> [--save]         deja el preset igual que el JSON
  p2 save <preset> [--name "Nombre"]   Guarda el búfer de edición en el pedal
  p2 copy <origen> <destino> [--name "Nombre"]   Copia un preset entero (IR incluidos)
  p2 restore <preset> <copia.json>     Devuelve el preset al estado de una copia y lo guarda

  <módulo> es la posición en la cadena (1-20) o el nombre (eq, reverb, "Yellow Comp").
  <tipo>: drive, amp, cab, dyna, filter, mod, delay, reverb, eq, entire.
  <modelo> es el nombre ("PLX 100", hall) o un fichero de usuario: file:3 (hueco) o file:SVT810.
  El JSON de apply puede ser la salida de "p2 get --json" o algo más corto:
    {"name": "Mi preset", "chain": [{"module": "amp", "model": "PLX 100",
      "params": {"Gain": 60, "Master": 50}}, {"module": "cab", "userFile": "SVT810"},
      {"module": "reverb", "model": "Hall", "enabled": false}]}
  Lo que no se indica queda con el valor por defecto del pedal para ese modelo.
  Sin --save los cambios se oyen pero se pierden al cambiar de preset.
  Antes de escribir se guarda una instantánea del preset en backups/auto/.
  Protección opcional de presets: p2 config (fichero ~/.config/p2-editor/config.json).

Opciones:
  --json     Salida JSON estable (para scripts)
  --hex      Con get: añade la respuesta cruda del pedal
  --save     Con las órdenes de edición: guarda el preset después del cambio
  --select   Con las órdenes de edición: si el preset no es el activo, lo selecciona antes
  --debug    Muestra las tramas USB por stderr
`;

const VALUE_OPTIONS = new Set(["--name"]);

async function main(argv: string[]) {
  const flags = new Set<string>();
  const options: Record<string, string> = {};
  const args: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) args.push(a);
    else if (a.includes("=")) options[a.slice(0, a.indexOf("="))] = a.slice(a.indexOf("=") + 1);
    else if (VALUE_OPTIONS.has(a)) options[a] = argv[++i] ?? "";
    else flags.add(a);
  }
  const json = flags.has("--json");
  const [cmd, ...rest] = args;
  if (!cmd || cmd === "help" || flags.has("--help")) return void process.stdout.write(HELP);

  if (cmd === "config") {
    const cfg = loadConfig();
    const slots = (l: number[]) => l.map(indexToSlot).join(", ");
    return print(json, { file: cfg.file, exists: cfg.exists, protected: cfg.protected.map(indexToSlot), writable: cfg.writable?.map(indexToSlot) ?? null }, () =>
      !cfg.exists
        ? `Sin fichero de configuración (${cfg.file}): se puede escribir en cualquier preset.`
        : `${cfg.file}\nProtegidos: ${slots(cfg.protected) || "ninguno"}\n` +
          `Escribibles: ${cfg.writable ? slots(cfg.writable) : "todos los no protegidos"}`);
  }
  const p2 = P2.open();
  p2.debug = flags.has("--debug");
  autoSelect = flags.has("--select");
  try {
    switch (cmd) {
      case "info": {
        const info = decodeDeviceInfo(await p2.read("deviceInfo"));
        print(json, info, () =>
          `${info.device} · firmware ${info.version} (${info.firmwareType}, ${info.mode})\n` +
          `${info.presets} presets · ${info.girSlots} huecos GIR · ${info.gnrSlots} huecos GNR`);
        break;
      }
      case "list": {
        const names = [];
        for (let first = 1; first <= PRESET_COUNT; first += 20) {
          names.push(...decodeNames(await p2.read("presetNames", [first, first + 19])));
        }
        const rows = names.map((n) => ({ slot: indexToSlot(n.index), index: n.index, name: n.name }));
        print(json, rows, () => {
          const lines = [];
          for (let bank = 0; bank < 20; bank++) {
            const cells = rows.slice(bank * 4, bank * 4 + 4).map((r) => `${r.slot.padStart(3)} ${r.name.padEnd(20)}`);
            lines.push(cells.join("  "));
          }
          return lines.join("\n");
        });
        break;
      }
      case "get": {
        if (!rest[0]) throw new Error("Falta el preset: p2 get 19A");
        const buf = await p2.read("presetParams", [parsePresetRef(rest[0])]);
        const preset = await nameUserSlots(p2, decodePreset(buf));
        const out = flags.has("--hex") ? { ...preset, hex: buf.toString("hex") } : preset;
        print(json, out, () => formatPreset(preset));
        break;
      }
      case "globals": {
        const g = decodeGlobals(await p2.read("globals"));
        print(json, g, () => {
          const fmt = (v: { value: string | number | boolean; unit?: string }) =>
            typeof v.value === "boolean" ? (v.value ? "on" : "off") : `${v.value}${v.unit ? " " + v.unit : ""}`;
          const lines = [`Preset activo: ${g.currentPreset ?? "?"}`, `Nombre Bluetooth: ${g.bluetoothName}`];
          for (const d of GLOBAL_DEFS) lines.push(`${d.label.padEnd(22)} ${fmt(g.settings[d.key])}   (${d.key})`);
          return lines.join("\n");
        });
        break;
      }
      case "global": {
        const value = rest[rest.length - 1];
        const key = rest.slice(0, -1).join(" ");
        if (!key || value === undefined) throw new Error('Uso: p2 global <ajuste> <valor>, p. ej. p2 global geq 100 -1.5 · p2 global cabsim off');
        const d = findGlobal(key);
        const raw = rawGlobal(d, value);
        const r = await p2.writeGlobals((b) => setGlobal(b, d, raw));
        const before = d.u16 ? r.before.readUInt16LE(d.offset) : r.before[d.offset];
        const fmt = (x: number) => { const v = shownValue(d, x); return typeof v === "boolean" ? (v ? "on" : "off") : String(v); };
        print(json, { setting: d.key, label: d.label, before: shownValue(d, before), value: shownValue(d, raw), changed: r.changed }, () =>
          r.changed ? `${d.label}: ${fmt(before)} → ${fmt(raw)}` : `${d.label} ya era ${fmt(raw)}`);
        break;
      }
      case "files": {
        const all: Record<string, ReturnType<typeof decodeFiles>> = {};
        for (const [kind, type] of Object.entries(FILE_TYPES)) {
          all[kind] = decodeFiles(await p2.read("fileInfo", [type, 1, 0, 10, 0]));
        }
        print(json, all, () =>
          Object.entries(all).map(([k, files]) =>
            `${k}:\n` + files.map((f) => `  ${String(f.slot).padStart(2)}  ${f.used ? f.name : "—"}`).join("\n"),
          ).join("\n"));
        break;
      }
      case "select": {
        if (!rest[0]) throw new Error("Uso: p2 select <preset>");
        const index = parsePresetRef(rest[0]);
        const r = await p2.selectPreset(index);
        const names = decodeNames(await p2.read("presetNames", [index, index]));
        print(json, { slot: indexToSlot(index), name: names[0]?.name, changed: r.changed }, () =>
          r.changed ? `Preset activo: ${indexToSlot(index)} ${names[0]?.name ?? ""}` : `${indexToSlot(index)} ya era el preset activo`);
        break;
      }
      case "backup": {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const dir = rest[0] ?? path.join(BACKUP_ROOT, stamp);
        fs.mkdirSync(dir, { recursive: true });
        const device = decodeDeviceInfo(await p2.read("deviceInfo"));
        const globals = await p2.read("globals");
        const presets = [];
        for (let i = 1; i <= PRESET_COUNT; i++) {
          const buf = await p2.read("presetParams", [i]);
          presets.push({ ...decodePreset(buf), hex: buf.toString("hex") });
        }
        const file = path.join(dir, "p2-backup.json");
        fs.writeFileSync(file, JSON.stringify({
          createdAt: new Date().toISOString(), device, globalsHex: globals.toString("hex"), presets,
        }, null, 2));
        const unnamed = presets.filter((p) => p.chain.some((m) => m.modelId === 200 && !m.userFile)).map((p) => p.slot);
        print(json, { file, presets: presets.length, missingFileNames: unnamed }, () =>
          `${presets.length} presets guardados en ${file}` +
          (unnamed.length ? `\nAviso: el pedal no dio el nombre del fichero incrustado en ${unnamed.join(", ")} ` +
            "(solo lo da para el banco activo). Para poder restaurarlos, haz otra copia con ese banco activo." : ""));
        break;
      }
      case "set":
      case "on":
      case "off": {
        const [ref, selector, param, value] = rest;
        if (!ref || !selector || (cmd === "set" && (!param || value === undefined))) {
          throw new Error(cmd === "set" ? "Uso: p2 set <preset> <módulo> <parámetro> <valor>" : `Uso: p2 ${cmd} <preset> <módulo>`);
        }
        const index = parsePresetRef(ref);
        const snap = await snapshot(p2, index);
        let text: string, data: unknown;
        if (cmd === "set") {
          const r = await setParam(p2, index, selector, param, value);
          const fmt = (x?: { value: number | "OFF"; unit?: string }) => (x ? `${x.value}${x.unit && x.value !== "OFF" ? " " + x.unit : ""}` : "?");
          text = `${indexToSlot(index)} ${r.module.position}. ${r.module.model} · ${r.param.name}: ${fmt(r.before)} → ${fmt(r.param)}`;
          data = { slot: indexToSlot(index), position: r.module.position, model: r.module.model, param: r.param, before: r.before };
        } else {
          const m = await setEnabled(p2, index, selector, cmd === "on");
          text = `${indexToSlot(index)} ${m.position}. ${m.model} ${m.enabled ? "encendido" : "apagado"}`;
          data = { slot: indexToSlot(index), position: m.position, model: m.model, enabled: m.enabled };
        }
        if (flags.has("--save")) await savePreset(p2, index);
        print(json, { ...(data as object), saved: flags.has("--save"), snapshot: snap }, () =>
          text + (flags.has("--save") ? " (guardado)" : " (sin guardar: p2 save " + indexToSlot(index) + ")"));
        break;
      }
      case "model":
      case "add":
      case "rm":
      case "move":
      case "apply": {
        const [ref, a1, a2] = rest;
        const usage: Record<string, string> = {
          model: "p2 model <preset> <módulo> <modelo>", add: "p2 add <preset> <tipo> <modelo>",
          rm: "p2 rm <preset> <módulo>", move: "p2 move <preset> <módulo> <posición>", apply: "p2 apply <preset> <fichero.json>",
        };
        if (!ref || !a1 || (cmd !== "rm" && cmd !== "apply" && a2 === undefined)) throw new Error(`Uso: ${usage[cmd]}`);
        const index = parsePresetRef(ref);
        const target = cmd === "apply" ? JSON.parse(fs.readFileSync(a1, "utf8")) : null;
        const snap = await snapshot(p2, index);
        let text = "", data: Record<string, unknown> = {};
        if (cmd === "model") {
          const m = await setModel(p2, index, a1, a2);
          text = `${indexToSlot(index)} ${m.position}. ${m.module} → ${m.model} (encendido)`;
          data = { module: m };
        } else if (cmd === "add") {
          const m = await addModule(p2, index, a1, a2);
          text = `${indexToSlot(index)} ${m.position}. ${m.module} ${m.model} añadido (encendido, valores por defecto)`;
          data = { module: m };
        } else if (cmd === "rm") {
          const r = await removeModule(p2, index, a1);
          text = `${indexToSlot(index)} ${r.removed.position}. ${r.removed.model} quitado`;
          data = { removed: r.removed };
        } else if (cmd === "move") {
          await moveModule(p2, index, a1, Number(a2));
          text = `${indexToSlot(index)} módulo ${a1} movido a la posición ${a2}`;
        } else {
          const r = await applyPreset(p2, index, target, { save: false });
          text = `${indexToSlot(index)}: ${r.log.length ? r.log.join("; ") : "ya coincidía"}`;
          data = { log: r.log };
        }
        if (flags.has("--save")) await savePreset(p2, index, cmd === "apply" ? target.name : undefined);
        const preset = await nameUserSlots(p2, decodePreset(await p2.read("presetParams", [index])));
        print(json, { slot: indexToSlot(index), ...data, preset, saved: flags.has("--save"), snapshot: snap }, () =>
          text + (flags.has("--save") ? " (guardado)" : ` (sin guardar: p2 save ${indexToSlot(index)})`) + "\n" + formatPreset(preset));
        break;
      }
      case "copy": {
        const [fromRef, toRef] = rest;
        if (!fromRef || !toRef) throw new Error("Uso: p2 copy <origen> <destino>");
        const from = parsePresetRef(fromRef), to = parsePresetRef(toRef);
        const snapTo = await snapshotAny(p2, to);
        const r = await copyPreset(p2, from, to, options["--name"]);
        print(json, { from: indexToSlot(from), to: indexToSlot(to), identical: r.identical, active: indexToSlot(r.active), snapshot: snapTo, preset: r.result }, () =>
          `${indexToSlot(from)} copiado en ${indexToSlot(to)}` + (r.identical ? " (cadena idéntica)" : " · ¡la copia NO coincide!") +
          `\nPreset activo: ${indexToSlot(r.active)}\n` + formatPreset(r.result));
        break;
      }
      case "save": {
        if (!rest[0]) throw new Error("Uso: p2 save <preset> [--name \"Nombre\"]");
        const index = parsePresetRef(rest[0]);
        const snap = await snapshot(p2, index);
        const preset = await savePreset(p2, index, options["--name"]);
        print(json, { slot: preset.slot, name: preset.name, saved: true, snapshot: snap }, () => `${preset.slot} guardado como "${preset.name}"`);
        break;
      }
      case "restore": {
        const [ref, file] = rest;
        if (!ref || !file) throw new Error("Uso: p2 restore <preset> <copia.json>");
        const index = parsePresetRef(ref);
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        const entry = (data.presets ?? []).find((x: { index: number }) => x.index === index);
        if (!entry?.hex) throw new Error(`La copia no contiene el preset ${indexToSlot(index)}.`);
        const snap = await snapshot(p2, index);
        const r = await restorePreset(p2, index, Buffer.from(entry.hex, "hex"));
        print(json, { slot: indexToSlot(index), log: r.log, saved: r.saved, identical: r.identical, snapshot: snap }, () =>
          `${indexToSlot(index)}: ${r.log.length ? r.log.join("; ") : "ya coincidía"}${r.saved ? ", guardado" : ""}` +
          (r.identical ? " · idéntico a la copia" : " · ¡NO coincide con la copia!"));
        break;
      }
      default:
        throw new Error(`Orden desconocida: ${cmd}. Prueba p2 help.`);
    }
  } finally {
    p2.close();
  }
}

const BACKUP_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "backups");

let autoSelect = false;

/** Snapshot of a preset that need not be active (checks only the write configuration). */
async function snapshotAny(p2: P2, index: number) {
  loadConfig(); // surface config errors early
  if (!canWrite(index)) p2.armSaveAs(index); // throws the configuration error
  const buf = await p2.read("presetParams", [index]);
  const dir = path.join(BACKUP_ROOT, "auto");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
  const file = path.join(dir, `${stamp}-${indexToSlot(index)}.json`);
  fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), presets: [{ ...decodePreset(buf), hex: buf.toString("hex") }] }, null, 2));
  return file;
}

/** Saves the target preset as it is now, so any write can be undone with p2 restore. */
async function snapshot(p2: P2, index: number) {
  // With --select, make the target active first, but only if writing it is allowed at all.
  if (autoSelect && canWrite(index)) await p2.selectPreset(index);
  await p2.armWrites(index); // refuse protected/unauthorized/inactive presets before touching anything
  const buf = await p2.read("presetParams", [index]);
  const dir = path.join(BACKUP_ROOT, "auto");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
  const file = path.join(dir, `${stamp}-${indexToSlot(index)}.json`);
  fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), presets: [{ ...decodePreset(buf), hex: buf.toString("hex") }] }, null, 2));
  return file;
}

/** Adds the file name to modules that point at a user file slot (models 100-109). */
async function nameUserSlots(p2: P2, preset: Preset) {
  const cache = new Map<number, ReturnType<typeof decodeFiles>>();
  for (const m of preset.chain) {
    const fileType = USER_FILE_TYPE[m.type];
    if (!m.userSlot || !fileType) continue;
    if (!cache.has(fileType)) cache.set(fileType, decodeFiles(await p2.read("fileInfo", [fileType, 1, 0, 10, 0])));
    const f = cache.get(fileType)!.find((x) => x.slot === m.userSlot);
    if (f?.used) m.userFile = f.name;
  }
  return preset;
}

function print(json: boolean, data: unknown, text: () => string) {
  process.stdout.write((json ? JSON.stringify(data, null, 2) : text()) + "\n");
}

function formatPreset(p: Preset) {
  const lines = [`${p.slot}  ${p.name}  (#${p.index})`];
  for (const m of p.chain) {
    const model = m.userFile ? `${m.model}: ${m.userFile}` : m.model;
    const params = m.params.length
      ? m.params.map((x) => `${x.name} ${x.value}${x.unit && x.value !== "OFF" ? " " + x.unit : ""}`).join(" · ")
      : m.raw.join(" ");
    lines.push(`  ${String(m.position).padStart(2)}. ${m.enabled ? "●" : "○"} ${m.module.padEnd(10)} ${model.padEnd(22)} ${params}`);
  }
  return lines.join("\n");
}

main(process.argv.slice(2)).catch((e) => {
  process.stderr.write(`p2: ${e instanceof DeviceBusyError ? e.message : (e as Error).message}\n`);
  process.exit(1);
});
