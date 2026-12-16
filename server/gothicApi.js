// Local API used by the Gothic page (Steam "Gothic", 1.08k with SystemPack).
// The game reads its text from loose files under _work/data/scripts:
//   _compiled/GOTHIC.DAT (item names, dialogue choices, log entries, screen messages ...), _compiled/MENU.DAT (menus)
//   content/cutscene/OU.BIN and OU.CSL (dialogue subtitles)
// The patch writes the Turkish text into those files (originals copied to <game>/turkce_yama/yedek/ first) and
// adds Data/Turkce_Yama.vdf with the fonts extended by the Turkish letters. "Uninstall" puts the originals back.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { exists, steamGameCandidates, isProcessRunning, createApiPlugin } from './apiUtils.js';
import { parseDat, buildDat } from './gothic/daedalus.js';
import { parseOuBin, buildOuBin, patchOuCsl } from './gothic/ouLib.js';
import { buildCatalog } from './gothic/catalog.js';
import { addTurkishGlyphs } from './gothic/font.js';
import { readVdfIndex, readVdfFile, buildVdf } from './gothic/vdf.js';
import { encodeGothicText } from '../src/utils/gothic/gothicText.js';

const BASE = '/api/gothic';
const GAME_DIR_NAME = 'Gothic';
const EXE = path.join('system', 'GOTHIC.EXE');
const PATCH_DIR = 'turkce_yama';
const INFO_FILE = 'turkce_yama.json';
const FONT_VDF = path.join('Data', 'Turkce_Yama.vdf');

// Text files the patch changes (relative to the game folder).
const TARGETS = {
  gothic: '_work/DATA/scripts/_compiled/GOTHIC.DAT',
  menu: '_work/DATA/scripts/_compiled/MENU.DAT',
  ouBin: '_work/DATA/scripts/content/CUTSCENE/OU.BIN',
  ouCsl: '_work/DATA/scripts/content/CUTSCENE/OU.CSL',
};

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

function normalizeGameRoot(input) {
  if (typeof input !== 'string') return '';
  let p = input.trim().replace(/^"+|"+$/g, '');
  if (!p) return '';
  if (/\.exe$/i.test(p)) p = path.dirname(p);
  if (/[\\/]system[\\/]?$/i.test(p)) p = path.dirname(p.replace(/[\\/]+$/, ''));
  return path.resolve(p);
}

const paths = (root) => ({
  root,
  exe: path.join(root, EXE),
  patchDir: path.join(root, PATCH_DIR),
  info: path.join(root, PATCH_DIR, INFO_FILE),
  fontVdf: path.join(root, FONT_VDF),
  target: (k) => path.join(root, ...TARGETS[k].split('/')),
  backup: (k) => path.join(root, PATCH_DIR, 'yedek', ...TARGETS[k].split('/')),
});

async function validateGame(input) {
  const root = normalizeGameRoot(input);
  if (!root) return { ok: false, error: 'Oyun yolu boş.' };
  const p = paths(root);
  if (!(await exists(p.exe))) return { ok: false, root, error: `Bu klasörde "${EXE}" bulunamadı. Gothic'in ana klasörünü seçin.` };
  for (const k of Object.keys(TARGETS)) {
    if (!(await exists(p.target(k)))) return { ok: false, root, error: `Metin dosyası bulunamadı: ${TARGETS[k]}` };
  }
  return { ok: true, root, exe: p.exe };
}

async function detectGame() {
  for (const c of await steamGameCandidates(GAME_DIR_NAME)) {
    const v = await validateGame(c);
    if (v.ok) return v;
  }
  return { ok: false, error: 'Oyun otomatik bulunamadı. Lütfen Gothic klasörünü (içinde system\\GOTHIC.EXE olan) elle girin.' };
}

const isRunning = async () => (await isProcessRunning('GOTHIC.EXE')) || (await isProcessRunning('GothicMod.exe'));

async function readInfo(p) {
  try { return JSON.parse(await fs.readFile(p.info, 'utf8')); } catch { return null; }
}

// The untouched file: the backup while our patch is installed, otherwise the game file itself.
async function loadOriginal(p, info, k) {
  const current = await fs.readFile(p.target(k));
  const mine = info?.files?.[k];
  if (mine && sha1(current) === mine.installedHash) {
    const backup = await fs.readFile(p.backup(k)).catch(() => null);
    if (!backup || sha1(backup) !== mine.originalHash) throw new Error(`${TARGETS[k]}: yama yedeği bulunamadı veya bozuk. Steam'den "Oyun dosyalarını doğrula" ile orijinal dosyaları geri alın.`);
    return { bytes: backup, fromBackup: true };
  }
  return { bytes: current, fromBackup: false };
}

