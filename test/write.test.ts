import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { P2 } from "../src/device.ts";
import { decodePreset } from "../src/preset.ts";
import {
  addModule, applyPreset, copyPreset, moveModule, removeModule, restorePreset, savePreset, setEnabled, setModel, setParam,
} from "../src/write.ts";
import { FakeP2 } from "./fake-p2.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p2-test-"));
process.env.P2_STATE = path.join(tmp, "state.json");
const noConfig = path.join(tmp, "none.json");
process.env.P2_CONFIG = noConfig;

function setup(active = 44) {
  const fake = new FakeP2();
  fake.globals[0] = active;
  (fake as unknown as { loadBuffer(): void }).loadBuffer();
  return { fake, p2: new P2(fake) };
}

const chain = async (p2: P2, i: number) => decodePreset(await p2.read("presetParams", [i])).chain;

test("set / on / off / model escriben el búfer del preset activo", async () => {
  const { p2 } = setup();
  const r = await setParam(p2, 44, "reverb", "decay", "42");
  assert.equal(r.param.value, 42);
  assert.equal((await setEnabled(p2, 44, "2", true)).enabled, true);
  assert.equal((await setModel(p2, 44, "2", "hall")).model, "Hall");
  await assert.rejects(setParam(p2, 44, "reverb", "decay", "101"), /fuera de rango/);
});

test("add / move / rm sobre la cadena", async () => {
  const { p2 } = setup();
  const m = await addModule(p2, 44, "delay", "tape");
  assert.equal(m.position, 3);
  await moveModule(p2, 44, "3", 1);
  assert.equal((await chain(p2, 44))[0].model, "Tape");
  await removeModule(p2, 44, "1");
  assert.deepEqual((await chain(p2, 44)).map((x) => x.model), ["Noise Killer", "Room"]);
});

test("un seq repetido se detecta y se reintenta", async () => {
  const { fake, p2 } = setup();
  fs.writeFileSync(process.env.P2_STATE!, JSON.stringify({ seq: { replace: 104 } }));
  fake.lastSeq = 105; // the pedal already saw the seq we are about to use
  assert.equal((await setModel(p2, 44, "2", "plate")).model, "Plate");
  assert.equal(fake.sent.filter((c) => c === 0x2d).length, 2);
});

test("apply reconstruye, es idempotente y guarda con nombre", async () => {
  const { fake, p2 } = setup();
  const target = {
    name: "APPLY",
    chain: [
      { module: "amp", model: "PLX 100", params: { Gain: 60 } },
      { module: "cab", userFile: "IR 2" },
      { module: "eq", model: "5 Bands EQ", params: { "100Hz": -2 } },
    ],
  };
  const r = await applyPreset(p2, 44, target, { save: true });
  assert.equal(r.saved, true);
  const c = await chain(p2, 44);
  assert.deepEqual(c.map((m) => m.model), ["PLX 100", "User file 2", "5 Bands EQ"]);
  assert.equal(c[0].params[0].value, 60);
  assert.equal(c[2].params[0].value, -2);
  assert.equal(fake.presets.get(44)!.name.toString("latin1").replace(/\0+$/, ""), "APPLY");
  const again = await applyPreset(p2, 44, target, { save: true });
  assert.deepEqual(again.log, []);
  assert.equal(again.saved, false);
});

test("restore deja el preset idéntico a la copia", async () => {
  const { p2 } = setup();
  const original = await p2.read("presetParams", [44]);
  await addModule(p2, 44, "delay", "digital");
  await setParam(p2, 44, "1", "threshold", "90");
  await savePreset(p2, 44);
  const r = await restorePreset(p2, 44, original);
  assert.equal(r.identical, true);
});

test("copy guarda el preset de origen en el destino", async () => {
  const { fake, p2 } = setup(44);
  await setParam(p2, 44, "1", "threshold", "77");
  await savePreset(p2, 44);
  const r = await copyPreset(p2, 44, 5);
  assert.equal(r.identical, true);
  assert.deepEqual(fake.presets.get(5)!.chain, fake.presets.get(44)!.chain);
});

