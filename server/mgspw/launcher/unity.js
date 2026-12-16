// Just enough of Unity's file formats to change objects inside the launcher's asset bundles:
//   UnityFS bundle  - big-endian header, block/directory info, LZ4 blocks; written back uncompressed
//   SerializedFile  - (format 22) types with type trees, object table, object data
//   type tree       - generic read / write of an object by its type tree (MonoBehaviour tables, fonts)
// The launcher's Addressables catalog checks each bundle by CRC32 of its decompressed data stream
// (bundleCrc() below) and by file size.
import zlib from 'node:zlib';
import { COMMON_STRINGS } from './commonStrings.js';

// ---- LZ4 block ----
function lz4Decompress(src, size) {
  const out = Buffer.alloc(size);
  let i = 0, o = 0;
  while (i < src.length) {
    const token = src[i++];
    let lit = token >> 4;
    if (lit === 15) { let b; do { b = src[i++]; lit += b; } while (b === 255); }
    src.copy(out, o, i, i + lit); i += lit; o += lit;
    if (i >= src.length) break;
    const off = src[i] | (src[i + 1] << 8); i += 2;
    let len = token & 15;
    if (len === 15) { let b; do { b = src[i++]; len += b; } while (b === 255); }
    len += 4;
    for (let k = 0; k < len; k++, o++) out[o] = out[o - off];
  }
  if (o !== size) throw new Error('LZ4: unexpected size');
  return out;
}

const cstr = (b, i) => { const j = b.indexOf(0, i); return [b.toString('utf8', i, j), j + 1]; };

// ---- UnityFS ----
export function readBundle(buf) {
  let [sig, i] = cstr(buf, 0);
  if (sig !== 'UnityFS') throw new Error('UnityFS paketi değil.');
  const version = buf.readUInt32BE(i); i += 4;
  let playerVersion, engineVersion;
  [playerVersion, i] = cstr(buf, i);
  [engineVersion, i] = cstr(buf, i);
  i += 8; // total size (u64)
  const cInfo = buf.readUInt32BE(i), uInfo = buf.readUInt32BE(i + 4), flags = buf.readUInt32BE(i + 8); i += 12;
  if (version >= 7) i = (i + 15) & ~15;
  let infoRaw;
  if (flags & 0x80) infoRaw = buf.subarray(buf.length - cInfo);
  else { infoRaw = buf.subarray(i, i + cInfo); i += cInfo; }
  const comp = flags & 0x3f;
  const info = comp === 0 ? infoRaw : decompressBlock(infoRaw, uInfo, comp);
  if (flags & 0x200) i = (i + 15) & ~15;
  let r = 16;
  const nBlocks = info.readUInt32BE(r); r += 4;
  const parts = [];
  for (let k = 0; k < nBlocks; k++) {
    const u = info.readUInt32BE(r), c = info.readUInt32BE(r + 4), f = info.readUInt16BE(r + 8); r += 10;
    const d = buf.subarray(i, i + c); i += c;
    parts.push((f & 0x3f) === 0 ? d : decompressBlock(d, u, f & 0x3f));
  }
  const nNodes = info.readUInt32BE(r); r += 4;
  const nodes = [];
  for (let k = 0; k < nNodes; k++) {
    const offset = Number(info.readBigUInt64BE(r)), size = Number(info.readBigUInt64BE(r + 8)), nflags = info.readUInt32BE(r + 16);
    let name; [name, r] = cstr(info, r + 20);
    nodes.push({ offset, size, flags: nflags, name });
  }
  const data = Buffer.concat(parts);
  return { version, playerVersion, engineVersion, flags, nodes, data, files: nodes.map((n) => ({ name: n.name, flags: n.flags, data: data.subarray(n.offset, n.offset + n.size) })) };
}

function decompressBlock(d, size, comp) {
  if (comp === 2 || comp === 3) return lz4Decompress(d, size);
  if (comp === 0) return d;
  throw new Error(`Desteklenmeyen sıkıştırma: ${comp}`);
}

