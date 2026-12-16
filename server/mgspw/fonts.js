// Turkish letters for PEACE WALKER's fonts.
//
// 1) FONT/*.xpr - Xbox 360 XPR2 files with an ATG font (USER resource: header, u16 translator table
//    code point -> glyph, glyph records) and one 8-bit linear texture. Used by every mixed-case text.
//    ğ Ğ ş Ş ı İ are composed from the font's own letters (g/G + a breve made from the bottom of "o",
//    s/S + the cedilla of ç/Ç, i without its dot, I + the dot of i), drawn into the unused texture area
//    and appended as new glyphs (the USER resource has spare bytes, so the texture does not move).
// 2) Text/*.txp - the blocky pixel fonts (DXT5 atlases laid out as ASCII grids; the lowercase slots
//    hold accented capitals). They read plain ASCII only, so the game text writes Ğ Ş İ Ç Ö Ü as
//    _ \ } { ^ | (src/utils/mgspw/pwText.js). The Turkish letters are composed from each atlas's own
//    accented letters on a scratch copy and drawn into those six cells; the other cells stay as they are.
//    The fonts keep the advance widths of their original glyphs (the exe is SteamStub-protected, so
//    its width table at 0xEA2560 cannot be changed); the stand-ins are chosen by width (} is as narrow as I).
import { nameHash, crypt } from './crypto.js';
import { GAME_LETTERS } from '../../src/utils/mgspw/pwText.js';

// ---------------------------------------------------------------- XPR / ATG font ----
function parseXpr(d) {
  if (d.toString('latin1', 0, 4) !== 'XPR2') throw new Error('Font dosyası tanınmadı (XPR2 değil).');
  const headerSize = d.readUInt32BE(4);
  const count = d.readUInt32BE(12);
  const res = {};
  for (let i = 0; i < count; i++) {
    const o = 16 + 24 * i;
    res[d.toString('latin1', o, o + 4)] = { entry: o, offset: 0x0c + d.readUInt32BE(o + 4), size: d.readUInt32BE(o + 8) };
  }
  if (!res.USER || !res.TX2D) throw new Error('Font dosyasında USER/TX2D bulunamadı.');
  const size = d.readUInt32BE(res.TX2D.offset + 4 * 9);
  const tex = { offset: 0x0c + headerSize, width: (size & 0x1fff) + 1, height: ((size >>> 13) & 0x1fff) + 1 };
  const uo = res.USER.offset;
  const maxGlyph = d.readUInt16BE(uo + 20);
  const table = uo + 22;
  const glyphCountAt = table + 2 * (maxGlyph + 1);
  const glyphCount = d.readUInt32BE(glyphCountAt);
  const glyphs = [];
  for (let i = 0; i < glyphCount; i++) {
    const o = glyphCountAt + 4 + 16 * i;
    glyphs.push({ tu1: d.readUInt16BE(o), tv1: d.readUInt16BE(o + 2), tu2: d.readUInt16BE(o + 4), tv2: d.readUInt16BE(o + 6), offset: d.readInt16BE(o + 8), width: d.readInt16BE(o + 10), advance: d.readInt16BE(o + 12), mask: d.readUInt16BE(o + 14) });
  }
  return { res, tex, maxGlyph, table, glyphCountAt, glyphCount, glyphs, headerEnd: 0x0c + headerSize };
}

