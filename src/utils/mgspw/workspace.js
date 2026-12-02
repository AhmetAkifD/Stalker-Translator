// PEACE WALKER working folder: the Turkish translations are kept as one JSON file per game text file, e.g.
//   pw_hikaye_turkce.json = { format: 1, file: 'story', entries: { "story:2a618:0:0": { en, pt, tr } } }
// The English (and Portuguese) texts are read from the game by the local patch service.
import { getSource } from './gameApi';
import { isPixelFontText, isPixelCoded, decodePixelText, GAME_LETTERS } from './pwText';

export const TRANSLATION_FILES = {
  story: 'pw_hikaye_turkce.json',
  items: 'pw_esyalar_menuler_turkce.json',
  help: 'pw_yardim_turkce.json',
  radio: 'pw_telsiz_turkce.json',
  mlg: 'pw_eksik_metinler_turkce.json',
  tapes: 'pw_kasetler_turkce.json',
};

export const GROUPS = {
  story: { title: 'Hikâye, görevler ve arayüz', hint: 'EXLANG/Text/00c7f1dc.olang' },
  items: { title: 'Eşyalar, menüler ve açıklamalar', hint: 'EXLANG/Text/00c7f1dd.olang' },
  help: { title: 'Kısa yardım metinleri', hint: 'EXLANG/Text/0077040c.olang' },
  radio: { title: 'Telsiz konuşmaları (görev içi)', hint: 'EXLANG/disc0_rel/002aba34.DAT' },
  mlg: { title: 'Portekizce dosyalarda olmayan metinler (İspanyolca)', hint: 'MLG/Text/*.olang' },
  tapes: { title: 'Kasetler ve brifingler', hint: 'EXLANG/disc0_rel/0076531d.DAT' },
};

// Two separate sets of translations ("patch types"): the API patch is kept in the working folder itself,
// the subscription patch (translated by hand in the Gemini app) in its "abonelik" subfolder, with the same
// file names. The glossary is shared (working folder).
export const PATCH_TYPES = {
  api: { title: 'API yaması', short: 'API' },
  manual: { title: 'Abonelik yaması', short: 'Abonelik' },
};
export const MANUAL_DIR = 'abonelik';
export const translationDir = (root, type) => (type === 'manual' ? root.getDirectoryHandle(MANUAL_DIR, { create: true }) : Promise.resolve(root));

const CONTEXT_TITLES = {
  story: 'Story, missions and interface',
  items: 'Items, menus and descriptions',
  help: 'Short help texts',
  radio: 'In-mission codec lines',
  mlg: 'Other texts',
  tapes: 'Briefings and cassette tapes',
};

// Reference file for the Gemini app: the whole English text of the game (each text once), grouped by
// file and conversation. It is attached to the chat; the requests themselves are the API requests.
export function buildContextText(sources) {
  const seen = new Set();
  const out = [
    'METAL GEAR SOLID PEACE WALKER - complete English text of the game, for reference only.',
    'Do NOT translate this file. Use it only to understand the story, the characters, the situations and the',
    'terms, so that the requested lines are translated consistently. Requests come as separate messages.',
    '',
  ];
  for (const [key, title] of Object.entries(CONTEXT_TITLES)) {
    const rows = sources[key] || [];
    out.push('', `===== ${title} =====`);
    let group = null;
    for (const r of rows) {
      const t = sourceText(r).trim();
      if (!t || !r.translatable || seen.has(t)) continue;
      seen.add(t);
      if (r.group !== group) { if (group !== null) out.push(''); group = r.group; }
      out.push(t.replace(/\r?\n/g, ' / '));
    }
  }
  return out.join('\n');
}

const PAGE_TARGET = 120; // rows per sidebar page (whole text groups are kept together when possible)
const PAGE_MAX = 200;

// The English text of a row; rows the archives have no English for fall back to the Portuguese
// (pixel font lines are shown readable: "OPf*O~O*ES" -> "OPÇÕES").
export const sourceText = (r) => r.en || decodePixelText(r.pt);

// English rows of every file from the local service (translatable rows only).
export async function loadSources(gamePath) {
  const res = await getSource(gamePath);
  const out = {};
  for (const [key, rows] of Object.entries(res.files)) out[key] = rows.filter((r) => r.translatable);
  return out;
}

const snippet = (s) => {
  const t = s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  return t.length > 38 ? t.slice(0, 36) + '…' : t;
};