// Writes the bundle back with the given files, uncompressed (Unity loads uncompressed bundles as well).
export function writeBundle(bundle, files) {
  const BLOCK = 0x20000;
  const data = Buffer.concat(files.map((f) => f.data));
  const blocks = [];
  for (let o = 0; o < data.length; o += BLOCK) blocks.push(Math.min(BLOCK, data.length - o));
  if (!blocks.length) blocks.push(0);
  const names = files.map((f) => Buffer.from(f.name + '\0', 'utf8'));
  const infoLen = 16 + 4 + 10 * blocks.length + 4 + files.reduce((s, f, k) => s + 20 + names[k].length, 0);
  const info = Buffer.alloc(infoLen);
  let r = 16;
  info.writeUInt32BE(blocks.length, r); r += 4;
  for (const b of blocks) { info.writeUInt32BE(b, r); info.writeUInt32BE(b, r + 4); info.writeUInt16BE(0, r + 8); r += 10; }
  info.writeUInt32BE(files.length, r); r += 4;
  let off = 0;
  files.forEach((f, k) => {
    info.writeBigUInt64BE(BigInt(off), r); info.writeBigUInt64BE(BigInt(f.data.length), r + 8); info.writeUInt32BE(f.flags, r + 16);
    names[k].copy(info, r + 20); r += 20 + names[k].length; off += f.data.length;
  });
  const flags = (bundle.flags & ~0x3f & ~0x80) | 0x40; // no compression, directory info right after the header
  const headParts = [Buffer.from('UnityFS\0'), u32be(bundle.version), Buffer.from(bundle.playerVersion + '\0'), Buffer.from(bundle.engineVersion + '\0')];
  let headLen = headParts.reduce((s, b) => s + b.length, 0) + 8 + 12;
  const pad1 = bundle.version >= 7 ? ((headLen + 15) & ~15) - headLen : 0;
  let pos = headLen + pad1 + info.length;
  const pad2 = flags & 0x200 ? ((pos + 15) & ~15) - pos : 0;
  const total = pos + pad2 + data.length;
  const sizes = Buffer.alloc(20);
  sizes.writeBigUInt64BE(BigInt(total), 0); sizes.writeUInt32BE(info.length, 8); sizes.writeUInt32BE(info.length, 12); sizes.writeUInt32BE(flags, 16);
  return Buffer.concat([...headParts, sizes, Buffer.alloc(pad1), info, Buffer.alloc(pad2), data]);
}
const u32be = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };

// The value the Addressables catalog checks: CRC32 of the decompressed data stream.
export const bundleCrc = (bundle) => zlib.crc32(bundle.data) >>> 0;
export const fileCrc = (files) => zlib.crc32(Buffer.concat(files.map((f) => f.data))) >>> 0;

// ---- SerializedFile (format 22) ----
class Reader {
  constructor(buf, pos = 0) { this.b = buf; this.p = pos; }
  u8() { return this.b[this.p++]; }
  i16() { const v = this.b.readInt16LE(this.p); this.p += 2; return v; }
  u32() { const v = this.b.readUInt32LE(this.p); this.p += 4; return v; }
  i32() { const v = this.b.readInt32LE(this.p); this.p += 4; return v; }
  i64() { const v = this.b.readBigInt64LE(this.p); this.p += 8; return v; }
  u64() { const v = this.b.readBigUInt64LE(this.p); this.p += 8; return v; }
  bytes(n) { const v = this.b.subarray(this.p, this.p + n); this.p += n; return v; }
  str() { const [s, n] = cstr(this.b, this.p); this.p = n; return s; }
  align(n = 4) { this.p = (this.p + n - 1) & ~(n - 1); }
}

