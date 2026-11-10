// Menu texts of METAL GEAR SOLID (item/weapon names and descriptions, menu and memory card messages).
// The disc's boot program is emptied by M2 ("washed"); the running program only exists in the archive as a
// RAM image: system/roms/mgs_<lang>_disc1-*.lz4a = header (u32 @0x18 compressed size, u32 @0x1C RAM size,
// u8 @0x20 name length, name) + one raw LZ4 block. The emulator only accepts a block of the original size.
//
// In RAM (PS1 address 0x80000000 + offset):
//  - descriptions are records  B0 14 <title> D0 15 80 7C <line> 80 7C <line> ... 00, referenced from
//    pointer tables (item and weapon menus); names are short strings referenced from {pointer, item id}
//    tables. Texts with pointers are repacked inside the areas they occupy and their pointers updated.
//  - other menu texts are referenced from code; they are rewritten in place, up to their padded length.
import { lz4Decompress, compressExact } from './lz4.js';
import { decodeMgs1Text, encodeMgs1Text, plainTurkish, usesPixelFont } from '../../src/utils/mgs1/mgs1Text.js';
import { applyCodeMap } from './m2.js';

const RAM_BASE = 0x80000000;

// Menu texts rewritten in place (found by their exact English text between 00 bytes).
export const FIXED_TEXTS = [
  'PAUSE', 'EQUIP', 'WEAPON', 'NO ITEM', 'LIFE', 'O2', 'LV.', 'FULL', 'GET WEAPON FIRST', 'SAVE PHOTO', 'SCAN',
  'MODE - A', 'MODE - B', 'ERROR', 'TIME', 'NO CARD', 'NO FILE', 'YES',
  'Now formating Memory Card.', 'Now checking Memory Card.', 'Memory Card undetected.', 'Formating failed.',
  'Data saved.', 'Memory Card is not formatted.', 'No empty block.', 'Error occured while saving.', 'Save failed.',
  'Data loaded.', 'No save file.', 'Error occured while loading.', 'Load failed.', 'FORMAT OK?', 'OVERWRITE OK?',
  'COMPLETE', 'MEMORY CARD 1', 'MEMORY CARD 2', 'SAVING...', 'NO SPACE', 'LOAD DATA', 'LOADING...',
  'SELECT MEMORY CARD', 'PRESS * TO EXIT', 'PRESS * TO SELECT MEMORY CARD', 'NO PLACE', 'SAVE DATA',
];

export function readImage(entry) {
  if (entry.toString('latin1', 0, 4) !== 'lz4a') throw new Error('RAM görüntüsü beklenen biçimde değil.');
  const csize = entry.readUInt32LE(0x18), usize = entry.readUInt32LE(0x1c), dataOff = 0x21 + entry[0x20];
  if (dataOff + csize !== entry.length) throw new Error('RAM görüntüsünün boyutu tutmuyor.');
  return { csize, usize, dataOff, ram: lz4Decompress(entry, dataOff, dataOff + csize, usize) };
}

const align4 = (n) => (n + 3) & ~3;
const cstrEnd = (ram, a) => { let e = a; while (e < ram.length && ram[e]) e++; return e; };
const isPrintable = (b) => b.every((x) => x >= 0x20 && x < 0x7f);

