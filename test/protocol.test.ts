import test from "node:test";
import assert from "node:assert/strict";
import { encodePacket, PacketReader, toReports } from "../src/protocol.ts";
import { indexToSlot, slotToIndex, parsePresetRef } from "../src/preset.ts";

test("paquetes conocidos", () => {
  // Tramas capturadas del pedal real (latido y lectura de globales).
  assert.equal(encodePacket(0x91).toString("hex"), "aa550100915b57");
  assert.equal(encodePacket(0x11).toString("hex"), "aa55010011cadf");
  assert.equal(encodePacket(0x21, [72]).toString("hex"), "aa5502002148ee8c");
});

test("el lector reensambla, ignora relleno y descarta CRC malo", () => {
  const a = encodePacket(0x92, [0x64, 0x02]);
  const bad = Buffer.from(encodePacket(0x12, [1, 2, 3])); bad[bad.length - 1] ^= 1;
  const r = new PacketReader();
  const stream = Buffer.concat([Buffer.from([0, 0, 7]), bad, a, Buffer.alloc(20)]);
  const got = [...r.push(stream.subarray(0, 9)), ...r.push(stream.subarray(9))];
  assert.equal(got.length, 1);
  assert.equal(got[0].cmd, 0x92);
  assert.deepEqual([...got[0].payload], [0x64, 0x02]);
});

test("informes HID", () => {
  assert.deepEqual(toReports(encodePacket(0x91))[0].slice(0, 3), [0, 7, 0xaa]);
  assert.equal(toReports(Buffer.alloc(2000)).length, 2);
});

test("numeración de presets: bancos 0-19", () => {
  assert.equal(slotToIndex("19A"), 77);
  assert.equal(slotToIndex("10d"), 44);
  assert.equal(slotToIndex("0A"), 1);
  assert.equal(indexToSlot(80), "19D");
  assert.equal(parsePresetRef("#77"), 77);
  assert.throws(() => slotToIndex("20A"));
  assert.throws(() => indexToSlot(81));
});

import { displayValue, paramDefs, rawValue } from "../src/params.ts";

test("escalas de parámetros", () => {
  const eq = paramDefs(9, 0);
  assert.equal(eq[0].name, "100Hz");
  assert.equal(displayValue(eq[0].scale, 32), 0); // 0 dB
  assert.equal(displayValue(eq[0].scale, 36), 2);
  assert.equal(rawValue(eq[0].scale, -1), 30);
  const cab = paramDefs(3, 4);
  assert.equal(displayValue(cab[2].scale, 0), "OFF");
  assert.equal(displayValue(cab[2].scale, 5000), 5000);
  assert.equal(rawValue(cab[1].scale, "OFF"), 0);
  assert.throws(() => rawValue(cab[1].scale, 700));
  const custom = paramDefs(9, 1);
  assert.equal(custom.length, 15);
  assert.equal(displayValue(custom[2].scale, 8), 1); // Q 1.0
  assert.equal(paramDefs(7, 7).length, 5); // Crystal: Depth + Rate
});
