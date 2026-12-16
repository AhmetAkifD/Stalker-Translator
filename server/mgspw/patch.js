// Builds and installs the PEACE WALKER Turkish patch.
//
// The game's Brazilian Portuguese mode reads its texts from mgspw/EXLANG/Text/*.olang (Portuguese in
// the Spanish slot of every message). The patch writes the Turkish there, so the game is played with
// "Português (Brasil)" selected in the launcher. Changed files:
//   EXLANG/Text/{0077040c,00c7f1dc,00c7f1dd}.olang  - Turkish texts
//   FONT/{0007ccd8,000ebbe8}.xpr                     - ğ Ğ ş Ş ı İ for the normal fonts
//   Text/{0024e502,005302d4,...}.txp                 - Ğ Ş İ Ç Ö Ü for the blocky pixel fonts
//   MLG/Text/*.olang                                 - the few texts the Portuguese files lack: the game
//                                                      shows their Spanish slot (rewritten in place)
//   EXLANG/disc0_rel/002aba34.DAT                    - in-mission radio lines (radio.js; changed entries
//                                                      are written over their own blocks)
//   EXLANG/disc0_rel/0076531d.DAT                    - briefing and cassette tape subtitles (tapes.js;
//                                                      longer tapes grow and move the later records)
//   EXLANG/disc0_rel/009645fa.PDT (4 entries)        - the tape positions (tapeIndex.js, written in place)
//   launcher/.../aa/StandaloneWindows64/*.bundle      - the launcher's text tables and Latin fonts, and its
//   launcher/.../aa/catalog.bin                         Addressables catalog (launcher/launcher.js)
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
import { readRadioSource, installRadio, radioStatus, uninstallRadio } from './radio.js';
import { TAPES_REL, readTapeRows, patchTapes } from './tapes.js';
import { installTapeIndex, tapeIndexStatus, uninstallTapeIndex } from './tapeIndex.js';
import { LAUNCHER_TABLES, LAUNCHER_FONTS, LAUNCHER_NOTICES, CATALOG_REL, NOTICE_W, NOTICE_H, launcherRows, noticeRows, noticeRowId, patchLauncherTable, patchLauncherFont, patchLauncherNotice, patchCatalog } from './launcher/launcher.js';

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
const hasLauncher = (root) => fs.existsSync(path.join(root, ...CATALOG_REL.split('/')));
const abs = (root, rel) => path.join(root, ...rel.split('/'));

export const gamePaths = (root) => ({
  root,
  exe: path.join(root, 'mgspw', 'METAL GEAR SOLID PEACE WALKER.exe'),
  mlg: path.join(root, 'mgspw', 'MLG'),
  patchDir: path.join(root, PATCH_DIR),
  info: path.join(root, PATCH_DIR, INFO_FILE),
  backup: (rel) => path.join(root, PATCH_DIR, 'yedek', ...rel.split('/')),
});

// Multi-language text files (mgspw/MLG/Text): messages missing from the Portuguese files are shown from
// their Spanish slot, so those rows are translated there.
const mlgTextFiles = (root) => fs.readdirSync(path.join(root, 'mgspw', 'MLG', 'Text')).filter((f) => /\.olang$/i.test(f)).sort().map((f) => `mgspw/MLG/Text/${f}`);
const msgKey = (e) => `${e.group.toString(16)}:${e.msg.toString(16)}:${e.n}`;
const mlgRowId = (rel, e) => `mlg:${path.basename(rel, '.olang')}:${msgKey(e)}`;

function exlangKeys(p, info) {
  const keys = new Set();
  for (const key of Object.keys(TEXT_FILES)) for (const e of rbxEntries(textTable(p, info, key).table)) if (e.lang === LANG.es) keys.add(msgKey(e));
  return keys;
}

function mlgTable(p, info, rel) {
  const original = loadOriginal(p, info, rel);
  return { original, table: parseRbx(crypt(original.bytes, nameHash(path.basename(rel)))) };
}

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
        const en = english.get(msgKey(e)) || '';
        return { id: rowId(key, e), group: e.group.toString(16), msg: e.msg.toString(16), en, pt: e.text, translatable: isTranslatablePw(e.text) };
      });
  }
  const known = exlangKeys(p, info);
  files.mlg = [];
  for (const rel of mlgTextFiles(root)) {
    const entries = rbxEntries(mlgTable(p, info, rel).table);
    const en = new Map(entries.filter((e) => e.lang === LANG.en).map((e) => [msgKey(e), e.text]));
    for (const e of entries) {
      if (e.lang !== LANG.es || !e.text || known.has(msgKey(e))) continue;
      files.mlg.push({ id: mlgRowId(rel, e), group: e.group.toString(16), msg: e.msg.toString(16), en: en.get(msgKey(e)) || '', pt: e.text, translatable: isTranslatablePw(e.text), spanish: true });
    }
  }
  files.radio = readRadioSource(root, info);
  files.tapes = readTapeRows(loadOriginal(p, info, TAPES_REL).bytes);
  files.launcher = hasLauncher(root)
    ? [...Object.entries(LAUNCHER_TABLES).flatMap(([table, t]) => launcherRows(table, loadOriginal(p, info, t.rel).bytes)), ...noticeRows()]
    : [];
  return { files };
}