// Everything translatable in one RAM image.
// blocked: ranges M2 rewrites after boot; fixed texts there are not offered (M2 would overwrite them).
export function scanRam(ram, { blocked = [] } = {}) {
  const ptrs = new Map(); // target offset -> [pointer slot offsets]
  for (let p = 0; p + 4 <= ram.length; p += 4) {
    const v = ram.readUInt32LE(p);
    if ((v & 0xffe00000) >>> 0 !== RAM_BASE) continue;
    const t = v & 0x1fffff;
    if (t >= ram.length) continue;
    if (!ptrs.has(t)) ptrs.set(t, []);
    ptrs.get(t).push(p);
  }
  const movable = [];
  // description records with pointers
  for (const [t, slots] of ptrs) {
    if (ram[t] !== 0xb0 || ram[t + 1] !== 0x14) continue;
    const e = cstrEnd(ram, t), te = ram.indexOf(Buffer.from([0xd0, 0x15]), t + 2);
    if (te < 0 || te > e || ram[te + 2] !== 0x80 || ram[te + 3] !== 0x7c) continue;
    movable.push({ kind: 'desc', at: t, len: e - t, slots, title: ram.subarray(t + 2, te), body: ram.subarray(te + 4, e) });
  }
  // names: { pointer, small item id } table entries pointing at short upper-case strings
  for (const [t, slots] of ptrs) {
    const e = cstrEnd(ram, t);
    const s = ram.subarray(t, e);
    if (s.length < 2 || s.length > 8 || !isPrintable(s) || !/^[A-Z0-9][A-Z0-9 .-]*$/.test(s.toString('latin1'))) continue;
    if (/\.(DAT|DIR|STR|EXE|BIN)$/.test(s.toString('latin1'))) continue; // file names: never touch
    const tableSlots = slots.filter((p) => p + 8 <= ram.length && ram.readUInt32LE(p + 4) < 0x40);
    if (tableSlots.length !== slots.length) continue;
    movable.push({ kind: 'name', at: t, len: e - t, slots, text: s });
  }
  movable.sort((a, b) => a.at - b.at);
  // fixed texts (no pointer, or not ours to move)
  const taken = new Set(movable.map((m) => m.at));
  const fixed = [];
  for (const text of FIXED_TEXTS) {
    const needle = Buffer.from('\0' + text + '\0', 'latin1');
    for (let i = ram.indexOf(needle); i >= 0; i = ram.indexOf(needle, i + 1)) {
      const at = i + 1;
      if (taken.has(at)) continue;
      if (blocked.some((r) => at < r.end && r.start < at + align4(text.length + 1))) continue;
      fixed.push({ kind: 'ui', at, text: Buffer.from(text, 'latin1'), max: align4(text.length + 1) - 1 });
      taken.add(at);
    }
  }
  // description records without pointers (e.g. a warning stored inside a table): in place
  for (let i = ram.indexOf(Buffer.from([0xb0, 0x14])); i >= 0; i = ram.indexOf(Buffer.from([0xb0, 0x14]), i + 1)) {
    if (taken.has(i) || ram[i - 1] !== 0) continue;
    const e = cstrEnd(ram, i), te = ram.indexOf(Buffer.from([0xd0, 0x15]), i + 2);
    if (te < 0 || te > e || ram[te + 2] !== 0x80 || ram[te + 3] !== 0x7c || e - i > 200) continue;
    fixed.push({ kind: 'descFixed', at: i, title: ram.subarray(i + 2, te), body: ram.subarray(te + 4, e), max: align4(e - i + 1) - 1 });
    taken.add(i);
  }
  fixed.sort((a, b) => a.at - b.at);
  return { movable, fixed, spare: debugMessages(ram) };
}

// Developer console messages (printf formats ending in "\n"): only printed to the debug console, never
// shown on screen, so their bytes can hold texts that no longer fit where they were. [[start, end], ...]
function debugMessages(ram) {
  const out = [];
  for (let i = 0x8000; i < Math.min(ram.length, 0xb0000);) {
    if (ram[i - 1] === 0 && ram[i] && i % 4 === 0) {
      let e = i;
      while (e < ram.length && ((ram[e] >= 0x20 && ram[e] < 0x7f) || ram[e] === 0x0a)) e++;
      if (ram[e] === 0 && e - i >= 8 && ram[e - 1] === 0x0a) {
        // back-to-back messages (only zero padding between them) form one larger block
        const last = out[out.length - 1];
        if (last && align4(last[1]) === i) last[1] = e + 1; else out.push([i, e + 1]);
      }
      i = e + 1;
    } else i++;
  }
  return out;
}

