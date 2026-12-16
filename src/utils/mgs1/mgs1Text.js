// METAL GEAR SOLID (PS1, European English disc) codec text <-> editable text. Used by the page and the
// local patch service. In RADIO.DAT: 80 23 80 4E = line break, 80 22 = ", other non-ASCII bytes are
// kept as {hex} tokens (e.g. {9601} glyphs drawn from a call's own font data).
//
// The English font only has ASCII. The patch draws the Turkish letters into ASCII slots:
//  - [ ] ^ \ = + & appear in no codec, subtitle or menu text;
//  - the uppercase letters use < > _ ` * : a few English lines use them (< > in 5 item descriptions,
//    * in two memory card messages, _ ` in 7 voiced lines) and show the Turkish letter until translated.
// Not usable: '$' and 0x7F (a font with those glyphs changed left the game on a black screen at start,
// tested in game 2026-11-10), '#' (commands, #N = line break), '|' (line break), '{' '}' (furigana), '@' '~'.
export const TR_SLOTS = {
  'ı': 0x5b, 'ş': 0x5d, 'ğ': 0x5e, 'ç': 0x5c, 'ö': 0x3d, 'ü': 0x2b,
  'İ': 0x26, 'Ş': 0x3c, 'Ç': 0x3e, 'Ğ': 0x5f, 'Ö': 0x60, 'Ü': 0x2a,
};
const SLOT_BYTES = new Set(Object.values(TR_SLOTS));
const RESERVED = new Set(['#', '|', '@', '~', '}']);
const SIMILAR = { 'â': 'a', 'Â': 'A', 'î': 'i', 'Î': 'I', 'û': 'u', 'Û': 'U', '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '‘': "'", '’': "'", '–': '-', '—': '-', '…': '...' };

// Codec box: at most 4 lines; English lines are up to ~40 characters (max 45).
// Subtitles (cutscenes, voiced dialogue, videos): at most 2 lines.
export const MAX_LINES = 4;
export const MAX_SUBTITLE_LINES = 2;
export const MAX_LINE_CHARS = 44;

const hex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');

// opts.subtitle: subtitle text, where line breaks are 80 7C ("|"); 0D also breaks lines in VOX.DAT.
export function decodeMgs1Text(b, opts = {}) {
  let s = '';
  for (let i = 0; i < b.length; i++) {
    const x = b[i];
    if (opts.subtitle && ((x === 0x80 && b[i + 1] === 0x7c) || x === 0x0d)) { s += '\n'; if (x === 0x80) i++; }
    else if (x === 0x80 && b[i + 1] === 0x23 && b[i + 2] === 0x80 && b[i + 3] === 0x4e) { s += '\n'; i += 3; }
    else if (x === 0x80 && b[i + 1] === 0x22) { s += '"'; i++; }
    else if (x >= 0x20 && x < 0x7f && x !== 0x7b && x !== 0x7d) s += String.fromCharCode(x);
    else if (x >= 0x80 || x === 0x1f) { s += '{' + hex(b.subarray(i, i + 2)) + '}'; i++; }
    else s += '{' + hex([x]) + '}';
  }
  return s;
}

// -> { bytes: Uint8Array, replaced: Set (written with a similar character), unknown: Set (written as "?") }
export function encodeMgs1Text(text, opts = {}) {
  const out = [], replaced = new Set(), unknown = new Set();
  const newline = opts.subtitle ? [0x80, 0x7c] : [0x80, 0x23, 0x80, 0x4e];
  const s = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    let ch = s[i];
    if (ch === '{') {
      const j = s.indexOf('}', i);
      const body = j > i ? s.slice(i + 1, j) : '';
      if (/^([0-9a-f]{2})+$/i.test(body)) { for (let k = 0; k < body.length; k += 2) out.push(parseInt(body.slice(k, k + 2), 16)); i = j; continue; }
      unknown.add('{'); out.push(0x3f); continue;
    }
    if (ch === '\n') { out.push(...newline); continue; }
    if (ch === '"') { out.push(0x80, 0x22); continue; }
    if (TR_SLOTS[ch] !== undefined) { out.push(TR_SLOTS[ch]); continue; }
    if (SIMILAR[ch]) { replaced.add(ch); for (const c of SIMILAR[ch]) out.push(c.charCodeAt(0)); continue; }
    let c = ch.charCodeAt(0);
    if (c < 0x20 || c >= 0x7f) {
      const base = ch.normalize('NFD')[0];
      if (base && base !== ch && base.charCodeAt(0) >= 0x20 && base.charCodeAt(0) < 0x7f) { replaced.add(ch); ch = base; c = ch.charCodeAt(0); }
    }
    if (c >= 0x20 && c < 0x7f && !RESERVED.has(ch) && !SLOT_BYTES.has(c)) { out.push(c); continue; }
    unknown.add(ch); out.push(0x3f);
  }
  return { bytes: Uint8Array.from(out), replaced, unknown };
}

