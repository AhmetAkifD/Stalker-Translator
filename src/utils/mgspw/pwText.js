// PEACE WALKER text rules, shared by the page (checks, AI prompt) and the local patch service (install).
//
// The game draws text with two kinds of fonts:
//  - the normal fonts (FONT/*.xpr): UTF-8, used for dialogue, descriptions and most menus
//  - blocky pixel fonts (Text/*.txp atlases): headings such as MOTHER BASE, the title menu, mission
//    preparation lists. They read plain ASCII only: UTF-8 letters are skipped, and the lowercase slots
//    hold accented capitals (the Portuguese file writes "OPÇÕES" as "OPf*O~O*ES").
// Which font draws a line is decided by the game's screen layouts, so the patch writes the six Turkish
// capitals as ASCII characters the game never shows, and both kinds of fonts draw those characters
// as the Turkish letters (the installer patches the fonts):
//   Ğ -> _   Ş -> \   İ -> }   Ç -> {   Ö -> ^   Ü -> |
// (picked by in-game tests: the pixel fonts keep the metrics of the original glyphs, e.g. } is as narrow
// as I; @ and ` are placed oddly)
// The lowercase Turkish letters (ç ğ ı ö ş ü) are plain UTF-8: only the normal fonts have lowercase.

import { noticeLineWidth, NOTICE_MAX_WIDTH } from './noticeImage.js';

// <C=FF4040> colour, <I=MOVE> button icon, $1 value, %d %s %02d numbers/strings, [total_play_time] placeholders
// radio lines also have the two characters backslash + n as a line break
const CODE_RE = /<[^<>\n]{1,40}>|\$\d|%[0-9]*[sdfx]|\[[a-z_]+\]|\\n/g;

export const GAME_LETTERS = { 'Ğ': '_', 'Ş': '\\', 'İ': '}', 'Ç': '{', 'Ö': '^', 'Ü': '|' };
const RESERVED = new Set(Object.values(GAME_LETTERS));

const stripCodes = (s) => s.replace(CODE_RE, ' ');

// Letters, none lowercase.
export const isPixelFontText = (s) => {
  const t = stripCodes(s);
  return /\p{L}/u.test(t) && !/\p{Ll}/u.test(t);
};

// Portuguese line written in the pixel font code (lowercase letters = accented capitals), e.g.
// "SELEf*A~A*O DE MISS*O~O*ES". Such a line is certainly drawn with a pixel font.
export const isPixelCoded = (pt) => {
  const t = stripCodes(pt);
  if (!/[A-Z]/.test(t) || /[^\x00-\x7f]/.test(t) || /[a-z]{2}/.test(t)) return false;
  if (/\*[A-Z]~[A-Z]\*/.test(t)) return true;
  // words with a lowercase letter: only codes of Portuguese accents (À Á Â Ã Ç É Ê Í Ó Ô Ú), among 2+ capitals
  const words = t.split(/[^A-Za-z]+/).filter((w) => /[a-z]/.test(w));
  return words.length > 0 && words.every((w) => /^[A-Zabcefhilpqt]+$/.test(w) && (w.match(/[A-Z]/g) || []).length >= 2);
};

const PIXEL_LOWER = 'ÀÁÂÄÃÇÈÉÊËÌÍÎÏÒÓÔÖÙÚÛÜYŸŒß';
// Readable form of a pixel-coded Portuguese line ("OPf*O~O*ES" -> "OPÇÕES").
export function decodePixelText(pt) {
  if (!isPixelCoded(pt)) return pt;
  return pt.replace(/\*([AO])~\1\*/g, (_, c) => (c === 'A' ? 'Ã' : 'Õ'))
    .replace(new RegExp(`${CODE_RE.source}|[a-z{]`, 'g'), (m) => (m.length > 1 ? m : m === '{' ? 'Ñ' : PIXEL_LOWER[m.charCodeAt(0) - 97]));
}

// Text as written into the game file.
export function encodeForGame(text) {
  return [...text.replace(/\r\n/g, '\n')].map((c) => GAME_LETTERS[c] || c).join('');
}

// Rows worth translating: Portuguese text with letters (not empty, not a number, not an unused
// "(Português)caption" placeholder or a Japanese-only leftover).
export const isTranslatablePw = (pt) => /[A-Za-zÀ-ÿ]/.test(pt) && !/^\(Portugu[eê]s\)/i.test(pt.trim());

const countCodes = (s) => {
  const m = new Map();
  for (const c of s.match(CODE_RE) || []) m.set(c, (m.get(c) || 0) + 1);
  return m;
};

// What the pixel fonts can show: capitals, digits, punctuation and the six Turkish capitals.
const PIXEL_OK = /^[\x20-\x3f\x41-\x5a\x5b\x5d\nĞŞÇÜİÖ]$/;

// Characters per line that fit across the screen in briefing / tape subtitles (in-game test: ~75 fit,
// the original lines are at most 59).
export const TAPE_LINE_CHARS = 60;