// Sidebar pages: rows in file order, cut at text group boundaries into pages of ~120 rows.
export function buildFiles(sources) {
  const files = [];
  for (const [key, rows] of Object.entries(sources)) {
    let page = [];
    const flush = () => {
      if (!page.length) return;
      const n = files.filter((f) => f.key === key).length;
      files.push({
        id: `${key}:${n}`,
        key,
        group: key,
        rowIds: new Set(page.map((r) => r.id)),
        label: `${n + 1}. ${snippet(sourceText(page[0]))}`,
        subtitle: `${page.length} satır → ${TRANSLATION_FILES[key]}`,
      });
      page = [];
    };
    let i = 0;
    while (i < rows.length) {
      let j = i;
      while (j < rows.length && rows[j].group === rows[i].group) j++;
      const groupRows = rows.slice(i, j);
      if (page.length && page.length + groupRows.length > PAGE_TARGET) flush();
      for (let k = 0; k < groupRows.length; k += PAGE_MAX) {
        if (page.length && k) flush();
        page.push(...groupRows.slice(k, k + PAGE_MAX));
      }
      if (page.length >= PAGE_TARGET) flush();
      i = j;
    }
    flush();
  }
  return files;
}

async function readJson(dir, name) {
  try {
    const fh = await dir.getFileHandle(name);
    return JSON.parse(await (await fh.getFile()).text());
  } catch {
    return null;
  }
}

// Map(id -> { en, pt, tr }) of a file's saved translations.
export async function readTranslations(dir, key) {
  const data = await readJson(dir, TRANSLATION_FILES[key]);
  return new Map(Object.entries(data?.entries || {}).filter(([, v]) => typeof v?.tr === 'string'));
}

// Translation of every row: Map(id -> { tr, from }). A row's own saved translation wins (while its id still
// has the same source text). Rows without one reuse the translation of a row with the same source text -
// the game repeats many texts (e.g. "OK", mission names, item names) and may show any copy.
export function matchTranslations(rows, saved) {
  const own = new Map();
  for (const r of rows) {
    const v = saved.get(r.id);
    if (v && v.tr.trim() && v.en === sourceText(r)) own.set(r.id, v.tr);
  }
  const bySource = new Map();
  for (const r of rows) if (own.has(r.id) && !bySource.has(sourceText(r))) bySource.set(sourceText(r), { tr: own.get(r.id), from: r.id });
  for (const v of saved.values()) if (v.tr.trim() && !bySource.has(v.en)) bySource.set(v.en, { tr: v.tr, from: null });
  return new Map(rows.map((r) => [r.id, own.has(r.id) ? { tr: own.get(r.id), from: null, own: true } : { ...(bySource.get(sourceText(r)) || { tr: '', from: null }), own: false }]));
}

// Numbers of the copies. Among the rows with the same source text, the first translated one keeps its
// text; every later row with exactly the same translation (shared automatically, or saved with the same
// text) gets 1, 2, 3 ... over all files in order. Rows translated differently on purpose get no number.
// With "numbered copies" the installer writes "TAMAM 3" for them, so a copy that does not fit its place
// in the game can be found. Map(id -> number).
export function copyNumbers(sources, savedByKey) {
  const first = new Map(); // source text -> { tr, count }
  const out = new Map();
  for (const key of Object.keys(sources)) {
    const tr = matchTranslations(sources[key], savedByKey[key]);
    for (const r of sources[key]) {
      const t = tr.get(r.id).tr;
      if (!t.trim()) continue;
      const f = first.get(sourceText(r));
      if (!f) { first.set(sourceText(r), { tr: t, count: 0 }); continue; }
      if (f.tr !== t) continue;
      f.count += 1;
      out.set(r.id, f.count);
    }
  }
  return out;
}

const readAllTranslations = async (dir, sources) => Object.fromEntries(
  await Promise.all(Object.keys(sources).map(async (key) => [key, await readTranslations(dir, key)])),
);

export async function computeCopyNumbers(dir, sources) {
  return copyNumbers(sources, await readAllTranslations(dir, sources));
}

// "TAMAM" -> "TAMAM 3" (before trailing spaces, which some texts use for layout).
export const withCopyNumber = (text, n) => text.replace(/(\s*)$/, ` ${n}$1`);