test("select solo cambia el byte del preset activo", async () => {
  const { fake, p2 } = setup(77);
  const before = Buffer.from(fake.globals);
  await p2.selectPreset(44);
  assert.equal(fake.active, 44);
  assert.ok(fake.globals.subarray(1).equals(before.subarray(1)));
});

test("la configuración protege presets y nada sale al USB", async () => {
  const cfg = path.join(tmp, "cfg.json");
  fs.writeFileSync(cfg, JSON.stringify({ protected: ["19A"], writable: ["10D"] }));
  process.env.P2_CONFIG = cfg;
  try {
    const { fake, p2 } = setup(77);
    await assert.rejects(setParam(p2, 77, "1", "threshold", "10"), /protegido/);
    await assert.rejects(copyPreset(p2, 44, 5), /writable/);
    assert.deepEqual(fake.sent.filter((c) => c !== 0x11 && c !== 0x21), []);
  } finally {
    process.env.P2_CONFIG = noConfig;
  }
});

test("hay que tener activo el preset que se edita", async () => {
  const { p2 } = setup(77);
  await assert.rejects(setParam(p2, 44, "1", "threshold", "10"), /activo/);
});

test("las órdenes prohibidas no salen nunca", async () => {
  const { fake, p2 } = setup();
  for (const cmd of [0x2a, 0xa1, 0x61, 0x67, 0xc1]) {
    await assert.rejects(p2.request(cmd, [0], 0x00, 100), /no permitida/);
  }
  assert.equal(fake.sent.length, 0);
});

import { decodeGlobals, findGlobal, rawGlobal, setGlobal } from "../src/globals.ts";

test("globales: escalas y escritura verificada", async () => {
  const { fake, p2 } = setup();
  const d = findGlobal("geq 100Hz");
  assert.equal(rawGlobal(d, "-4.5"), 15);
  assert.equal(rawGlobal(findGlobal("gain"), "0.5"), 10);
  assert.throws(() => rawGlobal(findGlobal("gain"), "0.7"));
  assert.throws(() => rawGlobal(d, "-4.3"));
  await p2.writeGlobals((b) => setGlobal(b, d, 15));
  assert.equal(fake.globals[2], 15);
  assert.equal(decodeGlobals(fake.globals).settings["geq 100"].value, -4.5);
  const reverb = findGlobal("reverb mix");
  await p2.writeGlobals((b) => setGlobal(b, reverb, 33));
  assert.equal(fake.globals.readUInt16LE(68), 33);
});

import { deleteFile, downloadFile, listFiles, uploadFile, wavToIr } from "../src/files.ts";

test("ficheros: subir, bajar, borrar y protección por configuración", async () => {
  const cfg = path.join(tmp, "cfg-files.json");
  fs.writeFileSync(cfg, JSON.stringify({ files: { writable: ["gir:9", "gir:10"] } }));
  process.env.P2_CONFIG = cfg;
  try {
    const { fake, p2 } = setup();
    const data = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));
    await uploadFile(p2, "gir", 9, "Test IR", data);
    const back = await downloadFile(p2, "gir", 9);
    assert.equal(back.name, "Test IR");
    assert.ok(back.data.equals(data));
    assert.equal((await listFiles(p2, "gir")).find((f) => f.slot === 9)?.used, true);
    await deleteFile(p2, "gir", 9);
    assert.equal(fake.files.has("1:9"), false);
    await assert.rejects(uploadFile(p2, "gir", 3, "X", data), /files.writable/);
    await assert.rejects(deleteFile(p2, "gir", 1), /files.writable/);
    assert.equal(fake.files.get("1:1")?.name, "IR 1");
    await assert.rejects(downloadFile(p2, "gir", 10), /vacío/);
  } finally {
    process.env.P2_CONFIG = noConfig;
  }
});

test("WAV a IR: 1024 muestras float32 a 44,1 kHz", () => {
  const rate = 48000, n = 4800;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVE", 8);
  wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 1000 * i) / rate) * 16000), 44 + i * 2);
  const ir = wavToIr(wav);
  assert.equal(ir.length, 4096);
  // A 1 kHz sine keeps its frequency after resampling: sample 11 at 44.1 kHz ≈ sin(2π·1000·11/44100).
  const expected = Math.sin((2 * Math.PI * 1000 * 11) / 44100) * (16000 / 32768);
  assert.ok(Math.abs(ir.readFloatLE(11 * 4) - expected) < 0.01, `${ir.readFloatLE(44)} vs ${expected}`);
});