export function status(root) {
  const p = gamePaths(root);
  const info = readInfo(p);
  const files = {};
  for (const rel of new Set([...requiredFiles(), ...Object.keys(info?.files || {})])) {
    const mine = info?.files?.[rel];
    let hash = null;
    try { hash = sha1(fs.readFileSync(abs(root, rel))); } catch { /* missing */ }
    files[rel] = { installed: !!mine && hash === mine.installedHash, replaced: !!mine && hash !== mine.installedHash };
  }
  const text = {};
  for (const [key, f] of Object.entries(TEXT_FILES)) text[key] = { ...files[f.rel], rows: info?.rows?.[key] || 0 };
  const mlgFiles = Object.keys(files).filter((rel) => rel.startsWith('mgspw/MLG/Text/'));
  text.mlg = { installed: mlgFiles.some((rel) => files[rel].installed), replaced: mlgFiles.some((rel) => files[rel].replaced), rows: info?.rows?.mlg || 0 };
  const radio = radioStatus(root, info);
  text.radio = { ...radio, rows: info?.rows?.radio || 0 };
  const tapeFile = files[TAPES_REL] || { installed: false, replaced: false }, tapeIndex = tapeIndexStatus(root, info);
  text.tapes = { installed: tapeFile.installed, replaced: tapeFile.replaced || tapeIndex.replaced, rows: info?.rows?.tapes || 0 };
  const launcherFiles = Object.keys(files).filter((rel) => rel.startsWith('launcher/'));
  text.launcher = { installed: launcherFiles.some((rel) => files[rel].installed), replaced: launcherFiles.some((rel) => files[rel].replaced), rows: info?.rows?.launcher || 0 };
  return {
    installedAt: info?.installedAt || null,
    patchType: info?.patchType || 'api',
    text,
    fontsInstalled: [...FONT_FILES, ...MENU_FONT_FILES].every((rel) => files[rel].installed),
    installed: Object.values(files).some((f) => f.installed) || radio.installed || tapeIndex.installed,
    replaced: Object.values(files).some((f) => f.replaced) || radio.replaced || tapeIndex.replaced,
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
export async function install(root, input, patchType = 'api') {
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

  // texts missing from the Portuguese files, in the multi-language files
  const mlgList = Array.isArray(input?.mlg) ? input.mlg : [];
  if (mlgList.length) {
    let rows = 0;
    for (const rel of mlgTextFiles(root)) {
      const { original, table } = mlgTable(p, info, rel);
      const byId = new Map(rbxEntries(table).filter((e) => e.lang === LANG.es && e.text).map((e) => [mlgRowId(rel, e), e]));
      const replace = new Map();
      for (const t of mlgList) {
        const e = byId.get(t?.id);
        if (e && typeof t.text === 'string' && t.text.trim()) replace.set(e.rec, encodeForGame(t.text));
      }
      if (!replace.size) continue;
      writeFile(p, info, rel, original, crypt(rebuildRbx(table, replace), nameHash(path.basename(rel))));
      rows += replace.size;
    }
    if (rows) { info.rows.mlg = rows; result.mlg = { rows }; }
  }

  // in-mission radio lines (normal font: Turkish letters are written as they are)
  const radioList = Array.isArray(input?.radio) ? input.radio : [];
  // (a line break typed in the editor becomes the game's "\n" code)
  const radioText = (t) => t.replace(/\r\n|\n/g, '\\n');
  const radio = await installRadio(root, info, new Map(radioList.filter((t) => typeof t?.text === 'string' && t.text.trim()).map((t) => [t.id, radioText(t.text)])));
  if (radio.rows || radio.tooLong.length) { info.rows.radio = radio.rows; result.radio = { rows: radio.rows, tooLong: radio.tooLong }; }

  // briefing and cassette tape subtitles (normal font: Turkish letters as they are)
  const tapeList = Array.isArray(input?.tapes) ? input.tapes : [];
  if (tapeList.length || info.files[TAPES_REL]) {
    const original = loadOriginal(p, info, TAPES_REL);
    const tapes = patchTapes(original.bytes, new Map(tapeList.filter((t) => typeof t?.text === 'string' && t.text.trim()).map((t) => [t.id, t.text])));
    if (tapes.rows) {
      // the game finds the records through STAGEDAT: point it at the moved records first
      await installTapeIndex(root, info, original.bytes, tapes.data);
      writeFile(p, info, TAPES_REL, original, tapes.data);
      info.rows.tapes = tapes.rows;
    } else if (original.fromBackup) { // no tape translation any more: put the originals back
      await installTapeIndex(root, info, original.bytes, original.bytes);
      fs.writeFileSync(abs(p.root, TAPES_REL), original.bytes);
      delete info.files[TAPES_REL];
      info.rows.tapes = 0;
    }
    if (tapes.rows || tapes.tooLong.length) result.tapes = { rows: tapes.rows, tooLong: tapes.tooLong };
  }

  // the game launcher: text tables (Portuguese column), its fonts and the Addressables catalog
  const launcherRowsDone = installLauncher(p, info, input?.launcher);
  if (launcherRowsDone) result.launcher = { rows: launcherRowsDone };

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
  info.patchType = patchType;
  fs.mkdirSync(p.patchDir, { recursive: true });
  fs.writeFileSync(p.info, JSON.stringify(info, null, 2), 'utf8');
  return { files: result, fonts };
}

// The game launcher: text tables (Portuguese column), its Latin fonts and the Addressables catalog.
// input: [{ id, text, english? }]. Returns the number of rows written. (Exported for tests.)
export function installLauncher(p, info, input) {
  // (only rows written in English for untranslated text do not count: then the launcher is left as it is)
  const launcherInput = Array.isArray(input) ? input : [];
  const launcherList = launcherInput.some((t) => !t?.english) ? launcherInput : [];
  if (hasLauncher(p.root) && (launcherList.length || Object.keys(info.files).some((rel) => rel.startsWith('launcher/')))) {
    const tr = new Map(launcherList.filter((t) => typeof t?.text === 'string' && t.text.trim()).map((t) => [t.id, t.text]));
    const changes = [];
    let rows = 0;
    const put = (rel, original, data) => {
      if (data) { writeFile(p, info, rel, original, data); changes.push({ before: original.bytes, after: data }); }
      else if (original.fromBackup) { fs.writeFileSync(abs(p.root, rel), original.bytes); delete info.files[rel]; }
    };
    for (const [table, t] of Object.entries(LAUNCHER_TABLES)) {
      const original = loadOriginal(p, info, t.rel);
      const r = patchLauncherTable(table, original.bytes, tr);
      rows += r.rows;
      put(t.rel, original, r.data);
    }
    // notice images: the page sends the drawn Turkish as base64 gray pixels (item.image)
    for (const key of Object.keys(LAUNCHER_NOTICES)) {
      const item = launcherList.find((t) => t?.id === noticeRowId(key) && !t.english && typeof t.image === 'string');
      const gray = item ? Buffer.from(item.image, 'base64') : null;
      if (gray && gray.length !== NOTICE_W * NOTICE_H) throw new Error('Uyarı görüntüsü yanlış boyutta geldi.');
      if (gray) rows++;
      for (const rel of LAUNCHER_NOTICES[key].bundles) {
        const original = loadOriginal(p, info, rel);
        put(rel, original, gray ? patchLauncherNotice(original.bytes, gray) : null);
      }
    }
    for (const rel of LAUNCHER_FONTS) {
      const original = loadOriginal(p, info, rel);
      put(rel, original, rows ? patchLauncherFont(original.bytes) : null);
    }
    put(CATALOG_REL, loadOriginal(p, info, CATALOG_REL), changes.length ? patchCatalog(loadOriginal(p, info, CATALOG_REL).bytes, changes) : null);
    info.rows.launcher = rows;
    return rows;
  }
  return 0;

}

export function uninstall(root) {
  const p = gamePaths(root);
  const info = readInfo(p);
  const restored = [];
  const radio = uninstallRadio(root, info);
  if (radio) restored.push(`${radio} telsiz arşivi parçası`);
  const tapeIndex = uninstallTapeIndex(root, info);
  if (tapeIndex) restored.push(`${tapeIndex} kaset dizini girdisi`);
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
