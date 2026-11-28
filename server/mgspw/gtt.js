// In-mission radio (codec) lines of PEACE WALKER: "GTT" blocks inside SLOT entries (see slot.js).
//
//   0x00 "GTT\0"   0x04 u32 n = number of lines   0x08 u32 header size (0x10 + 0x14 * (n + 1))
//   0x0C u32 block size
//   0x10 n records of 0x14 bytes, then one empty record:
//        u16 ? (kept)   u16 ? (kept)   u16 1
//        u16 byte offset of the line   u16 x 6 byte offset of the line for each language (ja en fr de it es)
//   header end: text area, UTF-8 lines each NUL-terminated ("\n" is written as backslash + n). The rest of
//        the area may hold leftovers of other languages.
// Blocks follow each other on 16-byte boundaries. In the Portuguese entries the six language offsets of a
// line are all the same. A longer text may also use the alignment gap up to the next block, which keeps
// every block where it is.
const REC = 0x14;

const parseBlock = (raw, at, lang) => {
  const n = raw.readUInt32LE(at + 4);
  const head = raw.readUInt32LE(at + 8);
  const size = raw.readUInt32LE(at + 12);
  if (n < 1 || n > 16 || head !== 0x10 + REC * (n + 1) || size <= head || size > 0x4000 || at + size > raw.length) return null;
  const lines = [];
  let portuguese = true;
  for (let i = 0; i < n; i++) {
    const r = at + 0x10 + REC * i;
    const offs = [0, 2, 4, 6, 8, 10].map((k) => raw.readUInt16LE(r + 8 + k));
    if (!offs.every((o) => o === offs[0])) portuguese = false;
    const start = at + head + offs[lang];
    let end = start;
    while (end < at + size && raw[end] !== 0) end++;
    lines.push(raw.toString('utf8', start, end));
  }
  return { at, n, head, size, lines, portuguese };
};

// [{ at, n, head, size, lines: [text], portuguese, room }] - room = UTF-8 bytes available for all lines
// together, NULs included. lang: which language's offsets to read (0 ja, 1 en, 2 fr, 3 de, 4 it, 5 es/pt).
export const GTT_LANG = { ja: 0, en: 1, fr: 2, de: 3, it: 4, es: 5 };
export function gttBlocks(raw, lang = GTT_LANG.es) {
  const out = [];
  let at = raw.indexOf('GTT\0');
  while (at >= 0) {
    const b = parseBlock(raw, at, lang);
    if (b) out.push(b);
    at = raw.indexOf('GTT\0', at + 4);
  }
  out.forEach((b, i) => {
    let end = b.at + b.size;
    const next = out[i + 1];
    const limit = next && next.at - end < 16 ? next.at : Math.ceil(end / 16) * 16;
    let free = end;
    while (free < limit && free < raw.length && raw[free] === 0) free++;
    if (free === limit) end = limit;
    b.room = end - b.at - b.head;
  });
  return out;
}

export const gttBytes = (lines) => lines.reduce((s, t) => s + Buffer.byteLength(t, 'utf8') + 1, 0);

// Writes the lines of a block (in place). Returns false when they do not fit.
export function writeGtt(raw, block, lines) {
  if (lines.length !== block.n || gttBytes(lines) > block.room) return false;
  const size = Math.max(block.size, block.head + gttBytes(lines));
  raw.fill(0, block.at + block.head, block.at + size);
  let pos = 0;
  lines.forEach((text, i) => {
    const r = block.at + 0x10 + REC * i;
    raw.writeUInt16LE(pos, r + 6);
    for (let k = 0; k < 6; k++) raw.writeUInt16LE(pos, r + 8 + 2 * k);
    const bytes = Buffer.from(text, 'utf8');
    bytes.copy(raw, block.at + block.head + pos);
    pos += bytes.length + 1;
  });
  raw.writeUInt32LE(size, block.at + 12);
  return true;
}