export function parseSerialized(buf) {
  const h = new Reader(buf);
  h.p = 8;
  const version = buf.readUInt32BE(8);
  if (version < 22) throw new Error(`SerializedFile sürümü ${version} desteklenmiyor.`);
  h.p = 16;
  const bigEndian = buf[16];
  if (bigEndian) throw new Error('Big-endian SerializedFile desteklenmiyor.');
  const metadataSize = buf.readUInt32BE(20);
  const dataOffset = Number(buf.readBigUInt64BE(32));
  const m = new Reader(buf, 48);
  m.str(); m.i32(); // unity version, platform
  const typeTreeEnabled = m.u8() !== 0;
  const types = [];
  const nTypes = m.i32();
  for (let t = 0; t < nTypes; t++) types.push(readType(m, typeTreeEnabled, false));
  const nObjects = m.i32();
  const objects = [];
  for (let k = 0; k < nObjects; k++) {
    m.align(4);
    const pathId = m.i64();
    const startAt = m.p; const byteStart = Number(m.u64());
    const byteSize = m.u32(); const typeId = m.i32();
    objects.push({ pathId, byteStart, byteSize, typeId, tableAt: startAt, type: types[typeId] });
  }
  return { buf, version, metadataSize, dataOffset, types, objects };
}

function readType(m, typeTreeEnabled, isRef) {
  const classId = m.i32();
  const stripped = m.u8();
  const scriptIndex = m.i16();
  if ((isRef && scriptIndex >= 0) || classId === 114) m.bytes(16);
  m.bytes(16);
  let nodes = null;
  if (typeTreeEnabled) {
    const nNodes = m.i32(), strSize = m.i32();
    const raw = [];
    for (let k = 0; k < nNodes; k++) {
      raw.push({ version: m.b.readUInt16LE(m.p), level: m.b[m.p + 2], typeFlags: m.b[m.p + 3], typeOff: m.b.readUInt32LE(m.p + 4), nameOff: m.b.readUInt32LE(m.p + 8), byteSize: m.b.readInt32LE(m.p + 12), index: m.b.readInt32LE(m.p + 16), metaFlag: m.b.readInt32LE(m.p + 20) });
      m.p += 32;
    }
    const strs = m.bytes(strSize);
    const name = (off) => (off & 0x80000000 ? COMMON_STRINGS[String(off & 0x7fffffff)] : cstr(strs, off)[0]);
    nodes = raw.map((n) => ({ ...n, type: name(n.typeOff), name: name(n.nameOff) }));
    if (isRef) { m.str(); m.str(); m.str(); } else { const n = m.i32(); m.bytes(4 * n); }
  }
  return { classId, stripped, scriptIndex, nodes: nodes && buildTree(nodes) };
}

function buildTree(flat) {
  const root = { ...flat[0], children: [] };
  const stack = [root];
  for (let k = 1; k < flat.length; k++) {
    const n = { ...flat[k], children: [] };
    while (stack.length > n.level) stack.pop();
    stack[stack.length - 1].children.push(n);
    stack.push(n);
  }
  return root;
}

export const objectData = (sf, obj) => sf.buf.subarray(sf.dataOffset + obj.byteStart, sf.dataOffset + obj.byteStart + obj.byteSize);

// Rebuilds the file with new data for some objects (Map(pathId -> Buffer)); objects keep their order,
// each object starts on a 16-byte boundary as in Unity's files.
export function rebuildSerialized(sf, replaced) {
  const order = [...sf.objects].sort((a, b) => a.byteStart - b.byteStart);
  const chunks = [];
  let pos = 0;
  const meta = Buffer.from(sf.buf.subarray(0, sf.dataOffset));
  for (const o of order) {
    const pad = ((pos + 15) & ~15) - pos;
    if (pad) chunks.push(Buffer.alloc(pad));
    pos += pad;
    const data = replaced.get(o.pathId) || objectData(sf, o);
    meta.writeBigUInt64LE(BigInt(pos), o.tableAt);
    meta.writeUInt32LE(data.length, o.tableAt + 8);
    chunks.push(data);
    pos += data.length;
  }
  const out = Buffer.concat([meta, ...chunks]);
  out.writeBigUInt64BE(BigInt(out.length), 24); // file size
  return out;
}