// Rows for the editor. Ids follow the order of the texts in RAM (the same in every image).
export function ramRows(scan) {
  const rows = [];
  let d = 0, n = 0;
  for (const m of scan.movable) {
    if (m.kind === 'desc') {
      rows.push({ id: `menu:desc:${d}:title`, kind: 'descTitle', text: decodeMgs1Text(m.title) });
      rows.push({ id: `menu:desc:${d}:body`, kind: 'descBody', text: decodeMgs1Text(m.body, { subtitle: true }) });
      d++;
    } else rows.push({ id: `menu:name:${n++}`, kind: 'name', text: decodeMgs1Text(m.text) });
  }
  let f = 0;
  for (const x of scan.fixed) {
    if (x.kind === 'ui') rows.push({ id: `menu:ui:${x.text.toString('latin1')}`, kind: 'ui', text: x.text.toString('latin1'), max: x.max });
    else {
      rows.push({ id: `menu:fixdesc:${f}:title`, kind: 'descTitle', text: decodeMgs1Text(x.title), fixedMax: x.max });
      rows.push({ id: `menu:fixdesc:${f}:body`, kind: 'descBody', text: decodeMgs1Text(x.body, { subtitle: true }), fixedMax: x.max });
      f++;
    }
  }
  // the same id may appear twice (e.g. "NO ITEM" for items and weapons): one row is enough
  const seen = new Set();
  return rows.filter((r) => (seen.has(r.id) ? false : seen.add(r.id)));
}

const record = (title, body) => Buffer.concat([Buffer.from([0xb0, 0x14]), title, Buffer.from([0xd0, 0x15, 0x80, 0x7c]), body, Buffer.from([0])]);

// Applies translations (Map id -> { en, text }) to one RAM image. Returns { ram, applied, ... }.
// Ranges M2 overwrites after boot ([{ start, end }], see m2.js): a translated text is never left or placed
// there. Button codes of translated texts are turned into M2's (codeMap, see m2.js).
const overlaps = (ranges, s, e) => ranges.some((r) => s < r.end && r.start < e);
const cut = (list, ranges) => list.flatMap(([s, e, sp]) => {
  let parts = [[s, e]];
  for (const r of ranges) parts = parts.flatMap(([a, b]) => (b <= r.start || a >= r.end ? [[a, b]] : [[a, Math.min(b, r.start)], [Math.max(a, r.end), b]].filter(([x, y]) => y > x)));
  return parts.map(([a, b]) => (sp ? [align4(a), b, sp] : [align4(a), b])).filter(([a, b]) => b > a);
});

