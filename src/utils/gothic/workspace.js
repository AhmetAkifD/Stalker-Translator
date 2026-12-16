// Gothic working folder: the Turkish translations are kept in one JSON file,
//   gothic1_turkce.json = { format: 1, game: 'gothic1', entries: { "ou:DIA_Diego_...": { en: "...", tr: "..." } } }
// The English text and its sorting into files (one per NPC's dialogues, item kind, ...) come from the local
// patch service, which reads the game's own files (from the backup once patched).
import { getSource } from './gameApi';

export const TRANSLATION_FILE = 'gothic1_turkce.json';

export const GROUPS = {
  dialog: { title: 'Diyaloglar', hint: "Her NPC'nin konuşmaları: seçenekler, replikler, günlük notları (sırasıyla)" },
  svm: { title: 'Ortak Replikler', hint: "Aynı sesi kullanan NPC'lerin selamlaşma, uyarı ve kavga replikleri" },
  items: { title: 'Eşyalar', hint: 'Eşya adları, açıklamaları; kitap, mektup ve harita yazıları' },
  log: { title: 'Görev Günlüğü', hint: 'Görev başlıkları (görev notları diyalog dosyalarında)' },
  other: { title: 'Diğer Metinler', hint: 'Karakter ve nesne adları, durum ekranı, ekran mesajları' },
  menu: { title: 'Menüler', hint: 'Ana menü, ayarlar ve kayıt ekranları' },
};

export async function loadSources(gamePath) {
  const res = await getSource(gamePath);
  return { rows: res.rows, files: res.files };
}

export function buildFiles(sources) {
  const count = new Map();
  for (const r of sources.rows) count.set(r.file, (count.get(r.file) || 0) + 1);
  return sources.files.filter((f) => count.get(f.id)).map((f) => ({
    id: f.id,
    group: f.group,
    label: f.label,
    subtitle: `${f.hint} · ${count.get(f.id)} satır`,
  }));
}

const rowsOfFile = (rows, file) => rows.filter((r) => r.file === file.id);

async function readJson(dir, name) {
  try {
    const fh = await dir.getFileHandle(name);
    return JSON.parse(await (await fh.getFile()).text());
  } catch {
    return null;
  }
}

export async function readTranslations(dir) {
  const data = await readJson(dir, TRANSLATION_FILE);
  return new Map(Object.entries(data?.entries || {}).filter(([, v]) => typeof v?.tr === 'string'));
}

// Translation of every row: Map(id -> { tr, from }). A row's own saved translation wins (when its id still holds
// the same English text); a row without one uses the translation of another row with the exact same English text
// (e.g. "Guard", "END", item descriptions). `from` is the id the translation was taken from.
export function matchTranslations(rows, saved) {
  const current = new Map(rows.map((r) => [r.id, r.text]));
  const own = new Map();
  for (const [id, v] of saved) if (v.tr.trim() && current.get(id) === v.en) own.set(id, v.tr);
  const byEnglish = new Map();
  for (const r of rows) if (own.has(r.id) && !byEnglish.has(r.text)) byEnglish.set(r.text, { tr: own.get(r.id), from: r.id });
  for (const [id, v] of saved) {
    if (!own.has(id) && v.tr.trim() && !byEnglish.has(v.en)) byEnglish.set(v.en, { tr: v.tr, from: null });
  }
  return new Map(rows.map((r) => [r.id, own.has(r.id) ? { tr: own.get(r.id), from: null } : byEnglish.get(r.text) || { tr: '', from: null }]));
}

export async function writeTranslations(dir, updates) {
  const saved = await readTranslations(dir);
  for (const u of updates) {
    if (u.tr.trim()) saved.set(u.id, { en: u.en, tr: u.tr });
    else if (u.ok) saved.set(u.id, { en: u.en, tr: '', ok: true });
    else saved.delete(u.id);
  }
  const ordered = [...saved.entries()].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
  const fh = await dir.getFileHandle(TRANSLATION_FILE, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify({ format: 1, game: 'gothic1', entries: Object.fromEntries(ordered) }, null, 2));
  await w.close();
}

