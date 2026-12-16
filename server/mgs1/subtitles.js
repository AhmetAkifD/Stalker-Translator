// MGS1 subtitles (see mgs_reversing game/jimctrl.c, game/movie.c, libfs/stream.c).
//
// DEMO.DAT (cutscenes) and VOX.DAT (voiced in-game dialogue) are streams of chunks
// [u32 LE: type | size << 8] (size includes the tag); type 0xF0 ends a stream. Every stream starts on a
// 2048-byte boundary and is followed by zero padding up to the next stream.
// Subtitle chunk (type 3): [i32 start][i32 end][u16 dataOff][u16 subOff][u32 fontOff] + lip-sync data,
// subtitle entries and per-chunk font data. Entry: [u32 size][u32 start][u32 duration][u32 0][text\0 pad 4],
// size 0 marks the last entry. The game copies a subtitle chunk into a 4090-byte buffer.
// A longer translation shifts the rest of its stream into the padding after it (checked in game).
//
// ZMOVIE.STR (videos): the first data sector of each video holds a 32-byte STR header (0x0160, type != 0x8001,
// u16 sector number, u16 sector count, u32 at +12 = font offset / 4) and the same subtitle block without a tag.
import { decodeMgs1Text, encodeMgs1Text, isTranslatableMgs1 } from '../../src/utils/mgs1/mgs1Text.js';

export const JIMAKU_MAX = 4090;
const STR_PAYLOAD = 2016;
export const SUB_SOURCES = {
  demo: { file: '/MGS/DEMO.DAT;1', title: 'Ara sahneler' },
  vox: { file: '/MGS/VOX.DAT;1', title: 'Sesli diyaloglar' },
  movie: { file: '/MGS/ZMOVIE.STR;1', title: 'Videolar' },
};

export function parseStreams(b) {
  const streams = [];
  let p = 0;
  while (p + 4 <= b.length) {
    const start = p, chunks = [];
    for (;;) {
      if (p + 4 > b.length) throw new Error('Akış dosya sonunda kesiliyor.');
      const tag = b.readUInt32LE(p), type = tag & 0xff, size = tag >>> 8;
      if (type === 0xf0) { p += 4; break; }
      if (size < 4 || p + size > b.length) throw new Error(`Bozuk akış parçası @${p.toString(16)}`);
      chunks.push({ type, off: p, size });
      p += size;
    }
    const end = p;
    let next = Math.ceil(end / 2048) * 2048;
    while (next < b.length && b.subarray(next, next + 2048).every((x) => x === 0)) next += 2048;
    streams.push({ start, end, next, chunks });
    p = next;
  }
  return streams;
}

// body = subtitle block without the chunk tag
function parseBlock(body, fontLen) {
  const subOff = body.readUInt16LE(10), fontOff = body.readUInt32LE(12);
  const entries = [];
  let q = subOff;
  for (;;) {
    const size = body.readUInt32LE(q);
    const tEnd = body.indexOf(0, q + 16);
    entries.push({ start: body.readUInt32LE(q + 4), dur: body.readUInt32LE(q + 8), zero: body.readUInt32LE(q + 12), text: body.subarray(q + 16, tEnd) });
    if (size === 0) { q += 16 + Math.ceil((tEnd - (q + 16) + 1) / 4) * 4; break; }
    q += size;
  }
  return {
    head: body.subarray(0, 10), subOff, pre: body.subarray(16, subOff), entries,
    mid: body.subarray(q, fontOff), font: body.subarray(fontOff, fontLen === undefined ? body.length : fontOff + fontLen),
  };
}

function buildBlock(j) {
  const ents = j.entries.map((e, i) => {
    const tl = Math.ceil((e.text.length + 1) / 4) * 4, buf = Buffer.alloc(16 + tl);
    buf.writeUInt32LE(i === j.entries.length - 1 ? 0 : 16 + tl, 0);
    buf.writeUInt32LE(e.start, 4); buf.writeUInt32LE(e.dur, 8); buf.writeUInt32LE(e.zero, 12);
    e.text.copy(buf, 16);
    return buf;
  });
  const subs = Buffer.concat(ents), fontOff = j.subOff + subs.length + j.mid.length;
  const hdr = Buffer.alloc(16);
  j.head.copy(hdr); hdr.writeUInt16LE(j.subOff, 10); hdr.writeUInt32LE(fontOff, 12);
  return { body: Buffer.concat([hdr, j.pre, subs, j.mid, j.font]), fontOff };
}