// Small grayscale image helpers (Float32 values 0..255).
class Img {
  constructor(w, h, data) { this.w = w; this.h = h; this.d = data || new Float32Array(w * h); }
  get(x, y) { return this.d[y * this.w + x]; }
  set(x, y, v) { this.d[y * this.w + x] = v; }
  clone() { return new Img(this.w, this.h, new Float32Array(this.d)); }
  crop(x0, y0, x1, y1) {
    const out = new Img(x1 - x0, y1 - y0);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.set(x - x0, y - y0, this.get(x, y));
    return out;
  }
}
const INK = 40;
function inkRows(c) {
  const rows = [];
  for (let y = 0; y < c.h; y++) { let m = 0; for (let x = 0; x < c.w; x++) m = Math.max(m, c.get(x, y)); if (m > INK) rows.push(y); }
  return rows.length ? [rows[0], rows[rows.length - 1]] : null;
}
function inkCols(c, r0, r1) {
  const cols = [];
  for (let x = 0; x < c.w; x++) { let m = 0; for (let y = r0; y < Math.min(r1, c.h); y++) m = Math.max(m, c.get(x, y)); if (m > INK) cols.push(x); }
  return cols.length ? [cols[0], cols[cols.length - 1]] : null;
}
function paste(dst, src, top, left) {
  for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
    const dy = top + y, dx = left + x;
    if (dy < 0 || dx < 0 || dy >= dst.h || dx >= dst.w) continue;
    dst.set(dx, dy, Math.max(dst.get(dx, dy), src.get(x, y)));
  }
}
// Area-averaging resize (good enough for shrinking a small mark).
function resize(src, w, h) {
  const out = new Img(w, h);
  const sx = src.w / w, sy = src.h / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, area = 0;
    for (let yy = Math.floor(y * sy); yy < Math.min(src.h, Math.ceil((y + 1) * sy)); yy++) {
      const wy = Math.min(yy + 1, (y + 1) * sy) - Math.max(yy, y * sy);
      for (let xx = Math.floor(x * sx); xx < Math.min(src.w, Math.ceil((x + 1) * sx)); xx++) {
        const wx = Math.min(xx + 1, (x + 1) * sx) - Math.max(xx, x * sx);
        sum += src.get(xx, yy) * wx * wy; area += wx * wy;
      }
    }
    out.set(x, y, area ? sum / area : 0);
  }
  return out;
}
const roundHalfEven = (v) => { const f = Math.floor(v); const r = v - f; return r > 0.5 ? f + 1 : r < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };

const BASELINE = 54;

function composeGlyphs(font, tex) {
  const cell = (ch) => {
    const gi = font.glyphs[readTranslator(font, ch.codePointAt(0))];
    return { img: tex.crop(gi.tu1, gi.tv1, gi.tu2, gi.tv2), glyph: gi };
  };
  const out = {};
  const withCedilla = (withCed, baseCh) => {
    const c = cell(withCed).img;
    const ced = c.crop(0, BASELINE + 1, c.w, c.h);
    const [cc0, cc1] = inkCols(c, BASELINE + 1, c.h);
    const [bc0, bc1] = inkCols(c, 0, BASELINE + 1);
    const rel = (cc0 + cc1) / 2 - (bc0 + bc1) / 2;
    const base = cell(baseCh);
    const img = base.img.clone();
    const [b0, b1] = inkCols(base.img, 0, BASELINE + 1);
    const center = (b0 + b1) / 2 + rel;
    paste(img, ced.crop(cc0, 0, cc1 + 1, ced.h), BASELINE + 1, roundHalfEven(center - (cc1 - cc0) / 2));
    return { img, glyph: base.glyph };
  };
  out['ş'] = withCedilla('ç', 's');
  out['Ş'] = withCedilla('Ç', 'S');

  // dotless i: drop everything above the stem
  const i = cell('i');
  const r0 = inkRows(i.img)[0];
  const rowInk = (y) => { for (let x = 0; x < i.img.w; x++) if (i.img.get(x, y) > INK) return true; return false; };
  let stemTop = null;
  for (let y = r0; y < i.img.h; y++) {
    if (!rowInk(y)) { for (let y2 = y; y2 < i.img.h; y2++) if (rowInk(y2)) { stemTop = y2; break; } break; }
  }
  const dot = i.img.crop(0, r0, i.img.w, stemTop);
  const dotless = i.img.clone();
  for (let y = 0; y < stemTop; y++) for (let x = 0; x < dotless.w; x++) dotless.set(x, y, 0);
  out['ı'] = { img: dotless, glyph: i.glyph };

  // İ: the dot of i where accents of capitals sit (top of Ì)
  const I = cell('I');
  const accentTop = inkRows(cell('Ì').img)[0];
  const capI = I.img.clone();
  const [c0, c1] = inkCols(I.img, 0, BASELINE + 1);
  const [dc0, dc1] = inkCols(dot, 0, dot.h);
  paste(capI, dot.crop(dc0, 0, dc1 + 1, dot.h), accentTop + 2, roundHalfEven((c0 + c1) / 2 - (dc1 - dc0) / 2));
  out['İ'] = { img: capI, glyph: I.glyph };

  // breve: the bottom curve of "o", shrunk
  const o = cell('o').img;
  const ob = inkRows(o)[1];
  const [oc0, oc1] = inkCols(o, 0, BASELINE + 1);
  const cup = o.crop(oc0, ob - 11, oc1 + 1, ob + 1);
  const breve = resize(cup, Math.max(4, Math.floor(cup.w * 0.62)), Math.max(4, Math.floor(cup.h * 0.75)));
  const withBreve = (ch, template) => {
    const base = cell(ch);
    const top = inkRows(cell(template).img)[0];
    const img = base.img.clone();
    const [b0, b1] = inkCols(base.img, 0, BASELINE + 1);
    paste(img, breve, top, roundHalfEven((b0 + b1) / 2 - breve.w / 2));
    return { img, glyph: base.glyph };
  };
  out['ğ'] = withBreve('g', 'â');
  out['Ğ'] = withBreve('G', 'Ã');
  return out;
}

