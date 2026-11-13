// Turkish letters for PEACE WALKER's fonts.
//
// 1) FONT/*.xpr - Xbox 360 XPR2 files with an ATG font (USER resource: header, u16 translator table
//    code point -> glyph, glyph records) and one 8-bit linear texture. Used by every mixed-case text.
//    ğ Ğ ş Ş ı İ are composed from the font's own letters (g/G + a breve made from the bottom of "o",
//    s/S + the cedilla of ç/Ç, i without its dot, I + the dot of i), drawn into the unused texture area
//    and appended as new glyphs (the USER resource has spare bytes, so the texture does not move).
// 2) Text/*.txp - the blocky menu fonts (atlases 0x799084 / 0xD9602B, 512x512 DXT5). Their pixel art
//    is 4x scaled and aligned, so every source pixel is exactly one DXT block. The menu text reaches
//    the accented letters only through 0x1F escapes (see src/utils/mgspw/pwText.js); the cells those
//    escapes show (È Ê Ï Ì Í Î) are redrawn as Ğ Ş Ç Ü İ Ö.
import { nameHash, crypt } from './crypto.js';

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
export function patchXprFont(encrypted, fileName) {
  const d = crypt(encrypted, nameHash(fileName));
  const font = { ...parseXpr(d), d };
  if (XPR_TURKISH.every((ch) => readTranslator(font, ch.codePointAt(0)) !== 0)) return { data: encrypted, changed: false };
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
  return { data: crypt(d, nameHash(fileName)), changed: true };
}

// ---------------------------------------------------------------- menu font atlases (txp) ----
export const MENU_ATLASES = [0x799084, 0xd9602b];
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
  const copyRows = (row, col, k0, k1) => { const src = mask(row, col); const z = empty(); for (let k = k0; k <= k1; k++) z[k] = [...src[k]]; return z; };
  const cells = [
    [7, dots(body('G'), [[5, 0], [5, 4], [6, 1], [6, 2], [6, 3]])], // È -> Ğ
    [9, dots(body('S'), [[13, 2]])],                                // Ê -> Ş
    [12, dots(body('I'), [[6, 2]])],                                // Í -> İ
    [14, copyRows(4, 6, 2, 13)],                                    // Ï -> Ç
    [11, copyRows(5, 6, 6, 12)],                                    // Ì -> Ü
    [13, copyRows(5, 2, 6, 12)],                                    // Î -> Ö
  ];
  for (const [col, m] of cells) {
    for (let k = 2; k < 14; k++) for (let i = 0; i < 7; i++) {
      const p = px(4, col, k, i);
      (m[k][i] ? white : clear).copy(d, blockAt(p.x, p.y));
    }
  }
}

// Returns the patched (encrypted) texture pack and how many menu atlases it changed.
export function patchMenuTxp(encrypted, fileName) {
  const d = crypt(encrypted, nameHash(fileName));
  let changed = 0;
  for (const img of parseTxp(d)) {
    if (!MENU_ATLASES.includes(img.id)) continue;
    patchAtlas(d, img.dds);
    changed++;
  }
  return { data: changed ? crypt(d, nameHash(fileName)) : encrypted, changed };
}
