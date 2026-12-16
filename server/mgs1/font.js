// MGS1 font.res (resident file 0xCA68 'r' in the "init" stage of STAGE.DIR).
//   [u32 BE table end][u32 BE zenkaku offset][u32 BE entry]* , glyph data at tableEnd + entry offset
//   entry: 31:28 y offset, 27:24 width, 23:0 offset. Glyph: 12 rows x width px, 2 bpp, MSB-first stream.
// The English disc's font only has ASCII, so Turkish letters are drawn from the English glyphs and put
// into ASCII slots that English text never uses (see TR_SLOTS in src/utils/mgs1/mgs1Text.js).
import { TR_SLOTS } from '../../src/utils/mgs1/mgs1Text.js';

export function parseFont(b) {
  const tableEnd = b.readUInt32BE(0), zenOff = b.readUInt32BE(4);
  const glyphs = [];
  for (let i = 0; i < (tableEnd - 8) / 4; i++) {
    const e = b.readUInt32BE(8 + i * 4), w = (e >>> 24) & 0xf, px = [];
    let p = tableEnd + (e & 0xffffff), cur = b[p++], cnt = 4;
    for (let k = 0; k < 12 * w; k++) { px.push((cur & 0xff) >> 6); if (--cnt === 0) { cur = b[p++]; cnt = 4; } else cur <<= 2; }
    glyphs.push({ w, y: e >>> 28, px });
  }
  return { tableEnd, zenOff, glyphs, zen: b.subarray(zenOff) };
}

function encodePx(px) {
  const out = [];
  let cur = 0, cnt = 0;
  for (const v of px) { cur = (cur << 2) | v; if (++cnt === 4) { out.push(cur & 0xff); cur = 0; cnt = 0; } }
  if (cnt) out.push((cur << (2 * (4 - cnt))) & 0xff);
  return Buffer.from(out);
}

export function buildFont(f) {
  const tableEnd = 8 + f.glyphs.length * 4, data = [], seen = new Map(), entries = [];
  let len = 0;
  for (const g of f.glyphs) {
    const enc = encodePx(g.px), key = g.w + ':' + enc.toString('hex');
    let off = seen.get(key);
    if (off === undefined) { off = len; seen.set(key, off); data.push(enc); len += enc.length; }
    entries.push(((g.y & 0xf) << 28 | (g.w & 0xf) << 24 | off) >>> 0);
  }
  const glyphData = Buffer.concat(data), zenOff = tableEnd + glyphData.length;
  const out = Buffer.alloc(zenOff + f.zen.length);
  out.writeUInt32BE(tableEnd, 0); out.writeUInt32BE(zenOff, 4);
  entries.forEach((e, i) => out.writeUInt32BE(e, 8 + i * 4));
  glyphData.copy(out, tableEnd); f.zen.copy(out, zenOff);
  return out;
}

const grid = (g) => Array.from({ length: 12 }, (_, y) => g.px.slice(y * g.w, (y + 1) * g.w));
const shiftUp = (rows, n) => rows.slice(n).concat(Array.from({ length: n }, () => new Array(rows[0].length).fill(0)));
const mark = (rows, pts) => { for (const [y, x, v] of pts) rows[y][x] = v === undefined ? 3 : v; return rows; };

function turkishGlyphs(font) {
  const G = (c) => font.glyphs[c.charCodeAt(0) - 32];
  const mk = (base, fn, yoff) => { const b = G(base); return { w: b.w, y: yoff === undefined ? b.y : yoff, px: fn(grid(b)).flat() }; };
  const ced3 = (cx) => [[9, cx], [10, cx, 1], [10, cx + 1], [11, cx - 1], [11, cx]]; // in a descender cell
  const ced2 = (cx) => [[10, cx], [11, cx - 1], [11, cx]];
  return {
    'ç': mk('c', (r) => mark(shiftUp(r, 2), ced3(3)), 2),
    'ş': mk('s', (r) => mark(shiftUp(r, 2), ced3(3)), 2),
    'ı': mk('i', (r) => mark(r, [[2, 1, 0], [3, 1, 0]])),
    'ö': mk('o', (r) => mark(r, [[3, 2], [3, 4]])),
    'ü': mk('u', (r) => mark(r, [[3, 1], [3, 4]])),
    'ğ': mk('g', (r) => mark(r, [[0, 2, 2], [0, 5, 2], [1, 3], [1, 4]])),
    'Ç': mk('C', (r) => mark(shiftUp(r, 1), ced2(4)), 1),
    'Ş': mk('S', (r) => mark(shiftUp(r, 1), ced2(4)), 1),
    'Ö': mk('O', (r) => mark(r, [[0, 3], [0, 6]])),
    'Ü': mk('U', (r) => mark(r, [[0, 2], [0, 6]])),
    'İ': mk('I', (r) => mark(r, [[0, 1]])),
    'Ğ': mk('G', (r) => mark(r, [[0, 3], [0, 6], [1, 4, 2], [1, 5, 2]])),
  };
}

