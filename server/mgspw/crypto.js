// METAL GEAR SOLID PEACE WALKER (Master Collection, PC) file encryption.
//
// Every file is XORed with a Mersenne Twister stream: MT19937 seeded with the old "sgenrand" routine
// (69069 LCG), the first 5 outputs skipped, each output XORed with 0xB9D3018F and applied to the data
// one little-endian dword at a time (a trailing partial dword uses the low bytes of the next output).
// The seed is a hash of the file name (see nameHash).
//
// Archives (PDT, SLOT.DAT) add a second layer whose parameters (a, b, c) come from a header:
//   a == 0          -> none
//   b == 0          -> every byte XORed with (a & 0xFF)
//   otherwise       -> dword stream: t = a ^ b, s = ((t ^ 0x6576) << 16) | t, add = t * c,
//                      dword ^= s; s = s * 0x2E90EDD + add   (only whole dwords)
// Both streams restart at the start of every archive entry.

const MT_N = 624;
const MT_M = 397;
const XOR_KEY = 0xb9d3018f;

// Hash of a file name: the part after the last / \ or :, up to the first '.'.
export function nameHash(name) {
  const cut = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'), name.lastIndexOf(':'));
  const bytes = Buffer.from(name.slice(cut + 1), 'latin1');
  let h = 0;
  for (const b of bytes) {
    if (b === 0x2e) break;
    const c = b >= 0x80 ? b - 256 : b;
    h = (Math.imul(h, 0x2356f) + Math.imul(c, 0x1d35)) >>> 0;
  }
  return h;
}

// Endless key stream for one seed (already XORed with 0xB9D3018F, first 5 outputs skipped).
export class KeyStream {
  constructor(seed) {
    const mt = new Uint32Array(MT_N);
    let s = seed >>> 0;
    for (let i = 0; i < MT_N; i++) {
      const hi = s & 0xffff0000;
      s = (Math.imul(s, 69069) + 1) >>> 0;
      mt[i] = (hi | (s >>> 16)) >>> 0;
      s = (Math.imul(s, 69069) + 1) >>> 0;
    }
    this.mt = mt;
    this.i = MT_N;
    for (let k = 0; k < 5; k++) this.next();
  }

  twist() {
    const mt = this.mt;
    for (let k = 0; k < MT_N; k++) {
      const y = (mt[k] & 0x80000000) | (mt[(k + 1) % MT_N] & 0x7fffffff);
      mt[k] = (mt[(k + MT_M) % MT_N] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)) >>> 0;
    }
    this.i = 0;
  }

  next() {
    if (this.i >= MT_N) this.twist();
    let y = this.mt[this.i++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return (y ^ XOR_KEY) >>> 0;
  }

  // XORs `buf` (a Buffer/Uint8Array) in place; `buf` must start at a dword boundary of the stream.
  apply(buf, length = buf.length) {
    const words = length >>> 2;
    const dv = new DataView(buf.buffer, buf.byteOffset, length);
    for (let w = 0; w < words; w++) {
      const o = w << 2;
      dv.setUint32(o, (dv.getUint32(o, true) ^ this.next()) >>> 0, true);
    }
    const rest = length & 3;
    if (rest) {
      let k = this.next();
      for (let j = 0; j < rest; j++) { buf[(words << 2) + j] ^= k & 0xff; k >>>= 8; }
    }
    return buf;
  }
}

// Whole-buffer encrypt/decrypt (the operation is its own inverse). Returns a new Buffer.
export function crypt(data, seed) {
  const out = Buffer.from(data);
  new KeyStream(seed).apply(out);
  return out;
}

// Second layer state, applied dword by dword (or byte by byte for the single-byte form).
export class Layer2 {
  constructor(a, b, c) {
    this.mode = a === 0 ? 'none' : b === 0 ? 'byte' : 'lcg';
    this.byte = a & 0xff;
    const t = (a ^ b) >>> 0;
    this.s = ((((t ^ 0x6576) << 16) | t) >>> 0);
    this.add = Math.imul(t, c) >>> 0;
    this.carry = 0; // bytes of a partial dword already handled (LCG works on whole dwords only)
  }

  // Applies to a chunk that continues the previous one. Chunks must be dword-aligned except the last.
  apply(buf, length = buf.length) {
    if (this.mode === 'none') return buf;
    if (this.mode === 'byte') {
      for (let i = 0; i < length; i++) buf[i] ^= this.byte;
      return buf;
    }
    const words = length >>> 2;
    const dv = new DataView(buf.buffer, buf.byteOffset, length);
    let s = this.s;
    for (let w = 0; w < words; w++) {
      const o = w << 2;
      dv.setUint32(o, (dv.getUint32(o, true) ^ s) >>> 0, true);
      s = (Math.imul(s, 0x2e90edd) + this.add) >>> 0;
    }
    this.s = s;
    return buf;
  }
}
