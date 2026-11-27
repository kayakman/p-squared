// User files in the pedal: impulse responses (GIR) and captures (GNR), 10 slots each.
//
//   0x65 [type, first u16, last u16]        -> 0x66  slot list (see decodeFiles)
//   0x63 [type, slot u16, frame u32]        -> 0x64  [type, slot u16, status, total u32, frame u32, len u16, data]
//                                                    frame 0 carries the name, frames 1.. the data
//   0x61 [type, slot u16, total u32, frame u32, len u16, data]  -> 0x62 [status]
//                                                    frame 0 carries the name, then 400-byte chunks
//   0x67 [type, slot u16, action 1, name]   -> 0x68  delete (byte 3 of the reply: 1 = done)

import { assertFileWritable } from "./config.js";
import { L } from "./i18n.js";
import { P2 } from "./device.js";
import { decodeFiles } from "./preset.js";

export const FILE_KINDS: Record<string, { type: number; label: string }> = {
  gir: { type: 1, label: "IR (GIR)" },
  drive: { type: 2, label: "GNR Drive" },
  preamp: { type: 3, label: "GNR Pre-Amp" },
  entire: { type: 4, label: "GNR Entire Amp" },
};

export function fileKind(kind: string) {
  const k = FILE_KINDS[kind.toLowerCase()];
  if (!k) throw new Error(L(`Tipo de fichero desconocido: "${kind}". Usa: ${Object.keys(FILE_KINDS).join(", ")}`, `Unknown file kind: "${kind}". Use: ${Object.keys(FILE_KINDS).join(", ")}`));
  return k;
}

export function checkSlot(slot: number) {
  if (!Number.isInteger(slot) || slot < 1 || slot > 10) throw new Error(L(`Hueco ${slot} fuera de rango (1-10).`, `Slot ${slot} out of range (1-10).`));
}

/** Names like the official tools accept: printable ASCII, up to 50 characters. */
export function cleanName(name: string) {
  const n = name.replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
  if (!n) throw new Error(L("El nombre del fichero no puede quedar vacío.", "The file name cannot be empty."));
  return n;
}

export async function listFiles(p2: P2, kind: string) {
  return decodeFiles(await p2.read("fileInfo", [fileKind(kind).type, 1, 0, 10, 0]));
}

const u16 = (n: number) => [n & 0xff, n >> 8];
const u32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];

/** Downloads a user file. */
export async function downloadFile(p2: P2, kind: string, slot: number) {
  const { type } = fileKind(kind);
  checkSlot(slot);
  const frame = (i: number) => p2.read("fileRead", [type, ...u16(slot), ...u32(i)], 3000);
  const first = await frame(0);
  if (first.length < 14 || first[3] === 0) throw new Error(L(`El hueco ${slot} de ${FILE_KINDS[kind].label} está vacío.`, `${FILE_KINDS[kind].label} slot ${slot} is empty.`));
  const total = first.readUInt32LE(4);
  const name = first.subarray(14, 14 + first.readUInt16LE(12)).toString("latin1").replace(/\0+$/, "");
  const chunks: Buffer[] = [];
  for (let i = 1; i < total; i++) {
    const f = await frame(i);
    if (f.readUInt32LE(8) !== i) throw new Error(L(`Trama ${i} desordenada al bajar el fichero.`, `Frame ${i} out of order while downloading the file.`));
    chunks.push(Buffer.from(f.subarray(14, 14 + f.readUInt16LE(12))));
  }
  return { kind, slot, name, data: Buffer.concat(chunks) };
}

/** Uploads a user file into a slot (the pedal replaces what was there). */
export async function uploadFile(p2: P2, kind: string, slot: number, name: string, data: Buffer, onProgress?: (done: number, total: number) => void) {
  const { type } = fileKind(kind);
  checkSlot(slot);
  assertFileWritable(kind, slot);
  const nameBytes = [...Buffer.from(cleanName(name), "latin1")];
  if (!data.length) throw new Error(L("El fichero está vacío.", "The file is empty."));
  const CHUNK = 400;
  const total = Math.ceil(data.length / CHUNK) + 1;
  p2.armFileWrite(kind, slot);
  try {
    for (let i = 0; i < total; i++) {
      const body = i === 0 ? nameBytes : [...data.subarray((i - 1) * CHUNK, i * CHUNK)];
      const payload = [type, ...u16(slot), ...u32(total), ...u32(i), ...u16(body.length), ...body];
      let ok = false;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try {
          const r = await p2.request(0x61, payload, 0x62, 1500);
          if (r[0] === 0) throw new Error(L(`el pedal rechazó la trama ${i + 1}/${total}`, `the pedal rejected frame ${i + 1}/${total}`));
          ok = true;
        } catch (e) {
          if (attempt === 2) throw new Error(L(`Subida interrumpida: ${(e as Error).message}`, `Upload interrupted: ${(e as Error).message}`));
        }
      }
      onProgress?.(i + 1, total);
    }
  } finally {
    p2.disarmFileWrite();
  }
}

