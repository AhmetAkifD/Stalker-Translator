// METAL GEAR SOLID working folder: all Turkish translations are kept in one JSON file:
//   metal_gear_solid_turkce.json = { format: 1, game: 'mgs1', entries: { "12:3": { en: "...", tr: "..." } } }
// Ids: codec "<call>:<text>" (RADIO.DAT order, the same on both discs); subtitles
// "<disc>:<demo|vox|movie>:<stream>:<line>". The English text is read from the game by the local patch
// service (from its backup once patched). Rows with the same English text share one translation.
import { getSource } from './gameApi';
import {
  MGS1_FORMAT_RULES, MGS1_SUBTITLE_RULES, MGS1_SAVE_RULES, MGS1_MENU_RULES, MGS1_STAGE_RULES,
  checkMgs1Formatting, checkMgs1Subtitle, checkMgs1SaveName, checkMgs1MenuName, checkMgs1MenuDesc, checkMgs1MenuFixed,
  checkMgs1StoryParagraph, checkMgs1LogPage, checkMgs1ScreenText,
} from './mgs1Text';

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

export const formatFor = (file) => {
  if (file?.kind === 'codec') return { formatRules: MGS1_FORMAT_RULES, check: checkMgs1Formatting };
  if (file?.kind === 'menu') return { formatRules: MGS1_SAVE_RULES, check: checkMgs1SaveName };
  if (file?.kind === 'ramName') return { formatRules: MGS1_MENU_RULES, check: checkMgs1MenuName };
  if (file?.kind === 'ramDesc') return { formatRules: MGS1_MENU_RULES, check: checkMgs1MenuDesc };
  if (file?.kind === 'ramUi') return { formatRules: MGS1_MENU_RULES, check: checkMgs1MenuFixed };
  if (file?.kind === 'stageStory') return { formatRules: MGS1_STAGE_RULES, check: checkMgs1StoryParagraph };
  if (file?.kind === 'stageLog') return { formatRules: MGS1_STAGE_RULES, check: (o, t) => checkMgs1LogPage(o, t, file.limitByText?.[o], file.widths) };
  if (file?.kind === 'stagePlace') return { formatRules: MGS1_SAVE_RULES, check: checkMgs1SaveName };
  if (file?.kind === 'stageUi') return { formatRules: MGS1_STAGE_RULES, check: (o, t) => checkMgs1ScreenText(o, t, file.maxByText?.[o]) };
  return { formatRules: MGS1_SUBTITLE_RULES, check: checkMgs1Subtitle };
};

const RAM_FILE = { name: 'ramName', descTitle: 'ramDesc', descBody: 'ramDesc', ui: 'ramUi' };
const STAGE_FILE = { story: 'stageStory', log: 'stageLog', place: 'stagePlace', ui: 'stageUi', fixed: 'stageUi' };
const STORY_PARTS = { mg1: 'METAL GEAR', mg2: 'METAL GEAR 2' };

export async function loadSources(gamePath) {
  const res = await getSource(gamePath);
  const codec = res.rows.filter((r) => r.translatable).map((r) => ({ ...r, src: 'codec' }));
  const menu = (res.menuRows || []).map((r) => ({ ...r, src: 'menu' }));
  const ram = (res.ramRows || []).map((r) => ({ ...r, src: 'ram', file: RAM_FILE[r.kind] }));
  const stage = (res.stageRows || []).map((r) => ({ ...r, src: 'stage', file: STAGE_FILE[r.kind] }));
  // rows of the "other" groups take no translation of other rows with the same English text (their own only)
  const hiddenUnits = new Set(res.subtitleUnits.filter((u) => u.hidden).map((u) => u.key));
  const subs = res.subtitleRows.filter((r) => r.translatable).map((r) => (hiddenUnits.has(r.unit) ? { ...r, noShare: true } : r));
  return { calls: res.calls, units: res.subtitleUnits, stageWidths: res.stageWidths || null, rows: [...codec, ...menu, ...ram, ...stage, ...subs] };
}

const groupOf = (src, disc) => `${src}:${disc}`;
// Subtitle copies inside the codec voices: the codec shows RADIO.DAT's text and these were not seen in game
// (2026-12-04). Kept apart, translatable just in case; the installer writes them only when they fit.
const OTHER_HINT = 'Codec seslerinin içindeki altyazı kopyaları. Oyunda görünmedikleri test edildi; çevrilirse sığanlar kurulur, sığmayanlar atlanır.';