const readTranslator = (font, cp) => font.d.readUInt16BE(font.table + 2 * cp);
export const XPR_TURKISH = ['Ğ', 'ğ', 'İ', 'ı', 'Ş', 'ş'];

// Returns the patched (still encrypted) font file, or the input when it already has the letters.
// The game text writes the six Turkish capitals as ASCII stand-ins (GAME_LETTERS), so those code points
// show the Turkish glyphs in the normal fonts too.
export const XPR_REDIRECT = Object.fromEntries(Object.entries(GAME_LETTERS).map(([tr, ascii]) => [ascii, tr]));

export function patchXprFont(encrypted, fileName) {
  const d = crypt(encrypted, nameHash(fileName));
  let font = { ...parseXpr(d), d };
  let changed = false;
  if (!XPR_TURKISH.every((ch) => readTranslator(font, ch.codePointAt(0)) !== 0)) {
    addTurkishGlyphs(font);
    font = { ...parseXpr(d), d };
    changed = true;
  }
  for (const [from, to] of Object.entries(XPR_REDIRECT)) {
    const target = readTranslator(font, to.codePointAt(0));
    if (readTranslator(font, from.codePointAt(0)) !== target) { d.writeUInt16BE(target, font.table + 2 * from.codePointAt(0)); changed = true; }
  }
  return { data: changed ? crypt(d, nameHash(fileName)) : encrypted, changed };
}

function addTurkishGlyphs(font) {
  const { d } = font;
  const { tex } = font;
  const img = new Img(tex.width, tex.height);
  for (let p = 0; p < tex.width * tex.height; p++) img.d[p] = d[tex.offset + p];
  const glyphs = composeGlyphs(font, img);

  const y = Math.max(...font.glyphs.map((g) => g.tv2)) + 3;
  let x = 2;
  const added = [];
  for (const ch of XPR_TURKISH) {
    const { img: c, glyph } = glyphs[ch];
    if (y + c.h > tex.height || x + c.w > tex.width) throw new Error('Font dokusunda Türkçe harfler için yer yok.');
    for (let yy = 0; yy < c.h; yy++) for (let xx = 0; xx < c.w; xx++) {
      d[tex.offset + (y + yy) * tex.width + x + xx] = Math.max(0, Math.min(255, Math.round(c.get(xx, yy))));
    }
    added.push({ tu1: x, tv1: y, tu2: x + c.w, tv2: y + c.h, offset: glyph.offset, width: c.w, advance: glyph.advance, mask: glyph.mask });
    x += c.w + 3;
  }
  const end = font.glyphCountAt + 4 + 16 * font.glyphCount;
  if (end + 16 * added.length > font.headerEnd) throw new Error('Font dosyasında yeni harfler için yer yok.');
  for (let p = end; p < end + 16 * added.length; p++) if (d[p] !== 0) throw new Error('Font dosyası beklenmedik biçimde (boş alan dolu).');
  added.forEach((g, k) => {
    const o = end + 16 * k;
    d.writeUInt16BE(g.tu1, o); d.writeUInt16BE(g.tv1, o + 2); d.writeUInt16BE(g.tu2, o + 4); d.writeUInt16BE(g.tv2, o + 6);
    d.writeInt16BE(g.offset, o + 8); d.writeInt16BE(g.width, o + 10); d.writeInt16BE(g.advance, o + 12); d.writeUInt16BE(g.mask, o + 14);
  });
  d.writeUInt32BE(font.glyphCount + added.length, font.glyphCountAt);
  XPR_TURKISH.forEach((ch, k) => d.writeUInt16BE(font.glyphCount + k, font.table + 2 * ch.codePointAt(0)));
  const userSize = font.res.USER.entry + 8;
  d.writeUInt32BE(d.readUInt32BE(userSize) + 16 * added.length, userSize);
}

// ---------------------------------------------------------------- pixel font atlases (txp) ----
// The title menu atlases (0x799084 / 0xD9602B) are 4x scaled pixel art aligned to DXT blocks; patchAtlas
// draws Ğ Ş İ into their È Ê Í cells block by block (on the scratch copy).
const ATLAS = { x0: 484, pitch: 28, rowH: 48, width: 512 };

