// Builds and installs the METAL GEAR SOLID codec patch on the English discs inside alldata.bin.
//  - codec texts are replaced in RADIO.DAT; the rebuilt RADIO.DAT is written into the DUMMY3M.DAT padding
//    at the end of the disc and its directory record is updated (the game finds files via the ISO directory)
//  - radio codes in STAGE.DIR are re-pointed to the new call offsets
//  - font.res in the "init" stage gets the Turkish letters (fits into the stage's free bytes)
//  - stages with screen texts (Previous Operations, Mission Log, ...) are rebuilt: in place when M2 patches
//    them, otherwise written after the new RADIO.DAT with STAGE.DIR's table pointing at the new copies
// Every sector is changed in place; the original sectors are kept in <game>/turkce_yama/yedek/<disc>.bin.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadIndex } from './archive.js';
import { Disc, fixSector, setDirRecord } from './disc.js';
import { parseRadio, texts, menuStrings, voices, rebuildRadio, findRadioRefs } from './radio.js';
import { addTurkishGlyphs } from './font.js';
import { readDiscSubtitles, buildDiscSubtitles, SUB_SOURCES } from './subtitles.js';
import { readImage, scanRam, ramRows, translateRam, buildImage } from './ramtext.js';
import { loadM2Patches, buttonCodeMap, itemTextPatch, ramBlocked } from './m2.js';
import { encodeMdf } from './archive.js';
import { TEXT_STAGES, stageTable, applyM2, m2DirRanges, stageRows, buildStageTexts, widthTable, gclInts } from './stagetext.js';

// M2's patch folder of each English version (see m2.js): the discs are the European ones.
const M2_FOLDER = { en: '982', us: '981' };
const M2_DISC_FOLDER = '982';
const DISC_INDEX = { disc1: 0, disc2: 1 };
import { decodeMgs1Text, encodeMgs1Text, isTranslatableMgs1, decodeMgs1SaveName, encodeMgs1SaveName } from '../../src/utils/mgs1/mgs1Text.js';

// Codec save screen strings, the same in every save call: [{ id: "save:N" | "prompt:N", kind, index, text }]
function menuRows(calls) {
  const seen = new Map();
  for (const c of calls) {
    for (const m of menuStrings(c.block)) {
      if (m.kind === 'saveSjis') continue;
      const id = `${m.kind}:${m.index}`;
      if (!seen.has(id)) seen.set(id, { id, kind: m.kind, index: m.index, text: m.kind === 'save' ? decodeMgs1SaveName(m.bytes) : decodeMgs1Text(m.bytes) });
    }
  }
  return [...seen.values()];
}

export const DISCS = {
  disc1: { title: 'Disk 1', key: 'system/roms/MGS_EN_DISC1-washed.BIN' },
  disc2: { title: 'Disk 2', key: 'system/roms/MGS_EN_DISC2-washed.BIN' },
};
export const PATCH_DIR = 'turkce_yama';
const INFO_FILE = 'turkce_yama.json';
const FONT_HASH = 0xca68;

const sha1 = (...bufs) => { const h = crypto.createHash('sha1'); for (const b of bufs) h.update(b); return h.digest('hex'); };
export const gamePaths = (root) => ({
  root,
  windata: path.join(root, 'windata'),
  bin: path.join(root, 'windata', 'alldata.bin'),
  patchDir: path.join(root, PATCH_DIR),
  info: path.join(root, PATCH_DIR, INFO_FILE),
  backupBin: (d) => path.join(root, PATCH_DIR, 'yedek', `${d}.bin`),
  backupJson: (d) => path.join(root, PATCH_DIR, 'yedek', `${d}.json`),
});

export function readInfo(p) {
  try { return JSON.parse(fs.readFileSync(p.info, 'utf8')); } catch { return null; }
}

function discLocation(p, discId) {
  const idx = loadIndex(p.windata);
  const loc = idx.files[DISCS[discId].key];
  if (!loc) throw new Error(`Arşivde ${DISCS[discId].key} bulunamadı.`);
  return { base: loc[0], size: loc[1], psbHash: idx.hash };
}

