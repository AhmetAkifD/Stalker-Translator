// GCX scripts of METAL GEAR SOLID (stage file 'c' 'g': scenerio.gcx / demo.gcx), see mgs_reversing libgcl.
// All numbers are big endian.
//   [u32 proc_len][proc table: (u16 id, u16 offset)* u32 0][proc blocks]   (proc_len counts from the table)
//   [u32 script_len][script block][font data]                              (font = script body + script_len)
// Blocks: 0x40 u16 size (size counts from the size field) then statements up to 0x00.
// Statements: 0x30 expr (u8 size), 0x60 command (u16 size, u16 id, u8 offset of the options, values),
//   0x70 proc call (u8 size, u16 id, values, 0x00).
// Values: 0x01 short, 0x02/03/04 byte, 0x06/08 u16, 0x09/0x0a u32, 0x07 string (u8 length incl. the 0, text, 0),
//   0x1x variable (4 bytes), 0x2x array (2), 0x30 expr, 0x40 block, 0x50 option (char, u8 size, values).
// The script compiler stores only the low byte of an option's size (sometimes off by one or two); it is
// written back with the same difference.
//
// parseGcx() turns a script into a tree whose strings can be replaced; buildGcx() writes it back with every
// size, offset and length recomputed.

class GclError extends Error {}

function fixedLen(b, p) {
  const t = b[p];
  if ((t & 0xf0) === 0x10) return 4;
  if ((t & 0xf0) === 0x20) return 2;
  switch (t) {
    case 0x01: case 0x06: case 0x08: return 3;
    case 0x02: case 0x03: case 0x04: return 2;
    case 0x09: case 0x0a: return 5;
    default: return 0;
  }
}

// values from p up to `end`; stops before 0x00 / 0x50 when `stopAtOption` (option content)
function parseValues(b, p, end, { stopAtOption = false } = {}) {
  const items = [];
  while (p < end) {
    const t = b[p];
    if (stopAtOption && (t === 0x00 || t === 0x50)) break;
    if (t === 0x00) { items.push({ raw: b.subarray(p, p + 1) }); p++; continue; }
    const fl = fixedLen(b, p);
    if (fl) { items.push({ raw: b.subarray(p, p + fl) }); p += fl; continue; }
    if (t === 0x07) {
      const n = b[p + 1];
      if (!n || b[p + 1 + n] !== 0) throw new GclError(`Bozuk yazı @${p.toString(16)}`);
      items.push({ str: true, at: p, bytes: b.subarray(p + 2, p + 1 + n) });
      p += 2 + n; continue;
    }
    if (t === 0x30) { items.push({ raw: b.subarray(p, p + 1 + b[p + 1]) }); p += 1 + b[p + 1]; continue; }
    if (t === 0x40) { const blk = parseBlock(b, p); items.push(blk); p = blk.end; continue; }
    if (t === 0x50) {
      const ch = b[p + 1], stored = b[p + 2];
      const sub = parseValues(b, p + 3, end, { stopAtOption: true });
      const q = sub.end;
      // the stored size is not always exact (compiler quirk): keep its difference from the real size
      items.push({ opt: ch, items: sub.items, delta: (stored - (q - (p + 2))) & 0xff });
      p = q; continue;
    }
    throw new GclError(`Bilinmeyen GCL kodu ${t.toString(16)} @${p.toString(16)}`);
  }
  if (p > end) throw new GclError(`GCL değeri sınırı aşıyor @${end.toString(16)}`);
  return { items, end: p };
}

function parseStatements(b, p, end) {
  const items = [];
  while (p < end) {
    const t = b[p];
    if (t === 0x00) { items.push({ raw: b.subarray(p, p + 1) }); p++; continue; }
    if (t === 0x30) { items.push({ raw: b.subarray(p, p + 1 + b[p + 1]) }); p += 1 + b[p + 1]; continue; }
    if (t === 0x60) {
      const ce = p + 1 + b.readUInt16BE(p + 1), ofsAt = p + 5, ofs = b[ofsAt];
      const vals = parseValues(b, p + 6, ce);
      if (vals.end !== ce) throw new GclError(`Komut boyutu tutmuyor @${p.toString(16)}`);
      // index of the first option value (the command line starts there). Only the low byte of the offset
      // is stored, so long main values (blocks of "if") make it point anywhere; such commands do not use it.
      let q = p + 6, optIndex = -1;
      for (let i = 0; i <= vals.items.length; i++) {
        if (((q - ofsAt) & 0xff) === ofs) { optIndex = i; break; }
        if (i < vals.items.length) q += itemSize(vals.items[i]);
      }
      items.push({ cmd: b.readUInt16BE(p + 3), items: vals.items, optIndex, ofs });
      p = ce; continue;
    }
    if (t === 0x70) {
      const pe = p + 1 + b[p + 1];
      const vals = parseValues(b, p + 4, pe);
      items.push({ call: b.subarray(p + 2, p + 4), items: vals.items });
      p = pe; continue;
    }
    throw new GclError(`Beklenmeyen GCL komutu ${t.toString(16)} @${p.toString(16)}`);
  }
  if (p !== end) throw new GclError(`Blok sonu tutmuyor @${end.toString(16)}`);
  return items;
}