function parseTxp(d) {
  const imageCount = d.readUInt32LE(12);
  const imageTable = Number(d.readBigUInt64LE(0x20));
  const images = [];
  for (let i = 0; i < imageCount; i++) {
    const o = imageTable + 0x30 * i;
    images.push({ id: d.readUInt32LE(o + 4), dds: Number(d.readBigUInt64LE(o + 16)) });
  }
  return images;
}

// DXT5 block helpers: sample texel 10 (pixel 2,2) like the 4x scaled pixel art does.
function blockTexel(b, o) {
  const a0 = b[o], a1 = b[o + 1];
  let bits = 0n;
  for (let i = 0; i < 6; i++) bits |= BigInt(b[o + 2 + i]) << BigInt(8 * i);
  const ai = Number((bits >> 30n) & 7n);
  let alpha;
  if (ai === 0) alpha = a0; else if (ai === 1) alpha = a1;
  else if (a0 > a1) alpha = ((8 - ai) * a0 + (ai - 1) * a1) / 7;
  else alpha = ai === 6 ? 0 : ai === 7 ? 255 : ((6 - ai) * a0 + (ai - 1) * a1) / 5;
  const c0 = b.readUInt16LE(o + 8), c1 = b.readUInt16LE(o + 10);
  const ci = (b.readUInt32LE(o + 12) >>> 20) & 3;
  const r0 = ((c0 >> 11) & 31) * 255 / 31, r1 = ((c1 >> 11) & 31) * 255 / 31;
  const red = [r0, r1, (2 * r0 + r1) / 3, (r0 + 2 * r1) / 3][ci];
  return alpha > 128 && red > 128;
}

function patchAtlas(d, dds) {
  const height = d.readUInt32LE(dds + 12), width = d.readUInt32LE(dds + 16);
  if (width !== ATLAS.width || height !== 512 || d.toString('latin1', dds + 84, dds + 88) !== 'DXT5') throw new Error('Menü font dokusu beklenen biçimde değil.');
  const blockAt = (x, y) => dds + 128 + (((y >> 2) * (width >> 2)) + (x >> 2)) * 16;
  const px = (row, col, k, i) => ({ x: (ATLAS.x0 + ATLAS.pitch * col + 4 * i) % width, y: ATLAS.rowH * row - 8 + 4 * k });
  const mask = (row, col) => {
    const m = [];
    for (let k = 0; k < 14; k++) { m.push([]); for (let i = 0; i < 7; i++) { const p = px(row, col, k, i); m[k].push(blockTexel(d, blockAt(p.x, p.y))); } }
    return m;
  };
  // block bytes for "white" and "empty", taken from the È cell
  let white = null, clear = null;
  for (let k = 2; k < 14 && !(white && clear); k++) for (let i = 0; i < 7; i++) {
    const p = px(4, 7, k, i); const o = blockAt(p.x, p.y);
    if (blockTexel(d, o)) white ??= Buffer.from(d.subarray(o, o + 16)); else clear ??= Buffer.from(d.subarray(o, o + 16));
  }
  if (!white || !clear) throw new Error('Menü font dokusu okunamadı.');
  const empty = () => Array.from({ length: 14 }, () => new Array(7).fill(false));
  const asciiCell = (ch) => { const n = ch.charCodeAt(0) - 0x20; return [n >> 4, n & 15]; };
  const body = (ch) => { const src = mask(...asciiCell(ch)); const z = empty(); for (let k = 8; k <= 12; k++) z[k] = [...src[k]]; return z; };
  const dots = (z, pts) => { for (const [k, i] of pts) z[k][i] = true; return z; };
  const cells = [
    [7, dots(body('G'), [[5, 0], [5, 4], [6, 1], [6, 2], [6, 3]])], // È -> Ğ
    [9, dots(body('S'), [[13, 2]])],                                // Ê -> Ş
    [12, dots(body('I'), [[6, 2]])],                                // Í -> İ
  ];
  for (const [col, m] of cells) {
    for (let k = 2; k < 14; k++) for (let i = 0; i < 7; i++) {
      const p = px(4, col, k, i);
      (m[k][i] ? white : clear).copy(d, blockAt(p.x, p.y));
    }
  }
}

