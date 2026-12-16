// Turkish letters for Gothic's bitmap fonts.
//
// A font is FONT_xxx.FNT + the texture FONT_xxx-C.TEX (ZTEX, DXT3, one mip level):
//   FNT = "1\n" + "<texture name>\n" + [u32 height][u32 256][u8 width[256]][f32 uvTopLeft[256][2]][f32 uvBottomRight[256][2]]
// The game draws text byte by byte, so the patch writes Windows-1254 bytes and adds glyphs at those codes:
//   Ç C7, Ğ D0, İ DD, Ş DE, ç E7, ğ F0, ı FD, ş FE  (Ö Ü ö ü are the same bytes as in 1252 and already there)
// The glyphs are built from the font's own letters and drawn into the empty rows under the existing ones:
//   ı = i without its dot, İ = I + the dot of i, ç ş Ç Ş = c s C S + the comma as cedilla,
//   ğ Ğ = g G + a breve drawn where the dots of ü Ü are.
// Only the 4x4 blocks of the new glyphs are encoded again; the rest of the texture keeps its bytes.

export const TURKISH_CODES = { 'Ç': 0xc7, 'Ğ': 0xd0, 'İ': 0xdd, 'Ş': 0xde, 'ç': 0xe7, 'ğ': 0xf0, 'ı': 0xfd, 'ş': 0xfe };

export function parseFnt(buf) {
  const b = Buffer.from(buf);
  const l1 = b.indexOf(10), l2 = b.indexOf(10, l1 + 1);
  if (l1 < 0 || l2 < 0) throw new Error('FNT tanınmadı.');
  const texName = b.toString('latin1', l1 + 1, l2);
  let o = l2 + 1;
  const height = b.readUInt32LE(o), count = b.readUInt32LE(o + 4);
  if (count !== 256) throw new Error('FNT tanınmadı (256 karakter değil).');
  o += 8;
  const widths = [...b.subarray(o, o + 256)];
  o += 256;
  const tl = [], br = [];
  for (let i = 0; i < 256; i++) tl.push([b.readFloatLE(o + i * 8), b.readFloatLE(o + i * 8 + 4)]);
  o += 2048;
  for (let i = 0; i < 256; i++) br.push([b.readFloatLE(o + i * 8), b.readFloatLE(o + i * 8 + 4)]);
  return { header: b.subarray(0, l2 + 1), texName, height, widths, tl, br };
}

export function buildFnt(f) {
  const out = Buffer.alloc(f.header.length + 8 + 256 + 4096);
  f.header.copy(out, 0);
  let o = f.header.length;
  out.writeUInt32LE(f.height, o); out.writeUInt32LE(256, o + 4); o += 8;
  for (let i = 0; i < 256; i++) out[o + i] = f.widths[i];
  o += 256;
  for (let i = 0; i < 256; i++) { out.writeFloatLE(f.tl[i][0], o + i * 8); out.writeFloatLE(f.tl[i][1], o + i * 8 + 4); }
  o += 2048;
  for (let i = 0; i < 256; i++) { out.writeFloatLE(f.br[i][0], o + i * 8); out.writeFloatLE(f.br[i][1], o + i * 8 + 4); }
  return out;
}

// ---- ZTEX / DXT3 ----
const ZTEX_HEADER = 36;
export function parseTex(buf) {
  const b = Buffer.from(buf);
  if (b.toString('latin1', 0, 4) !== 'ZTEX') throw new Error('TEX tanınmadı.');
  const format = b.readUInt32LE(8), w = b.readUInt32LE(12), h = b.readUInt32LE(16), mips = b.readUInt32LE(20);
  if (format !== 12) throw new Error(`Desteklenmeyen font dokusu biçimi (${format}).`);
  if (b.length < ZTEX_HEADER + w * h) throw new Error('TEX dosyası kısa.');
  return { buf: b, w, h, mips };
}

const c565 = (c) => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];
const to565 = ([r, g, b]) => ((Math.round(r * 31 / 255) << 11) | (Math.round(g * 63 / 255) << 5) | Math.round(b * 31 / 255));

// The largest mip level is the last one stored (ZenGin stores the smallest first).
function level0Offset(t) {
  let size = 0;
  for (let m = 1; m < t.mips; m++) size += Math.max(1, (t.w >> m) / 4) * Math.max(1, (t.h >> m) / 4) * 16;
  return ZTEX_HEADER + size;
}

