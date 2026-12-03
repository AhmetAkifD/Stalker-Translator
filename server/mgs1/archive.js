// METAL GEAR SOLID (Master Collection) archive: windata/alldata.psb.m (index) + windata/alldata.bin.
// Files are "mdf" blobs: "mdf\0" + u32 LE unpacked size + zlib data XOR a key stream.
// Key stream: MT19937 init_by_array(md5(key + lower-case file name) as 4 x u32 LE), outputs as LE bytes,
// repeating every 64 bytes. The index is a PSB: { file_info: { path: [offset, size] } }.
// The PS1 disc images inside alldata.bin (system/roms/*.BIN) are stored raw, without mdf.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const MDF_KEY = '25G/xpvTbsb+6';
const KEY_LEN = 64;

function mtKeyBytes(seedStr, n) {
  const N = 624, M = 397;
  const h = crypto.createHash('md5').update(Buffer.from(seedStr, 'utf8')).digest();
  const key = [0, 4, 8, 12].map((o) => h.readUInt32LE(o));
  const mt = new Uint32Array(N);
  mt[0] = 19650218;
  for (let i = 1; i < N; i++) { const p = mt[i - 1] ^ (mt[i - 1] >>> 30); mt[i] = (Math.imul(p, 1812433253) + i) >>> 0; }
  let i = 1, j = 0;
  for (let k = N; k; k--) {
    const p = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = ((mt[i] ^ Math.imul(p, 1664525)) + key[j] + j) >>> 0; i++; j++;
    if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
    if (j >= key.length) j = 0;
  }
  for (let k = N - 1; k; k--) {
    const p = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = ((mt[i] ^ Math.imul(p, 1566083941)) - i) >>> 0; i++;
    if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
  }
  mt[0] = 0x80000000;
  const out = Buffer.alloc(Math.ceil(n / 4) * 4);
  let idx = N;
  for (let o = 0; o < out.length; o += 4) {
    if (idx >= N) {
      for (let k = 0; k < N; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % N] & 0x7fffffff);
        mt[k] = mt[(k + M) % N] ^ (y >>> 1) ^ ((y & 1) ? 0x9908b0df : 0);
      }
      idx = 0;
    }
    let v = mt[idx++];
    v ^= v >>> 11; v ^= (v << 7) & 0x9d2c5680; v ^= (v << 15) & 0xefc60000; v ^= v >>> 18;
    out.writeUInt32LE(v >>> 0, o);
  }
  return out.subarray(0, n);
}

export function decodeMdf(buf, fileName) {
  if (buf.toString('latin1', 0, 4) !== 'mdf\0') throw new Error('MDF dosyası değil: ' + fileName);
  const size = buf.readUInt32LE(4);
  const ks = mtKeyBytes(MDF_KEY + path.basename(fileName).toLowerCase(), KEY_LEN);
  const data = Buffer.from(buf.subarray(8));
  for (let i = 0; i < data.length; i++) data[i] ^= ks[i % KEY_LEN];
  const out = zlib.inflateSync(data);
  if (out.length !== size) throw new Error('MDF boyutu tutmuyor: ' + fileName);
  return out;
}

// The other way round, stored without compression (zlib level 0), as M2's small patch files are.
// size: the length the archive entry must keep; anything else is an error.
export function encodeMdf(data, fileName, size) {
  const z = zlib.deflateSync(data, { level: 0 });
  const ks = mtKeyBytes(MDF_KEY + path.basename(fileName).toLowerCase(), KEY_LEN);
  for (let i = 0; i < z.length; i++) z[i] ^= ks[i % KEY_LEN];
  const head = Buffer.alloc(8); head.write('mdf\0', 0, 'latin1'); head.writeUInt32LE(data.length, 4);
  const out = Buffer.concat([head, z]);
  if (size !== undefined && out.length !== size) throw new Error(`İç hata: ${fileName} aynı boyutta yazılamıyor (${out.length} / ${size}).`);
  return out;
}

