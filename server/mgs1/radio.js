// MGS1 RADIO.DAT (codec calls). Structure from FoxdieTeam/mgs_reversing (menu/radiomes.c):
//   Call  : u16 BE freq | u32 face sector+size | u16 flags | Block | per-call font data (up to the next call)
//   Block : 0x80 | u16 BE size (from the size field, incl. trailing 0x00) | Item* | 0x00
//   Item  : 0xFF | code | u16 BE size (from the size field) | body
// Calls are referenced from STAGE.DIR as GCL `01 <freq u16> 0A <code u32 BE>`,
// code = ((sectors touched - 1) << 24) | byte offset in RADIO.DAT.
const u16 = (b, o) => (b[o] << 8) | b[o + 1];

function gclValue(b, o) {
  const t = b[o];
  if ((t & 0xf0) === 0x10) return o + 4;
  switch (t) {
    case 0x00: return o + 1;
    case 0x01: case 0x06: case 0x08: return o + 3;
    case 0x09: case 0x0a: return o + 5;
    case 0x02: case 0x03: case 0x04: return o + 2;
    case 0x07: return o + 2 + b[o + 1];
    case 0x30: return o + 1 + b[o + 1];
    case 0x40: return o + 1 + u16(b, o + 1);
    case 0x50: return o + 2 + b[o + 2];
    default: throw new Error(`RADIO.DAT: bilinmeyen GCL değeri ${t.toString(16)} @${o.toString(16)}`);
  }
}

function parseBlock(b, o) {
  if (b[o] !== 0x80) throw new Error(`RADIO.DAT: blok bekleniyordu @${o.toString(16)}`);
  const end = o + 1 + u16(b, o + 1);
  let p = o + 3;
  const items = [];
  while (b[p] !== 0x00) {
    if (p >= end) throw new Error(`RADIO.DAT: blok taşması @${o.toString(16)}`);
    const it = parseItem(b, p);
    items.push(it.node); p = it.end;
  }
  p++;
  if (p !== end) throw new Error(`RADIO.DAT: blok boyutu tutmuyor @${o.toString(16)}`);
  return { node: { t: 'block', items }, end };
}

function parseItem(b, o) {
  if (b[o] !== 0xff) throw new Error(`RADIO.DAT: komut bekleniyordu @${o.toString(16)}`);
  const code = b[o + 1], end = o + 2 + u16(b, o + 2), bs = o + 4;
  const parts = [];
  const raw = (s, e) => { if (e > s) parts.push(b.subarray(s, e)); };
  let p;
  switch (code) {
    case 0x01: case 0x04: { // TALK: chara, face, unk, text\0 | ADD_CONTACT: freq, name\0
      const head = code === 0x01 ? 6 : 2;
      raw(bs, bs + head);
      const z = b.indexOf(0, bs + head);
      if (z !== end - 1) throw new Error(`RADIO.DAT: metin sonu tutmuyor @${o.toString(16)}`);
      parts.push({ t: 'text', kind: code === 0x01 ? 'talk' : 'contact', bytes: b.subarray(bs + head, z) });
      raw(z, end); p = end; break;
    }
    case 0x05: case 0x07: { // MEMSAVE: GCL value + save location names | PROMPT: answer choices
      // both are GCL strings (07 len text\0); MEMSAVE names come in pairs: on-screen (80 xx per char), SJIS
      let q = code === 0x05 ? gclValue(b, bs) : bs;
      raw(bs, q);
      let n = 0;
      while (q < end && b[q] === 0x07) {
        const len = b[q + 1];
        if (b[q + 1 + len] !== 0x00) throw new Error(`RADIO.DAT: GCL metni sonu tutmuyor @${q.toString(16)}`);
        parts.push({ t: 'gstr', kind: code === 0x07 ? 'prompt' : (n % 2 ? 'saveSjis' : 'save'), index: code === 0x07 ? n : n >> 1, bytes: b.subarray(q + 2, q + 1 + len) });
        q += 2 + len; n++;
      }
      raw(q, end); p = end; break;
    }
    case 0x02: { // VOICE: u32 BE vox code (stream sector, counted from the start of VOX.DAT), block
      parts.push({ t: 'voice', bytes: b.subarray(bs, bs + 4) });
      const r = parseBlock(b, bs + 4); parts.push(r.node); p = r.end; break;
    }
    case 0x10: { // IF: value block { FF 12 value block | FF 11 block }* [00]
      let q = gclValue(b, bs); raw(bs, q);
      let r = parseBlock(b, q); parts.push(r.node); q = r.end;
      while (q < end && b[q] === 0xff) {
        const c = b[q + 1], s = q; q += 2;
        if (c === 0x12) q = gclValue(b, q);
        else if (c !== 0x11) throw new Error(`RADIO.DAT: IF dalı ${c.toString(16)} @${s.toString(16)}`);
        raw(s, q);
        r = parseBlock(b, q); parts.push(r.node); q = r.end;
      }
      if (q < end && b[q] === 0x00) { raw(q, q + 1); q++; }
      p = q; break;
    }
    case 0x20: case 0x30: { // SWITCH / RANDSWITCH
      let q = code === 0x20 ? gclValue(b, bs) : bs + 2; raw(bs, q);
      for (;;) {
        const c = b[q];
        if (c === 0x00) { raw(q, q + 1); q++; break; }
        const s = q; q++;
        if (c === 0x21 || c === 0x31) q += 2;
        else if (c !== 0x22) throw new Error(`RADIO.DAT: switch kodu ${c.toString(16)} @${s.toString(16)}`);
        raw(s, q);
        const r = parseBlock(b, q); parts.push(r.node); q = r.end;
      }
      p = q; break;
    }
    default: raw(bs, end); p = end;
  }
  if (p !== end) throw new Error(`RADIO.DAT: komut ${code.toString(16)} boyutu tutmuyor @${o.toString(16)}`);
  return { node: { t: 'item', code, parts }, end };
}

