// Gothic text encoding and formatting checks, shared by the page and the local patch service.
//
// The game draws text byte by byte with bitmap fonts. English Gothic writes Windows-1252; the patch writes
// Windows-1254 and adds the Turkish letters to the fonts at the 1254 codes (see server/gothic/font.js).
// The fonts have plain ASCII, Ä Ö Ü ä ö ü ß and (after the patch) Ç Ğ İ Ş ç ğ ı ş.

const BYTE_OF = {
  'Ç': 0xc7, 'Ğ': 0xd0, 'İ': 0xdd, 'Ş': 0xde, 'ç': 0xe7, 'ğ': 0xf0, 'ı': 0xfd, 'ş': 0xfe,
  'Ä': 0xc4, 'Ö': 0xd6, 'Ü': 0xdc, 'ß': 0xdf, 'ä': 0xe4, 'ö': 0xf6, 'ü': 0xfc,
};

// Letters the fonts do not have, written with the closest one.
export const GOTHIC_FALLBACK = {
  'â': 'a', 'Â': 'A', 'î': 'i', 'Î': 'I', 'û': 'u', 'Û': 'U', 'é': 'e', 'è': 'e', 'ê': 'e', 'É': 'E', 'á': 'a', 'à': 'a',
  'ó': 'o', 'ò': 'o', 'ô': 'o', 'ú': 'u', 'ù': 'u', 'í': 'i', 'ì': 'i', 'ñ': 'n',
  '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '…': '...', '–': '-', '—': '-', ' ': ' ',
};

// Text -> bytes. Returns { bytes: Uint8Array, replaced: Set, unknown: Set }.
export function encodeGothicText(text) {
  const out = [];
  const replaced = new Set(), unknown = new Set();
  for (const ch of text.replace(/\r?\n/g, ' ')) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c < 127) { out.push(c); continue; }
    if (BYTE_OF[ch] !== undefined) { out.push(BYTE_OF[ch]); continue; }
    const fb = GOTHIC_FALLBACK[ch];
    if (fb !== undefined) { replaced.add(ch); for (const x of fb) out.push(x.charCodeAt(0)); continue; }
    unknown.add(ch);
    out.push(0x3f);
  }
  return { bytes: Uint8Array.from(out), replaced, unknown };
}

const count = (s, ch) => s.split(ch).length - 1;

// Problems shown under a row (empty translation: none).
export function checkGothicFormatting(original, translation) {
  if (!translation.trim()) return [];
  const p = [];
  if (/\n/.test(translation)) p.push('Satır sonu kullanılamaz: oyun metni tek satırdır (kitaplarda satırlar ayrı kayıtlardır).');
  for (const ch of ['|', '#']) {
    if (count(original, ch) !== count(translation, ch)) p.push(`"${ch}" sayısı İngilizcedekiyle aynı olmalı (${count(original, ch)}): seçenekleri ayırır.`);
  }
  if (/^\s/.test(original) !== /^\s/.test(translation)) p.push(/^\s/.test(original) ? 'İngilizcedeki gibi boşlukla başlamalı (başka metinle birleştirilir).' : 'Baştaki boşluk İngilizcede yok.');
  if (/\s$/.test(original) !== /\s$/.test(translation)) p.push(/\s$/.test(original) ? 'İngilizcedeki gibi boşlukla bitmeli (başka metinle birleştirilir).' : 'Sondaki boşluk İngilizcede yok.');
  const { unknown } = encodeGothicText(translation);
  if (unknown.size) p.push(`Fontta olmayan karakter: ${[...unknown].join(' ')}`);
  return p;
}

export const GOTHIC_FORMAT_RULES = `

FORMATTING RULES (very important):
- Each text is a single line: never add line breaks. Book pages are split into separate rows; translate each row on its own and keep it about as long as the English one.
- "|" separates the options of a choice list (e.g. "no|yes") and "#" separates a heading from its options in the menu: keep the same number of them.
- Some rows are fragments joined with numbers or names at run time (e.g. "You received " + 5 + " ore"). Keep leading and trailing spaces exactly as in the English text and translate the fragment so the joined sentence reads naturally.
- Keep the names of people, camps and places (Gomez, Diego, Xardas, Old Camp = Eski Kamp, New Camp = Yeni Kamp, Swamp Camp = Bataklık Kampı, Sleeper = Uyuyan) consistent with the glossary.
- Dialogue choices (rows marked "Seçenek") are what the hero says; keep them short, they are shown in the choice box.
- Characters the fonts cannot show: use only Turkish letters, ASCII punctuation and straight quotes.`;
