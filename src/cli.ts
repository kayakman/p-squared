import fs from "node:fs";
import { L } from "./i18n.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canWrite, loadConfig, setLocked } from "./config.js";
import { cleanName, deleteFile, deviceBackup, downloadFile, FILE_KINDS, fileKind, listFiles, uploadFile, wavToIr } from "./files.js";
import { decodeGlobals, DRUM_PATTERNS, findGlobal, GLOBAL_DEFS, INPUT_GAIN_STEPS, MIXER_CHANNELS, rawGlobal, setGlobal, shownValue } from "./globals.js";
import { AiVariant, generatePresets, saveVariants } from "./ai.js";
import { closeTunerListener, decodeTuner, drum, drumPatterns, groupSettings, looper, LOOPER_ACTIONS, looperSongs, saveLoop, tunerOff, tunerOn, tunerRead } from "./live.js";
import { DeviceBusyError, P2 } from "./device.js";
import { AndroidBridge, loadPairing, pair } from "./android.js";
import { MODULE_TYPES, USER_FILE_TYPE } from "./models.js";
import { PARAMS, paramDefs } from "./params.js";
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
  p2 dump [--json]             Cadena de los 80 presets
  p2 globals [--json]          Ajustes globales (cabsim, Global EQ, input gain, EFX) y preset activo
  p2 global <ajuste> <valor>   Cambia un ajuste global: p2 global geq 100 -1.5 · p2 global gain 0.5
                               p2 global cabsim off · p2 global reverb mix 30 (lista: p2 globals)
  p2 mixer [<canal> <valor>]   Mezclador: p2 mixer usb -3 · p2 mixer vocal mute · p2 mixer bluetooth pan L20
                               canales: vocal, bluetooth, usb, instrument, master (master mute|link|unlink|
                               mono|stereo|left <dB>|right <dB>|<dB>); niveles de -30 a +6 dB
  p2 drum [play|stop|pattern <n|nombre>|bpm <40-260>|level <0-100>|patterns]   Caja de ritmos
  p2 looper [rec|play|stop|undo|clear|level <0-100>|sync on|off|song <1-10>|save <canción> <nombre>]
                               Looper (save guarda lo grabado en una canción vacía)
  p2 tuner [live [segundos]|ref <430-445>|mute on|off|on|off|read]
                               Afinador: live muestra la nota en directo (Ctrl-C para salir); ref es el La
                               de referencia en Hz; mute silencia la salida mientras se afina
  p2 ai "<petición>" [--from <preset>] [--variants <1-5>] [--instrument bajo|guitarra] [--model opus|sonnet]
                               Crea presets con IA (Claude, vía Claude Code) y los guarda en presets-ai/
                               sin tocar el pedal; para oírlos: p2 apply 10D <fichero> --select
  p2 files [--json]            Ficheros de usuario en el pedal (GIR, GNR)
  p2 file get <tipo> <hueco> [destino]          Baja un IR/GNR (tipo: gir, drive, preamp, entire)
  p2 file put <tipo> <hueco> <fichero> [--name N]   Sube un .wav/.gir (IR) o .gnr al hueco
  p2 file rename <tipo> <hueco> <nombre>        Cambia el nombre (lo baja, borra y vuelve a subir)
  p2 file rm <tipo> <hueco>                     Borra el fichero (antes guarda una copia)
  p2 device-backup [destino]   Copia completa del propio pedal (como el Backup de Prime Studio)
  p2 backup [carpeta] [--files]   Copia de los 80 presets a JSON (con --files, también los IR/GNR)
  p2 select <preset>           Cambia el preset activo del pedal (descarta cambios sin guardar)
  p2 config                    Muestra qué presets están protegidos contra escritura
  p2 lock|unlock <presets…>    Bloquea o desbloquea presets para escritura (p. ej. p2 lock 19A 19B)
  p2 android pair [código]     Android (Termux): empareja p2 con la app P2 Bridge (sin código, lo lee del portapapeles)
  p2 android status            Android: comprueba que la app P2 Bridge responde
  p2 catalog                   Módulos, modelos y escalas de parámetros en JSON
  p2 serve                     Modo servidor JSON por líneas (lo usa la interfaz gráfica)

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
  --ble / --usb   Fuerza Bluetooth o USB (por defecto: USB si está enchufado; si no, Bluetooth).
                  También con la variable P2_TRANSPORT=usb|ble|auto.
  --debug    Muestra las tramas USB por stderr
