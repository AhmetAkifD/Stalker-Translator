// Builds and installs the PEACE WALKER Turkish patch.
//
// The game's Brazilian Portuguese mode reads its texts from mgspw/EXLANG/Text/*.olang (Portuguese in
// the Spanish slot of every message). The patch writes the Turkish there, so the game is played with
// "Português (Brasil)" selected in the launcher. Changed files:
//   EXLANG/Text/{0077040c,00c7f1dc,00c7f1dd}.olang  - Turkish texts
//   FONT/{0007ccd8,000ebbe8}.xpr                     - ğ Ğ ş Ş ı İ for the normal fonts
//   Text/{0024e502,005302d4,...}.txp                 - Ğ Ş İ Ç Ö Ü for the blocky pixel fonts
// The six Turkish capitals are written as the ASCII characters _ \ } { ^ | (see pwText.js), which
// both kinds of fonts draw as the Turkish letters after the font patch.
// Originals are copied to <game>/turkce_yama/yedek/ on the first install and put back by "uninstall".
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { nameHash, crypt } from './crypto.js';
import { parseRbx, rbxEntries, rebuildRbx, LANG } from './rbx.js';
import { englishTexts } from './archives.js';
import { patchXprFont, patchMenuTxp } from './fonts.js';
import { encodeForGame, isTranslatablePw } from '../../src/utils/mgspw/pwText.js';

export const PATCH_DIR = 'turkce_yama';
const INFO_FILE = 'turkce_yama.json';

// Text files, by the key the page uses.
export const TEXT_FILES = {
  story: { rel: 'mgspw/EXLANG/Text/00c7f1dc.olang', title: 'Hikâye, görevler ve arayüz' },
  items: { rel: 'mgspw/EXLANG/Text/00c7f1dd.olang', title: 'Eşyalar, menüler ve açıklamalar' },
  help: { rel: 'mgspw/EXLANG/Text/0077040c.olang', title: 'Kısa yardım metinleri' },
};
const FONT_FILES = ['mgspw/FONT/0007ccd8.xpr', 'mgspw/FONT/000ebbe8.xpr'];
const MENU_FONT_FILES = ['0024e502', '005302d4', '005318e4', '005318e5', '0082988a', '008299c5'].map((n) => `mgspw/Text/${n}.txp`);

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
const abs = (root, rel) => path.join(root, ...rel.split('/'));

export const gamePaths = (root) => ({
  root,
  exe: path.join(root, 'mgspw', 'METAL GEAR SOLID PEACE WALKER.exe'),
  mlg: path.join(root, 'mgspw', 'MLG'),
  patchDir: path.join(root, PATCH_DIR),
  info: path.join(root, PATCH_DIR, INFO_FILE),
  backup: (rel) => path.join(root, PATCH_DIR, 'yedek', ...rel.split('/')),
});

export const requiredFiles = () => [...Object.values(TEXT_FILES).map((f) => f.rel), ...FONT_FILES, ...MENU_FONT_FILES];

export function readInfo(p) {
  try { return JSON.parse(fs.readFileSync(p.info, 'utf8')); } catch { return null; }
}

// The untouched file: the backup while our patched file is in place, otherwise the game file itself.
function loadOriginal(p, info, rel) {
  const current = fs.readFileSync(abs(p.root, rel));
  const mine = info?.files?.[rel];
  if (mine && sha1(current) === mine.installedHash) {
    let backup = null;
    try { backup = fs.readFileSync(p.backup(rel)); } catch { /* missing */ }
    if (!backup || sha1(backup) !== mine.originalHash) throw new Error(`${rel}: yama yedeği bulunamadı veya bozuk. Steam'den "Oyun dosyalarını doğrula" ile orijinal dosyayı geri alın.`);
    return { bytes: backup, fromBackup: true };
  }
  return { bytes: current, fromBackup: false };
}

const rowId = (key, e) => `${key}:${e.group.toString(16)}:${e.msg.toString(16)}:${e.n}`;

function textTable(p, info, key) {
  const rel = TEXT_FILES[key].rel;
  const original = loadOriginal(p, info, rel);
  const plain = crypt(original.bytes, nameHash(path.basename(rel)));
  return { rel, original, table: parseRbx(plain) };
}