// Saves the given rows of one file (other rows already in the file are kept).
export async function writeTranslations(dir, key, updates) {
  const saved = await readTranslations(dir, key);
  for (const u of updates) {
    if (u.tr.trim()) saved.set(u.id, { en: u.en, pt: u.pt, tr: u.tr });
    else saved.delete(u.id);
  }
  const fh = await dir.getFileHandle(TRANSLATION_FILES[key], { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify({ format: 1, file: key, entries: Object.fromEntries(saved) }, null, 2));
  await w.close();
}

// Editor adapter for one sidebar page (see DarkMessiahEditor's `source` prop).
export function createEditorSource(dir, file, rows, extras) {
  const mine = rows.filter((r) => file.rowIds.has(r.id));
  let shared = new Map();
  const ptOf = new Map();
  for (const r of mine) if (!ptOf.has(sourceText(r)) || isPixelCoded(r.pt)) ptOf.set(sourceText(r), r.pt);
  // radio lines have a fixed room; a translation shared by several lines must fit the smallest one
  const roomOf = new Map();
  for (const r of rows) if (r.maxBytes) roomOf.set(sourceText(r), Math.min(roomOf.get(sourceText(r)) ?? Infinity, r.maxBytes));
  return {
    ...extras,
    // the check also gets the Portuguese line: it tells whether the game draws the row with a pixel font
    check: extras.check && ((original, translation) => extras.check(original, translation, { pt: ptOf.get(original), maxBytes: roomOf.get(original), radio: file.key === 'radio' || file.key === 'tapes', tape: file.key === 'tapes' })),
    load: async () => {
      const tr = matchTranslations(rows, await readTranslations(dir, file.key));
      shared = new Map(mine.filter((r) => !tr.get(r.id).own && tr.get(r.id).tr.trim()).map((r) => [r.id, tr.get(r.id).tr]));
      return mine.map((r) => {
        const m = tr.get(r.id);
        const copy = extras.copyNumbers?.get(r.id);
        const room = r.maxBytes ? roomOf.get(sourceText(r)) : null;
        const tags = [
          copy ? `kopya #${copy}` : null,
          r.en ? null : (r.spanish ? 'İngilizcesi yok, İspanyolca gösteriliyor' : 'İngilizcesi yok, Portekizce gösteriliyor'),
          room ? `en fazla ${room} bayt` : null,
          file.key === 'radio' || file.key === 'tapes' ? null : isPixelCoded(r.pt) ? 'köşeli font' : isPixelFontText(sourceText(r)) ? 'büyük harf' : null,
        ].filter(Boolean);
        return {
          id: r.id,
          key: `${r.group}:${r.msg}${tags.length ? ' · ' + tags.join(' · ') : ''}`,
          original: sourceText(r),
          translation: m.tr,
          shared: m.from ? m.tr : null,
          hint: m.tr.trim() && !m.own
            ? `${m.from ? `${m.from} ile aynı` : 'Aynı'} İngilizce metin: oradaki çeviri kullanılıyor.${copy ? ` Numaralı kurulumda oyunda "${withCopyNumber(m.tr, copy).trim()}" olarak görünür.` : ''} Farklı yazarsan bu satırın kendi çevirisi olur.`
            : null,
          pt: r.pt,
        };
      });
    },
    // A shared translation that was not changed is not stored on this row, so it keeps following its source.
    save: (items) => writeTranslations(dir, file.key, items.map((i) => ({
      id: i.id,
      en: i.original,
      pt: i.pt,
      tr: shared.has(i.id) && shared.get(i.id) === i.translation ? '' : i.translation,
    }))),
  };
}

export async function computeAllStats(dir, sources, files) {
  const stats = {};
  for (const key of Object.keys(sources)) {
    const tr = matchTranslations(sources[key], await readTranslations(dir, key));
    for (const f of files.filter((x) => x.key === key)) {
      const mine = sources[key].filter((r) => f.rowIds.has(r.id));
      stats[f.id] = { total: mine.length, translated: mine.filter((r) => tr.get(r.id).tr.trim()).length };
    }
  }
  return stats;
}

// Payload for the installer: { story: [{ id, text }], items: [...], help: [...] } with every translated row.
// numbered: copies get their number (see copyNumbers) and the list is saved to COPY_LIST_FILE.
// english: untranslated rows get their English text (instead of the game's Portuguese), so anything
// still untranslated shows up in English and can be found with the search; marked { english: true }.
export const COPY_LIST_FILE = 'pw_numarali_kopyalar.json';
const STAND_INS = new Set(Object.values(GAME_LETTERS));
const hasStandIn = (text) => [...text.replace(/<[^<>\n]{1,40}>|\[[a-z_]+\]/g, '')].some((c) => STAND_INS.has(c));
export async function collectPatch(dir, sources, { numbered = false, english = false } = {}) {
  const saved = await readAllTranslations(dir, sources);
  const numbers = numbered ? copyNumbers(sources, saved) : new Map();
  const out = {};
  const list = [];
  for (const key of Object.keys(sources)) {
    const tr = matchTranslations(sources[key], saved[key]);
    out[key] = [];
    for (const r of sources[key]) {
      const t = tr.get(r.id).tr;
      if (!t.trim()) {
        // (English with a stand-in character such as "_" - internal names like "IT_Ration" - stays Portuguese)
        if (english && r.en && r.en.trim() && !hasStandIn(r.en)) out[key].push({ id: r.id, text: r.en, english: true });
        continue;
      }
      const n = numbers.get(r.id);
      if (!n) { out[key].push({ id: r.id, text: t }); continue; }
      const text = withCopyNumber(t, n);
      list.push({ inGame: text.trim(), number: n, id: r.id, english: sourceText(r), translationFrom: tr.get(r.id).from });
      out[key].push({ id: r.id, text });
    }
  }
  if (numbered) {
    const fh = await dir.getFileHandle(COPY_LIST_FILE, { create: true });
    const w = await fh.createWritable();
    await w.write(JSON.stringify({ format: 1, createdAt: new Date().toISOString(), note: 'Yamada numarayla kurulan kopya satırlar. Numarasız kurulumda numaralar kalkar.', copies: list }, null, 2));
    await w.close();
  }
  return out;
}
