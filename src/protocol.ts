// Framing for the Prime P2 HID protocol. See docs/protocolo.md.
//
// Packet:  AA 55 | len (u16 LE) | cmd (u8) | payload | crc (u16 BE)
// len counts cmd + payload. The CRC covers the two length bytes, cmd and payload.

export const HEADER = [0xaa, 0x55];

// CRC-16, polynomial 0x1021, MSB first, init 0x0000, final XOR 0xFFFF.
export function crc16(bytes: ArrayLike<number>): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] & 0xff) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc ^ 0xffff;
}

export function encodePacket(cmd: number, payload: ArrayLike<number> = []): Buffer {
  const len = 1 + payload.length;
  const body = Buffer.alloc(2 + len);
  body.writeUInt16LE(len, 0);
  body[2] = cmd;
  Buffer.from(Array.from(payload)).copy(body, 3);
  const crc = crc16(body);
  return Buffer.concat([Buffer.from(HEADER), body, Buffer.from([crc >> 8, crc & 0xff])]);
}

export interface Packet {
  cmd: number;
  payload: Buffer;
}

// Reassembles packets from a stream of HID input reports. Reports carry
// padding and may split a packet, so we scan for the header and validate CRC.
export class PacketReader {
  private buf = Buffer.alloc(0);

  push(chunk: Buffer): Packet[] {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out: Packet[] = [];
    for (;;) {
      const start = this.buf.indexOf(Buffer.from(HEADER));
      if (start < 0) {
        this.buf = this.buf.subarray(Math.max(0, this.buf.length - 1));
        return out;
      }
      if (this.buf.length < start + 4) return out;
      const len = this.buf.readUInt16LE(start + 2);
      const total = 4 + len + 2;
      if (this.buf.length < start + total) {
        // A bogus header inside padding could claim a huge length; bound the wait.
        if (len > 0x4000) this.buf = this.buf.subarray(start + 2);
        else return out;
        continue;
      }
      const body = this.buf.subarray(start + 2, start + 4 + len);
      const crc = this.buf.readUInt16BE(start + 4 + len);
      if (crc16(body) === crc && len >= 1) {
        out.push({ cmd: body[2], payload: Buffer.from(body.subarray(3)) });
        this.buf = this.buf.subarray(start + total);
      } else {
        this.buf = this.buf.subarray(start + 2);
      }
    }
  }
}

// HID output report for a packet: a length byte followed by the packet bytes.
// node-hid wants a leading report-ID byte (0, the device has no report IDs).
// Packets longer than 1023 bytes are split across several reports.
export function toReports(packet: Buffer): number[][] {
  const reports: number[][] = [];
  for (let i = 0; i < packet.length; i += 1023) {
    const part = packet.subarray(i, i + 1023);
    reports.push([0x00, part.length, ...part]);
  }
  return reports;
}
