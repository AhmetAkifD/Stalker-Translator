// METAL GEAR SOLID (PS1, European English disc) codec text <-> editable text. Used by the page and the
// local patch service. In RADIO.DAT: 80 23 80 4E = line break, 80 22 = ", other non-ASCII bytes are
// kept as {hex} tokens (e.g. {9601} glyphs drawn from a call's own font data).
//
// The English font only has ASCII. The patch draws the Turkish letters into ASCII slots English text
// never uses; '#' (commands, #N = line break), '|' (line break), '{' '}' (furigana), '@' and '~' are
// special to the game's text renderer and are not used as slots.
export const TR_SLOTS = {
  'ç': 0x5b, 'ş': 0x5d, 'ğ': 0x5e, 'ı': 0x5f, 'ö': 0x60, 'ü': 0x5c,
  'Ç': 0x3c, 'Ş': 0x3e, 'Ö': 0x3d, 'Ü': 0x2b, 'İ': 0x2a, 'Ğ': 0x26,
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
- Do not use the characters # | @ ~ [ ] ^ _ \` \\ < > = + * & { } in the translation (the game uses them for other purposes). Use only letters, digits and normal punctuation (. , ! ? ' " - : ; ( ) / %).
- Keep names and code names as they are: Snake, Solid Snake, Liquid Snake, Campbell, Mei Ling, Otacon, Meryl, Naomi, Nastasha, Master Miller, Revolver Ocelot, Psycho Mantis, Sniper Wolf, Vulcan Raven, Decoy Octopus, Gray Fox, FOXHOUND, Shadow Moses, Metal Gear REX, DARPA, ArmsTech.`;

export const MGS1_FORMAT_RULES = `

FORMATTING RULES (very important):
- This is a codec (radio) line shown in a small box: at most ${MAX_LINES} lines, and each line at most about 40 characters. Break the Turkish text into lines yourself with \\n so that no line is longer than 40 characters; you may use a different number of lines than the original, but never more than ${MAX_LINES}.
- Keep every code in braces exactly as written, e.g. {9601} or {c021}.
- Do not use the characters # | @ ~ [ ] ^ _ \` \\ < > = + * & { } in the translation (the game uses them for other purposes). Use only letters, digits and normal punctuation (. , ! ? ' " - : ; ( ) / %).
- Keep names and code names as they are: Snake, Solid Snake, Liquid Snake, Campbell, Mei Ling, Otacon, Meryl, Naomi, Nastasha, Master Miller, FOXHOUND, Shadow Moses, Metal Gear REX, DARPA, ArmsTech.`;