function decodeDxt3(t) {
  const { w, h } = t, b = t.buf, out = new Uint8Array(w * h * 4);
  let o = level0Offset(t);
  for (let by = 0; by < h / 4; by++) for (let bx = 0; bx < w / 4; bx++, o += 16) {
    const c0 = b.readUInt16LE(o + 8), c1 = b.readUInt16LE(o + 10), bits = b.readUInt32LE(o + 12);
    const p0 = c565(c0), p1 = c565(c1);
    const pal = [p0, p1, p0.map((v, i) => (2 * v + p1[i]) / 3), p0.map((v, i) => (v + 2 * p1[i]) / 3)];
    for (let k = 0; k < 16; k++) {
      const q = ((by * 4 + (k >> 2)) * w + bx * 4 + (k & 3)) * 4, col = pal[(bits >>> (2 * k)) & 3];
      out[q] = col[0]; out[q + 1] = col[1]; out[q + 2] = col[2];
      out[q + 3] = ((b[o + (k >> 1)] >> ((k & 1) * 4)) & 15) * 17;
    }
  }
  return out;
}

function encodeBlock(rgba, w, bx, by, out, o) {
  const px = [];
  for (let k = 0; k < 16; k++) { const q = ((by * 4 + (k >> 2)) * w + bx * 4 + (k & 3)) * 4; px.push([rgba[q], rgba[q + 1], rgba[q + 2], rgba[q + 3]]); }
  for (let k = 0; k < 8; k++) out[o + k] = Math.round(px[2 * k][3] / 17) | (Math.round(px[2 * k + 1][3] / 17) << 4);
  const vis = px.filter((p) => p[3] > 0);
  const lum = (p) => p[0] * 0.3 + p[1] * 0.59 + p[2] * 0.11;
  let hi = vis[0] || [0, 0, 0], lo = hi;
  for (const p of vis) { if (lum(p) > lum(hi)) hi = p; if (lum(p) < lum(lo)) lo = p; }
  let c0 = to565(hi), c1 = to565(lo);
  if (c0 < c1) [c0, c1] = [c1, c0];
  if (c0 === c1) { out.writeUInt16LE(c0, o + 8); out.writeUInt16LE(c1, o + 10); out.writeUInt32LE(0, o + 12); return; }
  const p0 = c565(c0), p1 = c565(c1);
  const pal = [p0, p1, p0.map((v, i) => (2 * v + p1[i]) / 3), p0.map((v, i) => (v + 2 * p1[i]) / 3)];
  let bits = 0;
  px.forEach((p, k) => {
    let best = 0, bd = Infinity;
    pal.forEach((c, i) => { const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2; if (d < bd) { bd = d; best = i; } });
    bits |= best << (2 * k);
  });
  out.writeUInt16LE(c0, o + 8); out.writeUInt16LE(c1, o + 10); out.writeUInt32LE(bits >>> 0, o + 12);
}

// ---- glyph images: { w, h, d: Uint8Array rgba } ----
const glyphImg = (w, h) => ({ w, h, d: new Uint8Array(w * h * 4) });
const A = (g, x, y) => (x < 0 || y < 0 || x >= g.w || y >= g.h ? 0 : g.d[(y * g.w + x) * 4 + 3]);

