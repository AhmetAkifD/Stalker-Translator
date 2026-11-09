// METAL GEAR SOLID working folder: all Turkish translations are kept in one JSON file:
//   metal_gear_solid_turkce.json = { format: 1, game: 'mgs1', entries: { "12:3": { en: "...", tr: "..." } } }
// Ids: codec "<call>:<text>" (RADIO.DAT order, the same on both discs); subtitles
// "<disc>:<demo|vox|movie>:<stream>:<line>". The English text is read from the game by the local patch
// service (from its backup once patched). Rows with the same English text share one translation.
import { getSource } from './gameApi';
import { MGS1_FORMAT_RULES, MGS1_SUBTITLE_RULES, checkMgs1Formatting, checkMgs1Subtitle } from './mgs1Text';

export const TRANSLATION_FILE = 'metal_gear_solid_turkce.json';

const FREQ_NAMES = {
  14015: 'Meryl', 14048: 'Deepthroat', 14085: 'Campbell ve Naomi', 14096: 'Mei Ling (kayıt)',
  14112: 'Otacon', 14152: 'Nastasha', 14180: 'Master Miller',
};
export const freqLabel = (f) => `${(f / 100).toFixed(2)}${FREQ_NAMES[f] ? ' · ' + FREQ_NAMES[f] : ''}`;
const DISC_TITLES = { disc1: 'Disk 1', disc2: 'Disk 2' };
const SUB_TITLES = { demo: 'Ara Sahneler', vox: 'Sesli Diyaloglar', movie: 'Videolar' };
const SUB_HINTS = {
  demo: 'Oyun motoruyla oynatılan ara sahnelerin altyazıları (DEMO.DAT)',
  vox: 'Oyun sırasındaki sesli konuşmaların altyazıları (VOX.DAT)',
  movie: 'Video sahnelerin altyazıları (ZMOVIE.STR)',
};
const VOX_FILE_LINES = 40; // voiced dialogue streams are short; several are shown as one sidebar entry

export const formatFor = (file) => (file?.kind === 'codec'
  ? { formatRules: MGS1_FORMAT_RULES, check: checkMgs1Formatting }
  : { formatRules: MGS1_SUBTITLE_RULES, check: checkMgs1Subtitle });

export async function loadSources(gamePath) {
  const res = await getSource(gamePath);
  const codec = res.rows.filter((r) => r.translatable).map((r) => ({ ...r, src: 'codec' }));
  const subs = res.subtitleRows.filter((r) => r.translatable);
  return { calls: res.calls, units: res.subtitleUnits, rows: [...codec, ...subs] };
}

const groupOf = (src, disc) => `${src}:${disc}`;

export function buildGroups(sources) {
  const groups = {};
  for (const f of [...new Set(sources.calls.map((c) => c.freq))].sort((a, b) => a - b)) {
    groups[`f${f}`] = { title: `Codec ${freqLabel(f)}`, hint: `Frekans ${(f / 100).toFixed(2)} üzerindeki telsiz konuşmaları` };
  }
  for (const src of ['demo', 'vox', 'movie']) {
    for (const disc of ['disc1', 'disc2']) {
      if (sources.units.some((u) => u.src === src && u.disc === disc)) {
        groups[groupOf(src, disc)] = { title: `${SUB_TITLES[src]} · ${DISC_TITLES[disc]}`, hint: SUB_HINTS[src] };
      }
    }
  }
  return groups;
}

const preview = (text) => {
  const first = (text || '').split('\n')[0];
  return first.length > 34 ? first.slice(0, 32) + '…' : first;
};

export function buildFiles(sources) {
  const files = [];
  const codecByCall = new Map();
  const subByUnit = new Map();
  for (const r of sources.rows) {
    if (r.src === 'codec') {
      if (!codecByCall.has(r.call)) codecByCall.set(r.call, []);
      codecByCall.get(r.call).push(r);
    } else {
      if (!subByUnit.has(r.unit)) subByUnit.set(r.unit, []);
      subByUnit.get(r.unit).push(r);
    }
  }
  for (const c of sources.calls) {
    const rows = codecByCall.get(c.call);
    if (!rows) continue;
    files.push({
      id: `c${c.call}`, kind: 'codec', call: c.call, group: `f${c.freq}`,
      label: `#${c.call} · ${preview(rows.find((r) => r.kind === 'talk')?.text || rows[0].text)}`,
      subtitle: `Codec çağrısı ${c.call} · ${freqLabel(c.freq)} · ${rows.length} satır · komut bloğu ${(c.size / 1024).toFixed(1)} / 64 KB`,
    });
  }
  for (const src of ['demo', 'vox', 'movie']) {
    for (const disc of ['disc1', 'disc2']) {
      const units = sources.units.filter((u) => u.src === src && u.disc === disc && subByUnit.has(u.key));
      // demo / movie: one entry per scene; vox: consecutive streams together
      const packs = [];
      for (const u of units) {
        const last = packs[packs.length - 1];
        if (src === 'vox' && last && last.lines < VOX_FILE_LINES) { last.units.push(u); last.lines += subByUnit.get(u.key).length; }
        else packs.push({ units: [u], lines: subByUnit.get(u.key).length });
      }
      for (const pk of packs) {
        const first = pk.units[0], last = pk.units[pk.units.length - 1];
        const range = first === last ? `#${first.idx}` : `#${first.idx}–${last.idx}`;
        const minRoom = Math.min(...pk.units.map((u) => u.room));
        files.push({
          id: `${src}:${disc}:${first.idx}`, kind: src, group: groupOf(src, disc), units: pk.units.map((u) => u.key),
          label: `${range} · ${preview(subByUnit.get(first.key)[0].text)}`,
          subtitle: `${SUB_TITLES[src]} ${range} · ${DISC_TITLES[disc]} · ${pk.lines} satır · boş yer ${pk.units.length > 1 ? 'en az ' : ''}${minRoom} bayt`,
        });
      }
    }
  }
  return files;
}