export function buildGroups(sources) {
  const groups = {};
  if (sources.rows.some((r) => r.src === 'stage')) groups.stage = { title: 'Ana Menü ve Ekranlar', hint: 'Previous Operations, Load Game (Mission Log), başlık, seçenek ve disk değiştirme ekranları' };
  if (sources.rows.some((r) => r.src === 'ram')) groups.ram = { title: 'Menü · Eşyalar ve Silahlar', hint: 'Eşya/silah menüsündeki adlar, açıklamalar ve diğer menü yazıları' };
  if (sources.rows.some((r) => r.src === 'menu')) groups.menu = { title: 'Codec · Kayıt Ekranı', hint: "Mei Ling'le kayıt yaparken görünen yer adları ve seçenekler" };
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
  for (const disc of ['disc1', 'disc2']) {
    if (sources.units.some((u) => u.hidden && u.disc === disc)) {
      groups[groupOf('other', disc)] = { title: `Diğer · ${DISC_TITLES[disc]} Sesli Diyaloglar`, hint: OTHER_HINT };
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
  const RAM_FILES = [
    ['ramName', 'Eşya ve silah adları', 'menüdeki kısa adlar, en fazla 8 karakter, Türkçe harfsiz'],
    ['ramDesc', 'Eşya ve silah açıklamaları', 'başlık + en fazla 3 satır, satır ~28 karakter'],
    ['ramUi', 'Diğer menü yazıları', 'yerinde değişir, İngilizcesinden uzun olamaz'],
  ];
  const stageRows = sources.rows.filter((r) => r.src === 'stage');
  for (const part of Object.keys(STORY_PARTS)) {
    const n = stageRows.filter((r) => r.kind === 'story' && r.part === part).length;
    if (n) {
      files.push({
        id: `stage:story:${part}`, kind: 'stageStory', part, group: 'stage', label: `Previous Operations · ${STORY_PARTS[part]}`,
        subtitle: `Önceki oyunların hikâyesi · ${n} paragraf · kurulumda satırlara ve 7 satırlık sayfalara bölünür`,
      });
    }
  }
  const STAGE_FILES = [
    ['stageLog', 'Mission Log (Load Game)', 'kayıt dosyalarının hikâye özetleri, sayfa başına en fazla 14 satır (bazıları 7)'],
    ['stagePlace', 'Mission Log · kayıt yerleri', 'kayıt dosyalarındaki yer adları, en fazla ~13 karakter'],
    ['stageUi', 'Ekran yazıları', 'başlık, seçenek, disk değiştirme ve rütbe ekranları'],
  ];
  for (const [kind, label, hint] of STAGE_FILES) {
    const mine = stageRows.filter((r) => r.file === kind);
    if (!mine.length) continue;
    const maxByText = Object.fromEntries(mine.filter((r) => r.max).map((r) => [r.text, r.max]));
    const limitByText = Object.fromEntries(mine.filter((r) => r.lines).map((r) => [r.text, { lines: r.lines, px: r.px }]));
    files.push({ id: `stage:${kind}`, kind, group: 'stage', label, maxByText, limitByText, widths: sources.stageWidths, subtitle: `Ana menü ekranları · ${mine.length} satır · ${hint}` });
  }
  for (const [kind, label, hint] of RAM_FILES) {
    const n = sources.rows.filter((r) => r.src === 'ram' && r.file === kind).length;
    if (n) files.push({ id: `ram:${kind}`, kind, group: 'ram', label, subtitle: `Oyun menüleri · ${n} satır · ${hint}` });
  }
  const menuRows = sources.rows.filter((r) => r.src === 'menu');
  if (menuRows.length) {
    files.push({
      id: 'menu:save', kind: 'menu', group: 'menu', label: 'Kayıt yerleri ve seçenekler',
      subtitle: `Codec kayıt ekranı · ${menuRows.length} satır · yer adları en fazla ~13 karakter`,
    });
  }
  for (const r of sources.rows) {
    if (r.src === 'menu' || r.src === 'ram' || r.src === 'stage') continue;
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
  // "other": voiced dialogue of the codec voices (u.hidden), listed apart from the subtitles that show
  for (const [src, other] of [['demo', false], ['vox', false], ['movie', false], ['vox', true]]) {
    for (const disc of ['disc1', 'disc2']) {
      const units = sources.units.filter((u) => u.src === src && u.disc === disc && !!u.hidden === other && subByUnit.has(u.key));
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
          id: `${other ? 'other' : src}:${disc}:${first.idx}`, kind: src, group: groupOf(other ? 'other' : src, disc), units: pk.units.map((u) => u.key),
          label: `${range} · ${preview(subByUnit.get(first.key)[0].text)}`,
          subtitle: other
            ? `Codec sesi altyazısı ${range} · ${DISC_TITLES[disc]} · ${pk.lines} satır · oyunda görünmüyor; sığmazsa kurulumda atlanır`
            : `${SUB_TITLES[src]} ${range} · ${DISC_TITLES[disc]} · ${pk.lines} satır · boş yer ${pk.units.length > 1 ? 'en az ' : ''}${minRoom} bayt`,
        });
      }
    }
  }
  return files;
}