async function loadOriginals(p, info) {
  const out = {};
  for (const k of Object.keys(TARGETS)) out[k] = await loadOriginal(p, info, k);
  return out;
}

// Catalog of the original files, cached by their hashes (building it takes a moment).
let cache = null;
function catalogOf(orig) {
  const key = Object.values(orig).map((o) => sha1(o.bytes)).join(':');
  if (cache?.key === key) return cache;
  const dat = parseDat(orig.gothic.bytes), menu = parseDat(orig.menu.bytes), ou = parseOuBin(orig.ouBin.bytes);
  cache = { key, dat, menu, ou, catalog: buildCatalog(dat, menu, ou) };
  return cache;
}

async function getSource(body) {
  const v = await validateGame(body.gamePath);
  if (!v.ok) throw new Error(v.error);
  const p = paths(v.root);
  const { catalog } = catalogOf(await loadOriginals(p, await readInfo(p)));
  return catalog;
}

async function getStatus(input) {
  const v = await validateGame(input);
  if (!v.ok) return { valid: false, error: v.error, root: v.root };
  const p = paths(v.root);
  const info = await readInfo(p);
  let installed = !!info, replaced = false;
  for (const [k, mine] of Object.entries(info?.files || {})) {
    const hash = sha1(await fs.readFile(p.target(k)));
    if (hash !== mine.installedHash) { installed = false; replaced = true; }
  }
  if (info && !(await exists(p.fontVdf))) { installed = false; replaced = true; }
  return {
    valid: true,
    root: v.root,
    installedAt: info?.installedAt || null,
    installed,
    replaced,
    rows: info?.rows || 0,
    fonts: info?.fonts || [],
    running: await isRunning(),
  };
}

// Newest copy of every font (FNT + texture) in the game's volumes.
async function loadFonts(root) {
  const dataDir = path.join(root, 'Data');
  const names = (await fs.readdir(dataDir)).filter((n) => /\.vdf$/i.test(n) && n.toLowerCase() !== path.basename(FONT_VDF).toLowerCase());
  const newest = new Map(); // path -> { volume, entry, ts }
  for (const n of names) {
    const vol = path.join(dataDir, n);
    let idx;
    try { idx = await readVdfIndex(vol); } catch { continue; }
    for (const e of idx.files) {
      if (!/\/FONT_[^/]*(\.FNT|-C\.TEX)$/.test(e.path)) continue;
      const prev = newest.get(e.path);
      if (!prev || idx.timestamp > prev.ts) newest.set(e.path, { volume: vol, entry: e, ts: idx.timestamp });
    }
  }
  const fonts = [];
  for (const [fntPath, f] of newest) {
    if (!fntPath.endsWith('.FNT')) continue;
    const texPath = fntPath.replace(/\.FNT$/, '-C.TEX');
    const t = newest.get(texPath);
    if (!t) continue;
    fonts.push({ fntPath, texPath, fnt: await readVdfFile(f.volume, f.entry), tex: await readVdfFile(t.volume, t.entry) });
  }
  return fonts;
}

const symbolName = (id) => (id.startsWith('#') ? '\xff' + id.slice(1) : id);

// "dat:NAME" / "dat:NAME:3" -> { name, k }
function parseSymId(rest) {
  const m = /^(.*?)(?::(\d+))?$/.exec(rest);
  return { name: symbolName(m[1]), k: m[2] ? Number(m[2]) : 0 };
}

function datReplacements(dat, items) {
  const byName = new Map(dat.syms.map((s) => [s.name, s]));
  const values = new Map();
  for (const { rest, bytes } of items) {
    const { name, k } = parseSymId(rest);
    const s = byName.get(name);
    if (!s?.strings || k >= s.strings.length) continue;
    if (!values.has(s.i)) values.set(s.i, [...s.strings]);
    values.get(s.i)[k] = bytes;
  }
  return values;
}