const hasText = (j) => j.entries.some((e) => e.text.length);

// A subtitle block we may change: has text and no glyphs of its own (the Japanese lines carry font data).
const editable = (j) => hasText(j) && j.font.length <= 4;

// ---- reading ----
function streamSubtitles(buf) {
  return parseStreams(buf).map((s, si) => {
    const blocks = s.chunks.filter((c) => c.type === 3).map((c) => ({ c, j: parseBlock(buf.subarray(c.off + 4, c.off + c.size)) }));
    return { s, si, blocks: blocks.filter((b) => editable(b.j)) };
  }).filter((x) => x.blocks.length);
}

function movieSubtitles(disc, file) {
  const out = [];
  const n = Math.ceil(file.size / 2048);
  for (let i = 0; i < n; i++) {
    const raw = disc.raw(file.lba + i);
    if (raw[0x12] & 0x20) continue;
    const p = raw.subarray(24, 24 + 2048);
    if (p.readUInt16LE(0) !== 0x0160 || p.readUInt16LE(2) === 0x8001 || p.readUInt16LE(4) !== 0) continue;
    const nSec = p.readUInt16LE(6);
    const payload = Buffer.concat(Array.from({ length: nSec }, (_, k) => disc.data(file.lba + i + k).subarray(32)));
    const j = parseBlock(payload, 4);
    if (editable(j)) out.push({ lba: file.lba + i, nSec, j, used: payload.readUInt32LE(12) + 4 });
  }
  return out;
}

const textOf = (e) => decodeMgs1Text(e.text, { subtitle: true });

// M2 patches some subtitles at fixed disc positions while reading (button names, "Memory card" wording).
// Streams it touches keep their exact layout: they are neither translated nor shifted.
// m2Raw: [{ start, end }] byte offsets in the raw disc image.
function m2Locked(file, m2Raw) {
  const offs = [];
  const sectors = Math.ceil(file.size / 2048);
  for (const r of m2Raw) {
    const lba = Math.floor(r.start / 2352);
    if (lba < file.lba || lba >= file.lba + sectors) continue;
    offs.push((lba - file.lba) * 2048 + (r.start % 2352) - 24);
  }
  return (s) => offs.some((o) => o >= s.start && o < s.next);
}

// All subtitle units of one disc: [{ key, src, idx, room, rows: [{ index, text, entry }] }]
export function readDiscSubtitles(disc, files, discId, m2Raw = []) {
  const get = (name) => files.find((f) => f.path === name);
  const units = [];
  for (const src of ['demo', 'vox']) {
    const f = get(SUB_SOURCES[src].file);
    if (!f) continue;
    const buf = disc.readFile(f.lba, f.size);
    const locked = m2Locked(f, m2Raw);
    for (const { s, si, blocks } of streamSubtitles(buf)) {
      if (locked(s)) continue;
      const chunkRoom = Math.min(...blocks.map((b) => JIMAKU_MAX - b.c.size));
      const rows = blocks.flatMap((b) => b.j.entries).filter((e) => e.text.length).map((e, index) => ({ index, text: textOf(e), entry: e }));
      units.push({ key: `${discId}:${src}:${si}`, src, idx: si, sector: s.start / 2048, room: Math.min(s.next - s.end, chunkRoom), rows });
    }
  }
  const mf = get(SUB_SOURCES.movie.file);
  if (mf) {
    movieSubtitles(disc, mf).forEach((m, mi) => {
      const rows = m.j.entries.filter((e) => e.text.length).map((e, index) => ({ index, text: textOf(e), entry: e }));
      units.push({ key: `${discId}:movie:${mi}`, src: 'movie', idx: mi, room: m.nSec * STR_PAYLOAD - m.used, rows });
    });
  }
  return units;
}

