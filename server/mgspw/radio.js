// In-mission radio (codec) lines of PEACE WALKER: reading them for the page and writing the Turkish into
// the Portuguese SLOT archive (EXLANG/disc0_rel/002aba34.DAT).
//
// Each stage has six entries in a row (en, fr, de, it, ja, pt); the Portuguese one's GTT blocks hold the
// lines (gtt.js) and the English one five records earlier has the same blocks in the same order.
// The game finds the entries by their place in the .DAT (not only through the .KEY), so a changed entry is
// written back over its own blocks: it must still fit there after compression (zopfli). Inside an entry the
// blocks keep their places; a text longer than its block goes into free space of a later block of the same
// item (gtt.js layoutItem). Lines that find no space stay as they were (the installer reports them).
// The original blocks of every changed entry are kept in <game>/turkce_yama/yedek/slot/<record>.bin.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { nameHash, KeyStream, Layer2 } from './crypto.js';
import { slotFiles, parseSlotKey, SLOT_NAME } from './slot.js';
import { zlibAsync } from '@gfx/zopfli';
import { gttBlocks, layoutItem, GTT_LANG } from './gtt.js';
import { entryItems, itemAt } from './slot.js';

const BLOCK = 0x1000;
const key = nameHash(SLOT_NAME);
const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
export const RADIO_TITLE = 'Telsiz konuşmaları (görev içi)';

export const slotDir = (root) => path.join(root, 'mgspw', 'EXLANG', 'disc0_rel');
const rangeBackup = (root, index) => path.join(root, 'turkce_yama', 'yedek', 'slot', `${index}.bin`);

function readRange(fd, rec) {
  const buf = Buffer.alloc((rec.end - rec.start) * BLOCK);
  fs.readSync(fd, buf, 0, buf.length, rec.start * BLOCK);
  return buf;
}

const unpack = (slot, enc) => {
  const d = Buffer.from(enc);
  new Layer2(...slot.abc).apply(d);
  new KeyStream(key).apply(d);
  return { head: Buffer.from(d.subarray(0, 16)), raw: zlib.inflateSync(d.subarray(16, 16 + d.readUInt32LE(8))) };
};

// The untouched blocks of an entry: the backup while our version is in place.
function originalRange(root, info, fd, rec) {
  const current = readRange(fd, rec);
  const mine = info?.slot?.[rec.index];
  if (mine && sha1(current) === mine.installedHash) {
    const backup = fs.readFileSync(rangeBackup(root, rec.index));
    if (sha1(backup) !== mine.originalHash) throw new Error('Telsiz arşivinin yedeği bozuk. Steam\'den "Oyun dosyalarını doğrula" kullanın.');
    return { bytes: backup, fromBackup: true };
  }
  return { bytes: current, fromBackup: false };
}

function openSlot(root) {
  const f = slotFiles(slotDir(root));
  return { f, slot: parseSlotKey(fs.readFileSync(f.key)) };
}

// Portuguese entries with their English partner: [{ rec, pt: blocks, en: blocks, head, raw, original }]
function radioEntries(root, info, fd, slot) {
  const out = [];
  for (const rec of slot.records) {
    const original = originalRange(root, info, fd, rec);
    let e;
    try { e = unpack(slot, original.bytes); } catch { continue; }
    const blocks = gttBlocks(e.raw);
    if (!blocks.length || !blocks.every((b) => b.portuguese)) continue;
    const enRec = slot.records[rec.index - 5];
    if (!enRec) continue;
    let en;
    try { en = gttBlocks(unpack(slot, originalRange(root, info, fd, enRec).bytes).raw, GTT_LANG.en); } catch { continue; }
    if (en.length !== blocks.length || en.some((b, i) => b.n !== blocks[i].n)) continue;
    out.push({ rec, pt: blocks, en, head: e.head, raw: e.raw, original });
  }
  return out;
}

const rowId = (index, b, l) => `radio:${index}:${b}:${l}`;

// Rows for the page: [{ id, group, msg, en, pt, translatable }]
export function readRadioSource(root, info) {
  const { f, slot } = openSlot(root);
  const fd = fs.openSync(f.dat, 'r');
  try {
    const rows = [];
    for (const e of radioEntries(root, info, fd, slot)) {
      e.pt.forEach((b, bi) => {
        b.lines.forEach((text, li) => {
          rows.push({
            id: rowId(e.rec.index, bi, li),
            group: String(e.rec.index),
            msg: `${bi}`,
            en: e.en[bi].lines[li] || '',
            pt: text,
            translatable: /[A-Za-zÀ-ÿ]/.test(text),
          });
        });
      });
    }
    return rows;
  } finally {
    fs.closeSync(fd);
  }
}