// ---- codec save screen: location names ----
// On screen every character is two bytes (80 xx, space = 90 01); the second copy of each name is
// full-width SJIS (memory card title), which has no Turkish letters, so those become plain letters there.
export const SAVE_NAME_MAX = 13; // longest English name
const ASCII_BASE = { 'ç': 'c', 'Ç': 'C', 'ğ': 'g', 'Ğ': 'G', 'ı': 'i', 'İ': 'I', 'ö': 'o', 'Ö': 'O', 'ş': 's', 'Ş': 'S', 'ü': 'u', 'Ü': 'U' };
const SJIS_PUNCT = { ' ': 0x8140, ',': 0x8143, '.': 0x8144, ':': 0x8146, '?': 0x8148, '!': 0x8149, '-': 0x815d, '/': 0x815e, "'": 0x8166, '(': 0x8169, ')': 0x816a, '&': 0x8195 };

export function decodeMgs1SaveName(b) {
  let s = '';
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 0x80 && b[i + 1] >= 0x20 && b[i + 1] < 0x7f && b[i + 1] !== 0x7b && b[i + 1] !== 0x7d) { s += String.fromCharCode(b[i + 1]); i++; }
    else if (b[i] === 0x90 && b[i + 1] === 0x01) { s += ' '; i++; }
    else if (b[i] >= 0x80) { s += '{' + hex(b.subarray(i, i + 2)) + '}'; i++; }
    else s += '{' + hex([b[i]]) + '}';
  }
  return s;
}

// -> { bytes (on screen), sjis, replaced, unknown }
export function encodeMgs1SaveName(text) {
  const single = encodeMgs1Text(text.replace(/\s*\n\s*/g, ' '));
  const out = [];
  const b = single.bytes;
  for (let i = 0; i < b.length; i++) {
    if (b[i] >= 0x80) { out.push(b[i], b[i + 1]); i++; }
    else if (b[i] === 0x20) out.push(0x90, 0x01);
    else out.push(0x80, b[i]);
  }
  const sjis = [];
  const src = text.replace(/\{9016\}/gi, '/') // 90 16 is the on-screen slash.replace(/\{(?:[0-9a-f]{2})+\}/gi, '').replace(/\s*\n\s*/g, ' ');
  for (const ch0 of src) {
    const ch = ASCII_BASE[ch0] || ch0;
    const c = ch.charCodeAt(0);
    let code = SJIS_PUNCT[ch];
    if (code === undefined && c >= 0x41 && c <= 0x5a) code = 0x8260 + (c - 0x41);
    if (code === undefined && c >= 0x61 && c <= 0x7a) code = 0x8281 + (c - 0x61);
    if (code === undefined && c >= 0x30 && c <= 0x39) code = 0x824f + (c - 0x30);
    if (code === undefined) code = 0x8148; // "？"
    sjis.push(code >> 8, code & 0xff);
  }
  return { bytes: Uint8Array.from(out), sjis: Uint8Array.from(sjis), replaced: single.replaced, unknown: single.unknown };
}