function bbox(g, y0 = 0, y1 = g.h) {
  let c0 = g.w, c1 = -1, r0 = g.h, r1 = -1;
  for (let y = y0; y < y1; y++) for (let x = 0; x < g.w; x++) if (A(g, x, y) > 0) { c0 = Math.min(c0, x); c1 = Math.max(c1, x); r0 = Math.min(r0, y); r1 = Math.max(r1, y); }
  return c1 < 0 ? null : { c0, c1, r0, r1 };
}
function copyImg(g) { return { w: g.w, h: g.h, d: new Uint8Array(g.d) }; }
// Pastes `src` rows/cols (region) onto dst with offset, keeping the stronger alpha.
function paste(dst, src, region, dx, dy) {
  for (let y = region.r0; y <= region.r1; y++) for (let x = region.c0; x <= region.c1; x++) {
    const tx = x + dx, ty = y + dy;
    if (tx < 0 || ty < 0 || tx >= dst.w || ty >= dst.h) continue;
    const s = (y * src.w + x) * 4, d = (ty * dst.w + tx) * 4;
    if (src.d[s + 3] > dst.d[d + 3]) for (let i = 0; i < 4; i++) dst.d[d + i] = src.d[s + i];
  }
}
function inkColor(g) {
  let best = 0, col = [255, 255, 255];
  for (let i = 0; i < g.w * g.h; i++) if (g.d[i * 4 + 3] > best) { best = g.d[i * 4 + 3]; col = [g.d[i * 4], g.d[i * 4 + 1], g.d[i * 4 + 2]]; }
  return { col, alpha: best || 255 };
}
// Breve (half ring) inside the box, supersampled.
function drawBreve(dst, box, thick, ink) {
  const U = 8, { c0, c1, r0, r1 } = box;
  const W = c1 - c0 + 1, H = r1 - r0 + 1;
  const cx = c0 + W / 2, rx = Math.max(0.5, W / 2 - thick / 2), ry = Math.max(0.5, H - thick / 2), top = r0 + thick / 2 - 0.5;
  for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) {
    let hit = 0;
    for (let sy = 0; sy < U; sy++) for (let sx = 0; sx < U; sx++) {
      const px = x + (sx + 0.5) / U, py = y + (sy + 0.5) / U;
      if (py < top) { // the arms reach the top of the box
        const ex = Math.abs(px - cx);
        if (ex >= rx - thick / 2 && ex <= rx + thick / 2) hit++;
        continue;
      }
      const nx = (px - cx) / rx, ny = (py - top) / ry;
      const d = Math.abs(Math.sqrt(nx * nx + ny * ny) - 1) * Math.min(rx, ry);
      if (d <= thick / 2) hit++;
    }
    const a = Math.round((hit / (U * U)) * ink.alpha);
    if (x < 0 || y < 0 || x >= dst.w || y >= dst.h) continue;
    const q = (y * dst.w + x) * 4;
    if (a > dst.d[q + 3]) { dst.d[q] = ink.col[0]; dst.d[q + 1] = ink.col[1]; dst.d[q + 2] = ink.col[2]; dst.d[q + 3] = a; }
  }
}