// Original sectors saved by an earlier install: Map(lba -> sector)
function readBackup(p, discId, loc) {
  if (!fs.existsSync(p.backupJson(discId))) return new Map();
  const meta = JSON.parse(fs.readFileSync(p.backupJson(discId), 'utf8'));
  const bin = fs.readFileSync(p.backupBin(discId));
  if (bin.length !== meta.sectors.length * 2352) throw new Error(`${DISCS[discId].title}: yama yedeği bozuk.`);
  if (meta.base !== loc.base || meta.size !== loc.size) {
    throw new Error(`${DISCS[discId].title}: oyun dosyası yedek alındıktan sonra değişmiş (Steam güncellemesi?). Yedek bu sürüme uymuyor.`);
  }
  return new Map(meta.sectors.map((l, i) => [l, bin.subarray(i * 2352, (i + 1) * 2352)]));
}

function openDisc(p, discId, { writable = false } = {}) {
  const loc = discLocation(p, discId);
  const backup = readBackup(p, discId, loc);
  const current = new Disc(p.bin, loc.base, loc.size, { writable });
  const pristine = new Disc(p.bin, loc.base, loc.size, { overlay: backup });
  return { loc, backup, current, pristine, windata: p.windata, close: () => { current.close(); pristine.close(); } };
}

function gameFiles(disc) {
  const files = disc.list();
  const get = (name) => {
    const f = files.find((e) => e.path === name);
    if (!f) throw new Error(`Diskte ${name} bulunamadı.`);
    return f;
  };
  const radio = get('/MGS/RADIO.DAT;1'), stage = get('/MGS/STAGE.DIR;1'), dummy = get('/DUMMY3M.DAT;1');
  if (!(radio.lba < stage.lba && dummy.lba > stage.lba)) {
    throw new Error('Disk daha önce başka bir araçla değiştirilmiş (RADIO.DAT yerinde değil). Önce o değişikliği geri alın veya Steam\'den "Oyun dosyalarını doğrula" kullanın.');
  }
  return { radio, stage, dummy };
}

// Rows of the original codec text: [{ id: "call:index", call, freq, index, kind, text }]
function radioRows(calls) {
  const rows = [];
  calls.forEach((c, ci) => {
    let ti = 0;
    for (const t of texts(c.block)) {
      const text = decodeMgs1Text(t.bytes);
      rows.push({ id: `${ci}:${ti}`, call: ci, freq: c.freq, index: ti, kind: t.kind, text, translatable: isTranslatableMgs1(text), node: t });
      ti++;
    }
  });
  return rows;
}

// Voiced dialogue that only codec calls play (RADIO.DAT VOICE codes, not used by any stage script): the
// game never shows the subtitles of these streams, the codec shows RADIO.DAT's text instead (tested in game,
// 2026-12-04). The site shows them apart ("Diğer"); their translations are written only when they fit.
// -> Set of stream sectors (vox codes)
function codecOnlyVox(radio, stage) {
  const voiced = new Set();
  for (const c of parseRadio(radio)) for (const v of voices(c.block)) voiced.add(v.bytes.readUInt32BE(0));
  const ints = gclInts(stage);
  return new Set([...voiced].filter((s) => !ints.has(s)));
}

// Reading all subtitles means scanning ~900 MB, so the result is cached until the game file or the
// backup changes.
const subtitleCache = new Map();
function discSubtitles(p, id, d) {
  const st = fs.statSync(p.bin);
  const bst = fs.existsSync(p.backupJson(id)) ? fs.statSync(p.backupJson(id)).mtimeMs : 0;
  const key = [p.bin, id, st.size, st.mtimeMs, bst].join('|');
  if (!subtitleCache.has(key)) {
    for (const k of subtitleCache.keys()) if (k.startsWith(p.bin + '|' + id + '|')) subtitleCache.delete(k);
    const m2Raw = loadM2Patches(p.windata, M2_DISC_FOLDER).disc[DISC_INDEX[id]] || [];
    const f = gameFiles(d.pristine);
    const hidden = codecOnlyVox(d.pristine.readFile(f.radio.lba, f.radio.size), d.pristine.readFile(f.stage.lba, f.stage.size));
    const units = readDiscSubtitles(d.pristine, d.pristine.list(), id, m2Raw)
      .map((u) => ({
        key: u.key, src: u.src, disc: id, idx: u.idx, room: u.room,
        ...(u.src === 'vox' && hidden.has(u.sector) ? { hidden: true } : {}),
        rows: u.rows.map((r) => ({ id: `${u.key}:${r.index}`, unit: u.key, src: u.src, disc: id, index: r.index, text: r.text, translatable: isTranslatableMgs1(r.text) })),
      }));
    subtitleCache.set(key, units);
  }
  return subtitleCache.get(key);
}

