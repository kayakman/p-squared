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
