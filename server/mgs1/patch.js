// Builds and installs the METAL GEAR SOLID codec patch on the English discs inside alldata.bin.
//  - codec texts are replaced in RADIO.DAT; the rebuilt RADIO.DAT is written into the DUMMY3M.DAT padding
//    at the end of the disc and its directory record is updated (the game finds files via the ISO directory)
//  - radio codes in STAGE.DIR are re-pointed to the new call offsets
//  - font.res in the "init" stage gets the Turkish letters (fits into the stage's free bytes)
// Every sector is changed in place; the original sectors are kept in <game>/turkce_yama/yedek/<disc>.bin.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadIndex } from './archive.js';
import { Disc, fixSector, setDirRecord } from './disc.js';
import { parseRadio, texts, rebuildRadio, findRadioRefs } from './radio.js';
import { addTurkishGlyphs } from './font.js';
import { readDiscSubtitles, buildDiscSubtitles, SUB_SOURCES } from './subtitles.js';
import { decodeMgs1Text, encodeMgs1Text, isTranslatableMgs1 } from '../../src/utils/mgs1/mgs1Text.js';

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
  return { loc, backup, current, pristine, close: () => { current.close(); pristine.close(); } };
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

// Reading all subtitles means scanning ~900 MB, so the result is cached until the game file or the
// backup changes.
const subtitleCache = new Map();
function discSubtitles(p, id, d) {
  const st = fs.statSync(p.bin);
  const bst = fs.existsSync(p.backupJson(id)) ? fs.statSync(p.backupJson(id)).mtimeMs : 0;
  const key = [p.bin, id, st.size, st.mtimeMs, bst].join('|');
  if (!subtitleCache.has(key)) {
    for (const k of subtitleCache.keys()) if (k.startsWith(p.bin + '|' + id + '|')) subtitleCache.delete(k);
    const units = readDiscSubtitles(d.pristine, d.pristine.list(), id).map((u) => ({
      key: u.key, src: u.src, disc: id, idx: u.idx, room: u.room,
      rows: u.rows.map((r) => ({ id: `${u.key}:${r.index}`, unit: u.key, src: u.src, disc: id, index: r.index, text: r.text, translatable: isTranslatableMgs1(r.text) })),
    }));
    subtitleCache.set(key, units);
  }
  return subtitleCache.get(key);
}

export function readSource(root) {
  const p = gamePaths(root);
  const out = { subtitleUnits: [], subtitleRows: [] };
  for (const id of Object.keys(DISCS)) {
    const d = openDisc(p, id);
    try {
      const f = gameFiles(d.pristine);
      if (id === 'disc1') {
        const calls = parseRadio(d.pristine.readFile(f.radio.lba, f.radio.size));
        out.calls = calls.map((c, i) => ({ call: i, freq: c.freq, size: c.blockEnd - c.start - 8 }));
        out.rows = radioRows(calls).map(({ node, ...r }) => r); // eslint-disable-line no-unused-vars
      }
      for (const u of discSubtitles(p, id, d)) {
        const { rows, ...unit } = u;
        out.subtitleUnits.push({ ...unit, lines: rows.length, title: SUB_SOURCES[u.src].title });
        out.subtitleRows.push(...rows);
      }
    } finally { d.close(); }
  }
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
function buildDisc(d, discId, translations) {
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
  if (nSec + 2 > dummySectors) throw new Error('Yeni RADIO.DAT diskteki boş alana sığmıyor.');
  for (let i = 0; i < nSec; i++) {
    const data = Buffer.alloc(2048); built.radio.copy(data, 0, i * 2048, Math.min(built.radio.length, (i + 1) * 2048));
    writes.set(radioLba + i, { data, sub: i === nSec - 1 ? 0x89 : 0x08 });
  }
  for (let s = 0; s < Math.ceil(stage.length / 2048); s++) {
    const want = newStage.subarray(s * 2048, (s + 1) * 2048);
    if (!want.equals(stage.subarray(s * 2048, (s + 1) * 2048))) { const data = Buffer.alloc(2048); want.copy(data); writes.set(f.stage.lba + s, { data }); }
  }
  const newDummyLba = radioLba + nSec + 1;
  for (const [e, lba, size] of [[f.radio, radioLba, built.radio.length], [f.dummy, newDummyLba, f.dummy.size - (newDummyLba - f.dummy.lba) * 2048]]) {
    const w = writes.get(e.dirLba) || { data: Buffer.from(d.pristine.data(e.dirLba)) };
    setDirRecord(w.data, e.recOff, lba, size); writes.set(e.dirLba, w);
  }
  const subs = buildDiscSubtitles(d.pristine, d.pristine.list(), discId, translations);
  for (const [lba, w] of subs.writes) {
    if (writes.has(lba)) throw new Error('İç hata: altyazı ve codec aynı sektörü değiştiriyor (' + lba + ').');
    writes.set(lba, w);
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

const installedHashOf = (disc, lbas) => sha1(...[...lbas].sort((a, b) => a - b).map((l) => disc.rawCurrent(l)));

export function install(root, translationList) {
  const p = gamePaths(root);
  const translations = new Map(translationList.filter((t) => t && typeof t.id === 'string' && typeof t.text === 'string' && t.text.trim()).map((t) => [t.id, t]));
  if (!translations.size) throw new Error('Kaydedilmiş Türkçe satır yok.');
  const info = readInfo(p) || { tool: 'Game Translator - METAL GEAR SOLID Türkçe Yama', discs: {} };
  // Build everything first so that nothing is written when one disc fails.
  const opened = Object.keys(DISCS).map((id) => ({ id, d: openDisc(p, id, { writable: true }) }));
  try {
    const plans = opened.map(({ id, d }) => ({ id, d, ...buildDisc(d, id, translations) }));
    const tooLong = plans.flatMap((pl) => pl.tooLong);
    if (tooLong.length) {
      const label = (k) => { const [disc, src, idx] = k.split(':'); return `${DISCS[disc].title} · ${SUB_SOURCES[src].title} #${idx}`; };
      const list = tooLong.slice(0, 12).map((t) => `${label(t.key)} (${t.over} bayt fazla)`).join(', ');
      throw new Error(`${tooLong.length} sahnenin altyazısı oyundaki yere sığmıyor; bu sahnelerdeki çevirileri biraz kısaltın. Hiçbir şey yazılmadı. ${list}${tooLong.length > 12 ? ', ...' : ''}`);
    }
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
    info.installedAt = new Date().toISOString();
    info.psbHash = opened[0].d.loc.psbHash;
    fs.writeFileSync(p.info, JSON.stringify(info, null, 2), 'utf8');
    return result;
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
  return { installedAt: info?.installedAt || null, discs, installed: Object.values(discs).some((x) => x.installed) };
}