`;

const VALUE_OPTIONS = new Set(["--name", "--from", "--variants", "--instrument", "--model"]);

let out = (s: string) => void process.stdout.write(s);

async function main(argv: string[], shared?: () => Promise<P2>) {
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

  if (cmd === "catalog") return print(true, catalog(), () => "");
  if (cmd === "lock" || cmd === "unlock") {
    if (!rest.length) throw new Error(L(`Uso: p2 ${cmd} <preset> [más presets…]`, `Usage: p2 ${cmd} <preset> [more presets…]`));
    const indices = rest.map(parsePresetRef);
    const cfg = setLocked(indices, cmd === "lock");
    const slots = indices.map(indexToSlot).join(", ");
    return print(json, { [cmd === "lock" ? "locked" : "unlocked"]: indices.map(indexToSlot), protected: cfg.protected.map(indexToSlot), writable: cfg.writable?.map(indexToSlot) ?? null }, () =>
      (cmd === "lock" ? L(`Bloqueado: ${slots}`, `Locked: ${slots}`) : L(`Desbloqueado: ${slots}`, `Unlocked: ${slots}`)) + ` (${cfg.file})`);
  }
  if (cmd === "android") {
    if (rest[0] === "pair") {
      const r = await pair(rest[1]);
      return print(json, r, () => L(`Emparejado con P2 Bridge (${r.bridge}). Guardado en ${r.file}`, `Paired with P2 Bridge (${r.bridge}). Saved in ${r.file}`));
    }
    if (rest[0] === "status") {
      const p = loadPairing();
      if (!p) throw new Error(L("Sin emparejar: p2 android pair <código>.", "Not paired: p2 android pair <code>."));
      const line = await AndroidBridge.check(p);
      return print(json, { bridge: line }, () => `P2 Bridge: ${line}`);
    }
    throw new Error(L("Uso: p2 android pair [código] · p2 android status", "Usage: p2 android pair [code] · p2 android status"));
  }
  if (cmd === "config") {
    const cfg = loadConfig();
    const slots = (l: number[]) => l.map(indexToSlot).join(", ");
    return print(json, { file: cfg.file, exists: cfg.exists, protected: cfg.protected.map(indexToSlot), writable: cfg.writable?.map(indexToSlot) ?? null, files: cfg.files }, () =>
      !cfg.exists
        ? `Sin fichero de configuración (${cfg.file}): se puede escribir en cualquier preset y hueco de IR/GNR.`
        : `${cfg.file}\nPresets protegidos: ${slots(cfg.protected) || "ninguno"}\n` +
          `Presets escribibles: ${cfg.writable ? slots(cfg.writable) : "todos los no protegidos"}\n` +
          `Ficheros protegidos: ${cfg.files.protected.join(", ") || "ninguno"}\n` +
          `Ficheros escribibles: ${cfg.files.writable ? cfg.files.writable.join(", ") : "todos los no protegidos"}`);
  }
  if (flags.has("--ble")) process.env.P2_TRANSPORT = "ble";
  if (flags.has("--usb")) process.env.P2_TRANSPORT = "usb";
  if (cmd === "ai") return aiCommand(rest, options, json, shared);
  const p2 = shared ? await shared() : await P2.open();
  p2.debug = flags.has("--debug");
  autoSelect = flags.has("--select");
  try {
    switch (cmd) {
      case "info": {
        const info = decodeDeviceInfo(await p2.read("deviceInfo"));
        print(json, { ...info, transport: p2.transport }, () =>
          `${info.device} · firmware ${info.version} (${info.firmwareType}, ${info.mode}) · ${p2.transport === "ble" ? "Bluetooth" : p2.transport === "sim" ? "demo" : "USB"}\n` +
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
        if (!rest[0]) throw new Error(L("Falta el preset: p2 get 19A", "Missing preset: p2 get 19A"));
        const buf = await p2.read("presetParams", [parsePresetRef(rest[0])]);
        const preset = await nameUserSlots(p2, decodePreset(buf));
        const out = flags.has("--hex") ? { ...preset, hex: buf.toString("hex") } : preset;
        print(json, out, () => formatPreset(preset));
        break;
      }
      case "dump": {
        const presets: Preset[] = [];
        for (let i = 1; i <= PRESET_COUNT; i++) presets.push(decodePreset(await p2.read("presetParams", [i])));
        print(json, presets, () => presets.map(formatPreset).join("\n\n"));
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
        if (!key || value === undefined) throw new Error(L('Uso: p2 global <ajuste> <valor>, p. ej. p2 global geq 100 -1.5 · p2 global cabsim off', 'Usage: p2 global <setting> <value>, e.g. p2 global geq 100 -1.5 · p2 global cabsim off'));
        const d = findGlobal(key);
        const raw = rawGlobal(d, value);
        const r = await p2.writeGlobals((b) => setGlobal(b, d, raw));
        const before = d.u16 ? r.before.readUInt16LE(d.offset) : r.before[d.offset];
        const fmt = (x: number) => { const v = shownValue(d, x); return typeof v === "boolean" ? (v ? "on" : "off") : String(v); };
        print(json, { setting: d.key, label: d.label, before: shownValue(d, before), value: shownValue(d, raw), changed: r.changed }, () =>
          r.changed ? `${d.label}: ${fmt(before)} → ${fmt(raw)}` : `${d.label} ya era ${fmt(raw)}`);
        break;
      }
      case "mixer": {
        if (!rest.length) {
          const st = await groupSettings(p2, "mixer");
          print(json, st, () => formatMixer(st));
          break;
        }
        const changes = mixerChanges(rest);
        const r = await applyGlobals(p2, changes);
        print(json, r, () => formatChanges(r));
        break;
      }
      case "drum": {
        const [sub, ...vals] = rest;
        if (!sub) {
          const st = await groupSettings(p2, "drum");
          print(json, st, () => formatGroup(st));
        } else if (sub === "play" || sub === "stop" || sub === "start") {
          const r = await drum(p2, sub !== "stop");
          print(json, r, () => (r.playing ? L("Caja de ritmos en marcha", "Drum machine playing") : L("Caja de ritmos parada", "Drum machine stopped")));
        } else if (sub === "patterns" || sub === "list") {
          const names = await drumPatterns(p2);
          print(json, names.map((name, i) => ({ number: i + 1, name })), () => names.map((n, i) => `${String(i + 1).padStart(2)}  ${n}`).join("\n"));
        } else if (["pattern", "bpm", "level"].includes(sub) && vals.length) {
          const r = await applyGlobals(p2, [[`drum ${sub}`, vals.join(" ")]]);
          print(json, r, () => formatChanges(r));
        } else throw new Error(L("Uso: p2 drum [play|stop|pattern <n|nombre>|bpm <40-260>|level <0-100>|patterns]", "Usage: p2 drum [play|stop|pattern <n|name>|bpm <40-260>|level <0-100>|patterns]"));
        break;
      }
      case "looper": {
        const [sub, ...vals] = rest;
        if (!sub) {
          const st = await groupSettings(p2, "looper");
          const songs = await looperSongs(p2);
          print(json, { ...st, songs }, () => formatGroup(st) + "\n" + songs.map((x) => `  S${x.slot === 10 ? 0 : x.slot}  ${x.used ? x.name : "—"}`).join("\n"));
        } else if (sub in LOOPER_ACTIONS) {
          const r = await looper(p2, sub);
          print(json, r, () => `Looper: ${sub}`);
        } else if (sub === "songs") {
          const songs = await looperSongs(p2);
          print(json, songs, () => songs.map((x) => `${String(x.slot).padStart(2)}  ${x.used ? x.name : "—"}`).join("\n"));
        } else if (sub === "save" && vals.length >= 2) {
          const r = await saveLoop(p2, Number(vals[0]), vals.slice(1).join(" "));
          print(json, r, () => (r.saved ? L(`Loop guardado en la canción ${r.slot}: ${r.name}`, `Loop saved to song ${r.slot}: ${r.name}`) : L(`El pedal no confirmó la canción ${r.slot}.`, `The pedal did not confirm song ${r.slot}.`)));
        } else if (["level", "sync", "song"].includes(sub) && vals.length) {
          const r = await applyGlobals(p2, [[`looper ${sub}`, vals.join(" ")]]);
          print(json, r, () => formatChanges(r));
        } else throw new Error(L("Uso: p2 looper [rec|play|stop|undo|clear|level <0-100>|sync on|off|song <1-10>|songs|save <canción> <nombre>]", "Usage: p2 looper [rec|play|stop|undo|clear|level <0-100>|sync on|off|song <1-10>|songs|save <song> <name>]"));
        break;
      }
      case "tuner": {
        const [sub, ...vals] = rest;
        if (!sub) {
          const st = await groupSettings(p2, "tuner");
          print(json, st, () => formatGroup(st));
        } else if (sub === "on") {
          const r = await tunerOn(p2);
          print(json, r, () => L("Afinador en la pantalla del pedal", "Tuner on the pedal's screen") + (r.warning ? `\n${r.warning}` : ""));
        } else if (sub === "off") {
          print(json, await tunerOff(p2), () => L("Afinador cerrado", "Tuner closed"));
        } else if (sub === "read") {
          const r = await tunerRead(p2);
          print(json, r, () => (r.reading ? formatTuner(r.reading) : L("Sin lecturas: ¿está el afinador en pantalla? (p2 tuner on)", "No readings: is the tuner on screen? (p2 tuner on)")));
        } else if (sub === "live") {
          const seconds = vals[0] === undefined ? 300 : Number(vals[0]);
          if (!(seconds > 0)) throw new Error(L("Uso: p2 tuner live [segundos]", "Usage: p2 tuner live [seconds]"));
          const on = await tunerOn(p2);
          if (on.warning) process.stderr.write(on.warning + "\n");
          let stop = false;
          const onInt = () => void (stop = true);
          process.once("SIGINT", onInt);
          try {
            const end = Date.now() + seconds * 1000;
            while (!stop && Date.now() < end) {
              const { reading } = await tunerRead(p2, 150);
              if (reading) out(json ? JSON.stringify(reading) + "\n" : "\r" + formatTuner(reading).padEnd(48));
            }
          } finally {
            process.off("SIGINT", onInt);
            await tunerOff(p2);
            if (!json) out("\n");
          }
        } else if ((sub === "ref" || sub === "mute") && vals.length) {
          const r = await applyGlobals(p2, [[`tuner ${sub}`, vals.join(" ")]]);
          print(json, r, () => formatChanges(r));
        } else throw new Error(L("Uso: p2 tuner [live [segundos]|ref <430-445>|mute on|off|on|off|read]", "Usage: p2 tuner [live [seconds]|ref <430-445>|mute on|off|on|off|read]"));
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
        if (!rest[0]) throw new Error(L("Uso: p2 select <preset>", "Usage: p2 select <preset>"));
        const index = parsePresetRef(rest[0]);
        const r = await p2.selectPreset(index);
        const names = decodeNames(await p2.read("presetNames", [index, index]));
        print(json, { slot: indexToSlot(index), name: names[0]?.name, changed: r.changed }, () =>
          r.changed ? `Preset activo: ${indexToSlot(index)} ${names[0]?.name ?? ""}` : `${indexToSlot(index)} ya era el preset activo`);
        break;
      }
      case "file": {
        const [sub, kind, slotText, a3] = rest;
        const slot = Number(slotText);
        const usage = L("Uso: p2 file get|put|rm|rename <gir|drive|preamp|entire> <hueco 1-10> [...]", "Usage: p2 file get|put|rm|rename <gir|drive|preamp|entire> <slot 1-10> [...]");
        if (!sub || !kind || !slotText) throw new Error(usage);
        const label = `${fileKind(kind).label} ${slot}`;
        const safeName = (n: string) => n.replace(/[^\w.-]+/g, "_");
        // Keeps a copy of whatever is in the slot before it is replaced or deleted.
        const keep = async () => {
          const current = (await listFiles(p2, kind)).find((f) => f.slot === slot);
          if (!current?.used) return null;
          const f = await downloadFile(p2, kind, slot);
          const dir = path.join(BACKUP_ROOT, "auto", "files");
          fs.mkdirSync(dir, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
          const out = path.join(dir, `${stamp}-${kind}${slot}-${safeName(f.name)}.bin`);
          fs.writeFileSync(out, f.data);
          return { name: f.name, file: out, data: f.data };
        };
        if (sub === "get") {
          const f = await downloadFile(p2, kind, slot);
          const out = a3 ?? path.join(BACKUP_ROOT, "files", `${kind}${slot}-${safeName(f.name)}.bin`);
          fs.mkdirSync(path.dirname(out), { recursive: true });
          fs.writeFileSync(out, f.data);
          print(json, { kind, slot, name: f.name, bytes: f.data.length, file: out }, () => `${label} "${f.name}" (${f.data.length} bytes) → ${out}`);
        } else if (sub === "put") {
          if (!a3) throw new Error(L("Uso: p2 file put <tipo> <hueco> <fichero .wav/.gir/.gnr> [--name Nombre]", "Usage: p2 file put <kind> <slot> <file .wav/.gir/.gnr> [--name Name]"));
          const src = fs.readFileSync(a3);
          const data = /\.wav$/i.test(a3) ? (kind === "gir" ? wavToIr(src) : (() => { throw new Error(L("Solo los IR (gir) se pueden subir desde WAV.", "Only IRs (gir) can be uploaded from WAV.")); })()) : src;
          const name = cleanName(options["--name"] ?? path.basename(a3).replace(/\.[^.]+$/, ""));
          const previous = await keep();
          await uploadFile(p2, kind, slot, name, data);
          const back = await downloadFile(p2, kind, slot);
          const ok = back.name === name && back.data.equals(data);
          print(json, { kind, slot, name, bytes: data.length, verified: ok, replaced: previous && { name: previous.name, savedTo: previous.file } }, () =>
            `${label}: "${name}" subido (${data.length} bytes)` + (ok ? ", comprobado" : " · ¡la comprobación NO coincide!") +
            (previous ? `\nEl anterior ("${previous.name}") queda en ${previous.file}` : ""));
        } else if (sub === "rm") {
          const previous = await keep();
          const removed = await deleteFile(p2, kind, slot);
          const still = (await listFiles(p2, kind)).find((f) => f.slot === slot)?.used;
          print(json, { kind, slot, removed: removed.name, savedTo: previous?.file, verified: !still }, () =>
            `${label}: "${removed.name}" borrado` + (still ? " · ¡el hueco sigue ocupado!" : "") + (previous ? `\nCopia en ${previous.file}` : ""));
        } else if (sub === "rename") {
          if (!a3) throw new Error(L("Uso: p2 file rename <tipo> <hueco> <nombre nuevo>", "Usage: p2 file rename <kind> <slot> <new name>"));
          const name = cleanName(rest.slice(3).join(" "));
          const previous = await keep();
          if (!previous) throw new Error(L(`${label} está vacío.`, `${label} is empty.`));
          // There is no rename command: delete and upload the same data with the new name.
          await deleteFile(p2, kind, slot);
          await uploadFile(p2, kind, slot, name, previous.data);
          const back = await downloadFile(p2, kind, slot);
          const ok = back.name === name && back.data.equals(previous.data);
          print(json, { kind, slot, from: previous.name, to: name, verified: ok, savedTo: previous.file }, () =>
            `${label}: "${previous.name}" → "${name}"` + (ok ? ", comprobado" : " · ¡la comprobación NO coincide!"));
        } else throw new Error(usage);
        break;
      }
      case "device-backup": {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const out = rest[0] ?? path.join(BACKUP_ROOT, stamp, "device-backup.bin");
        fs.mkdirSync(path.dirname(out), { recursive: true });
        const info = decodeDeviceInfo(await p2.read("deviceInfo"));
        const r = await deviceBackup(p2, (i, n) => { if (!json && (i % 50 === 0 || i === n)) process.stderr.write(`\r${i}/${n} tramas`); });
        // Same layout as Prime Studio's backup file: 128-byte header (name, version, frame count), then the frames.
        const header = Buffer.alloc(128);
        header.write(info.device.slice(0, 32), 0, "latin1");
        header.write(info.version.slice(0, 7), 32, "latin1");
        header.writeUInt16LE(r.total, 39);
        const body = Buffer.concat(r.frames);
        fs.writeFileSync(out, Buffer.concat([header, body]));
        if (!json) process.stderr.write("\n");
        print(json, { file: out, frames: r.total, bytes: body.length }, () => `Copia completa del pedal: ${r.total} tramas, ${body.length} bytes → ${out}`);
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
        // The pedal leaves out embedded file names for most presets (it reports them only around the
        // active one). Take them from an earlier backup when everything else is byte-identical.
        const filled: string[] = [];
        for (const p of presets) {
          if (!p.chain.some((m) => m.modelId === 200 && !m.userFile)) continue;
          const named = previousNamed(p.index, p.hex);
          if (named) {
            Object.assign(p, decodePreset(Buffer.from(named, "hex")), { hex: named });
            filled.push(p.slot);
          }
        }
        // With --files, also download every IR/GNR into <backup>/files.
        const userFiles: { kind: string; slot: number; name: string; bytes: number; file: string }[] = [];
        if (flags.has("--files")) {
          fs.mkdirSync(path.join(dir, "files"), { recursive: true });
          for (const kind of Object.keys(FILE_KINDS)) {
            for (const f of (await listFiles(p2, kind)).filter((x) => x.used)) {
              const got = await downloadFile(p2, kind, f.slot);
              const rel = path.join("files", `${kind}${f.slot}-${got.name.replace(/[^\w.-]+/g, "_")}.bin`);
              fs.writeFileSync(path.join(dir, rel), got.data);
              userFiles.push({ kind, slot: f.slot, name: got.name, bytes: got.data.length, file: rel });
            }
          }
        }
        const file = path.join(dir, "p2-backup.json");
        fs.writeFileSync(file, JSON.stringify({
          createdAt: new Date().toISOString(), device, globalsHex: globals.toString("hex"), presets,
          ...(userFiles.length ? { userFiles } : {}),
        }, null, 2));
        const unnamed = presets.filter((p) => p.chain.some((m) => m.modelId === 200 && !m.userFile)).map((p) => p.slot);
        print(json, { file, presets: presets.length, missingFileNames: unnamed, filledFromEarlier: filled }, () =>
          `${presets.length} presets guardados en ${file}` +
          (userFiles.length ? `\n${userFiles.length} IR/GNR bajados a ${path.join(dir, "files")}` : "") +
          (filled.length ? `\nNombres de IR/GNR incrustados tomados de copias anteriores: ${filled.join(", ")}` : "") +
          (unnamed.length ? `\nAviso: sin el nombre del IR/GNR incrustado en ${unnamed.join(", ")}; ` +
            "para tenerlo, selecciona ese preset en el pedal y repite la copia." : ""));
        break;
      }
      case "set":
      case "on":
      case "off": {
        const [ref, selector, param, value] = rest;
        if (!ref || !selector || (cmd === "set" && (!param || value === undefined))) {
          throw new Error(cmd === "set" ? L("Uso: p2 set <preset> <módulo> <parámetro> <valor>", "Usage: p2 set <preset> <module> <parameter> <value>") : L(`Uso: p2 ${cmd} <preset> <módulo>`, `Usage: p2 ${cmd} <preset> <module>`));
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
          model: L("p2 model <preset> <módulo> <modelo>", "p2 model <preset> <module> <model>"),
          add: L("p2 add <preset> <tipo> <modelo>", "p2 add <preset> <type> <model>"),
          rm: L("p2 rm <preset> <módulo>", "p2 rm <preset> <module>"),
          move: L("p2 move <preset> <módulo> <posición>", "p2 move <preset> <module> <position>"),
          apply: L("p2 apply <preset> <fichero.json>", "p2 apply <preset> <file.json>"),
        };
        if (!ref || !a1 || (cmd !== "rm" && cmd !== "apply" && a2 === undefined)) throw new Error(L(`Uso: ${usage[cmd]}`, `Usage: ${usage[cmd]}`));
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
        if (!fromRef || !toRef) throw new Error(L("Uso: p2 copy <origen> <destino>", "Usage: p2 copy <source> <destination>"));
        const from = parsePresetRef(fromRef), to = parsePresetRef(toRef);
        const snapTo = await snapshotAny(p2, to);
        const r = await copyPreset(p2, from, to, options["--name"]);
        print(json, { from: indexToSlot(from), to: indexToSlot(to), identical: r.identical, active: indexToSlot(r.active), snapshot: snapTo, preset: r.result }, () =>
          `${indexToSlot(from)} copiado en ${indexToSlot(to)}` + (r.identical ? " (cadena idéntica)" : " · ¡la copia NO coincide!") +
          `\nPreset activo: ${indexToSlot(r.active)}\n` + formatPreset(r.result));
        break;
      }
      case "save": {
        if (!rest[0]) throw new Error(L("Uso: p2 save <preset> [--name \"Nombre\"]", "Usage: p2 save <preset> [--name \"Name\"]"));
        const index = parsePresetRef(rest[0]);
        const snap = await snapshot(p2, index);
        const preset = await savePreset(p2, index, options["--name"]);
        print(json, { slot: preset.slot, name: preset.name, saved: true, snapshot: snap }, () => `${preset.slot} guardado como "${preset.name}"`);
        break;
      }
      case "restore": {
        const [ref, file] = rest;
        if (!ref || !file) throw new Error(L("Uso: p2 restore <preset> <copia.json>", "Usage: p2 restore <preset> <backup.json>"));
        const index = parsePresetRef(ref);
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        const entry = (data.presets ?? []).find((x: { index: number }) => x.index === index);
        if (!entry?.hex) throw new Error(L(`La copia no contiene el preset ${indexToSlot(index)}.`, `The backup does not contain preset ${indexToSlot(index)}.`));
        const snap = await snapshot(p2, index);
        const r = await restorePreset(p2, index, Buffer.from(entry.hex, "hex"));
        print(json, { slot: indexToSlot(index), log: r.log, saved: r.saved, identical: r.identical, snapshot: snap }, () =>
          `${indexToSlot(index)}: ${r.log.length ? r.log.join("; ") : "ya coincidía"}${r.saved ? ", guardado" : ""}` +
          (r.identical ? " · idéntico a la copia" : " · ¡NO coincide con la copia!"));
        break;
      }
      default:
        throw new Error(L(`Orden desconocida: ${cmd}. Prueba p2 help.`, `Unknown command: ${cmd}. Try p2 help.`));
    }
  } finally {
    if (!shared) {
      closeTunerListener(); // a one-off "p2 tuner on" leaves the pedal on the tuner, but not a connection open
      p2.close();
    }
  }
}

const BACKUP_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "backups");
const AI_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "presets-ai");

let autoSelect = false;
// In serve mode a slider drag sends many writes: one snapshot per preset and session is enough.
let snapshotOnce: Map<number, string> | null = null;

/** Snapshot of a preset that need not be active (checks only the write configuration). */
/** Writes several global settings at once (one 0x13) and reports what changed. */
async function applyGlobals(p2: P2, pairs: [string, string][]) {
  const edits = pairs.map(([key, value]) => {
    const d = findGlobal(key);
    return { d, raw: rawGlobal(d, value) };
  });
  const r = await p2.writeGlobals((b) => edits.forEach((e) => setGlobal(b, e.d, e.raw)));
  const at = (b: Buffer, d: (typeof edits)[number]["d"]) => (d.u16 ? b.readUInt16LE(d.offset) : b[d.offset]);
  return {
    changed: r.changed,
    settings: edits.map(({ d, raw }) => ({ setting: d.key, label: d.label, before: shownValue(d, at(r.before, d)), value: shownValue(d, raw) })),
  };
}

/** "usb -3", "vocal mute", "bluetooth pan L20", "master stereo"… → global settings. */
function mixerChanges(args: string[]): [string, string][] {
  const [channel, ...vals] = args.map((a) => a.toLowerCase());
  const value = vals.join(" ");
  const usage = L(
    "Uso: p2 mixer <vocal|bluetooth|usb|instrument> <dB|mute|unmute|pan C/L20/R20> · p2 mixer master <dB|mute|unmute|link|unlink|mono|stereo|left <dB>|right <dB>>",
    "Usage: p2 mixer <vocal|bluetooth|usb|instrument> <dB|mute|unmute|pan C/L20/R20> · p2 mixer master <dB|mute|unmute|link|unlink|mono|stereo|left <dB>|right <dB>>",
  );
  if (!value) throw new Error(usage);
  if (value === "mute" || value === "unmute") return [[`${channel} mute`, value === "mute" ? "on" : "off"]];
  if (channel === "master") {
    if (value === "link" || value === "unlink") return [["master link", value === "link" ? "on" : "off"]];
    if (value === "mono" || value === "stereo") return [["output", value]];
    if (vals[0] === "left" || vals[0] === "right") return [[`master ${vals[0]}`, vals.slice(1).join(" ")]];
    return [["master left", value], ["master right", value]];
  }
  if (!MIXER_CHANNELS.some((c) => c.key === channel)) throw new Error(usage);
  if (vals[0] === "pan") return [[`${channel} pan`, vals.slice(1).join("")]];
  return [[`${channel} level`, vals[0] === "level" ? vals.slice(1).join(" ") : value]];
}

const fmtValue = (v: { value: string | number | boolean; unit?: string } | undefined) =>
  !v ? "?" : typeof v.value === "boolean" ? (v.value ? "on" : "off") : `${v.value}${v.unit ? " " + v.unit : ""}`;

/**
 * p2 ai: the pedal is only read (user files, --from preset). Without it the presets are
 * still made, from the catalog alone.
 */
async function aiCommand(rest: string[], options: Record<string, string>, json: boolean, shared?: () => Promise<P2>) {
  const request = rest.join(" ").trim();
  if (!request) throw new Error(L('Uso: p2 ai "<petición>" [--from <preset>] [--variants <1-5>] [--instrument bajo|guitarra]', 'Usage: p2 ai "<request>" [--from <preset>] [--variants <1-5>] [--instrument bass|guitar]'));
  let p2: P2 | null = null;
  try {
    p2 = shared ? await shared() : await P2.open();
  } catch (e) {
    if (options["--from"]) throw e;
    if (!json) process.stderr.write(L(`Sin pedal (${(e as Error).message}): sin tus IR ni capturas.\n`, `No pedal (${(e as Error).message}): without your IRs and captures.\n`));
  }
  try {
    const base = options["--from"] && p2 ? await nameUserSlots(p2, decodePreset(await p2.read("presetParams", [parsePresetRef(options["--from"])]))) : undefined;
    const count = Number(options["--variants"] ?? (base ? 1 : 3));
    if (!Number.isInteger(count) || count < 1 || count > 5) throw new Error(L("--variants: de 1 a 5.", "--variants: 1 to 5."));
    if (!json) process.stderr.write(L("Pidiendo presets a Claude (puede tardar un minuto)…\n", "Asking Claude for presets (it may take a minute)…\n"));
    const r = await generatePresets(p2, request, { count, base, instrument: options["--instrument"], model: options["--model"] });
    const saved = saveVariants(AI_ROOT, r);
    // Each module also as a line, in parameter order (JSON objects lose it on the app's side).
    const variants = r.variants.map((v) => ({ ...v, lines: v.chain.map(aiModuleLine) }));
    print(json, { ...r, variants, pedal: !!p2, dir: saved.dir, files: saved.files }, () => formatAi(r, saved.files));
  } finally {
    if (!shared) p2?.close();
  }
}

function aiModuleLine(m: AiVariant["chain"][number]) {
  const params = Object.entries(m.params ?? {}).map(([n, x]) => `${n} ${x}`).join(", ");
  return `${m.module} ${m.userFile ? `[${m.userFile}]` : m.model}${m.enabled === false ? L(" (apagado)", " (off)") : ""} · ${params}`;
}

/** AI presets: each variant's idea and chain, then how to try them. */
function formatAi(r: Awaited<ReturnType<typeof generatePresets>>, files: string[]) {
  const rel = (f: string) => path.relative(process.cwd(), f) || f;
  const blocks = r.variants.map((v, i) => {
    const chain = v.chain.map((m, k) => `   ${k + 1}. ${aiModuleLine(m)}`);
    return `${i + 1}. ${v.name} — ${v.summary}\n${chain.join("\n")}\n   ${rel(files[i])}`;
  });
  const rejected = r.rejected.length ? `\n${L("Descartadas", "Rejected")}: ${r.rejected.join(" · ")}` : "";
  return `${blocks.join("\n\n")}\n\n${r.notes}${rejected}\n\n` +
    L(`Para oír una: p2 apply 10D ${rel(files[0])} --select   (${r.model}, ${r.costUsd} USD)`, `To hear one: p2 apply 10D ${rel(files[0])} --select   (${r.model}, ${r.costUsd} USD)`);
}

/** One tuner reading as a line: note, a needle on a ±50 cent scale, the deviation. */
function formatTuner(r: ReturnType<typeof decodeTuner>) {
  if (!r.signal) return L("—   sin señal", "—   no signal");
  const scale = Array.from({ length: 21 }, (_, i) => (i === r.offset ? "●" : i === 10 ? "|" : "·")).join("");
  const dev = r.inTune ? L("afinado", "in tune") : `${r.cents! > 0 ? "+" : ""}${r.cents} cents`;
  return `${r.note!.padEnd(3)} ${scale}  ${dev}`;
}

function formatGroup(st: Record<string, { label: string; value: string | number | boolean; unit?: string }>) {
  return Object.entries(st).map(([k, v]) => `${v.label.padEnd(18)} ${fmtValue(v)}   (${k})`).join("\n");
}

function formatMixer(st: Record<string, { label: string; value: string | number | boolean; unit?: string }>) {
  const row = (label: string, key: string) =>
    `${label.padEnd(11)} ${fmtValue(st[`${key} level`]).padStart(9)}  ${String(st[`${key} pan`]?.value ?? "").padEnd(4)} ${st[`${key} mute`]?.value ? "MUTE" : ""}`;
  const m = (k: string) => st[k]?.value;
  return [
    ...MIXER_CHANNELS.map((c) => row(c.label, c.key)),
    `${"Master".padEnd(11)} L ${fmtValue(st["master left"])} · R ${fmtValue(st["master right"])}  ${m("output")}${m("master link") ? " · link" : ""}${m("master mute") ? " · MUTE" : ""}`,
  ].join("\n");
}

function formatChanges(r: Awaited<ReturnType<typeof applyGlobals>>) {
  const f = (v: string | number | boolean) => (typeof v === "boolean" ? (v ? "on" : "off") : String(v));
  return r.settings.map((x) => (x.before === x.value ? L(`${x.label} ya era ${f(x.value)}`, `${x.label} was already ${f(x.value)}`) : `${x.label}: ${f(x.before)} → ${f(x.value)}`)).join("\n");
}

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
  const already = snapshotOnce?.get(index);
  if (already) return already;
  const buf = await p2.read("presetParams", [index]);
  const dir = path.join(BACKUP_ROOT, "auto");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
  const file = path.join(dir, `${stamp}-${indexToSlot(index)}.json`);
  fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), presets: [{ ...decodePreset(buf), hex: buf.toString("hex") }] }, null, 2));
  snapshotOnce?.set(index, file);
  return file;
}

/**
 * Looks in earlier backups for the same preset with its embedded file names: only if the data is
 * identical apart from those names (so the preset has not changed since). Returns that hex.
 */
function previousNamed(index: number, hex: string): string | null {
  const strip = (h: string) => {
    const b = Buffer.from(h, "hex");
    let o = 21;
    for (let i = 0; i < 20 && o + 3 <= b.length; i++) o += 3 + b[o + 2];
    return b.subarray(0, o).toString("hex"); // header and chain, without the file-name trailer
  };
  const want = strip(hex);
  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(BACKUP_ROOT).filter((d) => /^\d{4}-/.test(d)).sort().reverse();
  } catch {
    return null;
  }
  for (const d of dirs) {
    try {
      const b = JSON.parse(fs.readFileSync(path.join(BACKUP_ROOT, d, "p2-backup.json"), "utf8"));
      const p = (b.presets ?? []).find((x: { index: number }) => x.index === index);
      if (!p?.hex || strip(p.hex) !== want) continue;
      const decoded = decodePreset(Buffer.from(p.hex, "hex"));
      if (decoded.chain.every((m) => m.modelId !== 200 || m.userFile)) return p.hex;
    } catch {}
  }
  return null;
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
  out((json ? JSON.stringify(data, null, 2) : text()) + "\n");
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

/** Everything a client needs to build editors: modules, models, parameter scales, globals. */
function catalog() {
  return {
    modules: MODULE_TYPES.filter((m) => m.models.length).map((m) => ({
      type: m.type,
      key: m.key,
      name: m.name,
      models: m.models,
      userFiles: USER_FILE_TYPE[m.type] !== undefined,
      params: m.models.map((_, id) => paramDefs(m.type, id).map((d) => ({ name: d.name, ...d.scale }))),
      // Modules with a user file (GIR/GNR) use the parameters shared by every model of their type.
      userFileParams: (PARAMS[m.type]?.all ?? []).map((d) => ({ name: d.name, ...d.scale })),
    })),
    globals: GLOBAL_DEFS.map((d) => ({ key: d.key, label: d.label, kind: d.type.kind, group: d.group })),
    inputGainSteps: INPUT_GAIN_STEPS,
    drumPatterns: DRUM_PATTERNS,
  };
}

/**
 * JSON-lines server for the GUI: one request per line, {"id": 1, "args": ["get", "10D"]},
 * one reply per line, {"id": 1, "ok": true, "data": {...}} or {"id": 1, "ok": false, "error": "..."}.
 * The USB device stays open between requests; {"args": ["close"]} releases it.
 */
async function serve() {
  const { createInterface } = await import("node:readline");
  let device = null as P2 | null;
  snapshotOnce = new Map();
  const getDevice = async () => (device ??= await P2.open());
  const reply = (o: object) => process.stdout.write(JSON.stringify(o) + "\n");
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let id: unknown = null;
    try {
      const req = JSON.parse(line);
      id = req.id;
      const args: string[] = (req.args ?? []).map(String);
      if (args[0] === "close") {
        closeTunerListener();
        device?.close();
        device = null;
        reply({ id, ok: true, data: null });
        continue;
      }
      let captured = "";
      out = (s) => void (captured += s);
      try {
        await main([...args, "--json"], getDevice);
      } finally {
        out = (s) => void process.stdout.write(s);
      }
      reply({ id, ok: true, data: captured.trim() ? JSON.parse(captured) : null });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // After a transport error the HID handle may be unusable: reopen on the next request.
      if (/sin respuesta|no encuentro|no response|cannot find|could not|cannot write|device/i.test(message)) {
        device?.close();
        device = null;
      }
      reply({ id, ok: false, error: message });
    }
  }
  closeTunerListener();
  device?.close();
}

const argv = process.argv.slice(2);
(argv[0] === "serve" ? serve() : main(argv)).catch((e) => {
  process.stderr.write(`p2: ${e instanceof DeviceBusyError ? e.message : (e as Error).message}\n`);
  process.exit(1);
});
