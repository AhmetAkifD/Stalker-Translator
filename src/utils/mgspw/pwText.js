// PEACE WALKER text rules, shared by the page (checks, AI prompt) and the local patch service (install).
//
// The game draws text with two kinds of fonts:
//  - mixed-case text (dialogue, descriptions, most menus): UTF-8, any Turkish letter works once the
//    FONT/*.xpr files have ğ Ğ ş Ş ı İ (added by the installer)
//  - the blocky ALL-CAPS menu font (title menu, ...): it does not understand UTF-8; accented letters
//    are written as the byte 0x1F followed by a code. The installer redraws six of those cells, so
//    Ğ Ş Ç Ü İ Ö are written as the escapes below. Text without lowercase letters is treated as menu
//    font text (the menu font has no lowercase letters at all).

// <C=FF4040> colour, <I=MOVE> button icon, $1 value, %d %s %02d numbers/strings, [total_play_time] placeholders
const CODE_RE = /<[^<>\n]{1,40}>|\$\d|%[0-9]*[sdfx]|\[[a-z_]+\]/g;

export const PIXEL_FONT_ESCAPES = { 'Ğ': '\x1fg', 'Ş': '\x1fi', 'Ç': '\x1fn', 'Ü': '\x1fk', 'İ': '\x1fl', 'Ö': '\x1fm' };

const stripCodes = (s) => s.replace(CODE_RE, ' ');

// True when the text would be drawn with the ALL-CAPS menu font (letters, none lowercase).
export const isPixelFontText = (s) => {
  const t = stripCodes(s);
  return /\p{L}/u.test(t) && !/\p{Ll}/u.test(t);
};

// Text as written into the game file.
export function encodeForGame(text) {
  const clean = text.replace(/\r\n/g, '\n');
  if (!isPixelFontText(clean)) return clean;
  let out = '';
  let lastIndex = 0;
  for (const m of clean.matchAll(CODE_RE)) {
    out += [...clean.slice(lastIndex, m.index)].map((c) => PIXEL_FONT_ESCAPES[c] || c).join('') + m[0];
    lastIndex = m.index + m[0].length;
  }
  return out + [...clean.slice(lastIndex)].map((c) => PIXEL_FONT_ESCAPES[c] || c).join('');
}

// Rows worth translating: Portuguese text with letters (not empty, not a number, not an unused
// "(Português)caption" placeholder or a Japanese-only leftover).
export const isTranslatablePw = (pt) => /[A-Za-zÀ-ÿ]/.test(pt) && !/^\(Portugu[eê]s\)/i.test(pt.trim());

const countCodes = (s) => {
  const m = new Map();
  for (const c of s.match(CODE_RE) || []) m.set(c, (m.get(c) || 0) + 1);
  return m;
};

// Menu font letters: A-Z, digits, punctuation and the six Turkish capitals.
const PIXEL_OK = /^[\x20-\x5f\x7b-\x7e\nĞŞÇÜİÖ]*$/;

export function checkPwFormatting(original, translation) {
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
  if (isPixelFontText(translation)) {
    const bad = [...new Set([...stripCodes(translation)].filter((c) => !PIXEL_OK.test(c)))];
    if (bad.length) problems.push(`Büyük harf menü fontunda olmayan karakter: ${bad.join(' ')}`);
  }
  return problems;
}

export const PW_FORMAT_RULES = `

FORMATTING RULES (very important):
- Keep every code exactly as written: colour tags such as <C=FF4040> ... <C=FFFFFF>, button icons such as <I=MOVE> <I=DEC> <I=CAN>, value placeholders $1 $2 $3, %d %s %02d, and bracket placeholders such as [total_play_time].
- Keep line breaks (\\n) where the original has them; menu items, item names and button labels must stay short.
- If the English text is written in CAPITAL LETTERS (menus, titles, mission names), write the Turkish in CAPITAL LETTERS too, using İ for i (e.g. "YENİ OYUN", "AYARLAR").
- Do not translate names: Snake, Big Boss, Miller (Kaz), Paz, Chico, Huey, Strangelove, Amanda, Cécile, Coldman, Gálvez, Mother Base, MSF, Militaires Sans Frontières, Peace Walker, Metal Gear ZEKE, CIA, KGB, Costa Rica, Nicaragua.`;