export function checkMgs1SaveName(original, translation) {
  if (!translation.trim()) return [];
  const problems = [];
  if (/\n/.test(translation.trim())) problems.push('Yer adı tek satır olmalı');
  const len = translation.replace(/\{(?:[0-9a-f]{2})+\}/gi, 'x').trim().length;
  if (len > SAVE_NAME_MAX) problems.push(`${len} karakter: İngilizce yer adları en fazla ${SAVE_NAME_MAX} karakter; kayıt ekranına sığmayabilir`);
  const { unknown } = encodeMgs1Text(translation);
  if (unknown.size) problems.push(`Oyunda kullanılamayan karakter: ${[...unknown].join(' ')}`);
  return problems;
}

export const MGS1_SAVE_RULES = `

FORMATTING RULES (very important):
- These are short names shown in the codec save screen: save location names (rooms and areas of the Shadow Moses base) and the answer choices of the save prompt. Keep them very short: one line, at most ${SAVE_NAME_MAX} characters. Use abbreviations like the English names do (e.g. "Bldg", "Twr", "B1").
- Keep every code in braces exactly as written, e.g. {9016}.
- Do not use the characters # | @ ~ [ ] ^ _ \` \\ = + * & < > { } in the translation.`;

// ---- menu texts (item/weapon names and descriptions, menu messages) ----
export const MENU_NAME_MAX = 8;   // longest English name (DIAZEPAM, CLAYMORE)
export const MENU_LINE_MAX = 28;  // longest English description line
export const MENU_DESC_LINES = 3; // the description box shows 3 lines (a 4th is cut off, seen in game)
const menuLen = (t) => t.replace(/\{(?:[0-9a-f]{2})+\}/gi, 'x').trim().length;

// Item/weapon names and the upper-case menu labels (LIFE, EQUIP, PAUSE, NO ITEM...) are drawn with a small
// pixel font that has no Turkish letters (seen in game: SİGARA showed as SGARA), so they are written with
// plain letters.
const PLAIN = { 'ç': 'c', 'Ç': 'C', 'ğ': 'g', 'Ğ': 'G', 'ı': 'i', 'İ': 'I', 'ö': 'o', 'Ö': 'O', 'ş': 's', 'Ş': 'S', 'ü': 'u', 'Ü': 'U' };
export const plainTurkish = (s) => s.replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => PLAIN[c]);
export const usesPixelFont = (english) => !/[a-z]/.test(english);
const pixelFontNote = (translation) => (/[çÇğĞıİöÖşŞüÜ]/.test(translation)
  ? [`Bu yazı oyunun küçük piksel fontuyla çizilir, o fontta Türkçe harf yok: "${plainTurkish(translation.trim())}" olarak yazılacak`]
  : []);

export function checkMgs1MenuName(original, translation) {
  if (!translation.trim()) return [];
  const problems = [...pixelFontNote(translation)];
  if (/\n/.test(translation.trim())) problems.push('Ad tek satır olmalı');
  if (menuLen(translation) > MENU_NAME_MAX) problems.push(`${menuLen(translation)} karakter: menüdeki adlar en fazla ${MENU_NAME_MAX} karakter (İngilizcede kısaltılmış: SUPPR., C.BOX A)`);
  const { unknown } = encodeMgs1Text(translation);
  if (unknown.size) problems.push(`Oyunda kullanılamayan karakter: ${[...unknown].join(' ')}`);
  return problems;
}