// `item` (optional) is the editor row; its Portuguese text tells whether the line is a pixel font line.
export function checkPwFormatting(original, translation, item) {
  if (!translation.trim()) return [];
  const problems = [];
  const a = countCodes(original);
  const b = countCodes(translation);
  const missing = [...a].filter(([c, n]) => (b.get(c) || 0) < n).map(([c]) => c);
  const extra = [...b].filter(([c, n]) => (a.get(c) || 0) < n).map(([c]) => c);
  if (missing.length) problems.push(`Eksik kod: ${missing.join(' ')}`);
  if (extra.length) problems.push(`Fazla kod: ${extra.join(' ')}`);
  const lines = (s) => s.split('\n').length;
  if (lines(translation) > lines(original) + 2) problems.push('Satır sayısı İngilizceden çok fazla');
  const text = stripCodes(translation);
  const reserved = [...new Set([...text].filter((c) => RESERVED.has(c)))];
  if (reserved.length) problems.push(`Oyunda Türkçe harf olarak görünen karakter: ${reserved.join(' ')}`);
  if (item?.maxBytes) {
    const bytes = new TextEncoder().encode(translation.replace(/\r\n|\n/g, '\\n')).length;
    if (bytes > item.maxBytes) problems.push(`Oyundaki alanına sığmayabilir: ${bytes}/${item.maxBytes} bayt (sığmazsa kurulumda Portekizce kalır)`);
  }
  if (item?.notice) {
    // launcher notice image: lines are drawn as they are (no wrapping)
    const width = noticeLineWidth(translation);
    if (width > NOTICE_MAX_WIDTH) problems.push(`Satır görüntüye sığmıyor (${Math.round(width)}/${NOTICE_MAX_WIDTH} piksel); satırı Enter ile bölün`);
  }
  if (item?.tape) {
    // briefing / tape subtitles: the game does not wrap lines; the original lines are at most ~59 characters
    const shown = translation.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    const longest = Math.max(...shown.map((l) => [...l].length));
    if (longest > TAPE_LINE_CHARS) problems.push(`Satır ekrana sığmayabilir: ${longest} karakter (en fazla ~${TAPE_LINE_CHARS}); satırı Enter ile bölün`);
    if (shown.length > 3) problems.push(`Altyazı ${shown.length} satır: oyunda en fazla 3 satır görünür`);
  }
  if (item?.radio) return problems; // normal font: no capital-letter rules
  const pixel = item?.pt && isPixelCoded(item.pt);
  if ((pixel || isPixelFontText(original)) && /\p{Ll}/u.test(text)) {
    problems.push(pixel ? 'Bu satır köşeli büyük harf fontuyla çiziliyor: küçük harf yazılamaz' : 'Orijinal tamamı büyük harf: köşeli fontla çizilebilir, büyük harf yazın');
  }
  if (pixel || isPixelFontText(translation)) {
    const bad = [...new Set([...text].filter((c) => !PIXEL_OK.test(c) && !/\p{Ll}/u.test(c) && !RESERVED.has(c)))];
    if (bad.length) problems.push(`Köşeli fontta görünmeyen karakter: ${bad.join(' ')}`);
  }
  return problems;
}

export const PW_FORMAT_RULES = `

FORMATTING RULES (very important):
- Keep every code exactly as written: colour tags such as <C=FF4040> ... <C=FFFFFF>, button icons such as <I=MOVE> <I=DEC> <I=CAN>, value placeholders $1 $2 $3, %d %s %02d, and bracket placeholders such as [total_play_time].
- Keep line breaks (\\n) where the original has them; menu items, item names and button labels must stay short.
- If the English text is written in CAPITAL LETTERS (menus, titles, mission names), write the Turkish in CAPITAL LETTERS too, using İ for i (e.g. "YENİ OYUN", "AYARLAR"). Capital-letter lines must not contain lowercase letters or accented letters other than Ç Ğ İ Ö Ş Ü.
- Do not use the characters _ ^ { } | \\ in the translation.
- Some lines contain the two characters \\n (a backslash followed by n) as a line break code: keep them exactly like that.
- Keep translations about as long as the English text: many lines have a fixed space in the game and longer text does not fit.
- Do not translate names: Snake, Big Boss, Miller (Kaz), Paz, Chico, Huey, Strangelove, Amanda, Cécile, Coldman, Gálvez, Mother Base, MSF, Militaires Sans Frontières, Peace Walker, Metal Gear ZEKE, CIA, KGB, Costa Rica, Nicaragua.
- Characters sometimes use words or phrases from languages other than English inside an English sentence (e.g. Spanish "Señor", "amigo", "¿Qué?", Russian "Da", French "Mon Dieu"). Do NOT translate those foreign words: keep them exactly as written (same spelling and accents) and place them at the natural position in the Turkish sentence. Translate only the English parts.`;
