// "RBX" multi-language text tables (the .olang files, and the lang_*.olang blocks inside the archives).
//
//   0x00  "RBX\0"  u32 id  u32 0  u16 ?  u16 group count
//   0x10  u32 offsets: group table, message table, record table, string pool
//   group   (8 bytes)  u32 hash, u16 first message, u16 message count
//   message (8 bytes)  u32 hash, u16 first record,  u16 record count
//   record  (12 bytes) u32 language, u32 string pool offset, u32 flags (0x402 or 0x1, both strings)
//   strings: UTF-8, NUL terminated, each padded to a 2-byte boundary
// A message has one record per language (some have two sets). Languages:
export const LANG = { en: 0xd0e, fr: 0xd32, de: 0xd45, it: 0xd94, ja: 0xdb0, es: 0xed0 };

const readCString = (buf, at) => {
  let end = at;
  while (end < buf.length && buf[end] !== 0) end++;
  return buf.toString('utf8', at, end);
};

export function parseRbx(buf, at = 0) {
  const b = at ? buf.subarray(at) : buf;
  if (b.length < 0x20 || b.toString('latin1', 0, 4) !== 'RBX\0') throw new Error('RBX tablosu değil.');
  const groupCount = b.readUInt16LE(0x0e);
  const [og, om, orec, opool] = [0x10, 0x14, 0x18, 0x1c].map((o) => b.readUInt32LE(o));
  if (!(og <= om && om <= orec && orec <= opool && opool <= b.length)) throw new Error('Bozuk RBX tablosu.');
  const groups = [];
  for (let i = 0; i < groupCount; i++) groups.push({ hash: b.readUInt32LE(og + 8 * i), first: b.readUInt16LE(og + 8 * i + 4), count: b.readUInt16LE(og + 8 * i + 6) });
  const msgCount = (orec - om) >> 3;
  const messages = [];
  for (let i = 0; i < msgCount; i++) messages.push({ hash: b.readUInt32LE(om + 8 * i), first: b.readUInt16LE(om + 8 * i + 4), count: b.readUInt16LE(om + 8 * i + 6) });
  const recCount = Math.floor((opool - orec) / 12);
  const records = [];
  for (let i = 0; i < recCount; i++) records.push({ lang: b.readUInt32LE(orec + 12 * i), offset: b.readUInt32LE(orec + 12 * i + 4), flags: b.readUInt32LE(orec + 12 * i + 8) });
  const text = (offset) => readCString(b, opool + offset);
  return { buf: b, id: b.readUInt32LE(4), groups, messages, records, offsets: { og, om, orec, opool }, text };
}

// Every string with its location: [{ group, msg, lang, n, rec, text }] where n counts the records of the
// same language inside one message (0 for the first set).
export function rbxEntries(t) {
  const out = [];
  for (const g of t.groups) {
    for (let mi = g.first; mi < g.first + g.count; mi++) {
      const m = t.messages[mi];
      if (!m) continue;
      const seen = new Map();
      for (let ri = m.first; ri < m.first + m.count; ri++) {
        const r = t.records[ri];
        if (!r) continue;
        const n = seen.get(r.lang) || 0;
        seen.set(r.lang, n + 1);
        out.push({ group: g.hash, msg: m.hash, lang: r.lang, n, rec: ri, text: t.text(r.offset) });
      }
    }
  }
  return out;
}

// Rebuilds the table with some record texts replaced ({ recordIndex: text }). The string pool is
// written in the original offset order; records that shared a string keep sharing it. Without
// replacements the output is byte-identical to the input.
export function rebuildRbx(t, replace = new Map()) {
  const { orec, opool } = t.offsets;
  const recs = t.records;
  const texts = recs.map((r, i) => (replace.has(i) ? replace.get(i) : t.text(r.offset)));
  const order = recs.map((_, i) => i).sort((x, y) => recs[x].offset - recs[y].offset || x - y);
  const parts = [];
  let size = 0;
  const pos = new Map();
  const newOffset = new Array(recs.length);
  for (const i of order) {
    const key = `${recs[i].offset}\u0000${texts[i]}`;
    if (!pos.has(key)) {
      const bytes = Buffer.from(texts[i], 'utf8');
      const padded = Buffer.alloc((bytes.length + 2) & ~1);
      bytes.copy(padded);
      pos.set(key, size);
      parts.push(padded);
      size += padded.length;
    }
    newOffset[i] = pos.get(key);
  }
  const head = Buffer.from(t.buf.subarray(0, opool));
  recs.forEach((r, i) => {
    head.writeUInt32LE(r.lang, orec + 12 * i);
    head.writeUInt32LE(newOffset[i], orec + 12 * i + 4);
    head.writeUInt32LE(r.flags, orec + 12 * i + 8);
  });
  return Buffer.concat([head, ...parts]);
}