// ---- type tree values ----
const PRIM = {
  SInt8: [1, 'readInt8', 'writeInt8'], UInt8: [1, 'readUInt8', 'writeUInt8'], char: [1, 'readUInt8', 'writeUInt8'], bool: [1, 'readUInt8', 'writeUInt8'],
  SInt16: [2, 'readInt16LE', 'writeInt16LE'], short: [2, 'readInt16LE', 'writeInt16LE'], UInt16: [2, 'readUInt16LE', 'writeUInt16LE'], 'unsigned short': [2, 'readUInt16LE', 'writeUInt16LE'],
  SInt32: [4, 'readInt32LE', 'writeInt32LE'], int: [4, 'readInt32LE', 'writeInt32LE'], UInt32: [4, 'readUInt32LE', 'writeUInt32LE'], 'unsigned int': [4, 'readUInt32LE', 'writeUInt32LE'], Type: [4, 'readInt32LE', 'writeInt32LE'],
  float: [4, 'readFloatLE', 'writeFloatLE'], double: [8, 'readDoubleLE', 'writeDoubleLE'],
  SInt64: [8, 'readBigInt64LE', 'writeBigInt64LE'], 'long long': [8, 'readBigInt64LE', 'writeBigInt64LE'], UInt64: [8, 'readBigUInt64LE', 'writeBigUInt64LE'], 'unsigned long long': [8, 'readBigUInt64LE', 'writeBigUInt64LE'], FileSize: [8, 'readBigUInt64LE', 'writeBigUInt64LE'],
};
const ALIGN = 0x4000;
const isArrayNode = (n) => n.children.length === 1 && n.children[0].type === 'Array' || n.type === 'Array';

export function readTree(tree, buf) {
  const r = new Reader(buf);
  const value = readNode(tree, r);
  if (r.p !== buf.length) throw new Error(`Type tree okuması eksik: ${r.p}/${buf.length}`);
  return value;
}

function readNode(n, r) {
  let v;
  if (n.type === 'string') {
    const len = r.i32(); v = r.b.toString('utf8', r.p, r.p + len); r.p += len;
    if ((n.metaFlag | (n.children[0]?.metaFlag || 0)) & ALIGN) r.align();
    return v;
  }
  if (n.type === 'TypelessData') { const len = r.i32(); v = Buffer.from(r.bytes(len)); if (n.metaFlag & ALIGN) r.align(); return v; }
  if (PRIM[n.type] && !n.children.length) {
    const [size, rd] = PRIM[n.type]; v = r.b[rd](r.p); r.p += size;
  } else if (isArrayNode(n)) {
    const arr = n.type === 'Array' ? n : n.children[0];
    const count = r.i32();
    const el = arr.children[1];
    v = [];
    if (PRIM[el.type] && !el.children.length && el.byteSize === 1) { v = Buffer.from(r.bytes(count)); }
    else for (let k = 0; k < count; k++) v.push(readNode(el, r));
    if (arr.metaFlag & ALIGN) r.align();
  } else {
    v = {};
    for (const c of n.children) v[c.name] = readNode(c, r);
  }
  if (n.metaFlag & ALIGN) r.align();
  return v;
}

export function writeTree(tree, value) {
  const parts = [];
  let len = 0;
  const push = (b) => { parts.push(b); len += b.length; };
  const align = () => { const pad = ((len + 3) & ~3) - len; if (pad) push(Buffer.alloc(pad)); };
  const write = (n, v) => {
    if (n.type === 'string') {
      const b = Buffer.from(v, 'utf8'); push(i32(b.length)); push(b);
      if ((n.metaFlag | (n.children[0]?.metaFlag || 0)) & ALIGN) align();
      return;
    }
    if (n.type === 'TypelessData') { push(i32(v.length)); push(Buffer.from(v)); if (n.metaFlag & ALIGN) align(); return; }
    if (PRIM[n.type] && !n.children.length) {
      const [size, , wr] = PRIM[n.type]; const b = Buffer.alloc(size); b[wr](v); push(b);
    } else if (isArrayNode(n)) {
      const arr = n.type === 'Array' ? n : n.children[0];
      const el = arr.children[1];
      push(i32(v.length));
      if (Buffer.isBuffer(v)) push(v); else for (const x of v) write(el, x);
      if (arr.metaFlag & ALIGN) align();
    } else {
      for (const c of n.children) write(c, v[c.name]);
    }
    if (n.metaFlag & ALIGN) align();
  };
  write(tree, value);
  return Buffer.concat(parts);
}
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