export function translateRam(ramIn, translations, { useSpare = true, blocked = [], codeMap = [] } = {}) {
  const ram = Buffer.from(ramIn);
  const scan = scanRam(ramIn, { blocked });
  const english = new Map(ramRows(scan).map((r) => [r.id, r.text]));
  const replaced = new Set(), unknown = new Set(), tooLong = [];
  let applied = 0;
  const tr = (id) => {
    const t = translations.get(id);
    if (!t || (t.en !== undefined && t.en !== english.get(id))) return null;
    applied++;
    return t.text;
  };
  const enc = (text, opts) => {
    const e = encodeMgs1Text(text, opts);
    e.replaced.forEach((c) => replaced.add(c)); e.unknown.forEach((c) => unknown.add(c));
    return applyCodeMap(Buffer.from(e.bytes), codeMap);
  };
  const oneLine = (s) => s.replace(/\s*\n\s*/g, ' ');

  // new bytes of every movable text
  let d = 0, n = 0;
  const items = scan.movable.map((m) => {
    let bytes, changed;
    if (m.kind === 'desc') {
      const t = tr(`menu:desc:${d}:title`), b = tr(`menu:desc:${d}:body`);
      d++;
      changed = t !== null || b !== null;
      bytes = record(t !== null ? enc(oneLine(t)) : m.title, b !== null ? enc(b, { subtitle: true }) : (changed ? applyCodeMap(m.body, codeMap) : m.body));
    } else {
      const t = tr(`menu:name:${n++}`);
      changed = t !== null;
      bytes = Buffer.concat([t !== null ? enc(plainTurkish(oneLine(t))) : m.text, Buffer.from([0])]); // pixel font
    }
    return { ...m, bytes, changed, span: align4(m.len + 1) };
  });
  // areas: runs of adjacent movable texts
  const areas = [];
  for (const it of items) {
    const last = areas[areas.length - 1];
    if (last && last.end === it.at) { last.end = it.at + it.span; last.items.push(it); }
    else areas.push({ start: it.at, end: it.at + it.span, items: [it] });
  }
  // texts that still fit stay where they are; the rest goes into the space left in any area
  const free = [];
  const moved = [];
  for (const a of areas) {
    let cursor = a.start;
    for (const it of a.items) {
      // a translated text where M2 writes after boot would be overwritten: it always moves out
      const inM2 = it.changed && overlaps(blocked, it.at, it.at + it.span);
      if (!inM2 && it.bytes.length <= it.span) { it.newAt = it.at; if (it.at > cursor) free.push([cursor, it.at]); cursor = it.at + align4(it.bytes.length); }
      else moved.push(it);
    }
    if (cursor < a.end) free.push([cursor, a.end]);
  }
  free.splice(0, free.length, ...cut(free, blocked));
  // first the space left inside the menu text areas, then debug console messages (a text with "%" never
  // goes there: printf would read it as a format)
  const spare = useSpare ? cut(scan.spare.map(([s, e]) => [s, e, true]), blocked) : [];
  moved.sort((a, b) => b.bytes.length - a.bytes.length);
  for (const it of moved) {
    const need = it.bytes.length;
    const fits = ([s, e]) => e - s >= need;
    const slot = free.filter((x) => x[1] - x[0] >= align4(need)).sort((x, y) => (x[1] - x[0]) - (y[1] - y[0]))[0]
      || (it.bytes.includes(0x25) ? null : spare.filter(fits).sort((x, y) => (x[1] - x[0]) - (y[1] - y[0]))[0]);
    if (!slot) { tooLong.push({ text: it.kind === 'desc' ? decodeMgs1Text(it.title) : it.text.toString('latin1'), need }); continue; }
    it.newAt = slot[0];
    if (slot[2]) { ram.fill(0, slot[0], slot[1]); slot[0] = slot[1]; } // a debug message is used whole
    else slot[0] += align4(need);
  }
  if (tooLong.length) {
    const room = free.reduce((s, [a, b]) => s + (b - a), 0);
    throw new Error(`Menü açıklamaları ve adları oyundaki yere sığmıyor (${room} bayt boş yer kaldı; sığmayanlar: ${tooLong.map((x) => x.text).join(', ')}). Bazı açıklamaları kısaltın.`);
  }
  for (const a of areas) ram.fill(0, a.start, a.end);
  for (const it of items) {
    it.bytes.copy(ram, it.newAt);
    if (it.newAt !== it.at) for (const s of it.slots) ram.writeUInt32LE((RAM_BASE | it.newAt) >>> 0, s);
  }

  // fixed texts, in place
  let f = 0;
  const fixedTooLong = [];
  for (const x of scan.fixed) {
    let bytes;
    if (x.kind === 'ui') {
      const t = tr(`menu:ui:${x.text.toString('latin1')}`);
      if (t === null) continue;
      const en = x.text.toString('latin1');
      bytes = Buffer.concat([enc(usesPixelFont(en) ? plainTurkish(oneLine(t)) : oneLine(t)), Buffer.from([0])]);
    } else {
      const t = tr(`menu:fixdesc:${f}:title`), b = tr(`menu:fixdesc:${f}:body`);
      f++;
      if (t === null && b === null) continue;
      bytes = record(t !== null ? enc(oneLine(t)) : x.title, b !== null ? enc(b, { subtitle: true }) : x.body);
    }
    if (bytes.length - 1 > x.max) { fixedTooLong.push(`"${x.kind === 'ui' ? x.text.toString('latin1') : decodeMgs1Text(x.title)}" (en fazla ${x.max} bayt)`); continue; }
    ram.fill(0, x.at, x.at + x.max + 1);
    bytes.copy(ram, x.at);
  }
  if (fixedTooLong.length) throw new Error(`Şu menü yazılarının çevirisi yerine sığmıyor: ${fixedTooLong.join(', ')}.`);
  return { ram, applied, replaced, unknown, moved: moved.length };
}

// Builds a new .lz4a entry of exactly the original size.
export function buildImage(entry, ram) {
  const { csize, dataOff } = readImage(entry);
  const block = compressExact(ram, csize);
  const out = Buffer.from(entry);
  block.copy(out, dataOff);
  return out;
}
