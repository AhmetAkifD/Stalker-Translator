// DXT1 (BC1) for the launcher's notice images: white text on black, so the blocks are encoded from a
// grayscale image. Unity stores the block rows bottom-up (the first block row is the bottom of the image).
const to565 = (v) => ((v >> 3) << 11) | ((v >> 2) << 5) | (v >> 3); // gray 0..255 -> RGB565
const from565 = (c) => { const r = (c >> 11) & 31; return (r << 3) | (r >> 2); };

// gray: Uint8Array w*h, rows top-down -> Buffer of DXT1 blocks (Unity order)
export function encodeDxt1Gray(gray, w, h) {
  const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4), out = Buffer.alloc(bw * bh * 8);
  const px = new Uint8Array(16);
  for (let by = 0; by < bh; by++) {
    const unityRow = bh - 1 - by; // bottom-up
    for (let bx = 0; bx < bw; bx++) {
      let lo = 255, hi = 0;
      for (let k = 0; k < 16; k++) {
        // block rows are also stored bottom-up inside the block when the image is flipped
        const y = Math.min(h - 1, by * 4 + (3 - (k >> 2))), x = Math.min(w - 1, bx * 4 + (k & 3));
        const v = gray[y * w + x]; px[k] = v; if (v < lo) lo = v; if (v > hi) hi = v;
      }
      const o = (unityRow * bw + bx) * 8;
      let c0 = to565(hi), c1 = to565(lo);
      if (c0 === c1) { out.writeUInt16LE(c0, o); out.writeUInt16LE(c1, o + 2); out.writeUInt32LE(0, o + 4); continue; }
      if (c0 < c1) [c0, c1] = [c1, c0];
      const g0 = from565(c0), g1 = from565(c1);
      const levels = [g0, g1, (2 * g0 + g1) / 3, (g0 + 2 * g1) / 3];
      let bits = 0;
      for (let k = 0; k < 16; k++) {
        let best = 0, bd = 1e9;
        for (let i = 0; i < 4; i++) { const d = Math.abs(px[k] - levels[i]); if (d < bd) { bd = d; best = i; } }
        bits |= best << (2 * k);
      }
      out.writeUInt16LE(c0, o); out.writeUInt16LE(c1, o + 2); out.writeUInt32LE(bits >>> 0, o + 4);
    }
  }
  return out;
}

// for tests: DXT1 (Unity order) -> gray top-down (red channel)
export function decodeDxt1Gray(buf, w, h) {
  const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4), gray = new Uint8Array(w * h);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const o = ((bh - 1 - by) * bw + bx) * 8;
    const c0 = buf.readUInt16LE(o), c1 = buf.readUInt16LE(o + 2), bits = buf.readUInt32LE(o + 4);
    const g0 = from565(c0), g1 = from565(c1);
    const levels = c0 > c1 ? [g0, g1, (2 * g0 + g1) / 3, (g0 + 2 * g1) / 3] : [g0, g1, (g0 + g1) / 2, 0];
    for (let k = 0; k < 16; k++) {
      const y = by * 4 + (3 - (k >> 2)), x = bx * 4 + (k & 3);
      if (y < h && x < w) gray[y * w + x] = Math.round(levels[(bits >> (2 * k)) & 3]);
    }
  }
  return gray;
}
