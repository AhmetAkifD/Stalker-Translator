// A raw PS1 disc image (2352-byte Mode 2 sectors, ISO9660) stored at an offset inside alldata.bin.
// `overlay` (Map lba -> 2352-byte sector) lets callers read the disc as it was before our patch.
import fs from 'node:fs';

export const SECTOR = 2352;

// ---- CD-ROM Mode 2 EDC/ECC (as in ECM by Neill Corlett) ----
const eccF = new Uint8Array(256), eccB = new Uint8Array(256), edcLut = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  const j = (i << 1) ^ (i & 0x80 ? 0x11d : 0);
  eccF[i] = j & 0xff; eccB[i ^ eccF[i]] = i;
  let e = i;
  for (let k = 0; k < 8; k++) e = (e >>> 1) ^ (e & 1 ? 0xd8018001 : 0);
  edcLut[i] = e >>> 0;
}
function edc(buf, start, len) {
  let e = 0;
  for (let i = start; i < start + len; i++) e = (e >>> 8) ^ edcLut[(e ^ buf[i]) & 0xff];
  return e >>> 0;
}
function eccBlock(s, base, majorCount, minorCount, majorMult, minorInc, dest) {
  const size = majorCount * minorCount;
  for (let major = 0; major < majorCount; major++) {
    let index = (major >> 1) * majorMult + (major & 1), a = 0, b = 0;
    for (let minor = 0; minor < minorCount; minor++) {
      const t = s[base + index];
      index += minorInc; if (index >= size) index -= size;
      a ^= t; b ^= t; a = eccF[a];
    }
    a = eccB[eccF[a] ^ b];
    s[dest + major] = a; s[dest + major + majorCount] = a ^ b;
  }
}
// Recomputes EDC/ECC of a Mode 2 sector in place (form 2 when submode bit 5 is set).
export function fixSector(s) {
  if (s[0x12] & 0x20) { s.writeUInt32LE(edc(s, 0x10, 0x91c), 0x92c); return s; }
  s.writeUInt32LE(edc(s, 0x10, 0x808), 0x818);
  const addr = Buffer.from(s.subarray(12, 16));
  s.fill(0, 12, 16);
  eccBlock(s, 0xc, 86, 24, 2, 86, 0x81c);
  eccBlock(s, 0xc, 52, 43, 86, 88, 0x8c8);
  addr.copy(s, 12);
  return s;
}

export class Disc {
  constructor(binPath, base, size, { writable = false, overlay = null } = {}) {
    if (size % SECTOR) throw new Error('Disk imajı boyutu sektörün katı değil.');
    this.base = base; this.sectors = size / SECTOR; this.overlay = overlay;
    this.fd = fs.openSync(binPath, writable ? 'r+' : 'r');
  }
  close() { fs.closeSync(this.fd); }
  rawCurrent(lba) {
    if (lba < 0 || lba >= this.sectors) throw new Error('Sektör disk dışında: ' + lba);
    const b = Buffer.alloc(SECTOR);
    fs.readSync(this.fd, b, 0, SECTOR, this.base + lba * SECTOR);
    return b;
  }
  raw(lba) { return this.overlay?.get(lba) || this.rawCurrent(lba); }
  data(lba) { return this.raw(lba).subarray(24, 24 + 2048); }
  writeRaw(lba, b) {
    if (b.length !== SECTOR || lba < 0 || lba >= this.sectors) throw new Error('Geçersiz sektör yazımı: ' + lba);
    fs.writeSync(this.fd, b, 0, SECTOR, this.base + lba * SECTOR);
  }
  readFile(lba, size) {
    const n = Math.ceil(size / 2048), out = Buffer.alloc(n * 2048);
    const BATCH = 512, raw = Buffer.alloc(BATCH * SECTOR);
    for (let i = 0; i < n; i += BATCH) {
      const k = Math.min(BATCH, n - i);
      if (lba + i + k > this.sectors) throw new Error('Dosya disk dışına taşıyor.');
      fs.readSync(this.fd, raw, 0, k * SECTOR, this.base + (lba + i) * SECTOR);
      for (let j = 0; j < k; j++) {
        const ov = this.overlay?.get(lba + i + j);
        (ov || raw.subarray(j * SECTOR, (j + 1) * SECTOR)).copy(out, (i + j) * 2048, 24, 24 + 2048);
      }
    }
    return out.subarray(0, size);
  }
  // [{ path, lba, size, dirLba, recOff }] of every file on the disc.
  list() {
    const pvd = this.data(16);
    if (pvd.toString('latin1', 1, 6) !== 'CD001') throw new Error('Disk imajında ISO9660 bulunamadı.');
    const out = [];
    const walk = (lba, size, prefix, depth) => {
      if (depth > 8) return;
      for (let s = 0; s < Math.ceil(size / 2048); s++) {
        const b = this.data(lba + s);
        let o = 0;
        while (o < 2048 && b[o]) {
          const rl = b[o], nl = b[o + 32], name = b.toString('latin1', o + 33, o + 33 + nl);
          const elba = b.readUInt32LE(o + 2), esz = b.readUInt32LE(o + 10);
          if (!(nl === 1 && b[o + 33] <= 1)) {
            if (b[o + 25] & 2) walk(elba, esz, prefix + name + '/', depth + 1);
            else out.push({ path: prefix + name, lba: elba, size: esz, dirLba: lba + s, recOff: o });
          }
          o += rl;
        }
      }
    };
    walk(pvd.readUInt32LE(158), pvd.readUInt32LE(166), '/', 0);
    return out;
  }
}

export function setDirRecord(dirData, recOff, lba, size) {
  dirData.writeUInt32LE(lba, recOff + 2); dirData.writeUInt32BE(lba, recOff + 6);
  dirData.writeUInt32LE(size, recOff + 10); dirData.writeUInt32BE(size, recOff + 14);
}
