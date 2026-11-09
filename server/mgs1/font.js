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

// English font.res -> font.res with the Turkish letters in their ASCII slots.
export function addTurkishGlyphs(buf) {
  const f = parseFont(buf);
  if (f.glyphs.length !== 96) throw new Error(`Beklenmeyen font: ${f.glyphs.length} karakter (İngilizce font 96 karakter olmalı).`);
  const tr = turkishGlyphs(f);
  for (const [ch, slot] of Object.entries(TR_SLOTS)) f.glyphs[slot - 32] = tr[ch];
  return buildFont(f);
}