// ---------------------------------------------------------------- other blocky fonts ----
// Ğ Ş İ drawn into the È Ê Í cells of the headings atlas (on the scratch copy). Each operation works
// on HD pixels with wrap-around on x:  clear [x, y, w, h]   copy [sx, sy, w, h, dx, dy, flipY?]
const PIXEL_ATLASES = {
  // headings (MOTHER BASE, PESSOAL, OPÇÕES ...): 16 columns, x = 64c - 25, rows 76 px apart
  0xb4a39a: [
    ['clear', 416, 300, 60, 84], ['copy', 412, 172, 64, 44, 412, 328], ['copy', 160, 310, 64, 16, 416, 310, true], // È -> Ğ
    ['clear', 540, 300, 64, 84], ['copy', 156, 248, 64, 44, 540, 328], ['copy', 348, 372, 64, 12, 540, 372],       // Ê -> Ş
    ['clear', 732, 300, 64, 26], ['copy', 872, 312, 8, 12, 748, 312],                                               // Í -> İ
  ],
};

// Cell geometry of every pixel font atlas: cell(index, cedilla?) -> rect in HD pixels (x wraps).
// index = code - 0x20.
const grid16 = (x0, pitch, w) => ({ pitch, cell: (i) => ({ x: x0 + pitch * (i & 15), y: 6 + 48 * (i >> 4), w, h: 48 }), lowerShift: 0 });
const ATLAS_GRIDS = {
  0x799084: { ...grid16(484, 28, 27), kind: 'menu' },    // title menu, options
  0xd9602b: { ...grid16(484, 28, 27), kind: 'menu' },
  0x294cc5: { ...grid16(482, 32, 31), kind: 'compose' }, // bold
  0x4052cb: { ...grid16(484, 32, 31), kind: 'compose' }, // thin
  0xb4a39a: { pitch: 64, cell: (i) => ({ x: -25 + 64 * (i & 15), y: 6 + 76 * (i >> 4), w: 63, h: 76 }), lowerShift: 0, kind: 'ops' },
  0xe4aa06: { kind: 'parts' }, // mission preparation lists, see patchPartsAtlas
};
// cells holding the letters to copy (on the scratch copy): È Ê Í carry Ğ Ş İ, f r v are Ç Ö Ü
const CONTENT = { 'Ğ': 'g', 'Ş': 'i', 'İ': 'l', 'Ç': 'f', 'Ö': 'r', 'Ü': 'v' };

class Rgba {
  constructor(w, h) { this.w = w; this.h = h; this.px = new Uint8Array(w * h * 4); this.dirty = new Set(); }
  at(x, y) { return ((y * this.w) + (((x % this.w) + this.w) % this.w)) * 4; }
  grab(r) {
    const g = [];
    for (let y = 0; y < r.h; y++) {
      const row = [];
      for (let x = 0; x < r.w; x++) {
        const inside = r.y + y >= 0 && r.y + y < this.h;
        row.push(inside ? Array.from(this.px.subarray(this.at(r.x + x, r.y + y), this.at(r.x + x, r.y + y) + 4)) : [0, 0, 0, 0]);
      }
      g.push(row);
    }
    return g;
  }
  blit(r, g) {
    for (let y = 0; y < r.h; y++) {
      if (r.y + y < 0 || r.y + y >= this.h) continue;
      for (let x = 0; x < r.w; x++) {
        this.px.set(g[y][x], this.at(r.x + x, r.y + y));
        this.dirty.add(`${(((r.x + x) % this.w + this.w) % this.w) >> 2},${(r.y + y) >> 2}`);
      }
    }
  }
}
const inkBox = (g) => {
  let top = 1e9, bot = -1, l = 1e9, r = -1;
  g.forEach((row, y) => row.forEach((p, x) => { if (p[3] > 60) { top = Math.min(top, y); bot = Math.max(bot, y); l = Math.min(l, x); r = Math.max(r, x); } }));
  return { top, bot, l, r };
};
const blankRect = (w, h) => Array.from({ length: h }, () => Array.from({ length: w }, () => [0, 0, 0, 0]));