// ---- minimal PSB reader ----
const readUInt = (b, o, n) => { let v = 0; for (let i = 0; i < n; i++) v += b[o + i] * 2 ** (8 * i); return v; };
const readInt = (b, o, n) => { let v = readUInt(b, o, n); if (n && b[o + n - 1] & 0x80) v -= 2 ** (8 * n); return v; };
function readArray(b, o) {
  const t = b[o];
  if (t < 0x0d || t > 0x14) throw new Error('PSB dizisi bekleniyordu');
  const cn = t - 0x0c, count = readUInt(b, o + 1, cn), es = b[o + 1 + cn] - 0x0c, start = o + 2 + cn;
  const arr = new Array(count);
  for (let i = 0; i < count; i++) arr[i] = readUInt(b, start + i * es, es);
  return { arr, end: start + count * es };
}
export function parsePsb(b) {
  if (b.toString('latin1', 0, 4) !== 'PSB\0') throw new Error('PSB dosyası değil');
  const off = (i) => b.readUInt32LE(8 + i * 4);
  const [names0, strings0, stringsData, , , , entries] = [off(1), off(2), off(3), off(4), off(5), off(6), off(7)];
  let r = readArray(b, names0); const charset = r.arr;
  r = readArray(b, r.end); const nameData = r.arr;
  r = readArray(b, r.end); const nameIdx = r.arr;
  const names = nameIdx.map((index) => {
    const bytes = []; let chr = nameData[index];
    while (chr !== 0) { const code = nameData[chr]; bytes.push(chr - charset[code]); chr = code; }
    return Buffer.from(bytes.reverse()).toString('utf8');
  });
  const strings = readArray(b, strings0).arr.map((so) => { const s = stringsData + so; return b.toString('utf8', s, b.indexOf(0, s)); });
  const val = (o) => {
    const t = b[o];
    if (t <= 1) return null;
    if (t === 2) return false;
    if (t === 3) return true;
    if (t >= 4 && t <= 0x0c) return readInt(b, o + 1, t - 4);
    if (t >= 0x0d && t <= 0x14) return readArray(b, o).arr;
    if (t >= 0x15 && t <= 0x18) return strings[readUInt(b, o + 1, t - 0x14)];
    if (t >= 0x19 && t <= 0x1c) return { $res: readUInt(b, o + 1, t - 0x18) };
    if (t === 0x1d) return 0;
    if (t === 0x1e) return b.readFloatLE(o + 1);
    if (t === 0x1f) return b.readDoubleLE(o + 1);
    if (t === 0x20) { const offs = readArray(b, o + 1); return offs.arr.map((x) => val(offs.end + x)); }
    if (t === 0x21) {
      const ni = readArray(b, o + 1), offs = readArray(b, ni.end), obj = {};
      ni.arr.forEach((n, i) => { obj[names[n]] = val(offs.end + offs.arr[i]); });
      return obj;
    }
    if (t >= 0x22 && t <= 0x25) return { $xres: readUInt(b, o + 1, t - 0x21) };
    throw new Error('PSB: bilinmeyen tür ' + t);
  };
  return val(entries);
}

const indexCache = new Map(); // psbPath -> { mtimeMs, size, hash, files }

// { files: { path: [offset, size] }, hash } of the archive index (cached until the file changes).
export function loadIndex(windataDir) {
  const psbPath = path.join(windataDir, 'alldata.psb.m');
  const st = fs.statSync(psbPath);
  const cached = indexCache.get(psbPath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return cached;
  const raw = fs.readFileSync(psbPath);
  const root = parsePsb(decodeMdf(raw, 'alldata.psb.m'));
  if (root?.id !== 'archive' || !root.file_info) throw new Error('alldata.psb.m beklenen arşiv dizini değil.');
  const entry = { mtimeMs: st.mtimeMs, size: st.size, hash: crypto.createHash('sha1').update(raw).digest('hex'), files: root.file_info };
  indexCache.set(psbPath, entry);
  return entry;
}
