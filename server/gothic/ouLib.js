// Gothic output units (dialogue subtitles): _work/data/scripts/content/cutscene/OU.BIN and OU.CSL.
// Both hold the same zCCSLib: one zCCSBlock per voiced line (blockName = the name AI_Output uses, e.g.
// "DIA_Diego_Gamestart_11_00"), whose oCMsgConversation has text (subtitle) and name (the .WAV).
//
// OU.BIN is a zCArchiverBinSafe archive: a text header up to "END\n", then
//   [u32 version=2][u32 objectCount][u32 hashTableOffset] + typed values + key hash table at the end.
//   Each value is [u8 type][data]; a property is a 0x12 hash value (key index) followed by its value.
//   Strings (type 1) are [u16 length][bytes]. Nothing else refers to byte offsets, so a string can change
//   length; only hashTableOffset moves.
// OU.CSL is the same archive as text (zCArchiverGeneric ASCII): "text=string:..." lines.

const VALUE_SIZE = { 2: 4, 3: 4, 4: 1, 5: 2, 6: 4, 7: 12, 8: 4, 0x11: 4, 0x12: 4 };

export function parseOuBin(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const end = b.indexOf('END\n');
  if (end < 0 || !b.subarray(0, 40).toString('latin1').startsWith('ZenGin Archive') || !b.subarray(0, end).toString('latin1').includes('BIN_SAFE')) {
    throw new Error('OU.BIN tanınmadı (BIN_SAFE arşivi değil).');
  }
  const dataStart = end + 4;
  const hashOff = b.readUInt32LE(dataStart + 8);
  // key table
  let o = hashOff;
  const nKeys = b.readUInt32LE(o); o += 4;
  const keys = [];
  for (let k = 0; k < nKeys; k++) {
    const len = b.readUInt16LE(o), idx = b.readUInt16LE(o + 2);
    keys[idx] = b.toString('latin1', o + 8, o + 8 + len);
    o += 8 + len;
  }
  // values
  const strings = []; // { off, len, key, value }
  o = dataStart + 12;
  let key = null;
  while (o < hashOff) {
    const t = b[o++];
    if (t === 1 || t === 9 || t === 0x10) {
      const len = b.readUInt16LE(o);
      if (t === 1) strings.push({ off: o + 2, len, key, value: b.subarray(o + 2, o + 2 + len) });
      o += 2 + len; key = null;
    } else if (VALUE_SIZE[t]) {
      if (t === 0x12) key = keys[b.readUInt32LE(o)] ?? null; else key = null;
      o += VALUE_SIZE[t];
    } else throw new Error(`OU.BIN okunamadı (bilinmeyen değer türü ${t} @${o - 1}).`);
  }
  // lines: blockName string followed (later) by text and name strings
  const lines = [];
  let block = null;
  for (const s of strings) {
    if (s.key === 'blockName') block = { name: s.value.toString('latin1'), text: null, wav: null };
    else if (s.key === 'text' && block && block.text == null) block.text = s;
    else if (s.key === 'name' && block && block.wav == null) { block.wav = s.value.toString('latin1'); if (block.text) lines.push(block); }
  }
  return { buf: b, dataStart, hashOff, lines };
}

// replace: Map(blockName -> Buffer)
export function buildOuBin(ou, replace) {
  const parts = [];
  let pos = 0, delta = 0;
  for (const l of ou.lines) {
    const nb = replace.get(l.name);
    if (!nb) continue;
    if (nb.length > 0xffff) throw new Error(`Metin çok uzun: ${l.name}`);
    parts.push(ou.buf.subarray(pos, l.text.off - 2));
    const len = Buffer.alloc(2); len.writeUInt16LE(nb.length);
    parts.push(len, nb);
    pos = l.text.off + l.text.len;
    delta += nb.length - l.text.len;
  }
  parts.push(ou.buf.subarray(pos));
  const out = Buffer.concat(parts);
  out.writeUInt32LE(ou.hashOff + delta, ou.dataStart + 8);
  return out;
}

// OU.CSL: replaces the text= line of the blocks in `replace` (Map blockName -> Buffer). Returns the new file
// and the number of blocks found.
export function patchOuCsl(buf, replace) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const parts = [];
  let pos = 0, block = null, found = 0;
  const reBlock = Buffer.from('blockName=string:'), reText = Buffer.from('text=string:');
  let o = 0;
  while (o < b.length) {
    let e = b.indexOf(10, o);
    if (e < 0) e = b.length;
    let s = o;
    while (s < e && (b[s] === 9 || b[s] === 32)) s++;
    const lineEnd = e > s && b[e - 1] === 13 ? e - 1 : e;
    if (b.subarray(s, s + reBlock.length).equals(reBlock)) block = b.toString('latin1', s + reBlock.length, lineEnd);
    else if (block && b.subarray(s, s + reText.length).equals(reText)) {
      const nb = replace.get(block);
      if (nb) {
        parts.push(b.subarray(pos, s + reText.length), nb);
        pos = lineEnd;
        found++;
      }
      block = null;
    }
    o = e + 1;
  }
  parts.push(b.subarray(pos));
  return { bytes: Buffer.concat(parts), found };
}