// Returns { fnt: Buffer, tex: Buffer } with the Turkish letters added, or null when the font already has them
// or lacks a letter they are built from.
export function addTurkishGlyphs(fntBuf, texBuf) {
  const f = parseFnt(fntBuf), t = parseTex(texBuf);
  const { w: W, h: H } = t;
  const need = ['c', 's', 'C', 'S', 'g', 'G', 'i', 'I', ',', 'ü', 'Ü'].map((ch) => ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : null);
  if (need.some((c) => c == null || !f.widths[c])) return null;
  const rgba = decodeDxt3(t);

  // cell geometry from 'A': pixels x0..x0+w-1, rows y0..y1
  const px = (c) => ({ x: Math.round(f.tl[c][0] * W), y: Math.round(f.tl[c][1] * H), w: f.widths[c], y1: Math.round(f.br[c][1] * H) });
  const cellH = px(65).y1 - px(65).y + 1;
  const get = (ch) => {
    const c = ch.charCodeAt(0), p = px(c), g = glyphImg(p.w, cellH);
    for (let y = 0; y < cellH; y++) for (let x = 0; x < p.w; x++) {
      const s = ((p.y + y) * W + p.x + x) * 4, d = (y * p.w + x) * 4;
      if (p.y + y < H && p.x + x < W) for (let i = 0; i < 4; i++) g.d[d + i] = rgba[s + i];
    }
    return g;
  };

  // what is above the x-height (top of 'u') / cap height (top of 'U') is a dot or an accent; in the small fonts
  // the dot of i touches the stem, so the split is by these rows rather than by an empty row
  const xTop = bbox(get('u'))?.r0, capTop = bbox(get('U'))?.r0;
  const iG = get('i');
  const comma = get(','), commaBox = bbox(comma);
  const dotBox = bbox(iG, 0, xTop);
  const uLBox = bbox(get('ü'), 0, xTop), uUBox = bbox(get('Ü'), 0, capTop);
  if (xTop == null || capTop == null || !commaBox || !dotBox || !uLBox || !uUBox) return null;
  const thick = Math.max(1, Math.min(dotBox.c1 - dotBox.c0 + 1, dotBox.r1 - dotBox.r0 + 1) * 0.55);

  const withCedilla = (ch) => {
    const g = copyImg(get(ch)), b = bbox(g);
    const dx = Math.round((b.c0 + b.c1) / 2 - (commaBox.c0 + commaBox.c1) / 2);
    // Large fonts: the comma's head overlaps the bottom of the letter. Small fonts (10 pt): the comma hangs
    // right under the letter at full strength, otherwise its 2-3 pixels are lost in game.
    const small = cellH <= 24;
    const dy = small ? b.r1 + 1 - commaBox.r0 : b.r1 - commaBox.r0 - Math.max(1, Math.round((commaBox.r1 - commaBox.r0 + 1) * 0.25));
    const src = small ? copyImg(comma) : comma;
    if (small) {
      const ink = inkColor(g);
      for (let i = 0; i < src.w * src.h; i++) {
        const al = src.d[i * 4 + 3];
        if (al > 0) { src.d[i * 4] = ink.col[0]; src.d[i * 4 + 1] = ink.col[1]; src.d[i * 4 + 2] = ink.col[2]; src.d[i * 4 + 3] = al >= 60 ? ink.alpha : Math.min(ink.alpha, al * 3); }
      }
    }
    paste(g, src, commaBox, dx, dy);
    return g;
  };
  const withBreve = (ch, ref) => {
    const g = copyImg(get(ch)), b = bbox(g), ink = inkColor(g);
    const width = Math.max(3, ref.c1 - ref.c0 + 1);
    const cx = (b.c0 + b.c1 + 1) / 2;
    const c0 = Math.round(cx - width / 2);
    const rows = Math.max(2, ref.r1 - ref.r0 + 1);
    const r1 = Math.min(ref.r1, b.r0 - 1), r0 = Math.max(0, r1 - Math.max(rows, Math.ceil(thick * 1.8)) + 1);
    drawBreve(g, { c0, c1: c0 + width - 1, r0, r1 }, thick, ink);
    return g;
  };
  const dotless = () => {
    const g = copyImg(iG);
    for (let y = 0; y < xTop; y++) for (let x = 0; x < g.w; x++) g.d[(y * g.w + x) * 4 + 3] = 0;
    return g;
  };
  const dottedI = () => {
    const g = copyImg(get('I')), b = bbox(g);
    const dx = Math.round((b.c0 + b.c1) / 2 - (dotBox.c0 + dotBox.c1) / 2);
    const dy = Math.min(uUBox.r1, b.r0 - 1) - dotBox.r1; // where the dots of Ü are, above the letter
    paste(g, iG, dotBox, dx, dy);
    return g;
  };

  const glyphs = [
    ['ç', withCedilla('c')], ['ş', withCedilla('s')], ['Ç', withCedilla('C')], ['Ş', withCedilla('S')],
    ['ğ', withBreve('g', uLBox)], ['Ğ', withBreve('G', uUBox)], ['ı', dotless()], ['İ', dottedI()],
  ];

  // free rows under the existing glyphs, on the font's row grid
  let maxY = 0;
  for (let c = 0; c < 256; c++) if (f.widths[c]) maxY = Math.max(maxY, px(c).y1);
  const stride = px(0x40).y - px(0x20).y || cellH + 2;
  let y = px(0x20).y;
  while (y <= maxY + 1) y += stride;
  let x = 4;
  const placed = [];
  for (const [ch, g] of glyphs) {
    if (x + g.w + 4 > W) { x = 4; y += stride; }
    if (y + cellH > H) return null; // no room
    placed.push({ ch, g, x, y });
    x += g.w + 4;
  }
  for (const p of placed) {
    for (let yy = 0; yy < cellH; yy++) for (let xx = 0; xx < p.g.w; xx++) {
      const s = (yy * p.g.w + xx) * 4, d = ((p.y + yy) * W + p.x + xx) * 4;
      for (let i = 0; i < 4; i++) rgba[d + i] = p.g.d[s + i];
    }
    const code = TURKISH_CODES[p.ch];
    f.widths[code] = p.g.w;
    f.tl[code] = [p.x / W, p.y / H];
    f.br[code] = [(p.x + p.g.w - 1) / W, (p.y + cellH - 1) / H];
  }
  // encode the blocks of the new rows again
  const out = Buffer.from(t.buf);
  const base = level0Offset(t), bw = W / 4;
  const by0 = Math.floor(Math.min(...placed.map((p) => p.y)) / 4), by1 = Math.ceil(Math.max(...placed.map((p) => p.y + cellH)) / 4);
  for (let by = by0; by < Math.min(by1, H / 4); by++) for (let bx = 0; bx < bw; bx++) encodeBlock(rgba, W, bx, by, out, base + (by * bw + bx) * 16);
  return { fnt: buildFnt(f), tex: out };
}

// For previews / tests: texture -> rgba
export function textureRgba(texBuf) { const t = parseTex(texBuf); return { w: t.w, h: t.h, d: decodeDxt3(t) }; }
