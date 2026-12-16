// Briefing and cassette tape subtitles of PEACE WALKER: mgspw/EXLANG/disc0_rel/0076531d.DAT.
//
// The file is nothing but tape records, one after the other (no index): every record is
//   text block   0x00 "oEbN" ffffffff ffffffff   0x0C u32 size (the block ends at 0x0C + size)
//                0x10 u32 0x14   0x14 u32 f5 (lines start at 0x0C + f5)   0x18 u32 size - 4   0x1C u32 0
//                0x20 u32 offset of each line (from the line base); lines: UTF-8, NUL-terminated, with real
//                line breaks, padded to 4 bytes, then 4 zero bytes
//   timing block u32 0, u32 size, data (names the voice file, e.g. "v_bri_kaz0010_000_0")
//   zero padding to the next 16-byte boundary
// Each record is XORed with the key stream (nameHash('0076531d')) taken from (record start % 4 KB), so a
// record moved to another place is encrypted again for its new position.
// The file holds two parts; each has the same tapes in six language regions in the same order
// (ja, en, fr, de, it, pt), so the n-th Portuguese block of a part pairs with its n-th English block.
// The PC version's Portuguese file is 24 KB longer than the original and its records sit at other places,
// so the game walks the records: a longer translation grows its record and every later record moves.
import { nameHash, KeyStream } from './crypto.js';

export const TAPES_REL = 'mgspw/EXLANG/disc0_rel/0076531d.DAT';
export const TAPES_TITLE = 'Kasetler ve brifingler';
const PAGE = 0x1000;
const MAGIC = 0x4e62456f;
const ORDER = ['ja', 'en', 'fr', 'de', 'it', 'pt'];

let ksCache = null;
const keyStream = () => {
  if (!ksCache) { ksCache = Buffer.alloc(0x40000); new KeyStream(nameHash('0076531d')).apply(ksCache); }
  return ksCache;
};
const xorAt = (bytes, q, len) => {
  const ks = keyStream(), k = q % PAGE, out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) out[i] = bytes[q + i] ^ ks[k + i];
  return out;
};

function parseBlock(bytes, q) {
  const head = xorAt(bytes, q, 0x20);
  const total = 0x0c + head.readUInt32LE(0x0c);
  const base = 0x0c + head.readUInt32LE(0x14);
  const n = (base - 0x20) / 4;
  if (!Number.isInteger(n) || n < 1 || n > 400 || total <= base || q + total > bytes.length || total > 0x30000) return null;
  const plain = xorAt(bytes, q, Math.min(total + 0x80, bytes.length - q));
  const lines = [];
  for (let k = 0; k < n; k++) {
    const o = base + plain.readUInt32LE(0x20 + 4 * k);
    let z = o;
    while (z < total && plain[z] !== 0) z++;
    lines.push(plain.toString('utf8', o, z));
  }
  const voice = plain.toString('latin1', total).match(/v_([a-z]+(?:_[a-z]+)*\d+_\d+)_\d/);
  return { at: q, total, base, n, lines, room: total - base, voice: voice ? voice[1] : null };
}

const langOf = (t) => (/[぀-ヿ]/.test(t) ? 'ja'
  // (Turkish counts as the Portuguese region too: an installed file holds Turkish there)
  : /você|não|ção|ões|está|Você|também|isso|[ğşıİĞŞ]/.test(t) ? 'pt'
    : / the | you |I'm| is | and /.test(t) ? 'en'
      : / vous | est | les | je | pas | une /.test(t) ? 'fr'
        : / ich | und | nicht | der | Sie | ist /.test(t) ? 'de'
          : / che | non | il | sono | è | una /.test(t) ? 'it' : '?');

// Splits the blocks (file order) into 2 parts x 6 language regions: the cheapest split where each block's
// guessed language matches its region.
function regions(blocks) {
  const order = [...ORDER, ...ORDER];
  const S = order.length, N = blocks.length;
  const lang = blocks.map((b) => langOf(b.lines.join(' ')));
  const cost = (i, s) => (lang[i] === order[s] ? 0 : lang[i] === '?' ? 0.4 : 1);
  let dp = new Array(S).fill(Infinity);
  dp[0] = cost(0, 0);
  const from = [new Array(S).fill(0)];
  for (let i = 1; i < N; i++) {
    const nd = new Array(S).fill(Infinity), fr = new Array(S).fill(0);
    for (let s = 0; s < S; s++) {
      const stay = dp[s], adv = s ? dp[s - 1] : Infinity;
      if (Math.min(stay, adv) === Infinity) continue;
      nd[s] = Math.min(stay, adv) + cost(i, s);
      fr[s] = stay <= adv ? s : s - 1;
    }
    dp = nd;
    from.push(fr);
  }
  const seg = new Array(N);
  let s = S - 1;
  for (let i = N - 1; i >= 0; i--) { seg[i] = s; s = from[i][s]; }
  return seg;
}