const rowsOfFile = (rows, file) => (file.kind === 'codec'
  ? rows.filter((r) => r.src === 'codec' && r.call === file.call)
  : rows.filter((r) => r.src !== 'codec' && file.units.includes(r.unit)));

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

// Translation of every row: Map(id -> { tr, from }). A row's own saved translation wins (when its id still
// holds the same English text); otherwise the translation of another row with the exact same English text
// is used (many lines repeat, and both discs share scenes). `from` is the id it was taken from.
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

const idOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true });

export async function writeTranslations(dir, updates) {
  const saved = await readTranslations(dir);
  for (const u of updates) {
    if (u.tr.trim()) saved.set(u.id, { en: u.en, tr: u.tr });
    else saved.delete(u.id);
  }
  const ordered = [...saved.entries()].sort(([a], [b]) => idOrder(a, b));
  const fh = await dir.getFileHandle(TRANSLATION_FILE, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify({ format: 1, game: 'mgs1', entries: Object.fromEntries(ordered) }, null, 2));
  await w.close();
}

const rowKey = (r) => (r.src === 'codec'
  ? `${r.id}${r.kind === 'contact' ? ' · kişi listesi adı' : ''}`
  : `#${r.unit.split(':')[2]}:${r.index}`);

const CONTEXT_MAX_CHARS = 60000;
const CONTEXT_INTRO = {
  codec: 'CONTEXT: The rows come from one codec (radio) call: a continuous conversation in which Snake and one or more support team members talk to each other in turns. The speaker is not given; work it out from the content. A thought often continues over several consecutive rows.',
  demo: 'CONTEXT: The rows are the subtitles of one cutscene, shown one after another while the characters speak. Several characters talk to each other in turns; the speaker is not given, so work it out from the content. A sentence is often split over several consecutive rows. Translate each row so that it still matches what is said at that moment; when Turkish word order requires it, you may move parts of a sentence between consecutive rows of the same sentence, but every row must stay non-empty and about as long as its original.',
  vox: 'CONTEXT: The rows are the subtitles of voiced in-game dialogue. They belong to several separate short conversations (marked below). In each conversation several characters talk to each other in turns; the speaker is not given, so work it out from the content. A sentence is often split over several consecutive rows. Translate each row so that it still matches what is said at that moment; when Turkish word order requires it, you may move parts of a sentence between consecutive rows of the same sentence, but every row must stay non-empty and about as long as its original.',
  movie: 'CONTEXT: The rows are the subtitles of one video scene, shown one after another while the characters speak. Several characters may talk in turns; the speaker is not given, so work it out from the content. A sentence is often split over several consecutive rows. Translate each row so that it still matches what is said at that moment; when Turkish word order requires it, you may move parts of a sentence between consecutive rows of the same sentence, but every row must stay non-empty and about as long as its original.',
};

// Read-only scene text sent with each AI request: every line of the conversation in order, the rows of
// this request marked with their request ID, other lines with their current Turkish (if any).
function buildContext(file, rowsById, items, chunk) {
  const pos = new Map(chunk.map((it, k) => [it.id, k]));
  let list = items;
  const total = items.reduce((s, it) => s + it.original.length + (it.translation?.length || 0) + 16, 0);
  if (total > CONTEXT_MAX_CHARS) { // very long calls: only the part around this request
    const idx = items.map((it, i) => (pos.has(it.id) ? i : -1)).filter((i) => i >= 0);
    list = items.slice(Math.max(0, Math.min(...idx) - 60), Math.max(...idx) + 61);
  }
  const lines = [];
  let unit = null, conv = 0;
  for (const it of list) {
    const r = rowsById.get(it.id);
    if (file.kind === 'vox' && r && r.unit !== unit) { unit = r.unit; lines.push(`--- Conversation ${++conv} ---`); }
    const en = JSON.stringify(it.original);
    if (pos.has(it.id)) lines.push(`[r${pos.get(it.id)}] ${en}`);
    else lines.push(`      ${en}${it.translation?.trim() ? ` => already translated as ${JSON.stringify(it.translation)}` : ''}`);
  }
  return `${CONTEXT_INTRO[file.kind]}\nThe whole ${file.kind === 'codec' ? 'call' : 'scene'} in order (rows marked [rN] are the ones to translate now; the others are for context only, do not return them):\n${lines.join('\n')}`;
}

// Editor adapter for one sidebar entry (see DarkMessiahEditor's `source` prop).
export function createEditorSource(dir, file, rows, extras) {
  const mine = rowsOfFile(rows, file);
  const rowsById = new Map(mine.map((r) => [r.id, r]));
  let shared = new Map();
  return {
    ...extras,
    contextFor: (items, chunk) => buildContext(file, rowsById, items, chunk),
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
          hint: m.from ? `${m.from} ile aynı İngilizce metin: oradaki çeviri kullanılıyor. Farklı yazarsan bu satırın kendi çevirisi olur.` : null,
        };
      });
    },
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
  for (const f of files) {
    const mine = rowsOfFile(sources.rows, f);
    stats[f.id] = { total: mine.length, translated: mine.filter((r) => tr.get(r.id).tr.trim()).length };
  }
  return stats;
}

// Payload for the installer: [{ id, en, text }] for every translated row.
export async function collectPatch(dir, sources) {
  const tr = matchTranslations(sources.rows, await readTranslations(dir));
  return sources.rows.filter((r) => tr.get(r.id).tr.trim()).map((r) => ({ id: r.id, en: r.text, text: tr.get(r.id).tr }));
}