function tryCall(b, p) {
  if (p + 11 > b.length) return null;
  const f = u16(b, p);
  if (f < 0x36b0 || f > 0x37fb || b[p + 8] !== 0x80) return null;
  try { return parseBlock(b, p + 8); } catch { return null; }
}

export function parseRadio(b) {
  const calls = [];
  let p = 0;
  while (p < b.length) {
    const r = tryCall(b, p);
    if (!r) throw new Error(`RADIO.DAT: çağrı bekleniyordu @${p.toString(16)}`);
    let q = r.end;
    while (q < b.length && !tryCall(b, q)) q++;
    calls.push({ start: p, freq: u16(b, p), hdr: b.subarray(p, p + 8), block: r.node, blockEnd: r.end, tail: b.subarray(r.end, q), end: q });
    p = q;
  }
  return calls;
}

function ser(node, out) {
  if (Buffer.isBuffer(node)) { out.push(node); return node.length; }
  if (node.t === 'text' || node.t === 'voice') { out.push(node.bytes); return node.bytes.length; }
  if (node.t === 'gstr') {
    if (node.bytes.length > 254) throw new Error('GCL metni çok uzun');
    out.push(Buffer.from([0x07, node.bytes.length + 1]), node.bytes, Buffer.from([0]));
    return node.bytes.length + 3;
  }
  const inner = [];
  let n = 0;
  for (const c of node.t === 'block' ? node.items : node.parts) n += ser(c, inner);
  if (node.t === 'block') {
    const size = 2 + n + 1;
    if (size > 0xffff) throw Object.assign(new Error('block too large'), { code: 'BLOCK_SIZE' });
    out.push(Buffer.from([0x80, size >> 8, size & 0xff]), ...inner, Buffer.from([0]));
    return size + 1;
  }
  const size = 2 + n;
  if (size > 0xffff) throw Object.assign(new Error('item too large'), { code: 'BLOCK_SIZE' });
  out.push(Buffer.from([0xff, node.code, size >> 8, size & 0xff]), ...inner);
  return size + 2;
}
export function buildCall(call) { const out = [call.hdr]; ser(call.block, out); return Buffer.concat(out); }

export function* texts(node) {
  if (Buffer.isBuffer(node) || node.t === 'gstr' || node.t === 'voice') return;
  if (node.t === 'text') { yield node; return; }
  for (const c of node.items || node.parts) yield* texts(c);
}

// Save location names (MEMSAVE) and answer choices (PROMPT) of the codec save screen.
export function* menuStrings(node) {
  if (Buffer.isBuffer(node) || node.t === 'text' || node.t === 'voice') return;
  if (node.t === 'gstr') { yield node; return; }
  for (const c of node.items || node.parts) yield* menuStrings(c);
}

// VOICE items: [{ t: 'voice', bytes }] (bytes = u32 BE vox code; replace bytes to point elsewhere)
export function* voices(node) {
  if (Buffer.isBuffer(node) || node.t === 'gstr' || node.t === 'text') return;
  if (node.t === 'voice') { yield node; return; }
  for (const c of node.items || node.parts) yield* voices(c);
}

export const spanOf = (start, len) => ((start + len - 1) >> 11) - (start >> 11) + 1;
export const FREQ_MIN = 0x36b0, FREQ_MAX = 0x37fb;

// Rebuilds RADIO.DAT from (possibly modified) calls. Returns the file and old start -> new code.
export function rebuildRadio(calls) {
  const parts = [], map = new Map();
  let pos = 0;
  for (const c of calls) {
    let call;
    try { call = buildCall(c); } catch (err) {
      if (err.code === 'BLOCK_SIZE') throw Object.assign(new Error('call too large'), { code: 'CALL_SIZE', call: c });
      throw err;
    }
    const buf = Buffer.concat([call, c.tail]);
    if (pos > 0xffffff) throw new Error('RADIO.DAT 16 MB sınırını aşıyor.');
    const span = spanOf(pos, buf.length);
    if (span > 256) throw Object.assign(new Error('call too large'), { code: 'CALL_SIZE', call: c });
    map.set(c.start, ((span - 1) << 24 | pos) >>> 0);
    parts.push(buf); pos += buf.length;
  }
  return { radio: Buffer.concat(parts), map };
}

// Positions (in STAGE.DIR) of radio codes that point exactly at a call start.
export function findRadioRefs(stage, calls) {
  const byStart = new Map(calls.map((c) => [c.start, c]));
  const refs = [];
  for (let i = 0; i + 8 < stage.length; i++) {
    if (stage[i] !== 0x01 || stage[i + 3] !== 0x0a) continue;
    const fr = (stage[i + 1] << 8) | stage[i + 2];
    if (fr < FREQ_MIN || fr > FREQ_MAX) continue;
    const code = stage.readUInt32BE(i + 4), off = code & 0xffffff, c = byStart.get(off);
    if (!c || (code >>> 24) !== spanOf(off, c.end - c.start) - 1) continue;
    refs.push({ pos: i + 4, oldStart: off });
  }
  return refs;
}