function decodeDxt5Block(b, o, out) { // out: Uint8Array(64) RGBA
  const a0 = b[o], a1 = b[o + 1];
  const alphas = [a0, a1];
  if (a0 > a1) for (let i = 1; i < 7; i++) alphas.push(((7 - i) * a0 + i * a1) / 7);
  else { for (let i = 1; i < 5; i++) alphas.push(((5 - i) * a0 + i * a1) / 5); alphas.push(0, 255); }
  let abits = 0n;
  for (let i = 0; i < 6; i++) abits |= BigInt(b[o + 2 + i]) << BigInt(8 * i);
  const c = [b.readUInt16LE(o + 8), b.readUInt16LE(o + 10)].map((v) => [((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31]);
  const cols = [c[0], c[1], c[0].map((v, k) => (2 * v + c[1][k]) / 3), c[0].map((v, k) => (v + 2 * c[1][k]) / 3)];
  const cbits = b.readUInt32LE(o + 12);
  for (let t = 0; t < 16; t++) {
    const col = cols[(cbits >>> (2 * t)) & 3];
    out[4 * t] = col[0]; out[4 * t + 1] = col[1]; out[4 * t + 2] = col[2];
    out[4 * t + 3] = alphas[Number((abits >> BigInt(3 * t)) & 7n)];
  }
}

function encodeDxt5Block(px, b, o) { // px: 16 RGBA texels
  let amin = 255, amax = 0;
  for (let t = 0; t < 16; t++) { amin = Math.min(amin, px[4 * t + 3]); amax = Math.max(amax, px[4 * t + 3]); }
  let abits = 0n;
  b[o] = amax; b[o + 1] = amin; // 8-level mode (a0 > a1)
  if (amax !== amin) {
    const levels = [amax, amin]; for (let i = 1; i < 7; i++) levels.push(((7 - i) * amax + i * amin) / 7);
    for (let t = 0; t < 16; t++) {
      const a = px[4 * t + 3];
      let best = 0; for (let i = 1; i < 8; i++) if (Math.abs(levels[i] - a) < Math.abs(levels[best] - a)) best = i;
      abits |= BigInt(best) << BigInt(3 * t);
    }
  }
  for (let i = 0; i < 6; i++) b[o + 2 + i] = Number((abits >> BigInt(8 * i)) & 0xffn);
  // colour: the fonts are white (or one colour); use the brightest and darkest texels
  const to565 = (r, g, bl) => ((Math.round(r * 31 / 255) << 11) | (Math.round(g * 63 / 255) << 5) | Math.round(bl * 31 / 255));
  let hi = null, lo = null, hiL = -1, loL = 1e9;
  for (let t = 0; t < 16; t++) {
    const r = px[4 * t], g = px[4 * t + 1], bl = px[4 * t + 2], l = r + g + bl;
    if (l > hiL) { hiL = l; hi = [r, g, bl]; }
    if (l < loL) { loL = l; lo = [r, g, bl]; }
  }
  let c0 = to565(...hi), c1 = to565(...lo);
  if (c0 < c1) [c0, c1] = [c1, c0];
  b.writeUInt16LE(c0, o + 8); b.writeUInt16LE(c1, o + 10);
  const dec = (v) => [((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31];
  const C0 = dec(c0), C1 = dec(c1);
  const cols = c0 === c1 ? [C0, C0, C0, C0] : [C0, C1, C0.map((v, k) => (2 * v + C1[k]) / 3), C0.map((v, k) => (v + 2 * C1[k]) / 3)];
  let cbits = 0;
  for (let t = 0; t < 16; t++) {
    let best = 0, bd = 1e9;
    cols.forEach((cc, i) => { const dd = (cc[0] - px[4 * t]) ** 2 + (cc[1] - px[4 * t + 1]) ** 2 + (cc[2] - px[4 * t + 2]) ** 2; if (dd < bd) { bd = dd; best = i; } });
    cbits |= best << (2 * t);
  }
  b.writeUInt32LE(cbits >>> 0, o + 12);
}

function decodeImage(d, dds) {
  const height = d.readUInt32LE(dds + 12), width = d.readUInt32LE(dds + 16);
  if (d.toString('latin1', dds + 84, dds + 88) !== 'DXT5') throw new Error('Font dokusu beklenen biçimde değil.');
  const img = new Rgba(width, height);
  const bw = width >> 2, tmp = new Uint8Array(64);
  for (let by = 0; by < height >> 2; by++) for (let bx = 0; bx < bw; bx++) {
    decodeDxt5Block(d, dds + 128 + (by * bw + bx) * 16, tmp);
    for (let t = 0; t < 16; t++) img.px.set(tmp.subarray(4 * t, 4 * t + 4), (((by * 4 + (t >> 2)) * width) + bx * 4 + (t & 3)) * 4);
  }
  return img;
}

function encodeDirty(img, d, dds) {
  const bw = img.w >> 2, tmp = new Uint8Array(64);
  for (const key of img.dirty) {
    const [bx, by] = key.split(',').map(Number);
    for (let t = 0; t < 16; t++) { const o = img.at(bx * 4 + (t & 3), by * 4 + (t >> 2)); tmp.set(img.px.subarray(o, o + 4), 4 * t); }
    encodeDxt5Block(tmp, d, dds + 128 + (by * bw + bx) * 16);
  }
  img.dirty.clear();
}

function applyOps(img, ops) {
  const src = new Uint8Array(img.px);
  for (const [op, ...a] of ops) {
    if (op === 'clear') {
      const [x, y, w, h] = a;
      img.blit({ x, y, w, h }, blankRect(w, h));
    } else {
      const [sx, sy, w, h, dx, dy, flip] = a;
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const s = img.at(sx + xx, sy + (flip ? h - 1 - yy : yy));
        if (src[s + 3] === 0) continue;
        const t = img.at(dx + xx, dy + yy);
        if (src[s + 3] >= img.px[t + 3]) img.px.set(src.subarray(s, s + 4), t);
      }
    }
  }
}

// Ğ Ş İ for the atlases without hand-made operations, from the atlas's own letters: G squeezed to the
// height of the accented letters + an upside-down circumflex, S + the cedilla of Ç, Í with a dot.
function composeTurkish(img, cellOf) {
  const A = inkBox(img.grab(cellOf('A')));
  const E = img.grab(cellOf('g'));
  const eb = inkBox(E);
  const Ef = inkBox(img.grab(cellOf('E')));
  const wide = (Ef.r - Ef.l + 1) * 0.7;
  let bt = eb.top; // first row of the short body under the accent (E's top bar is wide)
  while (bt <= eb.bot && E[bt].filter((p) => p[3] > 60).length < wide) bt++;
  const base = A.bot;

  const Gc = img.grab(cellOf('G'));
  const g = blankRect(Gc[0].length, Gc.length);
  const fullH = base - A.top + 1, shortH = base - bt + 1;
  for (let y = 0; y < shortH; y++) g[bt + y] = Gc[A.top + Math.min(fullH - 1, Math.floor((y + 0.5) * fullH / shortH))].map((p) => [...p]);
  const Ac = img.grab(cellOf('c')); // Â
  const a0 = inkBox(Ac).top;
  let a1 = a0;
  while (a1 + 1 < bt - 1 && Ac[a1 + 1].some((p) => p[3] > 60)) a1++;
  for (let y = a0; y <= a1; y++) g[a0 + (a1 - y)] = Ac[y].map((p) => [...p]);

  const s = img.grab(cellOf('S'));
  const Cc = img.grab(cellOf('f'));
  for (let y = base + 1; y < Cc.length; y++) s[y] = Cc[y].map((p) => [...p]);

  const i = img.grab(cellOf('l')).map((row, y) => row.map((p) => (y < bt ? [0, 0, 0, 0] : p)));
  const Pc = img.grab(cellOf('.'));
  const pb = inkBox(Pc), ib = inkBox(i);
  const sh = Math.round((ib.l + ib.r) / 2 - (pb.l + pb.r) / 2), dy = (bt - 3) - pb.bot;
  for (let y = pb.top - 2; y <= pb.bot + 2; y++) for (let x = pb.l - 2; x <= pb.r + 2; x++) {
    const p = Pc[y]?.[x];
    if (p && p[3] > 0 && i[y + dy]?.[x + sh]) i[y + dy][x + sh] = [...p];
  }
  img.blit(cellOf('g'), g); img.blit(cellOf('i'), s); img.blit(cellOf('l'), i);
}

// The mission preparation atlas (0xE4AA06, 12 columns 40 px apart, x = 40c - 31) packs its rows tightly:
// accents sit in the gap above a row and Ç's cedilla in the gap below, and from row 6 on the rows are
// 16 px lower. No '`' slot, so its lowercase codes are one index earlier. The letters are put together
// from parts (accent 13 rows above the 40-row body, cedilla 17 rows below) taken where nothing else
// shares the gap.
function patchPartsAtlas(d, dds) {
  const img = decodeImage(d, dds);
  const src = new Rgba(img.w, img.h); src.px.set(img.px);
  const at = (ch) => {
    const code = ch.charCodeAt(0);
    const i = code - 0x20 - (code >= 0x61 && code < 0x80 ? 1 : 0);
    const r = Math.floor(i / 12);
    return { x: -31 + 40 * (i % 12), top: 23 + 56 * r + (r >= 6 ? 16 : 0) };
  };
  const zone = { accent: [-13, 13], body: [0, 40], cedilla: [40, 17] };
  const part = (ch, z) => { const c = at(ch); return src.grab({ x: c.x, y: c.top + zone[z][0], w: 39, h: zone[z][1] }); };
  const dotAbove = (stemCh, dotsCh) => { // the left dot of Ï, centred over the stem
    const acc = part(dotsCh, 'accent'); const stem = inkBox(part(stemCh, 'body'));
    const col = (x) => acc.some((row) => row[x][3] > 60);
    let l = 0; while (l < 39 && !col(l)) l++;
    let r = l; while (r + 1 < 39 && col(r + 1)) r++;
    const sh = Math.round((stem.l + stem.r) / 2 - (l + r) / 2);
    const out = blankRect(39, 13);
    for (let y = 0; y < 13; y++) for (let x = Math.max(0, l - 1); x <= Math.min(38, r + 1); x++) if (out[y][x + sh]) out[y][x + sh] = acc[y][x];
    return out;
  };
  const letters = {
    'Ğ': { accent: part('c', 'accent').reverse(), body: part('G', 'body') }, // breve: Â's circumflex upside down
    'Ş': { body: part('S', 'body'), cedilla: part('f', 'cedilla') },
    'İ': { accent: dotAbove('I', 'n'), body: part('I', 'body') },
    'Ç': { body: part('f', 'body'), cedilla: part('f', 'cedilla') },
    'Ö': { accent: part('r', 'accent'), body: part('r', 'body') },
    'Ü': { accent: part('v', 'accent'), body: part('v', 'body') },
  };
  for (const [ch, ascii] of Object.entries(GAME_LETTERS)) {
    const c = at(ascii); const L = letters[ch];
    const h = L.cedilla ? 70 : 53;
    if (c.top - 13 + h > img.h) continue;
    img.blit({ x: c.x - 1, y: c.top - 13, w: 41, h }, blankRect(41, h));
    for (const z of ['accent', 'body', 'cedilla']) if (L[z]) img.blit({ x: c.x, y: c.top + zone[z][0], w: 39, h: zone[z][1] }, L[z]);
  }
  encodeDirty(img, d, dds);
}

function patchFontAtlas(d, dds, id) {
  const grid = ATLAS_GRIDS[id];
  if (grid.kind === 'parts') { patchPartsAtlas(d, dds); return; }
  const height = d.readUInt32LE(dds + 12), width = d.readUInt32LE(dds + 16);
  const cellOf = (ch, ced) => {
    const code = ch.charCodeAt(0);
    return grid.cell(code - 0x20 - (code >= 0x61 && code < 0x80 ? grid.lowerShift : 0), ced);
  };
  // scratch copy with the Turkish letters in the accented cells
  const scratch = Buffer.from(d.subarray(dds, dds + 128 + width * height));
  if (grid.kind === 'menu') patchAtlas(scratch, 0);
  const src = decodeImage(scratch, 0);
  if (grid.kind === 'ops') applyOps(src, PIXEL_ATLASES[id]);
  if (grid.kind === 'compose') composeTurkish(src, cellOf);

  const dst = decodeImage(d, dds);
  const bodyRect = cellOf('A');
  const ab = inkBox(src.grab(bodyRect));
  const letters = {};
  for (const ch of Object.keys(CONTENT)) letters[ch] = src.grab(cellOf(CONTENT[ch], ch === 'Ç' || ch === 'Ş'));
  for (const [ch, ascii] of Object.entries(GAME_LETTERS)) {
    const ced = ch === 'Ç' || ch === 'Ş';
    const r = cellOf(ascii, ced);
    if (r.y + r.h > height) continue; // smaller copy of the atlas without that row
    const off = cellOf('A', ced).y - bodyRect.y;
    // accent rows only for Ğ İ Ö Ü, cedilla rows only for Ç Ş (marks of neighbouring rows stay out);
    // Ö takes Ü's dots: nothing touches those in the row above
    const g = letters[ch].map((row, y) => row.map((p) => ((ced && y + off < ab.top) || (!ced && y + off > ab.bot + 1) ? [0, 0, 0, 0] : p)));
    if (ch === 'Ö') letters['Ü'].forEach((row, y) => { if (y + off < ab.top) g[y] = row; });
    dst.blit({ x: r.x - 2, y: r.y, w: grid.pitch + 2, h: r.h }, blankRect(grid.pitch + 2, r.h));
    dst.blit(r, g);
  }
  encodeDirty(dst, d, dds);
}

// Returns the patched (encrypted) texture pack and how many font atlases it changed.
export function patchMenuTxp(encrypted, fileName) {
  const d = crypt(encrypted, nameHash(fileName));
  let changed = 0;
  for (const img of parseTxp(d)) {
    if (ATLAS_GRIDS[img.id]) { patchFontAtlas(d, img.dds, img.id); changed++; }
  }
  return { data: changed ? crypt(d, nameHash(fileName)) : encrypted, changed };
}