// zlib first (fast); zopfli (smaller, ~2 s per entry) only when zlib does not fit
async function pack(slot, head, raw, blocks) {
  let comp = zlib.deflateSync(raw, { level: 9 });
  if (16 + comp.length > blocks * BLOCK) comp = Buffer.from(await zlibAsync(raw, { numiterations: 15 }));
  if (16 + comp.length > blocks * BLOCK) return null;
  const buf = Buffer.alloc(blocks * BLOCK);
  head.copy(buf, 0, 0, 8);
  buf.writeUInt32LE(comp.length, 8);
  buf.writeUInt32LE(raw.length, 12);
  comp.copy(buf, 16);
  new KeyStream(key).apply(buf);
  new Layer2(...slot.abc).apply(buf);
  return buf;
}

// translations: Map(row id -> text). Writes the entries, updates info.slot; returns counts.
export async function installRadio(root, info, translations) {
  const { f, slot } = openSlot(root);
  const fd = fs.openSync(f.dat, 'r+');
  const result = { rows: 0, tooLong: [] }; // tooLong: ids of the lines that stayed as they were
  info.slot ||= {};
  try {
    for (const e of radioEntries(root, info, fd, slot)) {
      // new lines of the changed blocks, with the ids of their translated lines
      const wanted = new Map(), idsOf = new Map();
      e.pt.forEach((b, bi) => {
        const lines = b.lines.map((t, li) => translations.get(rowId(e.rec.index, bi, li)) ?? t);
        const ids = lines.map((t, li) => (t !== b.lines[li] ? rowId(e.rec.index, bi, li) : null)).filter(Boolean);
        if (!ids.length) return;
        wanted.set(b, lines);
        idsOf.set(b, ids);
      });
      const blocks = e.rec.end - e.rec.start;
      let enc = null;
      const items = entryItems(e.raw);
      const byItem = new Map();
      for (const b of e.pt) {
        const i = items ? itemAt(items, b.at) : 0;
        if (!byItem.has(i)) byItem.set(i, []);
        byItem.get(i).push(b);
      }
      // if the entry no longer fits its place after compression, leave out the blocks that grew the most
      const order = [...wanted.keys()].sort((x, y) => (Buffer.byteLength(wanted.get(x).join('')) - Buffer.byteLength(x.lines.join(''))) - (Buffer.byteLength(wanted.get(y).join('')) - Buffer.byteLength(y.lines.join(''))));
      let skipped = [];
      while (wanted.size) {
        const raw = Buffer.from(e.raw);
        skipped = [];
        for (const list of byItem.values()) skipped.push(...layoutItem(raw, list, wanted));
        enc = await pack(slot, e.head, raw, blocks);
        if (enc) break;
        const drop = order.pop();
        result.tooLong.push(...idsOf.get(drop));
        wanted.delete(drop);
      }
      for (const b of skipped) { result.tooLong.push(...idsOf.get(b)); wanted.delete(b); }
      if (!wanted.size || !enc) {
        if (info.slot[e.rec.index]) { // nothing of ours any more: put the original back
          fs.writeSync(fd, e.original.bytes, 0, e.original.bytes.length, e.rec.start * BLOCK);
          delete info.slot[e.rec.index];
        }
        continue;
      }
      if (!e.original.fromBackup) {
        fs.mkdirSync(path.dirname(rangeBackup(root, e.rec.index)), { recursive: true });
        fs.writeFileSync(rangeBackup(root, e.rec.index), e.original.bytes);
      }
      fs.writeSync(fd, enc, 0, enc.length, e.rec.start * BLOCK);
      info.slot[e.rec.index] = { start: e.rec.start, blocks, originalHash: sha1(e.original.bytes), installedHash: sha1(enc) };
      result.rows += [...wanted.values()].length && [...wanted.keys()].reduce((n, b) => n + idsOf.get(b).length, 0);
    }
  } finally {
    fs.closeSync(fd);
  }
  return result;
}

// { installed, replaced } of our entries in the archive.
export function radioStatus(root, info) {
  const entries = Object.entries(info?.slot || {});
  if (!entries.length) return { installed: false, replaced: false };
  const { f } = openSlot(root);
  const fd = fs.openSync(f.dat, 'r');
  try {
    let installed = false, replaced = false;
    for (const [, m] of entries) {
      const h = sha1(readRange(fd, { start: m.start, end: m.start + m.blocks }));
      if (h === m.installedHash) installed = true; else replaced = true;
    }
    return { installed, replaced };
  } finally {
    fs.closeSync(fd);
  }
}

export function uninstallRadio(root, info) {
  const entries = Object.entries(info?.slot || {});
  if (!entries.length) return 0;
  const { f } = openSlot(root);
  const fd = fs.openSync(f.dat, 'r+');
  let restored = 0;
  try {
    for (const [index, m] of entries) {
      const range = { start: m.start, end: m.start + m.blocks };
      if (sha1(readRange(fd, range)) !== m.installedHash) continue; // Steam put the original back
      const backup = fs.readFileSync(rangeBackup(root, index));
      if (sha1(backup) !== m.originalHash) throw new Error('Telsiz arşivinin yedeği bozuk. Steam\'den "Oyun dosyalarını doğrula" kullanın.');
      fs.writeSync(fd, backup, 0, backup.length, m.start * BLOCK);
      restored++;
    }
  } finally {
    fs.closeSync(fd);
  }
  return restored;
}