export function checkMgs1MenuDesc(original, translation) {
  if (!translation.trim()) return [];
  const problems = checkMgs1Formatting(original, translation, { maxLines: MENU_DESC_LINES, box: 'açıklama kutusu' })
    .filter((p) => !p.startsWith('Uzun satır'));
  const long = translation.split('\n').map((l, i) => [i + 1, menuLen(l)]).filter(([, n]) => n > MENU_LINE_MAX);
  if (long.length) problems.push(`Uzun satır (${long.map(([i, n]) => `${i}. satır ${n} karakter`).join(', ')}): açıklama satırları en fazla ~${MENU_LINE_MAX} karakter`);
  if (!original.includes('\n') && translation.trim().includes('\n')) problems.push('Başlık tek satır olmalı');
  return problems;
}

// Texts rewritten in place: room = the English text padded to 4 bytes.
export const menuFixedMax = (original) => ((original.length + 1 + 3) & ~3) - 1;
export function checkMgs1MenuFixed(original, translation) {
  if (!translation.trim()) return [];
  const problems = usesPixelFont(original) ? [...pixelFontNote(translation)] : [];
  if (/\n/.test(translation.trim())) problems.push('Tek satır olmalı');
  const max = menuFixedMax(original);
  const len = encodeMgs1Text(translation.trim()).bytes.length;
  if (len > max) problems.push(`${len} karakter: bu yazı oyunda yerinde değiştirilir, en fazla ${max} karakter olabilir`);
  const { unknown } = encodeMgs1Text(translation);
  if (unknown.size) problems.push(`Oyunda kullanılamayan karakter: ${[...unknown].join(' ')}`);
  return problems;
}

export const MGS1_MENU_RULES = `

FORMATTING RULES (very important):
- These texts are shown in the game's item / weapon menus and other menu screens, where space is very small.
- Item and weapon names: one line, at most ${MENU_NAME_MAX} characters, UPPER CASE; abbreviate like the English names (SUPPR., C.BOX A, N.V.G). These names and the upper-case menu labels use a pixel font without Turkish letters, so write them with plain letters (I instead of İ, S instead of Ş, C instead of Ç, G instead of Ğ, O instead of Ö, U instead of Ü).
- Descriptions: the first row of an item is its title (one line), the next is its description: at most ${MENU_DESC_LINES} lines, each at most ${MENU_LINE_MAX} characters; break lines yourself with \\n.
- Other menu messages: one line, not longer than the English text.
- Keep every code in braces exactly as written, e.g. {901b} or {8023}{901d} (they are button icons).
- Do not use the characters # | @ ~ [ ] ^ _ \` \\ = + * & < > { } in the translation.`;

// ---- screen texts of the stages (Previous Operations, Mission Log, title / option / disc change screens) ----
// These are plain strings in the stage scripts: '"' is the ASCII quote there and lines are separate strings.
export function encodeStageText(text) {
  const enc = encodeMgs1Text(text.replace(/\s*\n\s*/g, ' '));
  const out = [];
  for (let i = 0; i < enc.bytes.length; i++) {
    if (enc.bytes[i] === 0x80 && enc.bytes[i + 1] === 0x22) { out.push(0x22); i++; } else out.push(enc.bytes[i]);
  }
  return { bytes: Uint8Array.from(out), replaced: enc.replaced, unknown: enc.unknown };
}
export const decodeStageText = (b) => decodeMgs1Text(b);

const unknownNote = (translation) => {
  const { unknown } = encodeMgs1Text(translation);
  return unknown.size ? [`Oyunda kullanılamayan karakter: ${[...unknown].join(' ')}`] : [];
};