/** Deletes a user file. */
export async function deleteFile(p2: P2, kind: string, slot: number) {
  const { type } = fileKind(kind);
  checkSlot(slot);
  assertFileWritable(kind, slot);
  const current = (await listFiles(p2, kind)).find((f) => f.slot === slot);
  if (!current?.used) throw new Error(L(`El hueco ${slot} de ${FILE_KINDS[kind].label} ya está vacío.`, `${FILE_KINDS[kind].label} slot ${slot} is already empty.`));
  p2.armFileWrite(kind, slot);
  try {
    const r = await p2.request(0x67, [type, ...u16(slot), 1, ...Buffer.from(current.name.slice(0, 50), "latin1")], 0x68, 3000);
    if (r[3] !== 1) throw new Error(L("El pedal no confirmó el borrado.", "The pedal did not confirm the deletion."));
  } finally {
    p2.disarmFileWrite();
  }
  return current;
}

// --- WAV impulse responses -----------------------------------------------------

/**
 * Turns a WAV impulse response into what the pedal stores for a GIR slot, as the
 * official tools do: first channel at 44.1 kHz, first 1024 samples, float32 LE.
 */
export function wavToIr(wav: Buffer): Buffer {
  if (wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") throw new Error(L("No es un fichero WAV.", "Not a WAV file."));
  let o = 12, fmt: { format: number; channels: number; rate: number; bits: number } | null = null, data: Buffer | null = null;
  while (o + 8 <= wav.length) {
    const id = wav.toString("latin1", o, o + 4), size = wav.readUInt32LE(o + 4);
    const body = wav.subarray(o + 8, o + 8 + size);
    if (id === "fmt ") {
      let format = body.readUInt16LE(0);
      if (format === 0xfffe && body.length >= 26) format = body.readUInt16LE(24); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, channels: body.readUInt16LE(2), rate: body.readUInt32LE(4), bits: body.readUInt16LE(14) };
    } else if (id === "data") data = body;
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error(L("WAV sin datos de audio.", "WAV without audio data."));
  const bytes = fmt.bits / 8, step = bytes * fmt.channels, n = Math.floor(data.length / step);
  const sample = (i: number) => {
    const p = i * step;
    if (fmt!.format === 3 && fmt!.bits === 32) return data!.readFloatLE(p);
    if (fmt!.format === 3 && fmt!.bits === 64) return data!.readDoubleLE(p);
    if (fmt!.format !== 1) throw new Error(L(`Formato WAV no admitido (${fmt!.format}).`, `Unsupported WAV format (${fmt!.format}).`));
    if (fmt!.bits === 16) return data!.readInt16LE(p) / 32768;
    if (fmt!.bits === 24) return data!.readIntLE(p, 3) / 8388608;
    if (fmt!.bits === 32) return data!.readInt32LE(p) / 2147483648;
    if (fmt!.bits === 8) return (data![p] - 128) / 128;
    throw new Error(L(`WAV de ${fmt!.bits} bits no admitido.`, `${fmt!.bits}-bit WAV not supported.`));
  };
  const src = Float64Array.from({ length: n }, (_, i) => sample(i));
  const out = Buffer.alloc(1024 * 4);
  const ratio = fmt.rate / 44100;
  for (let k = 0; k < 1024; k++) {
    out.writeFloatLE(ratio === 1 ? (src[k] ?? 0) : resampleAt(src, k * ratio, Math.min(1, 1 / ratio)), k * 4);
  }
  return out;
}

const sinc = (z: number) => (z === 0 ? 1 : Math.sin(Math.PI * z) / (Math.PI * z));

/** Lanczos (a = 16) interpolation at fractional position x; `cut` < 1 low-passes when downsampling. */
function resampleAt(src: Float64Array, x: number, cut: number) {
  const a = 16;
  let sum = 0;
  for (let i = Math.floor(x) - a + 1; i <= Math.floor(x) + a; i++) {
    if (i < 0 || i >= src.length) continue;
    const d = x - i;
    if (Math.abs(d) >= a) continue;
    sum += src[i] * cut * sinc(d * cut) * sinc(d / a);
  }
  return sum;
}

// --- the pedal's own full backup (as Prime Studio's "Backup") -------------------

/** Reads the pedal's full backup: 0xA3 [0] gives the frame count, 0xA3 [n] each frame. */
export async function deviceBackup(p2: P2, onProgress?: (done: number, total: number) => void) {
  const head = await p2.read("deviceBackup", [0, 0], 3000);
  const total = head.readUInt16LE(0);
  if (!total) throw new Error(L("El pedal no tiene datos de copia.", "The pedal has no backup data."));
  const frames: Buffer[] = [];
  for (let i = 1; i <= total; i++) {
    const f = await p2.read("deviceBackup", [i & 0xff, i >> 8], 3000);
    if (f.readUInt16LE(0) !== i) throw new Error(L(`Trama ${i} desordenada en la copia del pedal.`, `Frame ${i} out of order in the pedal backup.`));
    frames.push(Buffer.from(f.subarray(4, 4 + f.readUInt16LE(2))));
    onProgress?.(i, total);
  }
  return { total, frames };
}