// English + Portuguese rows of every text file:
// { files: { story: [{ id, group, msg, en, pt, translatable }], ... } }
export function readSource(root) {
  const p = gamePaths(root);
  const info = readInfo(p);
  const english = englishTexts(p.mlg);
  const files = {};
  for (const key of Object.keys(TEXT_FILES)) {
    const { table } = textTable(p, info, key);
    files[key] = rbxEntries(table)
      .filter((e) => e.lang === LANG.es && e.text)
      .map((e) => {
        const en = english.get(`${e.group.toString(16)}:${e.msg.toString(16)}:${e.n}`) || '';
        return { id: rowId(key, e), group: e.group.toString(16), msg: e.msg.toString(16), en, pt: e.text, translatable: isTranslatablePw(e.text) };
      });
  }
  return { files };
}

export function status(root) {
  const p = gamePaths(root);
  const info = readInfo(p);
  const files = {};
  for (const rel of requiredFiles()) {
    const mine = info?.files?.[rel];
    const hash = sha1(fs.readFileSync(abs(root, rel)));
    files[rel] = { installed: !!mine && hash === mine.installedHash, replaced: !!mine && hash !== mine.installedHash };
  }
  const text = {};
  for (const [key, f] of Object.entries(TEXT_FILES)) text[key] = { ...files[f.rel], rows: info?.rows?.[key] || 0 };
  return {
    installedAt: info?.installedAt || null,
    text,
    fontsInstalled: [...FONT_FILES, ...MENU_FONT_FILES].every((rel) => files[rel].installed),
    installed: Object.values(files).some((f) => f.installed),
    replaced: Object.values(files).some((f) => f.replaced),
  };
}

function writeFile(p, info, rel, original, out) {
  if (!original.fromBackup) {
    fs.mkdirSync(path.dirname(p.backup(rel)), { recursive: true });
    fs.writeFileSync(p.backup(rel), original.bytes);
  }
  fs.writeFileSync(abs(p.root, rel), out);
  info.files[rel] = { originalHash: sha1(original.bytes), installedHash: sha1(out) };
}

// input = { story: [{ id, text }], items: [...], help: [...] }
export function install(root, input) {
  const p = gamePaths(root);
  const info = readInfo(p) || { tool: 'Game Translator - METAL GEAR SOLID PEACE WALKER Türkçe Yama', files: {}, rows: {} };
  info.files ||= {};
  info.rows ||= {};
  const result = {};
  for (const key of Object.keys(TEXT_FILES)) {
    const list = Array.isArray(input?.[key]) ? input[key] : [];
    const { rel, original, table } = textTable(p, info, key);
    const byId = new Map(rbxEntries(table).filter((e) => e.lang === LANG.es && e.text).map((e) => [rowId(key, e), e]));
    const replace = new Map();
    for (const t of list) {
      const e = byId.get(t?.id);
      if (!e || typeof t.text !== 'string' || !t.text.trim() || !isTranslatablePw(e.text)) continue;
      replace.set(e.rec, encodeForGame(t.text));
    }
    if (replace.size === 0) continue;
    const out = crypt(rebuildRbx(table, replace), nameHash(path.basename(rel)));
    writeFile(p, info, rel, original, out);
    info.rows[key] = replace.size;
    result[key] = { rows: replace.size };
  }
  if (Object.keys(result).length === 0) throw new Error('Kaydedilmiş Türkçe satır yok.');

  let fonts = 0;
  for (const rel of FONT_FILES) {
    const original = loadOriginal(p, info, rel);
    const r = patchXprFont(original.bytes, path.basename(rel));
    if (r.changed) { writeFile(p, info, rel, original, r.data); fonts++; }
  }
  for (const rel of MENU_FONT_FILES) {
    const original = loadOriginal(p, info, rel);
    const r = patchMenuTxp(original.bytes, path.basename(rel));
    if (r.changed) { writeFile(p, info, rel, original, r.data); fonts++; }
  }
  info.installedAt = new Date().toISOString();
  fs.mkdirSync(p.patchDir, { recursive: true });
  fs.writeFileSync(p.info, JSON.stringify(info, null, 2), 'utf8');
  return { files: result, fonts };
}

export function uninstall(root) {
  const p = gamePaths(root);
  const info = readInfo(p);
  const restored = [];
  for (const [rel, mine] of Object.entries(info?.files || {})) {
    const target = abs(root, rel);
    if (!fs.existsSync(target) || sha1(fs.readFileSync(target)) !== mine.installedHash) continue; // Steam put the original back
    const backup = fs.readFileSync(p.backup(rel));
    if (sha1(backup) !== mine.originalHash) throw new Error(`${rel}: yedek bozuk, geri yüklenmedi. Steam'den "Oyun dosyalarını doğrula" kullanın.`);
    fs.writeFileSync(target, backup);
    restored.push(rel);
  }
  fs.rmSync(p.patchDir, { recursive: true, force: true });
  return restored;
}