// Glyphs the game never draws in English text: '#' (command prefix, #N = line break), '|' (line break),
// '{' '}' (furigana), '~' (Japanese overline) and '@' (Japanese command). Their bitmap bytes are reused.
const UNDRAWN = ['#', '|', '{', '}', '~', '@'];

// English font.res -> font.res with the Turkish letters in their ASCII slots, without changing its size or
// moving anything (tested in game, 2026-11-10):
//  - M2 overwrites two full-width glyphs of font.res at fixed offsets while the game runs (font_menu /
//    font_view), so the full-width part must stay where it is (moving it froze the game at times);
//  - glyph bitmaps placed after the full-width part also left the game on a black screen;
// so the new bitmaps are packed into the bytes of the replaced glyphs and of the never-drawn glyphs.
export function addTurkishGlyphs(buf) {
  const f = parseFont(buf);
  if (f.glyphs.length !== 96) throw new Error(`Beklenmeyen font: ${f.glyphs.length} karakter (İngilizce font 96 karakter olmalı).`);
  const tr = turkishGlyphs(f);
  const out = Buffer.from(buf);
  const entryAt = (code) => 8 + (code - 32) * 4;
  const glyphBytes = (w) => Math.ceil((w * 12 * 2) / 8);
  const span = (code) => { const e = buf.readUInt32BE(entryAt(code)); return [e & 0xffffff, (e & 0xffffff) + glyphBytes((e >>> 24) & 0xf)]; };
  // free byte ranges (relative to the table end): replaced glyphs + never-drawn glyphs, merged when adjacent
  const codes = [...Object.values(TR_SLOTS), ...UNDRAWN.map((c) => c.charCodeAt(0))];
  const ranges = codes.map(span).sort((a, b) => a[0] - b[0]);
  const bins = [];
  for (const r of ranges) { const last = bins[bins.length - 1]; if (last && last[1] >= r[0]) last[1] = Math.max(last[1], r[1]); else bins.push([...r]); }
  // no other glyph may share these bytes
  for (let c = 32; c < 128; c++) {
    if (codes.includes(c)) continue;
    const [s, e] = span(c);
    if (bins.some(([a, b]) => s < b && a < e)) throw new Error('Font beklenen yapıda değil (paylaşılan glif verisi).');
  }
  const items = Object.entries(TR_SLOTS).map(([ch, slot]) => ({ ch, slot, g: tr[ch], bytes: encodePx(tr[ch].px) }))
    .sort((a, b) => b.bytes.length - a.bytes.length);
  // exact packing (small problem: 12 glyphs into a few ranges)
  const room = bins.map(([s, e]) => e - s), cursor = bins.map(([s]) => s), place = [];
  const pack = (i) => {
    if (i === items.length) return true;
    const tried = new Set();
    for (let b = 0; b < room.length; b++) {
      const need = items[i].bytes.length;
      if (room[b] < need || tried.has(room[b])) continue;
      tried.add(room[b]);
      room[b] -= need; place[i] = b;
      if (pack(i + 1)) return true;
      room[b] += need;
    }
    return false;
  };
  if (!pack(0)) throw new Error('Türkçe harfler fonttaki boş yere sığmadı.');
  for (const [s, e] of bins) out.fill(0, f.tableEnd + s, f.tableEnd + e);
  items.forEach((it, i) => {
    const off = cursor[place[i]];
    cursor[place[i]] += it.bytes.length;
    it.bytes.copy(out, f.tableEnd + off);
    out.writeUInt32BE(((it.g.y & 0xf) << 28 | (it.g.w & 0xf) << 24 | off) >>> 0, entryAt(it.slot));
  });
  return out;
}