// Line wrapping of the screen texts, the same in the installer and the editor: greedy by words, to the pixel
// width of the longest English line. widthOf(byte) = glyph width of font.res (with the Turkish letters).
export function wrapStageText(text, widthOf, limit) {
  const w = (bytes) => bytes.reduce((n, c) => n + widthOf(c), 0);
  const lines = [];
  let cur = '';
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const next = cur ? cur + ' ' + word : word;
    if (cur && w(encodeStageText(next).bytes) > limit) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
// Mission Log page: a line break starts a new line, an empty line stays empty, trailing empty lines go.
export function stagePageLines(text, widthOf, limit) {
  const segs = text.replace(/\r\n?/g, '\n').split('\n').map((x) => x.trim());
  while (segs.length && !segs[segs.length - 1]) segs.pop();
  return segs.flatMap((x) => (x ? wrapStageText(x, widthOf, limit) : ['']));
}

// Previous Operations: one row per paragraph; the patch wraps the lines and fills the 7-line pages itself.
export function checkMgs1StoryParagraph(original, translation) {
  if (!translation.trim()) return [];
  const problems = [...unknownNote(translation)];
  if (/\n/.test(translation.trim())) problems.push('Paragraf tek parça yazılmalı; satırlara oyun bölünürken kendiliğinden ayrılır');
  return problems;
}

// Mission Log: one row per page. A line break starts a new line, an empty line leaves a blank line; long
// lines are wrapped by the patch. A page holds 14 lines (7 in some pages); the installer reports overflows.
export const STAGE_LINE_CHARS = 54;
export const wrapEstimate = (text, width = STAGE_LINE_CHARS) => text.split('\n').reduce((n, seg) => {
  const words = seg.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return n + 1;
  let lines = 1, len = 0;
  for (const w of words) { if (len && len + 1 + w.length > width) { lines++; len = w.length; } else len += (len ? 1 : 0) + w.length; }
  return n + lines;
}, 0);
// limit: { lines, px } of the page, widths: glyph widths for bytes 32..127 (from the patch service)
export function checkMgs1LogPage(original, translation, limit, widths) {
  if (!translation.trim()) return [];
  const problems = [...unknownNote(translation)];
  if (limit && widths) {
    const n = stagePageLines(translation, (c) => (c >= 32 && c < 128 ? widths[c - 32] : 8), limit.px).length;
    if (n > limit.lines) problems.push(`${n} satır tutuyor: bu sayfa en fazla ${limit.lines} satır gösterir; ${n - limit.lines} satır kısaltın`);
  } else {
    const en = wrapEstimate(original), tr = wrapEstimate(translation);
    if (tr > Math.max(en, 12)) problems.push(`Yaklaşık ${tr} satır tutuyor (İngilizcesi ${en}): sayfa en fazla 14 satır (bazı sayfalar 7) gösterir`);
  }
  return problems;
}

export function checkMgs1ScreenText(original, translation, max) {
  if (!translation.trim()) return [];
  const problems = [...unknownNote(translation)];
  if (/\n/.test(translation.trim())) problems.push('Tek satır olmalı');
  if (max) {
    const len = encodeStageText(translation.trim()).bytes.length;
    if (len > max) problems.push(`${len} karakter: bu yazı oyunun kodunda yerinde değiştirilir, en fazla ${max} karakter olabilir`);
  }
  return problems;
}

export const MGS1_STAGE_RULES = `

FORMATTING RULES (very important):
- These texts are shown on the game's menu screens (Previous Operations story pages, Mission Log of the save files, title / option / disc change screens).
- Story paragraphs: write each paragraph as one continuous text without line breaks; the game breaks it into lines.
- Mission Log pages: keep the paragraph layout of the English page: a line break where the English page starts a new paragraph, an empty line where it has an empty line. Keep the Turkish page about as long as the English one: a page holds at most 14 lines of about ${STAGE_LINE_CHARS} characters.
- Short screen texts: one line, not much longer than the English text.
- Keep every code in braces exactly as written.
- Do not use the characters # | @ ~ [ ] ^ _ \` \\ = + * & < > { } in the translation.
- Keep names and code names as they are: Solid Snake, Big Boss, Gray Fox, Outer Heaven, Zanzibar Land, FOX-HOUND, Metal Gear, Dr. Pettrovich, Dr. Marv, OILIX, Shadow Moses, DARPA, ArmsTech.`;

const tokens = (t) => {
  const m = new Map();
  for (const x of t.match(/\{(?:[0-9a-f]{2})+\}/gi) || []) m.set(x.toLowerCase(), (m.get(x.toLowerCase()) || 0) + 1);
  return m;
};

// Text the patch does not touch: lines drawn with a call's own glyphs ({96..} codes).
export const isTranslatableMgs1 = (text) => !!text.trim() && !/\{96[0-9a-f]{2}\}/i.test(text);

export function checkMgs1Formatting(original, translation, { maxLines = MAX_LINES, box = 'telsiz kutusu' } = {}) {
  if (!translation.trim()) return [];
  const problems = [];
  const a = tokens(original), b = tokens(translation);
  const missing = [...a].filter(([c, n]) => (b.get(c) || 0) < n).map(([c]) => c);
  const extra = [...b].filter(([c, n]) => (a.get(c) || 0) < n).map(([c]) => c);
  if (missing.length) problems.push(`Eksik kod: ${missing.join(' ')}`);
  if (extra.length) problems.push(`Fazla kod: ${extra.join(' ')}`);
  const lines = translation.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > maxLines) problems.push(`${lines.length} satır: ${box} en fazla ${maxLines} satır gösterir`);
  const long = lines.map((l, i) => [i + 1, l.replace(/\{(?:[0-9a-f]{2})+\}/gi, 'x').length]).filter(([, n]) => n > MAX_LINE_CHARS);
  if (long.length) problems.push(`Uzun satır (${long.map(([i, n]) => `${i}. satır ${n} karakter`).join(', ')}): satırlar en fazla ~${MAX_LINE_CHARS} karakter olmalı, yoksa oyun kelimeyi bölüp aşağı kaydırır`);
  const { unknown } = encodeMgs1Text(translation);
  if (unknown.size) problems.push(`Oyunda kullanılamayan karakter: ${[...unknown].join(' ')}`);
  return problems;
}

