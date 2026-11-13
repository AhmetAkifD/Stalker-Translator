// PEACE WALKER working folder: the Turkish translations are kept as one JSON file per game text file, e.g.
//   pw_hikaye_turkce.json = { format: 1, file: 'story', entries: { "story:2a618:0:0": { en, pt, tr } } }
// The English (and Portuguese) texts are read from the game by the local patch service.
import { getSource } from './gameApi';
import { isPixelFontText } from './pwText';

export const TRANSLATION_FILES = { story: 'pw_hikaye_turkce.json', items: 'pw_esyalar_menuler_turkce.json', help: 'pw_yardim_turkce.json' };

export const GROUPS = {
  story: { title: 'Hikâye, görevler ve arayüz', hint: 'EXLANG/Text/00c7f1dc.olang' },
  items: { title: 'Eşyalar, menüler ve açıklamalar', hint: 'EXLANG/Text/00c7f1dd.olang' },
  help: { title: 'Kısa yardım metinleri', hint: 'EXLANG/Text/0077040c.olang' },
};

const PAGE_TARGET = 120; // rows per sidebar page (whole text groups are kept together when possible)
const PAGE_MAX = 200;

// The English text of a row; rows the archives have no English for fall back to the Portuguese.
export const sourceText = (r) => r.en || r.pt;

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
  return new Map(rows.map((r) => [r.id, own.has(r.id) ? { tr: own.get(r.id), from: null } : bySource.get(sourceText(r)) || { tr: '', from: null }]));
}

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
  return {
    ...extras,
    load: async () => {
      const tr = matchTranslations(rows, await readTranslations(dir, file.key));
      shared = new Map(mine.filter((r) => tr.get(r.id).from).map((r) => [r.id, tr.get(r.id).tr]));
      return mine.map((r) => {
        const m = tr.get(r.id);
        const tags = [r.en ? null : 'İngilizcesi yok, Portekizce gösteriliyor', isPixelFontText(sourceText(r)) ? 'büyük harf' : null].filter(Boolean);
        return {
          id: r.id,
          key: `${r.group}:${r.msg}${tags.length ? ' · ' + tags.join(' · ') : ''}`,
          original: sourceText(r),
          translation: m.tr,
          shared: m.from ? m.tr : null,
          hint: m.from ? `${m.from} ile aynı İngilizce metin: oradaki çeviri kullanılıyor. Farklı yazarsan bu satırın kendi çevirisi olur.` : null,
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
export async function collectPatch(dir, sources) {
  const out = {};
  for (const key of Object.keys(sources)) {
    const tr = matchTranslations(sources[key], await readTranslations(dir, key));
    out[key] = sources[key].filter((r) => tr.get(r.id).tr.trim()).map((r) => ({ id: r.id, text: tr.get(r.id).tr }));
  }
  return out;
}
