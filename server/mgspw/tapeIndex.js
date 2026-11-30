// Where the game finds the briefing / cassette tape records: STAGEDAT (EXLANG/disc0_rel/009645fa.PDT)
// entries 8, 40, 54 and 175 hold their positions as 3-byte little-endian (position / 16) values, inside
// script commands (e.g. "5963d7cb 3b 0a <pos> <count>" and "08b00280 c1 09 <pos> 01"). A tape that grows
// moves every later record, so these values are rewritten.
//
// The values are found by comparing with the original multi-language files: a real reference holds the
// EXLANG record position in the EXLANG entry and the MLG position of the same record at the same place in
// the MLG entry (the two tape files have the same records at different places).
// The game reads these entries from their own place in the archive (an entry appended elsewhere and
// pointed to by the table is ignored), so each entry is written back over itself: zopfli compresses it
// smaller than the original. The original bytes of a changed entry are kept in
// <game>/turkce_yama/yedek/stagedat/<entry>.bin.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { zlibAsync } from '@gfx/zopfli';
import { pdtEntries, pdtRead } from './archives.js';
import { KeyStream, Layer2 } from './crypto.js';
import { recordStarts } from './tapes.js';

const ENTRIES = [8, 40, 54, 175];
const STAGEDAT = (root, lang) => path.join(root, 'mgspw', lang, 'disc0_rel', '009645fa.PDT');
const MLG_TAPES = (root) => path.join(root, 'mgspw', 'MLG', 'disc0_rel', '0076531d.DAT');
const backupOf = (root, i) => path.join(root, 'turkce_yama', 'yedek', 'stagedat', `${i}.bin`);
const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

const readRange = (fd, offset, size) => {
  const buf = Buffer.alloc(size);
  fs.readSync(fd, buf, 0, size, offset);
  return buf;
};

const decrypt = (pdt, enc) => {
  const d = Buffer.from(enc);
  new KeyStream(pdt.key).apply(d);
  new Layer2(...pdt.abc).apply(d);
  return d;
};
const encrypt = decrypt; // both layers are XOR streams

// The untouched bytes of an entry: the backup while our version is in place.
function originalEntry(root, info, fd, en, i) {
  const current = readRange(fd, en.offset, en.size);
  const mine = info?.stagedat?.[i];
  if (mine && sha1(current) === mine.installedHash) {
    const backup = fs.readFileSync(backupOf(root, i));
    if (sha1(backup) !== mine.originalHash) throw new Error('STAGEDAT yedeği bozuk. Steam\'den "Oyun dosyalarını doğrula" kullanın.');
    return { bytes: backup, fromBackup: true };
  }
  return { bytes: current, fromBackup: false };
}

// Rewrites the tape positions for the moved records. originalTapes: the untouched EXLANG tape file;
// newTapes: the patched one (same records, in the same order). Returns the number of changed references.
export async function installTapeIndex(root, info, originalTapes, newTapes) {
  const exS = recordStarts(originalTapes), newS = recordStarts(newTapes), mlS = recordStarts(fs.readFileSync(MLG_TAPES(root)));
  if (exS.length !== newS.length || exS.length !== mlS.length) throw new Error('Kaset dosyasının kayıtları beklenen biçimde değil.');
  const want = new Map(); // EXLANG value -> { ml, nw }
  exS.forEach((q, k) => {
    if (q === newS[k]) return;
    if (q === mlS[k]) throw new Error('Kaset kaydı İngilizce dosyayla eşleştirilemedi.');
    want.set(q / 16, { ml: mlS[k] / 16, nw: newS[k] / 16 });
  });

  const exPath = STAGEDAT(root, 'EXLANG');
  const pe = pdtEntries(exPath), pm = pdtEntries(STAGEDAT(root, 'MLG'));
  const fd = fs.openSync(exPath, 'r+'), fm = fs.openSync(STAGEDAT(root, 'MLG'), 'r');
  info.stagedat ||= {};
  let total = 0;
  try {
    for (const i of ENTRIES) {
      const en = pe.entries[i];
      const original = originalEntry(root, info, fd, en, i);
      const plain = decrypt(pe, original.bytes);
      const ex = zlib.inflateSync(plain.subarray(4));
      const ml = pdtRead(fm, pm, pm.entries[i]);
      const out = Buffer.from(ex);
      let changed = 0;
      if (want.size) {
        for (let q = 0; q + 3 <= Math.min(ex.length, ml.length); q++) {
          const w = want.get(ex[q] | (ex[q + 1] << 8) | (ex[q + 2] << 16));
          if (!w || (ml[q] | (ml[q + 1] << 8) | (ml[q + 2] << 16)) !== w.ml) continue;
          out[q] = w.nw & 0xff; out[q + 1] = (w.nw >> 8) & 0xff; out[q + 2] = (w.nw >> 16) & 0xff;
          changed++;
        }
      }
      if (!changed) { // nothing moved here: the original belongs in place
        if (original.fromBackup) { fs.writeSync(fd, original.bytes, 0, original.bytes.length, en.offset); delete info.stagedat[i]; }
        continue;
      }
      const comp = Buffer.from(await zlibAsync(out, { numiterations: 15 }));
      if (!zlib.inflateSync(comp).equals(out)) throw new Error('STAGEDAT girdisi sıkıştırılamadı.');
      if (4 + comp.length > en.size) throw new Error(`STAGEDAT girdisi ${i} yerine sığmadı.`);
      const entry = Buffer.alloc(en.size); // same size: the table stays as it is
      plain.copy(entry, 0, 0, 4);
      comp.copy(entry, 4);
      const enc = encrypt(pe, entry);
      if (!original.fromBackup) {
        fs.mkdirSync(path.dirname(backupOf(root, i)), { recursive: true });
        fs.writeFileSync(backupOf(root, i), original.bytes);
      }
      fs.writeSync(fd, enc, 0, enc.length, en.offset);
      info.stagedat[i] = { offset: en.offset, size: en.size, originalHash: sha1(original.bytes), installedHash: sha1(enc) };
      total += changed;
    }
  } finally {
    fs.closeSync(fd);
    fs.closeSync(fm);
  }
  return total;
}

// { installed, replaced } of our STAGEDAT entries.
export function tapeIndexStatus(root, info) {
  const entries = Object.values(info?.stagedat || {});
  if (!entries.length) return { installed: false, replaced: false };
  const fd = fs.openSync(STAGEDAT(root, 'EXLANG'), 'r');
  try {
    let installed = false, replaced = false;
    for (const m of entries) (sha1(readRange(fd, m.offset, m.size)) === m.installedHash ? (installed = true) : (replaced = true));
    return { installed, replaced };
  } finally {
    fs.closeSync(fd);
  }
}

export function uninstallTapeIndex(root, info) {
  const entries = Object.entries(info?.stagedat || {});
  if (!entries.length) return 0;
  const fd = fs.openSync(STAGEDAT(root, 'EXLANG'), 'r+');
  let restored = 0;
  try {
    for (const [i, m] of entries) {
      if (sha1(readRange(fd, m.offset, m.size)) !== m.installedHash) continue; // Steam put the original back
      const backup = fs.readFileSync(backupOf(root, i));
      if (sha1(backup) !== m.originalHash) throw new Error('STAGEDAT yedeği bozuk. Steam\'den "Oyun dosyalarını doğrula" kullanın.');
      fs.writeSync(fd, backup, 0, backup.length, m.offset);
      restored++;
    }
  } finally {
    fs.closeSync(fd);
  }
  return restored;
}