export const checkMgs1Subtitle = (original, translation) => checkMgs1Formatting(original, translation, { maxLines: MAX_SUBTITLE_LINES, box: 'altyazı' });

export const MGS1_SUBTITLE_RULES = `

FORMATTING RULES (very important):
- This is a subtitle shown at the bottom of the screen: at most ${MAX_SUBTITLE_LINES} lines, and each line at most about 40 characters. Break the Turkish text into lines yourself with \\n so that no line is longer than 40 characters; never use more than ${MAX_SUBTITLE_LINES} lines.
- Keep every code in braces exactly as written, e.g. {c021}.
- Do not use the characters # | @ ~ [ ] ^ _ \` \\ = + * & < > { } in the translation (the game uses them for other purposes). Use only letters, digits and normal punctuation (. , ! ? ' " - : ; ( ) / %).
- Keep names and code names as they are: Snake, Solid Snake, Liquid Snake, Campbell, Mei Ling, Otacon, Meryl, Naomi, Nastasha, Master Miller, Revolver Ocelot, Psycho Mantis, Sniper Wolf, Vulcan Raven, Decoy Octopus, Gray Fox, FOXHOUND, Shadow Moses, Metal Gear REX, DARPA, ArmsTech.`;

export const MGS1_FORMAT_RULES = `

FORMATTING RULES (very important):
- This is a codec (radio) line shown in a small box: at most ${MAX_LINES} lines, and each line at most about 40 characters. Break the Turkish text into lines yourself with \\n so that no line is longer than 40 characters; you may use a different number of lines than the original, but never more than ${MAX_LINES}.
- Keep every code in braces exactly as written, e.g. {9601} or {c021}.
- Do not use the characters # | @ ~ [ ] ^ _ \` \\ = + * & < > { } in the translation (the game uses them for other purposes). Use only letters, digits and normal punctuation (. , ! ? ' " - : ; ( ) / %).
- Keep names and code names as they are: Snake, Solid Snake, Liquid Snake, Campbell, Mei Ling, Otacon, Meryl, Naomi, Nastasha, Master Miller, FOXHOUND, Shadow Moses, Metal Gear REX, DARPA, ArmsTech.`;