function parseBlock(b, p) {
  if (b[p] !== 0x40) throw new GclError(`Blok bekleniyordu @${p.toString(16)}`);
  const end = p + 1 + b.readUInt16BE(p + 1);
  return { block: true, items: parseStatements(b, p + 3, end), end };
}

// ---- writing ----
function itemSize(it) { return serialize(it).length; }

function serialize(it) {
  if (it.raw) return it.raw;
  if (it.str) {
    if (it.bytes.length > 254) throw new GclError('Yazı 254 baytı aşıyor.');
    return Buffer.concat([Buffer.from([0x07, it.bytes.length + 1]), it.bytes, Buffer.from([0])]);
  }
  if (it.block) {
    const body = Buffer.concat(it.items.map(serialize));
    if (body.length + 2 > 0xffff) throw new GclError('GCL bloğu 64 KB sınırını aşıyor.');
    const h = Buffer.from([0x40, 0, 0]); h.writeUInt16BE(body.length + 2, 1);
    return Buffer.concat([h, body]);
  }
  if (it.opt !== undefined) {
    const body = Buffer.concat(it.items.map(serialize));
    return Buffer.concat([Buffer.from([0x50, it.opt, (body.length + 1 + it.delta) & 0xff]), body]);
  }
  if (it.cmd !== undefined) {
    const parts = it.items.map(serialize);
    const main = parts.slice(0, it.optIndex).reduce((n, x) => n + x.length, 0);
    const body = Buffer.concat(parts);
    if (body.length + 5 > 0xffff) throw new GclError('GCL komutu 64 KB sınırını aşıyor.');
    const h = Buffer.alloc(6); h[0] = 0x60; h.writeUInt16BE(body.length + 5, 1); h.writeUInt16BE(it.cmd, 3);
    h[5] = it.optIndex < 0 ? it.ofs : (main + 1) & 0xff;
    return Buffer.concat([h, body]);
  }
  if (it.call) {
    const body = Buffer.concat(it.items.map(serialize));
    if (body.length + 3 > 0xff) throw new GclError('GCL işlev çağrısı 255 baytı aşıyor.');
    return Buffer.concat([Buffer.from([0x70, body.length + 3]), it.call, body]);
  }
  throw new GclError('İç hata: bilinmeyen GCL öğesi.');
}

export function parseGcx(buf) {
  const procLen = buf.readUInt32BE(0);
  const table = [];
  let q = 4;
  while (buf.readUInt32BE(q) !== 0) { table.push({ id: buf.readUInt16BE(q), off: buf.readUInt16BE(q + 2) }); q += 4; }
  const bodyStart = q + 4, scriptAt = 4 + procLen;
  const procs = table.map((t) => ({ id: t.id, off: t.off, block: parseBlock(buf, bodyStart + t.off) }));
  // proc blocks must follow each other exactly (they are rebuilt in that order)
  const order = [...procs].sort((a, b) => a.off - b.off);
  let at = bodyStart;
  for (const pr of order) {
    if (bodyStart + pr.off !== at) throw new GclError('GCL işlev blokları beklenen sırada değil.');
    at = pr.block.end;
  }
  if (at !== scriptAt) throw new GclError('GCL işlev bölümünün boyutu tutmuyor.');
  const scriptLen = buf.readUInt32BE(scriptAt);
  const script = parseBlock(buf, scriptAt + 4);
  if (script.end > scriptAt + 4 + scriptLen) throw new GclError('GCL betik boyutu tutmuyor.');
  return { procs, order, script, scriptTail: buf.subarray(script.end, scriptAt + 4 + scriptLen), rest: buf.subarray(scriptAt + 4 + scriptLen) };
}

export function buildGcx(g) {
  const bodies = g.order.map((pr) => serialize(pr.block));
  const offs = new Map();
  let o = 0;
  g.order.forEach((pr, i) => { offs.set(pr, o); o += bodies[i].length; });
  if (o > 0xffff) throw new GclError('GCL işlev bölümü 64 KB sınırını aşıyor.');
  const table = Buffer.alloc(g.procs.length * 4 + 4);
  g.procs.forEach((pr, i) => { table.writeUInt16BE(pr.id, i * 4); table.writeUInt16BE(offs.get(pr), i * 4 + 2); });
  const script = Buffer.concat([serialize(g.script), g.scriptTail]);
  const head = Buffer.alloc(4); head.writeUInt32BE(table.length + o);
  const sh = Buffer.alloc(4); sh.writeUInt32BE(script.length);
  return Buffer.concat([head, table, ...bodies, sh, script, g.rest]);
}

// Every string of the script in file order: [{ item, path }] (path: proc/script + statement position)
export function gcxStrings(g) {
  const out = [];
  const walk = (items, where, cmd) => {
    for (const it of items) {
      if (it.str) out.push({ item: it, where, cmd });
      else if (it.items) walk(it.items, where, it.cmd !== undefined ? it : cmd);
    }
  };
  const all = [...g.order.map((pr) => ({ where: 'proc', block: pr.block })), { where: 'script', block: g.script }];
  // file order: procs (by offset) then the script
  for (const x of all) walk(x.block.items, x.where, null);
  return out;
}