const rowsOfFile = (rows, file) => {
  if (file.kind === 'codec') return rows.filter((r) => r.src === 'codec' && r.call === file.call);
  if (file.kind === 'menu') return rows.filter((r) => r.src === 'menu');
  if (file.kind.startsWith('ram')) return rows.filter((r) => r.src === 'ram' && r.file === file.kind);
  if (file.kind === 'stageStory') return rows.filter((r) => r.src === 'stage' && r.kind === 'story' && r.part === file.part);
  if (file.kind.startsWith('stage')) return rows.filter((r) => r.src === 'stage' && r.file === file.kind);
  return rows.filter((r) => r.src !== 'codec' && r.src !== 'menu' && r.src !== 'ram' && r.src !== 'stage' && file.units.includes(r.unit));
};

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
  const noShare = new Set(rows.filter((r) => r.noShare).map((r) => r.id));
  for (const r of rows) if (own.has(r.id) && !noShare.has(r.id) && !byEnglish.has(r.text)) byEnglish.set(r.text, { tr: own.get(r.id), from: r.id });
  for (const [id, v] of saved) {
    if (!own.has(id) && !noShare.has(id) && v.tr.trim() && !byEnglish.has(v.en)) byEnglish.set(v.en, { tr: v.tr, from: null });
  }
  return new Map(rows.map((r) => [r.id, own.has(r.id) ? { tr: own.get(r.id), from: null } : (!noShare.has(r.id) && byEnglish.get(r.text)) || { tr: '', from: null }]));
}

const idOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true });

// u.ok: the row uses the translation of another row with the same English text and the AI checked that it
// fits this row's scene too (stored as { en, tr: '', ok: true }; the row keeps following that translation).
export async function writeTranslations(dir, updates) {
  const saved = await readTranslations(dir);
  for (const u of updates) {
    if (u.tr.trim()) saved.set(u.id, { en: u.en, tr: u.tr });
    else if (u.ok) saved.set(u.id, { en: u.en, tr: '', ok: true });
    else saved.delete(u.id);
  }
  const ordered = [...saved.entries()].sort(([a], [b]) => idOrder(a, b));
  const fh = await dir.getFileHandle(TRANSLATION_FILE, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify({ format: 1, game: 'mgs1', entries: Object.fromEntries(ordered) }, null, 2));
  await w.close();
}

const rowKey = (r) => {
  if (r.src === 'codec') return `${r.id}${r.kind === 'contact' ? ' · kişi listesi adı' : ''}`;
  if (r.src === 'menu') return r.kind === 'save' ? `Kayıt yeri ${r.index + 1}` : `Seçenek ${r.index + 1}`;
  if (r.src === 'ram') {
    const m = /^menu:(?:fix)?desc:(\d+):(title|body)$/.exec(r.id);
    if (m) return `${r.id.includes('fixdesc') ? 'Uyarı' : 'Açıklama'} ${+m[1] + 1} · ${m[2] === 'title' ? 'başlık' : 'metin'}`;
    if (r.kind === 'name') return `Ad ${+r.id.split(':')[2] + 1}`;
    return `Menü yazısı (en fazla ${r.max} karakter)`;
  }
  if (r.src === 'stage') {
    const n = +r.id.split(':').pop() + 1;
    if (r.kind === 'story') return `Paragraf ${n}`;
    if (r.kind === 'log') return `Sayfa ${n}${r.lines ? ` (en fazla ${r.lines} satır)` : ''}`;
    if (r.kind === 'place') return `Yer ${n}`;
    if (r.kind === 'fixed') return `Kod içi yazı (en fazla ${r.max} karakter)`;
    return `Ekran yazısı ${n}`;
  }
  return `#${r.unit.split(':')[2]}:${r.index}`;
};