import { canWrite, setLocked } from "../src/config.ts";

test("bloquear y desbloquear presets en la configuración", () => {
  const cfg = path.join(tmp, "cfg-lock.json");
  fs.writeFileSync(cfg, JSON.stringify({ note: "keep me", protected: ["19A"], writable: ["10D"], files: { writable: ["gir:9"] } }));
  process.env.P2_CONFIG = cfg;
  try {
    setLocked([44], true); // 10D
    assert.equal(canWrite(44), false);
    setLocked([21], false); // 5A
    assert.equal(canWrite(21), true);
    const raw = JSON.parse(fs.readFileSync(cfg, "utf8"));
    assert.deepEqual(raw.protected, ["10D", "19A"]);
    assert.deepEqual(raw.writable, ["5A"]);
    assert.equal(raw.note, "keep me");
    assert.deepEqual(raw.files, { writable: ["gir:9"] });
  } finally {
    process.env.P2_CONFIG = noConfig;
  }
});

import { findGlobal, rawGlobal, shownValue } from "../src/globals.ts";
import { drum, looper, looperSongs, saveLoop } from "../src/live.ts";

test("mezclador, caja de ritmos y looper: escalas de los globales", () => {
  const level = findGlobal("usb level");
  assert.equal(rawGlobal(level, "-3"), 54);
  assert.equal(shownValue(level, 72), 6);
  assert.throws(() => rawGlobal(level, "7"), /-30 a \+6/);
  const pan = findGlobal("bluetooth pan");
  assert.equal(rawGlobal(pan, "L20"), 30);
  assert.equal(rawGlobal(pan, "c"), 50);
  assert.equal(shownValue(pan, 75), "R25");
  const pattern = findGlobal("drum pattern");
  assert.equal(rawGlobal(pattern, "12"), 11);
  assert.equal(rawGlobal(pattern, "blues03"), 11);
  assert.equal(shownValue(pattern, 56), "METRONOME01");
  assert.throws(() => rawGlobal(findGlobal("drum bpm"), "261"), /40 a 260/);
  assert.equal(rawGlobal(findGlobal("output"), "mono"), 0);
});

test("caja de ritmos y looper: órdenes en vivo y canciones", async () => {
  const { fake, p2 } = setup();
  assert.equal((await drum(p2, true)).playing, true);
  assert.equal(fake.drumPlaying, true);
  assert.equal((await looper(p2, "rec")).status, 1);
  await assert.rejects(looper(p2, "erase"), /desconocida/);
  const saved = await saveLoop(p2, 2, "Intro");
  assert.equal(saved.saved, true);
  assert.equal((await looperSongs(p2)).find((s) => s.slot === 2)?.name, "Intro");
  await assert.rejects(saveLoop(p2, 2, "Otra"), /no la sobrescribo/);
  // 0x4b is only let through by saveLoop().
  await assert.rejects(p2.send(0x4b, [3, 2]), /no permitida/);
});

import { decodeTuner, tunerOff, tunerOn, tunerRead } from "../src/live.ts";

test("afinador: referencia, silencio, página y lecturas", async () => {
  const ref = findGlobal("tuner ref");
  assert.equal(rawGlobal(ref, "440"), 10);
  assert.equal(rawGlobal(ref, "432 Hz"), 2);
  assert.equal(shownValue(ref, 15), 445);
  assert.throws(() => rawGlobal(ref, "446"), /430 a 445/);
  assert.deepEqual(decodeTuner(Buffer.from([11, 10])), { signal: true, note: "A", offset: 10, cents: 0, inTune: true });
  assert.equal(decodeTuner(Buffer.from([6, 7])).cents, -15);
  assert.equal(decodeTuner(Buffer.from([0, 0])).signal, false);
  const { fake, p2 } = setup();
  assert.equal((await tunerRead(p2, 50)).reading, null); // tuner page not shown
  await tunerOn(p2);
  assert.equal(fake.page, 2);
  const r = await tunerRead(p2, 400);
  assert.equal(r.reading?.note, "A");
  await tunerOff(p2);
  assert.equal(fake.page, 0);
  assert.equal((await tunerRead(p2, 300)).reading, null);
});

