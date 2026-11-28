// PEACE WALKER "SLOT" archive (disc0_rel/002aba34.DAT + .KEY): stage data, one entry per stage and
// language. The Portuguese folder (EXLANG) has its own copy; its entries hold the in-mission radio lines
// (GTT blocks, gtt.js) and some menu texts that are missing from the .olang files (RBX tables, Spanish).
//
//   .KEY  MT(h('002aba34')); 12-byte layer 2 header (a, b, c) + 20-byte records:
//         start | rawBlocks << 20, end | compBlocks << 20, hash, rawBlocks, compBlocks   (4 KB blocks)
//   entry layer 2 (a, b, c) then MT(h('002aba34')), both from the entry start;
//         16-byte header (8 bytes kept as is, compressed size, raw size) + zlib, padded to 4 KB
//   raw   u32 count, then count - 1 16-byte items (id, 0, offset, 0) from 0x08; the items' data start at 0x1000
//         (item i spans offset[i]..offset[i+1]; the first and last items (0x7f00000x) hold the end).
//
// Patching appends the changed entries to the end of the .DAT and points their KEY records there, so the
// 540 MB file is never rewritten; uninstall puts the .KEY back and cuts the .DAT to its old length.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { nameHash, KeyStream, Layer2 } from './crypto.js';

export const SLOT_NAME = '002aba34';
const BLOCK = 0x1000;
const ITEM_BASE = 0x1000;
const key = nameHash(SLOT_NAME);

export const slotFiles = (dir) => ({ dat: path.join(dir, `${SLOT_NAME}.DAT`), key: path.join(dir, `${SLOT_NAME}.KEY`) });

function readAt(fd, offset, length) {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const n = fs.readSync(fd, buf, done, length - done, offset + done);
    if (n === 0) break;
    done += n;
  }
  return buf;
}

// { plain, abc, records: [{ index, start, end, hash, rawBlocks, compBlocks }] }
export function parseSlotKey(encrypted) {
  const plain = Buffer.from(encrypted);
  new KeyStream(key).apply(plain);
  const abc = [0, 4, 8].map((o) => plain.readUInt32LE(o));
  const records = [];
  for (let o = 12, index = 0; o + 20 <= plain.length; o += 20, index++) {
    records.push({
      index,
      start: plain.readUInt32LE(o) & 0xfffff,
      end: plain.readUInt32LE(o + 4) & 0xfffff,
      hash: plain.readUInt32LE(o + 8),
      rawBlocks: plain.readUInt32LE(o + 12),
      compBlocks: plain.readUInt32LE(o + 16),
    });
  }
  return { plain, abc, records };
}

// Decompressed entry: { head (16 bytes), raw }.
export function readSlotEntry(fd, slot, rec) {
  const data = readAt(fd, rec.start * BLOCK, (rec.end - rec.start) * BLOCK);
  new Layer2(...slot.abc).apply(data);
  new KeyStream(key).apply(data);
  const comp = data.readUInt32LE(8);
  return { head: Buffer.from(data.subarray(0, 16)), raw: zlib.inflateSync(data.subarray(16, 16 + comp)) };
}

function packSlotEntry(slot, head, raw) {
  const comp = zlib.deflateSync(raw, { level: 9 });
  const buf = Buffer.alloc(Math.ceil((16 + comp.length) / BLOCK) * BLOCK);
  head.copy(buf, 0, 0, 8);
  buf.writeUInt32LE(comp.length, 8);
  buf.writeUInt32LE(raw.length, 12);
  comp.copy(buf, 16);
  new KeyStream(key).apply(buf);
  new Layer2(...slot.abc).apply(buf);
  return buf;
}

// Appends the changed entries (Map(record index -> raw)) to `datPath` (which must end on a 4 KB block)
// and returns the new encrypted .KEY.
export function appendSlotEntries(datPath, slot, heads, changes) {
  const plain = Buffer.from(slot.plain);
  let size = fs.statSync(datPath).size;
  if (size % BLOCK) throw new Error('SLOT.DAT beklenen biçimde değil.');
  const fd = fs.openSync(datPath, 'r+');
  try {
    for (const [index, raw] of changes) {
      const buf = packSlotEntry(slot, heads.get(index), raw);
      fs.writeSync(fd, buf, 0, buf.length, size);
      const start = size / BLOCK, compBlocks = buf.length / BLOCK, rawBlocks = Math.ceil(raw.length / BLOCK);
      if (start + compBlocks > 0xfffff || rawBlocks > 0xfff || compBlocks > 0xfff) throw new Error('SLOT.DAT çok büyüdü.');
      const o = 12 + 20 * index;
      plain.writeUInt32LE((start | (rawBlocks << 20)) >>> 0, o);
      plain.writeUInt32LE(((start + compBlocks) | (compBlocks << 20)) >>> 0, o + 4);
      plain.writeUInt32LE(rawBlocks, o + 12);
      plain.writeUInt32LE(compBlocks, o + 16);
      size += buf.length;
    }
  } finally {
    fs.closeSync(fd);
  }
  new KeyStream(key).apply(plain);
  return plain;
}

// ---- items inside a raw entry ----
export function entryItems(raw) {
  const count = raw.readUInt32LE(0) - 1;
  if (count < 2 || count > 200 || 8 + 16 * count > ITEM_BASE) return null;
  const items = [];
  for (let i = 0; i < count; i++) items.push({ id: raw.readUInt32LE(8 + 16 * i), offset: raw.readUInt32LE(16 + 16 * i) });
  const end = items[0].offset;
  if (raw.length !== ITEM_BASE + end || items[count - 1].offset !== end) return null;
  return items;
}

// Rebuilds a raw entry whose items changed size. replaced: Map(item index -> new bytes).
export function rebuildEntry(raw, items, replaced) {
  const parts = [];
  let pos = 0;
  const offsets = [];
  for (let i = 1; i < items.length - 1; i++) {
    const old = raw.subarray(ITEM_BASE + items[i].offset, ITEM_BASE + items[i + 1].offset);
    const data = replaced.get(i) || old;
    offsets[i] = pos;
    const padded = Math.ceil(data.length / 16) * 16;
    parts.push(data, Buffer.alloc(padded - data.length));
    pos += padded;
  }
  const head = Buffer.from(raw.subarray(0, ITEM_BASE));
  for (let i = 1; i < items.length - 1; i++) head.writeUInt32LE(offsets[i], 16 + 16 * i);
  head.writeUInt32LE(pos, 16);
  head.writeUInt32LE(pos, 16 + 16 * (items.length - 1));
  return Buffer.concat([head, ...parts]);
}

export const itemAt = (items, offsetInRaw) => {
  for (let i = 1; i < items.length - 1; i++) {
    if (offsetInRaw >= ITEM_BASE + items[i].offset && offsetInRaw < ITEM_BASE + items[i + 1].offset) return i;
  }
  return -1;
};
export const itemBytes = (raw, items, i) => raw.subarray(ITEM_BASE + items[i].offset, ITEM_BASE + items[i + 1].offset);
export const ITEM_DATA_START = ITEM_BASE;