async function install(body) {
  const v = await validateGame(body.gamePath);
  if (!v.ok) throw new Error(v.error);
  if (await isRunning()) throw new Error('Oyun açık. Lütfen önce Gothic\'i kapatın.');
  const p = paths(v.root);
  const input = Array.isArray(body.rows) ? body.rows : [];
  const info = (await readInfo(p)) || { tool: 'Game Translator - Gothic Türkçe Yama', files: {} };
  const orig = await loadOriginals(p, info);
  const { dat, menu, ou, catalog } = catalogOf(orig);
  const known = new Set(catalog.rows.map((r) => r.id));

  const replaced = new Set(), unknown = new Set();
  const datItems = [], menuItems = [], ouMap = new Map();
  let count = 0;
  for (const t of input) {
    if (!t || typeof t.text !== 'string' || !t.text.trim() || !known.has(t.id)) continue;
    const enc = encodeGothicText(t.text);
    enc.replaced.forEach((c) => replaced.add(c));
    enc.unknown.forEach((c) => unknown.add(c));
    const bytes = Buffer.from(enc.bytes);
    const [kind, ...restParts] = t.id.split(':');
    const rest = restParts.join(':');
    if (kind === 'dat') datItems.push({ rest, bytes });
    else if (kind === 'menu') menuItems.push({ rest, bytes });
    else if (kind === 'ou') ouMap.set(rest, bytes);
    else continue;
    count++;
  }
  if (count === 0) throw new Error('Kaydedilmiş Türkçe satır yok.');

  const outputs = {
    gothic: buildDat(dat, datReplacements(dat, datItems)),
    menu: buildDat(menu, datReplacements(menu, menuItems)),
    ouBin: buildOuBin(ou, ouMap),
    ouCsl: patchOuCsl(orig.ouCsl.bytes, ouMap).bytes,
  };
  // check the new files can be read back before touching the game
  parseDat(outputs.gothic); parseDat(outputs.menu); parseOuBin(outputs.ouBin);

  const fonts = await loadFonts(v.root);
  const vdfFiles = [];
  const fontNames = [];
  for (const f of fonts) {
    const r = addTurkishGlyphs(f.fnt, f.tex);
    if (!r) continue;
    vdfFiles.push({ path: f.fntPath, data: r.fnt }, { path: f.texPath, data: r.tex });
    fontNames.push(f.fntPath.split('/').pop().replace(/\.FNT$/, ''));
  }
  if (!vdfFiles.length) throw new Error('Oyunun fontları bulunamadı (Data\\*.vdf).');

  for (const k of Object.keys(TARGETS)) {
    if (!orig[k].fromBackup) {
      await fs.mkdir(path.dirname(p.backup(k)), { recursive: true });
      await fs.writeFile(p.backup(k), orig[k].bytes);
    }
  }
  for (const k of Object.keys(TARGETS)) {
    await fs.writeFile(p.target(k), outputs[k]);
    info.files[k] = { file: TARGETS[k], originalHash: sha1(orig[k].bytes), installedHash: sha1(outputs[k]) };
  }
  await fs.writeFile(p.fontVdf, buildVdf(vdfFiles, 'Gothic - Turkce Yama fontlari\r\n (Game Translator)'));
  info.rows = count;
  info.fonts = fontNames;
  info.installedAt = new Date().toISOString();
  await fs.mkdir(p.patchDir, { recursive: true });
  await fs.writeFile(p.info, JSON.stringify(info, null, 2), 'utf8');
  return { ok: true, rows: count, fonts: fontNames, replaced: [...replaced], unknown: [...unknown] };
}

async function uninstall(body) {
  const v = await validateGame(body.gamePath);
  if (!v.ok) throw new Error(v.error);
  if (await isRunning()) throw new Error('Oyun açık. Lütfen önce Gothic\'i kapatın.');
  const p = paths(v.root);
  const info = await readInfo(p);
  const restored = [];
  for (const [k, mine] of Object.entries(info?.files || {})) {
    if (!TARGETS[k]) continue;
    const current = await fs.readFile(p.target(k));
    if (sha1(current) !== mine.installedHash) continue; // replaced by Steam: already original
    const backup = await fs.readFile(p.backup(k));
    if (sha1(backup) !== mine.originalHash) throw new Error(`${TARGETS[k]}: yedek bozuk, geri yüklenmedi. Steam'den "Oyun dosyalarını doğrula" kullanın.`);
    await fs.writeFile(p.target(k), backup);
    restored.push(k);
  }
  await fs.rm(p.fontVdf, { force: true });
  await fs.rm(p.patchDir, { recursive: true, force: true });
  return { ok: true, restored };
}

export default function gothicApi() {
  return createApiPlugin('gothic-api', BASE, async (route, body, method) => {
    if (method === 'GET') return route === '/detect' ? detectGame() : undefined;
    switch (route) {
      case '/validate': return validateGame(body.gamePath);
      case '/status': return getStatus(body.gamePath);
      case '/source': return getSource(body);
      case '/install': return install(body);
      case '/uninstall': return uninstall(body);
      default: return undefined;
    }
  });
}