// ---- writing ----
// translations: Map(id -> { en, text }), id = "<unit key>:<row index>".
// Returns Map(lba -> { data }) of changed sectors, plus counters and the units that did not fit.
// hidden(src, sector): streams whose subtitles the game does not show (see patch.js): their translations are
// written when they fit and skipped otherwise (counted in `hiddenSkipped`), never an error.
export function buildDiscSubtitles(disc, files, discId, translations, m2Raw = [], { hidden = () => false } = {}) {
  const writes = new Map(), tooLong = [];
  let hiddenSkipped = 0;
  let applied = 0, skipped = 0;
  const replaced = new Set(), unknown = new Set();
  const get = (name) => files.find((f) => f.path === name);
  const apply = (unitKey, entries) => {
    let changed = false;
    entries.filter((e) => e.text.length).forEach((e, index) => {
      const t = translations.get(`${unitKey}:${index}`);
      if (!t) return;
      const en = textOf(e);
      if (!isTranslatableMgs1(en)) return;
      if (t.en !== undefined && t.en !== en) { skipped++; return; }
      const enc = encodeMgs1Text(t.text, { subtitle: true });
      enc.replaced.forEach((c) => replaced.add(c)); enc.unknown.forEach((c) => unknown.add(c));
      e.text = Buffer.from(enc.bytes); applied++; changed = true;
    });
    return changed;
  };
  const putFile = (f, orig, mod) => {
    for (let s = 0; s < Math.ceil(orig.length / 2048); s++) {
      const b = mod.subarray(s * 2048, (s + 1) * 2048);
      if (!b.equals(orig.subarray(s * 2048, (s + 1) * 2048))) { const data = Buffer.alloc(2048); b.copy(data); writes.set(f.lba + s, { data }); }
    }
  };

  for (const src of ['demo', 'vox']) {
    const f = get(SUB_SOURCES[src].file);
    if (!f) continue;
    const buf = disc.readFile(f.lba, f.size);
    const out = Buffer.from(buf);
    let any = false;
    const locked = m2Locked(f, m2Raw);
    for (const { s, si, blocks } of streamSubtitles(buf)) {
      if (locked(s)) continue;
      const lenient = hidden(src, s.start / 2048);
      const unitKey = `${discId}:${src}:${si}`;
      const all = blocks.flatMap((b) => b.j.entries);
      if (!apply(unitKey, all)) continue;
      const newBlocks = new Map(blocks.map((b) => {
        const { body } = buildBlock(b.j);
        const tag = Buffer.alloc(4); tag.writeUInt32LE((((body.length + 4) << 8) | 3) >>> 0);
        return [b.c, Buffer.concat([tag, body])];
      }));
      const parts = s.chunks.map((c) => newBlocks.get(c) || buf.subarray(c.off, c.off + c.size));
      parts.push(Buffer.from([0xf0, 0, 0, 0]));
      const ns = Buffer.concat(parts);
      const big = [...newBlocks.values()].find((x) => x.length > JIMAKU_MAX);
      if ((big || s.start + ns.length > s.next) && lenient) { hiddenSkipped++; continue; }
      if (big || s.start + ns.length > s.next) {
        tooLong.push({ key: unitKey, over: big ? big.length - JIMAKU_MAX : s.start + ns.length - s.next });
        continue;
      }
      out.fill(0, s.start, s.next); ns.copy(out, s.start); any = true;
    }
    if (any) putFile(f, buf, out);
  }

  const mf = get(SUB_SOURCES.movie.file);
  if (mf) {
    movieSubtitles(disc, mf).forEach((m, mi) => {
      const unitKey = `${discId}:movie:${mi}`;
      if (!apply(unitKey, m.j.entries)) return;
      const { body, fontOff } = buildBlock(m.j);
      const cap = m.nSec * STR_PAYLOAD;
      if (body.length > cap) { tooLong.push({ key: unitKey, over: body.length - cap }); return; }
      const payload = Buffer.alloc(cap); body.copy(payload);
      for (let k = 0; k < m.nSec; k++) {
        const data = Buffer.from(disc.data(m.lba + k));
        if (k === 0) data.writeUInt32LE(fontOff / 4, 12);
        payload.copy(data, 32, k * STR_PAYLOAD, (k + 1) * STR_PAYLOAD);
        writes.set(m.lba + k, { data });
      }
    });
  }
  return { writes, applied, skipped, replaced, unknown, tooLong, hiddenSkipped };
}