import { catalogText, generatePresets } from "../src/ai.ts";

test("IA: catálogo con lo que imita cada modelo y variantes comprobadas", async () => {
  const cat = catalogText();
  assert.match(cat, /808 \[Ibanez TS 808 overdrive pedal\]/);
  assert.match(cat, /module "eq"/);
  // A stand-in for Claude Code: answers with one good variant and one almost silent.
  const good = { name: "Clean", summary: "ok", chain: [
    { module: "amp", model: "65 US DLX", enabled: true, params: { Gain: 20, Bass: 50, Mid: 50, Treble: 50, Presence: 50, Master: 60 } },
    { module: "cab", model: "US DLX 112", enabled: true, params: { Gain: 50, "Low Cut": 80, "High Cut": 8000 } },
  ] };
  const quiet = structuredClone(good);
  quiet.name = "Quiet";
  quiet.chain[0].params.Master = 0;
  const fake = path.join(tmp, "claude");
  const reply = { is_error: false, total_cost_usd: 0.01, modelUsage: { "fake-model": {} }, structured_output: { variants: [good, quiet], notes: "n" } };
  fs.writeFileSync(fake, `#!/bin/sh\ncat >/dev/null\necho '${JSON.stringify(reply)}'\n`, { mode: 0o755 });
  process.env.P2_CLAUDE = fake;
  try {
    const r = await generatePresets(null, "clean", { count: 2 });
    assert.deepEqual(r.variants.map((v) => v.name), ["Clean"]);
    assert.match(r.rejected[0], /Master 0 is too low/);
    assert.equal(r.costUsd, 0.02); // asked twice: the second time with the problems found
  } finally {
    delete process.env.P2_CLAUDE;
  }
});

import net from "node:net";
import { AndroidBridge } from "../src/android.ts";

test("Android: p2 habla con el pedal a través del puente (código de emparejamiento)", async () => {
  // A stand-in for the P2 Bridge app: same handshake, the simulated pedal behind it.
  const fake = new FakeP2();
  const server = net.createServer((sock) => {
    let hello = "";
    const onHello = (d: Buffer) => {
      hello += d.toString("latin1");
      if (!hello.includes("\n")) return;
      sock.off("data", onHello);
      const [magic, code, mode] = hello.trim().split(" ");
      if (magic !== "P2BRIDGE1" || code !== "TEST-CODE-1234") return void sock.end("ERROR wrong pairing code\n");
      if (mode === "check") return void sock.end("OK fake bridge\n");
      sock.write("READY usb\n");
      fake.on("data", (b: Buffer) => sock.write(b));
      sock.on("data", (pkt: Buffer) => fake.write([0, pkt.length, ...pkt]));
    };
    sock.on("data", onHello);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "p2-android-"));
  fs.mkdirSync(path.join(home, ".config", "p2-editor"), { recursive: true });
  const savedHome = process.env.HOME;
  process.env.HOME = home;
  try {
    assert.equal(await AndroidBridge.check({ code: "TEST-CODE-1234", port }), "OK fake bridge");
    await assert.rejects(AndroidBridge.check({ code: "WRONG-CODE-0000", port }), /wrong pairing code/);
    await assert.rejects(AndroidBridge.connect("auto"), /no está emparejado/);
    fs.writeFileSync(path.join(home, ".config", "p2-editor", "android-bridge.json"), JSON.stringify({ code: "TEST-CODE-1234", port }));
    const link = await AndroidBridge.connect("auto");
    const p2 = new P2(link);
    const names = decodePreset(await p2.read("presetParams", [44]));
    assert.equal(names.index, 44);
    assert.equal((await p2.read("globals")).length, 98);
    p2.close();
  } finally {
    process.env.HOME = savedHome;
    server.close();
  }
});