const CONTEXT_MAX_CHARS = 60000;
const MENU_CONTEXT = 'CONTEXT: The rows are texts of the item and weapon menus of METAL GEAR SOLID (Snake\'s equipment on the Shadow Moses mission). Names must be very short abbreviations; each description has a title row followed by its text row. Keep names, titles and descriptions consistent with each other.';
const CONTEXT_INTRO = {
  ramName: MENU_CONTEXT, ramDesc: MENU_CONTEXT, ramUi: 'CONTEXT: The rows are short messages of the game\'s menus and memory card screens of METAL GEAR SOLID. Each must not be longer than its English text.',
  stageStory: 'CONTEXT: The rows are the paragraphs, in order, of the "Previous Operations" story of METAL GEAR SOLID: the events of the earlier games (METAL GEAR: Outer Heaven, 1995; METAL GEAR 2: Zanzibar Land, 1999) told as one continuous narrative. Translate each paragraph as flowing prose; the game breaks the text into lines and pages itself.',
  stageLog: 'CONTEXT: The rows are pages of the Mission Log of METAL GEAR SOLID: when loading a save file the player can read a summary of the story so far. Each page is a short narrative; many pages repeat earlier pages with small changes (later save points), so translate repeated sentences the same way. Keep the paragraph layout (line breaks and empty lines) of the English page.',
  stagePlace: 'CONTEXT: The rows are the names of save locations shown in the Mission Log of the save files of METAL GEAR SOLID (rooms and areas of the Shadow Moses base). Keep them very short and consistent with each other.',
  stageUi: 'CONTEXT: The rows are short texts of METAL GEAR SOLID menu screens: title screen, option screen, disc change messages, the rank screen at the end of the game and the Mission Log question. Keep each one short.',
  menu: 'CONTEXT: The rows are the codec save screen of METAL GEAR SOLID: names of the save locations (rooms and areas of the Shadow Moses nuclear weapons disposal facility, in the order the player reaches them) and the two answers of the "save?" question. Keep the names short and consistent with each other.',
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
    if (pos.has(it.id) && it.shared && it.translation === it.shared) {
      lines.push(`[r${pos.get(it.id)}] ${en} => currently uses the translation made for the same English text in another place: ${JSON.stringify(it.shared)}. Return exactly this translation if it fits here (meaning, speaker, tone, form of address); otherwise return a better translation for this place.`);
    } else if (pos.has(it.id)) lines.push(`[r${pos.get(it.id)}] ${en}`);
    else lines.push(`      ${en}${it.translation?.trim() ? ` => already translated as ${JSON.stringify(it.translation)}` : ''}`);
  }
  return `${CONTEXT_INTRO[file.kind]}\nThe whole ${{ codec: 'call', menu: 'list', ramName: 'list', ramDesc: 'list', ramUi: 'list', stageStory: 'story', stageLog: 'list', stagePlace: 'list', stageUi: 'list' }[file.kind] || 'scene'} in order (rows marked [rN] are the ones to translate now; the others are for context only, do not return them):\n${lines.join('\n')}`;
}

// Rows the AI gets: untranslated ones, and rows that follow another row's translation (same English text)
// until the AI has checked that the translation fits their own scene.
export const needsMgs1Translation = (it) => !it.translation.trim() || (!!it.shared && it.translation === it.shared && !it.checked && !it.reviewed);

// Editor adapter for one sidebar entry (see DarkMessiahEditor's `source` prop).
export function createEditorSource(dir, file, rows, extras) {
  const mine = rowsOfFile(rows, file);
  const rowsById = new Map(mine.map((r) => [r.id, r]));
  let shared = new Map();
  return {
    ...extras,
    contextFor: (items, chunk) => buildContext(file, rowsById, items, chunk),
    needsTranslation: needsMgs1Translation,
    load: async () => {
      const saved = await readTranslations(dir);
      const tr = matchTranslations(rows, saved);
      shared = new Map(mine.filter((r) => tr.get(r.id).from).map((r) => [r.id, tr.get(r.id).tr]));
      return mine.map((r) => {
        const m = tr.get(r.id);
        const s = saved.get(r.id);
        return {
          id: r.id,
          key: rowKey(r),
          original: r.text,
          translation: m.tr,
          shared: m.from ? m.tr : null,
          checked: !!(m.from && s?.ok && s.en === r.text),
          hint: m.from ? `${m.from} ile aynı İngilizce metin: oradaki çeviri kullanılıyor${s?.ok && s.en === r.text ? ' (yapay zekâ bu sahneye uyduğunu kontrol etti)' : ''}. Farklı yazarsan bu satırın kendi çevirisi olur.` : null,
        };
      });
    },
    save: (items) => writeTranslations(dir, items.map((i) => {
      const same = shared.has(i.id) && shared.get(i.id) === i.translation;
      return { id: i.id, en: i.original, tr: same ? '' : i.translation, ok: same && !!(i.reviewed || i.checked) };
    })),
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
