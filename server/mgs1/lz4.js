// LZ4 block format (used by M2's .lz4a RAM images, see ramtext.js).
// The emulator does not accept a stream of a different size than the original (a smaller stream padded
// with zeros crashed the game), so compressExact() produces a stream of exactly the requested size.

export function lz4Decompress(src, start, end, outSize) {
  const out = Buffer.alloc(outSize);
  let o = 0, i = start;
  while (i < end) {
    const tok = src[i++];
    let ll = tok >> 4;
    if (ll === 15) { let x; do { x = src[i++]; ll += x; } while (x === 255); }
    if (o + ll > outSize) throw new Error('LZ4: çıktı taşıyor');
    src.copy(out, o, i, i + ll); o += ll; i += ll;
    if (i >= end) break;
    const off = src[i] | (src[i + 1] << 8); i += 2;
    if (!off || off > o) throw new Error('LZ4: geçersiz geri başvuru');
    let ml = tok & 15;
    if (ml === 15) { let x; do { x = src[i++]; ml += x; } while (x === 255); }
    ml += 4;
    if (o + ml > outSize) throw new Error('LZ4: çıktı taşıyor');
    for (let k = 0; k < ml; k++) { out[o] = out[o - off]; o++; }
  }
  if (o !== outSize) throw new Error(`LZ4: boyut ${o} != ${outSize}`);
  return out;
}

const extLen = (n) => (n < 15 ? 0 : Math.floor((n - 15) / 255) + 1); // extra length bytes for a 4-bit field value

// Greedy hash-chain match finder -> [{ lit, ml, off }] (ml = 0 for the last, literal-only sequence)
function findSequences(src, depth = 256) {
  const n = src.length, HBITS = 16, WINDOW = 65535, MINMATCH = 4, LASTLITERALS = 5, MFLIMIT = 12;
  const head = new Int32Array(1 << HBITS).fill(-1), chain = new Int32Array(n).fill(-1);
  const hash = (p) => (Math.imul(src.readUInt32LE(p), 2654435761) >>> (32 - HBITS));
  const insert = (q) => { const h = hash(q); chain[q] = head[h]; head[h] = q; };
  const seqs = [];
  let anchor = 0, p = 0;
  const limit = n - MFLIMIT, matchEnd = n - LASTLITERALS;
  while (p < limit) {
    let best = 0, bestOff = 0, c = head[hash(p)], d = depth;
    while (c >= 0 && p - c <= WINDOW && d-- > 0) {
      if (src[c + best] === src[p + best]) {
        let l = 0;
        while (p + l < matchEnd && src[c + l] === src[p + l]) l++;
        if (l > best) { best = l; bestOff = p - c; }
      }
      c = chain[c];
    }
    if (best >= MINMATCH) {
      seqs.push({ lit: p - anchor, ml: best, off: bestOff });
      for (let q = p; q < p + best && q < limit; q++) insert(q);
      p += best; anchor = p;
    } else { insert(p); p++; }
  }
  return seqs;
}

const seqSize = (s) => 1 + extLen(s.lit) + s.lit + 2 + extLen(s.ml - 4);
const lastSize = (lit) => 1 + extLen(lit) + lit;

function encode(src, seqs, tailLit) {
  const out = Buffer.alloc(seqs.reduce((a, s) => a + seqSize(s), 0) + lastSize(tailLit));
  let o = 0, p = 0;
  const putLen = (n) => { let r = n - 15; while (r >= 255) { out[o++] = 255; r -= 255; } out[o++] = r; };
  for (const s of seqs) {
    out[o++] = (Math.min(s.lit, 15) << 4) | Math.min(s.ml - 4, 15);
    if (s.lit >= 15) putLen(s.lit);
    src.copy(out, o, p, p + s.lit); o += s.lit; p += s.lit;
    out[o++] = s.off & 255; out[o++] = s.off >> 8;
    if (s.ml - 4 >= 15) putLen(s.ml - 4);
    p += s.ml;
  }
  out[o++] = Math.min(tailLit, 15) << 4;
  if (tailLit >= 15) putLen(tailLit);
  src.copy(out, o, p, p + tailLit); o += tailLit;
  if (o !== out.length || p + tailLit !== src.length) throw new Error('LZ4: kodlama hatası');
  return out;
}

// Compresses `src` into a block of exactly `target` bytes: the start is compressed normally, the rest is
// stored as literals, and one match is shortened to hit the size to the byte.
export function compressExact(src, target) {
  const seqs = findSequences(src);
  const n = src.length;
  // prefix[j] = encoded size of the first j sequences, consumed[j] = input bytes they cover
  const prefix = [0], consumed = [0];
  for (const s of seqs) { prefix.push(prefix[prefix.length - 1] + seqSize(s)); consumed.push(consumed[consumed.length - 1] + s.lit + s.ml); }
  const sizeAt = (j) => prefix[j] + lastSize(n - consumed[j]);
  if (sizeAt(seqs.length) > target) throw new Error(`Menü metinleri sıkıştırılınca yere sığmıyor (${sizeAt(seqs.length) - target} bayt fazla).`);
  if (sizeAt(0) < target) throw new Error('LZ4: hedef boyut çok büyük');
  // largest j with sizeAt(j) >= target (sizes shrink as more sequences are kept)
  let lo = 0, hi = seqs.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (sizeAt(mid) >= target) lo = mid; else hi = mid - 1; }
  for (let j = lo + 1; j >= 1; j--) {
    if (j > seqs.length) continue;
    // keep sequences < j, shorten sequence j-1's match by k bytes (those bytes become tail literals)
    const keep = seqs.slice(0, j);
    const last = keep[j - 1];
    for (let k = 0; k <= last.ml - 4; k++) {
      const s2 = { ...last, ml: last.ml - k };
      const size = prefix[j - 1] + seqSize(s2) + lastSize(n - consumed[j] + k);
      if (size === target) {
        keep[j - 1] = s2;
        const out = encode(src, keep, n - consumed[j] + k);
        if (!lz4Decompress(out, 0, out.length, n).equals(src)) throw new Error('LZ4: doğrulama başarısız');
        return out;
      }
      if (size > target) break;
    }
    if (sizeAt(j - 1) === target) {
      const out = encode(src, seqs.slice(0, j - 1), n - consumed[j - 1]);
      if (!lz4Decompress(out, 0, out.length, n).equals(src)) throw new Error('LZ4: doğrulama başarısız');
      return out;
    }
  }
  throw new Error('LZ4: hedef boyut tutturulamadı');
}