// Portuguese blocks with their English partner: [{ id, pt: block, en: block }]
export function tapeBlocks(bytes) {
  const ks = keyStream();
  const blocks = [];
  for (let q = 0; q + 0x20 <= bytes.length; q += 4) {
    if (((bytes.readUInt32LE(q) ^ ks.readUInt32LE(q % PAGE)) >>> 0) !== MAGIC) continue;
    const b = parseBlock(bytes, q);
    if (b) blocks.push(b);
  }
  if (!blocks.length) throw new Error('Kaset dosyası okunamadı.');
  const seg = regions(blocks);
  const out = [];
  for (const part of [0, 1]) {
    const en = blocks.filter((_, i) => seg[i] === part * 6 + 1);
    const pt = blocks.filter((_, i) => seg[i] === part * 6 + 5);
    pt.forEach((b, k) => {
      const e = en[k];
      if (!e || e.n !== b.n) return;
      out.push({ id: `${part}:${k}`, pt: b, en: e });
    });
  }
  return out;
}

const rowId = (tape, li) => `tape:${tape}:${li}`;
const bytesOf = (lines) => lines.reduce((s, t) => s + Buffer.byteLength(t, 'utf8') + 1, 0);

// Rows for the page: [{ id, group, msg, en, pt, translatable }] (no length limit: records grow)
export function readTapeRows(bytes) {
  const rows = [];
  for (const t of tapeBlocks(bytes)) {
    t.pt.lines.forEach((text, li) => {
      const en = t.en.lines[li] || '';
      rows.push({
        id: rowId(t.id, li),
        group: t.id,
        msg: t.pt.voice || t.en.voice || t.id,
        en,
        pt: text,
        translatable: /[A-Za-zÀ-ÿ]/.test(text) && !/dummy\. not used/i.test(en),
      });
    });
  }
  return rows;
}

// Start of every record, in file order.
export function recordStarts(bytes) {
  const ks = keyStream();
  const out = [];
  for (let q = 0; q + 0x20 <= bytes.length; q += 4) {
    if (((bytes.readUInt32LE(q) ^ ks.readUInt32LE(q % PAGE)) >>> 0) !== MAGIC) continue;
    if (((bytes.readUInt32LE(q + 4) ^ ks.readUInt32LE((q % PAGE) + 4)) >>> 0) !== 0xffffffff) continue;
    out.push(q);
  }
  return out;
}

const align = (n, a) => Math.ceil(n / a) * a;

// A record's text block with new lines (header and timing block kept).
function rebuildRecord(plain, lines) {
  const size = plain.readUInt32LE(0x0c), total = 0x0c + size;
  const base = 0x0c + plain.readUInt32LE(0x14);
  const timingEnd = total + 8 + plain.readUInt32LE(total + 4);
  const textEnd = base + bytesOf(lines);
  const newTotal = align(textEnd, 4) + 4;
  const out = Buffer.alloc(align(newTotal + (timingEnd - total), 16));
  plain.copy(out, 0, 0, base);
  out.writeUInt32LE(newTotal - 0x0c, 0x0c);
  out.writeUInt32LE(newTotal - 0x0c - 4, 0x18);
  let pos = 0;
  lines.forEach((text, li) => {
    out.writeUInt32LE(pos, 0x20 + 4 * li);
    pos += out.write(text, base + pos, 'utf8') + 1;
  });
  plain.copy(out, newTotal, total, timingEnd);
  return out;
}

// Writes the translations (Map(row id -> text)) into a new copy of the file: changed records are rebuilt,
// later records move and are encrypted for their new place. Returns { data, rows, tooLong: [] }.
export function patchTapes(original, translations) {
  const ks = keyStream();
  const changed = new Map(); // record start -> new lines
  let rows = 0;
  for (const t of tapeBlocks(original)) {
    const b = t.pt;
    let n = 0;
    const lines = b.lines.map((orig, li) => {
      const tr = translations.get(rowId(t.id, li));
      if (tr === undefined) return orig;
      n++;
      let text = tr.replace(/\r\n/g, '\n');
      if (orig.endsWith('\n') && !text.endsWith('\n')) text += '\n'; // every line of a tape ends with a line break
      return text;
    });
    if (n) { changed.set(b.at, lines); rows += n; }
  }
  if (!rows) return { data: Buffer.from(original), rows: 0, tooLong: [] };
  const starts = recordStarts(original);
  const parts = [];
  let at = 0;
  starts.forEach((q, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : original.length;
    const k = q % PAGE;
    const plain = Buffer.alloc(end - q);
    for (let j = 0; j < plain.length; j++) plain[j] = original[q + j] ^ ks[k + j];
    const rec = changed.has(q) ? rebuildRecord(plain, changed.get(q)) : plain;
    const nk = at % PAGE;
    for (let j = 0; j < rec.length; j++) rec[j] ^= ks[nk + j];
    parts.push(rec);
    at += rec.length;
  });
  return { data: Buffer.concat(parts), rows, tooLong: [] };
}