// ---- menu texts: M2's RAM images of the English versions (Europe "en" and US "us") ----
const RAM_IMAGE = /^system\/roms\/mgs_(en|us)_disc1-[^/]*\.lz4a$/;
const ramBackup = (p, key) => path.join(p.patchDir, 'yedek', path.basename(key) + '.orig');

function ramImages(p) {
  const idx = loadIndex(p.windata);
  const keys = Object.keys(idx.files).filter((k) => RAM_IMAGE.test(k)).sort();
  if (!keys.length) throw new Error('Arşivde oyunun RAM görüntüsü bulunamadı.');
  return keys.map((key) => ({ key, lang: RAM_IMAGE.exec(key)[1], offset: idx.files[key][0], length: idx.files[key][1] }));
}
function readEntry(p, img) {
  const fd = fs.openSync(p.bin, 'r');
  try { const b = Buffer.alloc(img.length); fs.readSync(fd, b, 0, img.length, img.offset); return b; } finally { fs.closeSync(fd); }
}
function writeEntry(p, img, data) {
  if (data.length !== img.length) throw new Error('İç hata: RAM görüntüsünün boyutu değişti.');
  const fd = fs.openSync(p.bin, 'r+');
  try {
    fs.writeSync(fd, data, 0, data.length, img.offset);
    const chk = Buffer.alloc(data.length); fs.readSync(fd, chk, 0, data.length, img.offset);
    if (!chk.equals(data)) throw new Error('RAM görüntüsü yazılamadı.');
  } finally { fs.closeSync(fd); }
}
// M2's item description file (item_text_patch.bin, written over the description area after boot) is
// replaced by our own copy, so the whole area holds Turkish texts (see m2.js itemTextPatch).
// Backups are named after the whole archive path: 981 and 982 have files of the same name.
const m2Backup = (p, key) => path.join(p.patchDir, 'yedek', key.replace(/\//g, '_') + '.orig');
const archiveEntry = (p, key) => { const [offset, length] = loadIndex(p.windata).files[key]; return { key, offset, length, backup: m2Backup(p, key) }; };
const m2For = (p, folder) => loadM2Patches(p.windata, folder, (key) => (fs.existsSync(m2Backup(p, key)) ? fs.readFileSync(m2Backup(p, key)) : null));

// Our copy of item_text_patch.bin: the description area as we write it, except that texts left untranslated
// keep M2's bytes (its button codes). -> { entry, orig, data } or null
function itemTextFile(p, m2, tr) {
  const itp = itemTextPatch(m2), key = m2.fileKeys.get('item_text_patch.bin');
  if (!itp || !key) return null;
  const content = Buffer.from(tr.ram.subarray(itp.start, itp.end));
  for (const [a, b] of tr.keep) {
    const s = Math.max(a, itp.start), e = Math.min(b, itp.end);
    if (e > s) itp.data.copy(content, s - itp.start, s - itp.start, e - itp.start);
  }
  const entry = archiveEntry(p, key);
  return { entry, orig: pristineEntry(p, entry), data: encodeMdf(content, key, entry.length) };
}

// The untouched entry: our backup once patched, otherwise the game's own.
function pristineEntry(p, img) {
  const b = img.backup || ramBackup(p, img.key);
  if (fs.existsSync(b)) {
    const data = fs.readFileSync(b);
    if (data.length !== img.length) throw new Error('RAM görüntüsü yedeği bu oyun sürümüne uymuyor (Steam güncellemesi?).');
    return data;
  }
  return readEntry(p, img);
}

// STAGE.DIR as the game reads it with M2's patches, but only the table, "init" (font) and the text stages
// are read (the rest stays zero): the screen texts are offered from this copy.
function textStageDir(p, id, d, f) {
  const dir = Buffer.alloc(f.stage.size);
  d.pristine.readFile(f.stage.lba, 2048).copy(dir, 0);
  const table = stageTable(dir);
  for (const s of table.filter((x) => x.name === 'init' || TEXT_STAGES.includes(x.name))) {
    d.pristine.readFile(f.stage.lba + s.sector, (s.end - s.sector) * 2048).copy(dir, s.sector * 2048);
  }
  const m2Raw = loadM2Patches(p.windata, M2_DISC_FOLDER).disc[DISC_INDEX[id]] || [];
  return applyM2(dir, f.stage.lba, m2Raw);
}

export function readSource(root) {
  const p = gamePaths(root);
  const out = { subtitleUnits: [], subtitleRows: [] };
  const stageDirs = [];
  {
    const img = ramImages(p).find((x) => x.lang === 'en') || ramImages(p)[0];
    const m2 = m2For(p, M2_FOLDER[img.lang]);
    out.ramRows = ramRows(scanRam(readImage(pristineEntry(p, img)).ram, { blocked: ramBlocked(m2) }));
  }
  for (const id of Object.keys(DISCS)) {
    const d = openDisc(p, id);
    try {
      const f = gameFiles(d.pristine);
      if (id === 'disc1') {
        const calls = parseRadio(d.pristine.readFile(f.radio.lba, f.radio.size));
        out.calls = calls.map((c, i) => ({ call: i, freq: c.freq, size: c.blockEnd - c.start - 8 }));
        out.rows = radioRows(calls).map(({ node, ...r }) => r); // eslint-disable-line no-unused-vars
        out.menuRows = menuRows(calls);
      }
      stageDirs.push(textStageDir(p, id, d, f));
      for (const u of discSubtitles(p, id, d)) {
        const { rows, ...unit } = u;
        out.subtitleUnits.push({ ...unit, lines: rows.length, title: SUB_SOURCES[u.src].title });
        out.subtitleRows.push(...rows);
      }
    } finally { d.close(); }
  }
  out.stageRows = stageRows(stageDirs);
  out.stageWidths = widthTable(stageDirs[0]);
  return out;
}

export function patchInitFont(stage) {
  const toc = stage.readUInt32LE(0);
  let init = -1;
  for (let o = 4; o < 4 + toc; o += 12) if (stage.toString('latin1', o, o + 8).replace(/\0/g, '') === 'init') init = stage.readUInt32LE(o + 8) * 2048;
  if (init < 0) throw new Error('STAGE.DIR içinde "init" bulunamadı.');
  if (stage[init + 6] !== 0x72) throw new Error('"init" beklenen yapıda değil.');
  const rSize = stage.readUInt32LE(init + 8), gStart = init + 2048;
  // DAR entries: [u16 hash][u8 ext][u8][u32 size][data], 4-byte aligned
  const ents = [];
  for (let q = gStart; q + 8 <= gStart + rSize;) {
    const size = stage.readUInt32LE(q + 4);
    ents.push({ head: stage.subarray(q, q + 4), hash: stage.readUInt16LE(q), ext: stage[q + 2], off: q + 8, size });
    q = (q + 8 + size + 3) & ~3;
  }
  const fe = ents.find((e) => e.hash === FONT_HASH && e.ext === 0x72);
  if (!fe) throw new Error('font.res bulunamadı.');
  const font = addTurkishGlyphs(stage.subarray(fe.off, fe.off + fe.size));
  const parts = [];
  ents.forEach((e, i) => {
    const data = e === fe ? font : stage.subarray(e.off, e.off + e.size);
    const h = Buffer.alloc(8); e.head.copy(h); h.writeUInt32LE(data.length, 4);
    parts.push(h, data);
    if (i < ents.length - 1) parts.push(Buffer.alloc((4 - ((8 + data.length) % 4)) % 4));
  });
  const group = Buffer.concat(parts), alloc = Math.ceil(rSize / 2048) * 2048;
  if (group.length > alloc) throw new Error('Türkçe font "init" bölümüne sığmadı.');
  const out = Buffer.from(stage);
  out.fill(0, gStart, gStart + alloc); group.copy(out, gStart);
  out.writeUInt32LE(group.length, init + 8);
  return out;
}

// Desired content of every sector the patch changes: Map(lba -> { data, sub? })
function buildDisc(d, discId, translations, textStages = []) {
  const f = gameFiles(d.pristine);
  const radio = d.pristine.readFile(f.radio.lba, f.radio.size);
  const stage = d.pristine.readFile(f.stage.lba, f.stage.size);
  const calls = parseRadio(radio);
  const rows = radioRows(calls);
  let applied = 0, skipped = 0;
  const replaced = new Set(), unknown = new Set();
  for (const r of rows) {
    const t = translations.get(r.id);
    if (!t || !r.translatable) continue;
    if (t.en !== undefined && t.en !== r.text) { skipped++; continue; }
    const enc = encodeMgs1Text(t.text);
    enc.replaced.forEach((c) => replaced.add(c)); enc.unknown.forEach((c) => unknown.add(c));
    r.node.bytes = Buffer.from(enc.bytes);
    applied++;
  }
  // save screen: every copy of a location name / answer gets the translation of its id
  const menuEnglish = new Map(menuRows(calls).map((r) => [r.id, r.text]));
  const menuDone = new Set();
  for (const c of calls) {
    for (const m of menuStrings(c.block)) {
      const id = `${m.kind === 'saveSjis' ? 'save' : m.kind}:${m.index}`;
      const t = translations.get(id);
      if (!t || (t.en !== undefined && t.en !== menuEnglish.get(id))) continue;
      if (m.kind === 'prompt') {
        const enc = encodeMgs1Text(t.text.replace(/\s*\n\s*/g, ' '));
        enc.replaced.forEach((x) => replaced.add(x)); enc.unknown.forEach((x) => unknown.add(x));
        m.bytes = Buffer.from(enc.bytes);
      } else {
        const enc = encodeMgs1SaveName(t.text);
        enc.replaced.forEach((x) => replaced.add(x)); enc.unknown.forEach((x) => unknown.add(x));
        m.bytes = Buffer.from(m.kind === 'save' ? enc.bytes : enc.sjis);
      }
      menuDone.add(id);
    }
  }
  applied += menuDone.size;
  const m2Raw = loadM2Patches(d.windata, M2_DISC_FOLDER).disc[DISC_INDEX[discId]] || [];
  const hidden = codecOnlyVox(radio, stage);
  const subs = buildDiscSubtitles(d.pristine, d.pristine.list(), discId, translations, m2Raw, { hidden: (src, sector) => src === 'vox' && hidden.has(sector) });
  let built;
  try { built = rebuildRadio(calls); } catch (err) {
    if (err.code !== 'CALL_SIZE') throw err;
    const ci = calls.indexOf(err.call);
    throw new Error(`Çağrı ${ci} (${(err.call.freq / 100).toFixed(2)}) oyunun sınırına (64 KB) sığmıyor. Bu çağrıdaki çevirileri biraz kısaltın.`);
  }
  const newStage = patchInitFont(stage);
  for (const r of findRadioRefs(stage, calls)) newStage.writeUInt32BE(built.map.get(r.oldStart), r.pos);

  const writes = new Map();
  const nSec = Math.ceil(built.radio.length / 2048), radioLba = f.dummy.lba;
  const dummySectors = Math.floor(f.dummy.size / 2048);
  const moved = textStages.filter((s) => !s.inPlace);
  for (const s of textStages.filter((x) => x.inPlace)) s.data.copy(newStage, s.entry.sector * 2048);
  const stageSectors = moved.reduce((n, s) => n + s.data.length / 2048, 0);
  if (nSec + 2 + stageSectors > dummySectors) throw new Error('Yeni RADIO.DAT ve ekran yazıları diskteki boş alana sığmıyor.');
  for (let i = 0; i < nSec; i++) {
    const data = Buffer.alloc(2048); built.radio.copy(data, 0, i * 2048, Math.min(built.radio.length, (i + 1) * 2048));
    writes.set(radioLba + i, { data, sub: i === nSec - 1 ? 0x89 : 0x08 });
  }
  // rebuilt text stages follow RADIO.DAT; STAGE.DIR's table gets their position (in sectors from its start)
  let next = radioLba + nSec;
  for (const s of moved) {
    for (let i = 0; i < s.data.length / 2048; i++) writes.set(next + i, { data: Buffer.from(s.data.subarray(i * 2048, (i + 1) * 2048)), sub: 0x08 });
    newStage.writeUInt32LE(next - f.stage.lba, s.entry.tocAt);
    next += s.data.length / 2048;
  }
  for (let s = 0; s < Math.ceil(stage.length / 2048); s++) {
    const want = newStage.subarray(s * 2048, (s + 1) * 2048);
    if (!want.equals(stage.subarray(s * 2048, (s + 1) * 2048))) { const data = Buffer.alloc(2048); want.copy(data); writes.set(f.stage.lba + s, { data }); }
  }
  const newDummyLba = next + 1;
  for (const [e, lba, size] of [[f.radio, radioLba, built.radio.length], [f.dummy, newDummyLba, f.dummy.size - (newDummyLba - f.dummy.lba) * 2048]]) {
    const w = writes.get(e.dirLba) || { data: Buffer.from(d.pristine.data(e.dirLba)) };
    setDirRecord(w.data, e.recOff, lba, size); writes.set(e.dirLba, w);
  }
  for (const [lba, w] of subs.writes) {
    if (writes.has(lba)) throw new Error('İç hata: altyazı ve codec aynı sektörü değiştiriyor (' + lba + ').');
    writes.set(lba, w);
  }
  // M2 rewrites these disc bytes while reading: we must not change any of them
  for (const r of m2Raw) {
    for (let raw = r.start; raw < r.end; raw++) {
      const lba = Math.floor(raw / 2352), o = (raw % 2352) - 24;
      const w = writes.get(lba);
      if (w && o >= 0 && o < 2048 && w.data[o] !== d.pristine.data(lba)[o]) {
        throw new Error(`İç hata: yama, M2'nin oyun sırasında değiştirdiği bir disk bölgesine yazıyor (sektör ${lba}). Hiçbir şey yazılmadı.`);
      }
    }
  }
  subs.replaced.forEach((c) => replaced.add(c)); subs.unknown.forEach((c) => unknown.add(c));
  return { writes, applied, subApplied: subs.applied, skipped: skipped + subs.skipped, replaced, unknown, tooLong: subs.tooLong };
}

function sectorFor(d, lba, w) {
  const s = Buffer.from(d.pristine.raw(lba));
  if (s[0x12] & 0x20) throw new Error('Beklenmeyen sektör türü: ' + lba);
  if (w.sub !== undefined) { s[0x12] = w.sub; s[0x16] = w.sub; }
  w.data.copy(s, 24);
  return fixSector(s);
}

const installedHashOf = (disc, lbas) => {
  const h = crypto.createHash('sha1'); // one sector at a time: a big patch changes 100 000+ sectors
  for (const l of [...lbas].sort((a, b) => a - b)) h.update(disc.rawCurrent(l));
  return h.digest('hex');
};

export function install(root, translationList, { forceStages = [] } = {}) {
  const p = gamePaths(root);
  const translations = new Map(translationList.filter((t) => t && typeof t.id === 'string' && typeof t.text === 'string' && t.text.trim()).map((t) => [t.id, t]));
  if (!translations.size) throw new Error('Kaydedilmiş Türkçe satır yok.');
  const info = readInfo(p) || { tool: 'Game Translator - METAL GEAR SOLID Türkçe Yama', discs: {} };
  // Build everything first so that nothing is written when one disc fails.
  const opened = Object.keys(DISCS).map((id) => ({ id, d: openDisc(p, id, { writable: true }) }));
  try {
    // screen texts: rows are shared by both discs, so both are built together first
    const stagePlan = buildStageTexts(opened.map(({ id, d }) => {
      const f = gameFiles(d.pristine);
      const m2Raw = loadM2Patches(p.windata, M2_DISC_FOLDER).disc[DISC_INDEX[id]] || [];
      const pristine = d.pristine.readFile(f.stage.lba, f.stage.size);
      return { discId: id, dir: applyM2(pristine, f.stage.lba, m2Raw), pristine, m2Ranges: m2DirRanges(pristine.length, f.stage.lba, m2Raw) };
    }), translations, { force: forceStages });
    if (stagePlan.problems.length) {
      throw new Error(`Bazı ekran yazıları oyundaki yere sığmıyor; bunları kısaltın. Hiçbir şey yazılmadı. ${stagePlan.problems.slice(0, 8).join(' ')}${stagePlan.problems.length > 8 ? ' ...' : ''}`);
    }
    const plans = opened.map(({ id, d }) => ({ id, d, ...buildDisc(d, id, translations, stagePlan.stages[id]) }));
    const tooLong = plans.flatMap((pl) => pl.tooLong);
    if (tooLong.length) {
      const label = (k) => { const [disc, src, idx] = k.split(':'); return `${DISCS[disc].title} · ${SUB_SOURCES[src].title} #${idx}`; };
      const list = tooLong.slice(0, 12).map((t) => `${label(t.key)} (${t.over} bayt fazla)`).join(', ');
      throw new Error(`${tooLong.length} sahnenin altyazısı oyundaki yere sığmıyor; bu sahnelerdeki çevirileri biraz kısaltın. Hiçbir şey yazılmadı. ${list}${tooLong.length > 12 ? ', ...' : ''}`);
    }
    // menu texts: build the new RAM images before anything is written
    const ramPlans = ramImages(p).map((img) => {
      const orig = pristineEntry(p, img);
      const ram = readImage(orig).ram;
      const m2 = m2For(p, M2_FOLDER[img.lang]);
      const tr = translateRam(ram, translations, { blocked: ramBlocked(m2), codeMap: buttonCodeMap(ram, m2), own: itemTextPatch(m2) });
      return { img, orig, tr, data: tr.applied ? buildImage(orig, tr.ram) : orig, m2File: tr.applied ? itemTextFile(p, m2, tr) : null };
    });
    const result = {};
    fs.mkdirSync(path.dirname(p.backupBin('x')), { recursive: true });
    for (const { id, d, writes, applied, subApplied, skipped, replaced, unknown } of plans) {
      const lbas = new Set([...writes.keys(), ...d.backup.keys()]);
      const desired = new Map([...lbas].map((l) => [l, writes.has(l) ? sectorFor(d, l, writes.get(l)) : d.pristine.raw(l)]));
      // extend the backup with sectors we have never touched (their current content is the original)
      const fresh = [...writes.keys()].filter((l) => !d.backup.has(l)).sort((a, b) => a - b);
      if (fresh.length) {
        const all = [...d.backup.keys(), ...fresh];
        const bin = Buffer.concat([...d.backup.values(), ...fresh.map((l) => d.current.rawCurrent(l))]);
        fs.writeFileSync(p.backupBin(id) + '.tmp', bin);
        fs.writeFileSync(p.backupJson(id) + '.tmp', JSON.stringify({ disc: DISCS[id].key, base: d.loc.base, size: d.loc.size, psbHash: d.loc.psbHash, sectors: all }));
        if (fs.statSync(p.backupBin(id) + '.tmp').size !== all.length * 2352) throw new Error('Yedek yazılamadı.');
        fs.renameSync(p.backupBin(id) + '.tmp', p.backupBin(id));
        fs.renameSync(p.backupJson(id) + '.tmp', p.backupJson(id));
      }
      let written = 0;
      for (const [l, s] of desired) if (!d.current.rawCurrent(l).equals(s)) { d.current.writeRaw(l, s); written++; }
      info.discs[id] = { rows: applied, subtitleRows: subApplied, installedHash: installedHashOf(d.current, lbas), sectors: lbas.size };
      result[id] = { rows: applied, subtitleRows: subApplied, skipped, written, replaced: [...replaced], unknown: [...unknown] };
    }
    info.ram = {};
    let menuRows = 0;
    for (const { img, orig, tr, data, m2File } of ramPlans) {
      const b = ramBackup(p, img.key);
      if (!fs.existsSync(b)) { fs.writeFileSync(b + '.tmp', orig); fs.renameSync(b + '.tmp', b); }
      if (!readEntry(p, img).equals(data)) writeEntry(p, img, data);
      info.ram[img.key] = { rows: tr.applied, installedHash: sha1(data) };
      // M2's description file: ours, or back to M2's own when no menu text is translated
      const m2 = m2For(p, M2_FOLDER[img.lang]), key = m2.fileKeys.get('item_text_patch.bin');
      if (key) {
        const entry = archiveEntry(p, key);
        if (m2File) {
          if (!fs.existsSync(entry.backup)) { fs.writeFileSync(entry.backup + '.tmp', m2File.orig); fs.renameSync(entry.backup + '.tmp', entry.backup); }
          if (!readEntry(p, entry).equals(m2File.data)) writeEntry(p, entry, m2File.data);
        } else if (fs.existsSync(entry.backup)) writeEntry(p, entry, pristineEntry(p, entry));
      }
      menuRows = Math.max(menuRows, tr.applied);
      tr.replaced.forEach((c) => { for (const r of Object.values(result)) if (!r.replaced.includes(c)) r.replaced.push(c); });
      tr.unknown.forEach((c) => { for (const r of Object.values(result)) if (!r.unknown.includes(c)) r.unknown.push(c); });
    }
    stagePlan.replaced.forEach((c) => { for (const r of Object.values(result)) if (!r.replaced.includes(c)) r.replaced.push(c); });
    stagePlan.unknown.forEach((c) => { for (const r of Object.values(result)) if (!r.unknown.includes(c)) r.unknown.push(c); });
    info.screens = { rows: stagePlan.applied };
    info.installedAt = new Date().toISOString();
    info.psbHash = opened[0].d.loc.psbHash;
    fs.writeFileSync(p.info, JSON.stringify(info, null, 2), 'utf8');
    return { discs: result, menu: { rows: menuRows }, screens: { rows: stagePlan.applied } };
  } finally { opened.forEach(({ d }) => d.close()); }
}

export function uninstall(root) {
  const p = gamePaths(root);
  const restored = [];
  for (const id of Object.keys(DISCS)) {
    if (!fs.existsSync(p.backupJson(id))) continue;
    const d = openDisc(p, id, { writable: true });
    try {
      for (const [l, s] of d.backup) d.current.writeRaw(l, s);
      for (const [l, s] of d.backup) if (!d.current.rawCurrent(l).equals(s)) throw new Error(`${DISCS[id].title}: geri yükleme doğrulanamadı.`);
      restored.push(id);
    } finally { d.close(); }
  }
  for (const img of ramImages(p)) {
    const b = ramBackup(p, img.key);
    if (!fs.existsSync(b)) continue;
    const orig = fs.readFileSync(b);
    if (orig.length !== img.length) throw new Error('RAM görüntüsü yedeği bu oyun sürümüne uymuyor; geri yüklenmedi.');
    writeEntry(p, img, orig);
    restored.push(img.lang + '-ram');
  }
  for (const folder of new Set(Object.values(M2_FOLDER))) {
    const key = `${folder}/patch/item_text_patch.bin.m`;
    if (!loadIndex(p.windata).files[key] || !fs.existsSync(m2Backup(p, key))) continue;
    const entry = archiveEntry(p, key), orig = fs.readFileSync(entry.backup);
    if (orig.length !== entry.length) throw new Error('M2 açıklama dosyasının yedeği bu oyun sürümüne uymuyor; geri yüklenmedi.');
    writeEntry(p, entry, orig);
    restored.push(folder + '-m2');
  }
  fs.rmSync(p.patchDir, { recursive: true, force: true });
  return restored;
}

export function status(root) {
  const p = gamePaths(root);
  const info = readInfo(p);
  const discs = {};
  for (const id of Object.keys(DISCS)) {
    const mine = info?.discs?.[id];
    let installed = false;
    if (mine && fs.existsSync(p.backupJson(id))) {
      const d = openDisc(p, id);
      try { installed = installedHashOf(d.current, d.backup.keys()) === mine.installedHash; } finally { d.close(); }
    }
    discs[id] = { installed, replaced: !!mine && !installed, rows: mine?.rows || 0, subtitleRows: mine?.subtitleRows || 0 };
  }
  let menuRows = 0, menuInstalled = false;
  for (const img of ramImages(p)) {
    const mine = info?.ram?.[img.key];
    if (mine && sha1(readEntry(p, img)) === mine.installedHash) { menuInstalled = true; menuRows = Math.max(menuRows, mine.rows); }
  }
  return { installedAt: info?.installedAt || null, discs, menu: { installed: menuInstalled, rows: menuRows }, installed: Object.values(discs).some((x) => x.installed) };
}
