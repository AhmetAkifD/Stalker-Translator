// Reading the English texts of PEACE WALKER from the MLG (multi-language) archives.
//
// The Portuguese texts that the patch replaces live in EXLANG/Text/*.olang, but their English
// counterparts are only in the archives of the MLG folder:
//   MLG/disc0_rel/009645fa.PDT  (STAGEDAT.PDT) - header 0x28 + 12-byte entries (size, hash, offset);
//                                 entry = u32 size + zlib, encrypted with nameHash(file) + layer 2
//   MLG/disc0_rel/002aba34.DAT  (SLOT.DAT) with 002aba34.KEY - KEY: 12-byte layer 2 header + 20-byte
//                                 records (start | flags << 20, end | flags << 20, hash, ...) in 4 KB
//                                 units; entry = 16-byte header (+8 compressed size) + zlib
//   MLG/Text/*.olang             - menus and messages
// Each holds "RBX" tables (rbx.js). The English strings are collected by (group, message, n) and
// cached in the temp folder, because reading ~1 GB of archives takes a while.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { nameHash, KeyStream, Layer2 } from './crypto.js';
import { parseRbx, rbxEntries, LANG } from './rbx.js';

const SLOT_NAME = '002aba34';
const STAGE_FILE = '009645fa.PDT';
const CACHE_VERSION = 1;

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

// ---- PDT (STAGEDAT) ----
export function pdtEntries(file) {
  const key = nameHash(path.basename(file));
  const fd = fs.openSync(file, 'r');
  try {
    const head = readAt(fd, 0, 0x28);
    new KeyStream(key).apply(head);
    const [a, b, c] = [0, 4, 8].map((o) => head.readUInt32LE(o));
    new Layer2(a, b, c).apply(head.subarray(12));
    const count = head.readUInt16LE(0x18);
    const table = readAt(fd, 0, 0x28 + 12 * count);
    new KeyStream(key).apply(table);
    new Layer2(a, b, c).apply(table.subarray(12));
    const entries = [];
    for (let i = 0; i < count; i++) {
      const o = 0x28 + 12 * i;
      entries.push({ size: table.readUInt32LE(o), hash: table.readUInt32LE(o + 4), offset: table.readUInt32LE(o + 8) });
    }
    return { key, abc: [a, b, c], entries };
  } finally {
    fs.closeSync(fd);
  }
}

export function pdtRead(fd, pdt, entry) {
  const data = readAt(fd, entry.offset, entry.size);
  new KeyStream(pdt.key).apply(data);
  new Layer2(...pdt.abc).apply(data);
  return zlib.inflateSync(data.subarray(4));
}

// ---- SLOT.DAT ----
export function slotRecords(dir) {
  const key = nameHash(SLOT_NAME);
  const k = Buffer.from(fs.readFileSync(path.join(dir, `${SLOT_NAME}.KEY`)));
  new KeyStream(key).apply(k);
  const abc = [0, 4, 8].map((o) => k.readUInt32LE(o));
  const records = [];
  for (let o = 12; o + 20 <= k.length; o += 20) {
    records.push({ start: k.readUInt32LE(o) & 0xfffff, end: k.readUInt32LE(o + 4) & 0xfffff, hash: k.readUInt32LE(o + 8) });
  }
  return { key, abc, records };
}

export function slotRead(fd, slot, rec) {
  const data = readAt(fd, rec.start * 0x1000, (rec.end - rec.start) * 0x1000);
  new Layer2(...slot.abc).apply(data);
  new KeyStream(slot.key).apply(data);
  const comp = data.readUInt32LE(8);
  return zlib.inflateSync(data.subarray(16, 16 + comp));
}

// ---- English text collection ----
const keyOf = (e) => `${e.group.toString(16)}:${e.msg.toString(16)}:${e.n}`;

function collectInto(store, buf) {
  let i = buf.indexOf('RBX\0');
  while (i >= 0) {
    try {
      for (const e of rbxEntries(parseRbx(buf, i))) {
        if (e.lang !== LANG.en || !e.text) continue;
        const k = keyOf(e);
        if (!store.has(k)) store.set(k, e.text);
      }
    } catch { /* not a table */ }
    i = buf.indexOf('RBX\0', i + 4);
  }
}

function sourceFiles(mlgDir) {
  const disc = path.join(mlgDir, 'disc0_rel');
  const text = path.join(mlgDir, 'Text');
  const olang = fs.readdirSync(text).filter((f) => /\.olang$/i.test(f)).sort().map((f) => path.join(text, f));
  return { disc, stage: path.join(disc, STAGE_FILE), slotDat: path.join(disc, `${SLOT_NAME}.DAT`), slotKey: path.join(disc, `${SLOT_NAME}.KEY`), olang };
}

function cachePath(files) {
  const h = crypto.createHash('sha1').update(String(CACHE_VERSION));
  for (const f of [files.stage, files.slotDat, files.slotKey, ...files.olang]) {
    const st = fs.statSync(f);
    h.update(`${path.basename(f)}:${st.size}:${st.mtimeMs}`);
  }
  return path.join(os.tmpdir(), `mgspw-ingilizce-${h.digest('hex').slice(0, 16)}.json`);
}

const memo = new Map();

// Map("group:msg:n" -> English text). `mlgDir` = <game>/mgspw/MLG.
export function englishTexts(mlgDir) {
  const files = sourceFiles(mlgDir);
  const cache = cachePath(files);
  if (memo.has(cache)) return memo.get(cache);
  try {
    const data = JSON.parse(fs.readFileSync(cache, 'utf8'));
    if (data.version === CACHE_VERSION) {
      const m = new Map(Object.entries(data.texts));
      memo.set(cache, m);
      return m;
    }
  } catch { /* no cache yet */ }

  const store = new Map();
  const pdt = pdtEntries(files.stage);
  let fd = fs.openSync(files.stage, 'r');
  try {
    for (const e of pdt.entries) collectInto(store, pdtRead(fd, pdt, e));
  } finally { fs.closeSync(fd); }
  const slot = slotRecords(files.disc);
  fd = fs.openSync(files.slotDat, 'r');
  try {
    for (const r of slot.records) collectInto(store, slotRead(fd, slot, r));
  } finally { fs.closeSync(fd); }
  for (const f of files.olang) {
    const raw = Buffer.from(fs.readFileSync(f));
    new KeyStream(nameHash(path.basename(f))).apply(raw);
    collectInto(store, raw);
  }
  try { fs.writeFileSync(cache, JSON.stringify({ version: CACHE_VERSION, texts: Object.fromEntries(store) })); } catch { /* cache is optional */ }
  memo.set(cache, store);
  return store;
}