const shortId = (id) => id.replace(/^(ou|dat|menu):/, '').replace(/^#/, '');
// Short markers for the notes the service gives some rows (the editor shows the key above each row).
const noteTags = (note = '') => [
  /birleştirilerek/.test(note) && 'parça: baş/son boşlukları koru',
  /Görev başlığı/.test(note) && 'görev başlığı',
  /"\|"/.test(note) && '"|" ile ayrılmış seçenekler',
].filter(Boolean);
const rowKey = (r) => [r.speaker, r.key || shortId(r.id), ...noteTags(r.note)].filter(Boolean).join(' · ');

const CONTEXT_MAX_CHARS = 60000;
const CONTEXT_INTRO = {
  dialog: 'CONTEXT: The rows are the dialogues of one NPC (or one set of ambient dialogues) of Gothic, in script order. Each row is labelled: "Kahraman" = spoken by the nameless hero (the player), "Seçenek" = a dialogue option the player picks (said by the hero), any other name = spoken by that NPC; unlabelled rows are diary (log) entries written by the hero in first person, or screen messages. Keep each character\'s voice: prisoners of the colony talk rough and informal ("sen"), mages and gurus more solemn.',
  svm: 'CONTEXT: The rows are the shared voice lines (greetings, warnings, fight shouts, reactions) of all NPCs that use one voice in Gothic. They are short spoken exclamations; keep them short, natural and in the same tone.',
  items: 'CONTEXT: The rows are texts of Gothic items in script order: item names, descriptions and the lines of books, letters and maps (each line of a book page is a separate row, keep lines about as long as the English ones).',
  log: 'CONTEXT: The rows are the titles of quests in the hero\'s diary in Gothic. Keep them short.',
  other: 'CONTEXT: The rows are names (characters, creatures, objects), status screen texts and screen messages of Gothic. Keep them short.',
  menu: 'CONTEXT: The rows are the menu texts of Gothic (main menu, settings, save/load). Each item has a short label and a help line. Keep labels short.',
};

function buildContext(group, rowsById, items, chunk) {
  const pos = new Map(chunk.map((it, k) => [it.id, k]));
  let list = items;
  const total = items.reduce((s, it) => s + it.original.length + (it.translation?.length || 0) + 24, 0);
  if (total > CONTEXT_MAX_CHARS) {
    const idx = items.map((it, i) => (pos.has(it.id) ? i : -1)).filter((i) => i >= 0);
    list = items.slice(Math.max(0, Math.min(...idx) - 60), Math.max(...idx) + 61);
  }
  const lines = list.map((it) => {
    const r = rowsById.get(it.id);
    const who = r?.speaker ? `(${r.speaker}) ` : '';
    const en = JSON.stringify(it.original);
    if (pos.has(it.id)) return `[r${pos.get(it.id)}] ${who}${en}`;
    return `      ${who}${en}${it.translation?.trim() ? ` => already translated as ${JSON.stringify(it.translation)}` : ''}`;
  });
  return `${CONTEXT_INTRO[group] || CONTEXT_INTRO.other}\nThe whole file in order (rows marked [rN] are the ones to translate now; the others are for context only, do not return them):\n${lines.join('\n')}`;
}

// Editor adapter for one sidebar entry (see DarkMessiahEditor's `source` prop).
export function createEditorSource(dir, file, rows, extras) {
  const mine = rowsOfFile(rows, file);
  const rowsById = new Map(mine.map((r) => [r.id, r]));
  let shared = new Map();
  return {
    ...extras,
    contextFor: (items, chunk) => buildContext(file.group, rowsById, items, chunk),
    load: async () => {
      const tr = matchTranslations(rows, await readTranslations(dir));
      shared = new Map(mine.filter((r) => tr.get(r.id).from).map((r) => [r.id, tr.get(r.id).tr]));
      return mine.map((r) => {
        const m = tr.get(r.id);
        return {
          id: r.id,
          key: rowKey(r),
          original: r.text,
          translation: m.tr,
          shared: m.from ? m.tr : null,
          hint: m.from ? `${shortId(m.from)} ile aynı İngilizce metin: oradaki çeviri kullanılıyor. Farklı yazarsan bu satırın kendi çevirisi olur.` : null,
        };
      });
    },
    // A shared translation that was not changed is not stored on this row, so it keeps following its source.
    save: (items) => writeTranslations(dir, items.map((i) => ({
      id: i.id,
      en: i.original,
      tr: shared.has(i.id) && shared.get(i.id) === i.translation ? '' : i.translation,
    }))),
  };
}

export async function computeAllStats(dir, sources, files) {
  const tr = matchTranslations(sources.rows, await readTranslations(dir));
  const stats = {};
  for (const f of files) stats[f.id] = { total: 0, translated: 0 };
  for (const r of sources.rows) {
    const s = stats[r.file];
    if (!s) continue;
    s.total++;
    if (tr.get(r.id).tr.trim()) s.translated++;
  }
  return stats;
}

// Payload for the installer: [{ id, text }] for every translated row.
export async function collectPatch(dir, sources) {
  const tr = matchTranslations(sources.rows, await readTranslations(dir));
  return sources.rows.filter((r) => tr.get(r.id).tr.trim()).map((r) => ({ id: r.id, text: tr.get(r.id).tr }));
}
