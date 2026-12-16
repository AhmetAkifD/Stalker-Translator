// Adds ğ Ğ ş Ş ı İ to a TextMeshPro SDF font asset whose atlas is a single Alpha8 texture.
// The letters are built from the font's own glyphs, read back from their signed distance fields:
//   ı = i without its dot, İ = I + the dot of i, ş Ş = s S + the cedilla of ç Ç,
//   ğ Ğ = g G + a breve drawn as a half ring as thick as the font's strokes.
// Shapes are handled 8x supersampled; the new SDF is calibrated on the existing 'g'.
// Tested in game with the launcher's MG_SansSerif fonts (Md, Bd, Roman).
const U = 8;

// ---- small image helpers (Float32Array / Uint8Array with w, h) ----
const img = (w, h, T = Float32Array) => ({ w, h, d: new T(w * h) });

function zoomBilinear(src, f) { // like scipy.ndimage.zoom(order=1): corners aligned
  const w = src.w * f, h = src.h * f, out = img(w, h);
  const sx = (src.w - 1) / (w - 1), sy = (src.h - 1) / (h - 1);
  for (let y = 0; y < h; y++) {
    const fy = y * sy, y0 = Math.floor(fy), y1 = Math.min(y0 + 1, src.h - 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = x * sx, x0 = Math.floor(fx), x1 = Math.min(x0 + 1, src.w - 1), tx = fx - x0;
      const a = src.d[y0 * src.w + x0], b = src.d[y0 * src.w + x1], c = src.d[y1 * src.w + x0], d = src.d[y1 * src.w + x1];
      out.d[y * w + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return out;
}

const threshold = (im, t = 0.5) => { const m = img(im.w, im.h, Uint8Array); for (let i = 0; i < im.d.length; i++) m.d[i] = im.d[i] > t ? 1 : 0; return m; };

function components(m) { // 4-connected; returns [{mask, meanRow}]
  const lab = new Int32Array(m.d.length); const comps = [];
  for (let s = 0; s < m.d.length; s++) {
    if (!m.d[s] || lab[s]) continue;
    const id = comps.length + 1, mask = img(m.w, m.h, Uint8Array), stack = [s]; lab[s] = id;
    let sumRow = 0, n = 0;
    while (stack.length) {
      const p = stack.pop(); mask.d[p] = 1; sumRow += Math.floor(p / m.w); n++;
      const x = p % m.w, y = (p - x) / m.w;
      for (const q of [x > 0 && p - 1, x < m.w - 1 && p + 1, y > 0 && p - m.w, y < m.h - 1 && p + m.w]) {
        if (q !== false && m.d[q] && !lab[q]) { lab[q] = id; stack.push(q); }
      }
    }
    comps.push({ mask, meanRow: sumRow / n });
  }
  return comps;
}

function bbox(m) {
  let r0 = m.h, r1 = -1, c0 = m.w, c1 = -1;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.d[y * m.w + x]) { if (y < r0) r0 = y; if (y > r1) r1 = y; if (x < c0) c0 = x; if (x > c1) c1 = x; }
  return { r0, r1: r1 + 1, c0, c1: c1 + 1 };
}

// exact Euclidean distance transform (Felzenszwalb): distance of each pixel to the nearest 0 pixel
function edt(m) {
  const INF = 1e20, { w, h } = m, f = new Float64Array(Math.max(w, h)), out = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = m.d[i] ? INF : 0;
  const dt1 = (get, set, n) => {
    const v = new Int32Array(n), z = new Float64Array(n + 1), d = new Float64Array(n);
    for (let i = 0; i < n; i++) f[i] = get(i);
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
    for (let i = 0; i < n; i++) set(i, d[i]);
  };
  for (let x = 0; x < w; x++) dt1((i) => out[i * w + x], (i, val) => { out[i * w + x] = val; }, h);
  for (let y = 0; y < h; y++) dt1((i) => out[y * w + i], (i, val) => { out[y * w + i] = val; }, w);
  for (let i = 0; i < w * h; i++) out[i] = Math.sqrt(out[i]);
  return out;
}

function signedDist(m) { // in atlas pixels; > 0 inside
  const inv = img(m.w, m.h, Uint8Array); for (let i = 0; i < m.d.length; i++) inv.d[i] = m.d[i] ? 0 : 1;
  const a = edt(m), b = edt(inv), out = img(m.w, m.h);
  for (let i = 0; i < m.d.length; i++) out.d[i] = (a[i] - b[i]) / U;
  return out;
}

const sample = (im, y, x) => { // bilinear, clamped
  const x0 = Math.max(0, Math.min(im.w - 1, Math.floor(x))), y0 = Math.max(0, Math.min(im.h - 1, Math.floor(y)));
  const x1 = Math.min(x0 + 1, im.w - 1), y1 = Math.min(y0 + 1, im.h - 1), tx = Math.max(0, Math.min(1, x - x0)), ty = Math.max(0, Math.min(1, y - y0));
  const g = (yy, xx) => im.d[yy * im.w + xx];
  return (g(y0, x0) * (1 - tx) + g(y0, x1) * tx) * (1 - ty) + (g(y1, x0) * (1 - tx) + g(y1, x1) * tx) * ty;
};

// ---- font ----
// atlas: { w, h, d: Uint8Array } rows from the bottom (as stored by Unity)
export function addTurkishGlyphs(font, atlas) {
  const p = font.m_AtlasPadding;
  const byIndex = new Map(font.m_GlyphTable.map((g) => [g.m_Index, g]));
  const cmap = new Map(font.m_CharacterTable.map((c) => [c.m_Unicode, c.m_GlyphIndex]));
  const NEW = 'ğĞşŞıİ';
  if ([...NEW].some((c) => cmap.has(c.codePointAt(0)))) return false; // already there
  const glyph = (ch) => byIndex.get(cmap.get(ch.codePointAt(0)));
  const mean = font.m_FaceInfo.m_MeanLine, cap = font.m_FaceInfo.m_CapLine;

  const tileOf = (ch) => { // top-down float tile incl. padding
    const r = glyph(ch).m_GlyphRect, w = r.m_Width + 2 * p, h = r.m_Height + 2 * p, t = img(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ay = r.m_Y - p + (h - 1 - y), ax = r.m_X - p + x;
      t.d[y * w + x] = atlas.d[ay * atlas.w + ax] / 255;
    }
    return t;
  };
  const hires = (ch) => { // mask in glyph space: pixel (r, c) centre = (x0 + (c + .5) / U, ytop - (r + .5) / U)
    const m = glyph(ch).m_Metrics, tile = tileOf(ch);
    return { mask: threshold(zoomBilinear(tile, U)), x0: m.m_HorizontalBearingX - p, ytop: m.m_HorizontalBearingY + p, tile };
  };

  // calibration on 'g': value = a + b * signed distance
  const gi = hires('g'), gd = signedDist(gi.mask);
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let y = 0; y < gi.tile.h; y++) for (let x = 0; x < gi.tile.w; x++) {
    const v = gi.tile.d[y * gi.tile.w + x]; if (v <= 0.05 || v >= 0.95) continue;
    const d = gd.d[(y * U + U / 2) * gd.w + (x * U + U / 2)];
    n++; sx += d; sy += v; sxx += d * d; sxy += d * v;
  }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n;

  // canvas in glyph space
  const canvas = (xl, xr, yb, yt) => ({ xl, yt, m: img(Math.round((xr - xl) * U), Math.round((yt - yb) * U), Uint8Array) });
  const put = (cv, mask, x0, ytop, dx = 0, dy = 0) => {
    const c = Math.round((x0 + dx - cv.xl) * U), r = Math.round((cv.yt - (ytop + dy)) * U);
    for (let y = 0; y < mask.h; y++) for (let x = 0; x < mask.w; x++) {
      if (!mask.d[y * mask.w + x]) continue;
      const yy = r + y, xx = c + x;
      if (yy >= 0 && yy < cv.m.h && xx >= 0 && xx < cv.m.w) cv.m.d[yy * cv.m.w + xx] = 1;
    }
  };
  const crop = (mask, bb) => { const o = img(bb.c1 - bb.c0, bb.r1 - bb.r0, Uint8Array); for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) o.d[y * o.w + x] = mask.d[(y + bb.r0) * mask.w + x + bb.c0]; return o; };
  const centerX = (h) => { const bb = bbox(h.mask); return h.x0 + (bb.c0 + bb.c1) / 2 / U; };
  const below = (h, yLimit) => { const o = img(h.mask.w, h.mask.h, Uint8Array); for (let y = 0; y < o.h; y++) { if (h.ytop - (y + 0.5) / U >= yLimit) continue; for (let x = 0; x < o.w; x++) o.d[y * o.w + x] = h.mask.d[y * o.w + x]; } return o; };

  const I = hires('i');
  const parts = components(I.mask).sort((x, y) => x.meanRow - y.meanRow); // [dot, stem]
  const dot = parts[0].mask, stem = parts[parts.length - 1].mask;
  const dbb = bbox(dot), dotCut = crop(dot, dbb), dotW = dotCut.w / U, dotH = dotCut.h / U;
  const gap = I.ytop - dbb.r1 / U - mean; // space between the dot and the x-height
  const stemW = bbox(stem); const stroke = (stemW.c1 - stemW.c0) / U;

  const built = [];
  { const cv = canvas(I.x0, I.x0 + I.mask.w / U, I.ytop - I.mask.h / U, I.ytop); put(cv, stem, I.x0, I.ytop); built.push(['ı', 'i', cv]); }
  {
    const C = hires('I');
    const cv = canvas(C.x0, C.x0 + C.mask.w / U, C.ytop - C.mask.h / U, C.ytop + 10); put(cv, C.mask, C.x0, C.ytop);
    put(cv, dotCut, centerX(C) - dotW / 2, cap + gap + dotH); built.push(['İ', 'I', cv]);
  }
  for (const [ch, cedSrc, base] of [['ş', 'ç', 's'], ['Ş', 'Ç', 'S']]) {
    const c = hires(cedSrc), s = hires(base), dx = centerX(s) - centerX(c);
    const cv = canvas(Math.min(s.x0, c.x0 + dx), Math.max(s.x0 + s.mask.w / U, c.x0 + dx + c.mask.w / U), c.ytop - c.mask.h / U, s.ytop);
    put(cv, s.mask, s.x0, s.ytop); put(cv, below(c, 0.6), c.x0, c.ytop, dx); built.push([ch, base, cv]);
  }
  for (const [ch, base, line, ratio] of [['ğ', 'g', mean, 0.62], ['Ğ', 'G', cap, 0.5]]) {
    const g = hires(base), bb = bbox(g.mask);
    const bw = (bb.c1 - bb.c0) / U * ratio, br = breve(bw, stroke * 0.8);
    const top = line + gap + br.h / U;
    const cv = canvas(g.x0, g.x0 + g.mask.w / U, g.ytop - g.mask.h / U, Math.max(g.ytop, top + p + 1));
    put(cv, g.mask, g.x0, g.ytop); put(cv, br, centerX(g) - bw / 2, top); built.push([ch, base, cv]);
  }

  // render, place, add to the tables
  const used = img(atlas.w, atlas.h, Uint8Array);
  for (const g of font.m_GlyphTable) {
    const r = g.m_GlyphRect;
    for (let y = Math.max(0, r.m_Y - p); y < Math.min(atlas.h, r.m_Y + r.m_Height + p); y++) used.d.fill(1, y * atlas.w + Math.max(0, r.m_X - p), y * atlas.w + Math.min(atlas.w, r.m_X + r.m_Width + p));
  }
  for (let i = 0; i < atlas.d.length; i++) if (atlas.d[i]) used.d[i] = 1;
  let nextIndex = Math.max(...byIndex.keys()) + 1;
  const tmplGlyph = font.m_GlyphTable[0], tmplChar = font.m_CharacterTable[0];
  for (const [ch, base, cv] of built) {
    const bb = bbox(cv.m);
    const left = cv.xl + bb.c0 / U, right = cv.xl + bb.c1 / U, top = cv.yt - bb.r0 / U, bottom = cv.yt - bb.r1 / U;
    const w = Math.ceil(right - left), h = Math.ceil(top - bottom), tw = w + 2 * p, th = h + 2 * p;
    const pad = 2 * p * U, padded = img(cv.m.w + 2 * pad, cv.m.h + 2 * pad, Uint8Array);
    for (let y = 0; y < cv.m.h; y++) padded.d.set(cv.m.d.subarray(y * cv.m.w, (y + 1) * cv.m.w), (y + pad) * padded.w + pad);
    const sd = signedDist(padded);
    const tile = new Uint8Array(tw * th);
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const px = (left - p - cv.xl + 2 * p + x + 0.5) * U, py = (cv.yt + 2 * p - (top + p) + y + 0.5) * U;
      const v = Math.max(0, Math.min(1, a + b * sample(sd, py, px)));
      tile[y * tw + x] = Math.round(v * 255);
    }
    const [ax, ay] = findSpace(used, tw + 2, th + 2);
    const gx = ax + 1 + p, gy = ay + 1 + p; // glyph rect origin (rows from the bottom)
    for (let y = 0; y < th; y++) atlas.d.set(tile.subarray(y * tw, (y + 1) * tw), (gy - p + (th - 1 - y)) * atlas.w + gx - p);
    for (let y = ay; y < ay + th + 2; y++) used.d.fill(1, y * atlas.w + ax, y * atlas.w + ax + tw + 2);
    const bm = glyph(base).m_Metrics;
    font.m_GlyphTable.push({ ...structuredClone(tmplGlyph), m_Index: nextIndex,
      m_Metrics: { ...tmplGlyph.m_Metrics, m_Width: right - left, m_Height: top - bottom, m_HorizontalBearingX: left, m_HorizontalBearingY: top, m_HorizontalAdvance: bm.m_HorizontalAdvance },
      m_GlyphRect: { ...tmplGlyph.m_GlyphRect, m_X: gx, m_Y: gy, m_Width: w, m_Height: h }, m_Scale: 1, m_AtlasIndex: 0 });
    font.m_CharacterTable.push({ ...structuredClone(tmplChar), m_Unicode: ch.codePointAt(0), m_GlyphIndex: nextIndex, m_Scale: 1 });
    if (Array.isArray(font.m_UsedGlyphRects)) font.m_UsedGlyphRects.push({ m_X: gx - p, m_Y: gy - p, m_Width: w + 2 * p, m_Height: h + 2 * p });
    nextIndex++;
  }
  return true;
}

// lower half of an elliptic ring, width = bw glyph units, stroke t
function breve(bw, t) {
  const W = Math.max(2, Math.round(bw * U)), rx = W / 2, ry = rx * 0.8, H = Math.round(ry) + 1, m = img(W, H, Uint8Array), T = t * U;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x + 0.5 - rx) / rx, dy = (y + 0.5) / ry; // centre at the top edge
    const r = Math.sqrt(dx * dx + dy * dy);
    const inner = 1 - T / Math.min(rx, ry);
    if (r <= 1 && r >= inner) m.d[y * W + x] = 1;
  }
  return m;
}

function findSpace(used, w, h) { // lowest, then leftmost free w x h window
  const W = used.w, H = used.h, ii = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += used.d[y * W + x]; ii[(y + 1) * (W + 1) + x + 1] = ii[y * (W + 1) + x + 1] + row; } }
  for (let y = 0; y + h <= H; y++) for (let x = 0; x + w <= W; x++) {
    const s = ii[(y + h) * (W + 1) + x + w] - ii[y * (W + 1) + x + w] - ii[(y + h) * (W + 1) + x] + ii[y * (W + 1) + x];
    if (s === 0) return [x, y];
  }
  throw new Error('Font atlasında boş yer yok.');
}
