// M2's runtime patches (<lang folder>/config/title_patchdata.psb.m in the archive):
//   { patchs: [{ memory: 0, offset, file | data } | { disc: 0|1, offset, file | data }] }
// After boot the emulator writes these into RAM (offset = RAM offset) and into data read from the disc
// (offset = byte offset in the raw 2352-byte disc image), e.g. item descriptions with the platform's
// button names. Our patch must not put translated text where M2 writes, and must not move disc data M2
// patches. Folder 982 = English (Europe) RAM image + the English discs, 981 = English (US) RAM image.
import fs from 'node:fs';
import { loadIndex, decodeMdf, parsePsb } from './archive.js';

const cache = new Map();

function readArchiveFile(windata, idx, key) {
  const [o, l] = idx.files[key];
  const fd = fs.openSync(windata + '/alldata.bin', 'r');
  try { const b = Buffer.alloc(l); fs.readSync(fd, b, 0, l, o); return decodeMdf(b, key); } finally { fs.closeSync(fd); }
}

// -> { ram: [{ start, end, file, data }], disc: { 0: [{ start, end, file, data }], 1: [...] }, files: Map(name -> Buffer),
//      fileKeys: Map(name -> archive path of the file used) }
// pristine(archivePath): the untouched file when our patch has replaced it in the archive (or null).
export function loadM2Patches(windata, folder, pristine = () => null) {
  const idx = loadIndex(windata);
  const ck = idx.hash + folder;
  if (cache.has(ck)) return cache.get(ck);
  const key = `${folder}/config/title_patchdata.psb.m`;
  if (!idx.files[key]) { const empty = { ram: [], disc: { 0: [], 1: [] }, files: new Map(), fileKeys: new Map() }; cache.set(ck, empty); return empty; }
  const table = parsePsb(readArchiveFile(windata, idx, key)).patchs || [];
  const files = new Map(), fileKeys = new Map();
  const fileData = (name) => {
    if (files.has(name)) return files.get(name);
    // the table names a file without its platform suffix; the variants have the same length.
    // This is the Steam version: the plain file, else the _STEAM variant, else the first one.
    const prefix = `${folder}/patch/${name.replace(/\.bin$/, '')}`;
    const all = Object.keys(idx.files).filter((x) => x === prefix + '.bin.m' || x.startsWith(prefix + '_')).sort();
    const k = all.find((x) => x === prefix + '.bin.m') || all.find((x) => x === prefix + '_STEAM.bin.m') || all[0];
    const orig = k ? pristine(k) : null;
    const data = k ? (orig ? decodeMdf(orig, k) : readArchiveFile(windata, idx, k)) : null;
    files.set(name, data);
    if (k) fileKeys.set(name, k);
    return data;
  };
  const out = { ram: [], disc: { 0: [], 1: [] }, files, fileKeys };
  for (const x of table) {
    const data = x.data ? Buffer.from(x.data) : fileData(x.file);
    if (!data || !data.length) continue;
    const r = { start: x.offset, end: x.offset + data.length, file: x.file || null, data };
    if (x.memory !== undefined) out.ram.push(r);
    else if (x.disc !== undefined) (out.disc[x.disc] = out.disc[x.disc] || []).push(r);
  }
  cache.set(ck, out);
  return out;
}

// Button codes M2 uses instead of the PlayStation ones, learned from its copy of the item descriptions:
// [[original bytes, M2 bytes], ...] (e.g. 90 1B -> 80 80, 80 23 90 1D -> 81 8C 80 00).
export function buttonCodeMap(ram, m2) {
  const p = m2.ram.find((r) => r.file === 'item_text_patch.bin');
  const data = p && m2.files.get('item_text_patch.bin');
  if (!data) return [];
  const orig = ram.subarray(p.start, p.start + data.length);
  const pairs = new Map();
  for (let i = 0; i < data.length;) {
    if (data[i] === orig[i]) { i++; continue; }
    let j = i;
    while (j < data.length && (data[j] !== orig[j] || data[j + 1] !== orig[j + 1])) j++;
    // widen to whole 2-byte codes
    const s = i % 2 === 1 && orig[i - 1] >= 0x80 ? i - 1 : i;
    const a = orig.subarray(s, j).toString('hex'), b = data.subarray(s, j).toString('hex');
    if (a.length === b.length) pairs.set(a, b);
    i = j;
  }
  return [...pairs].sort((x, y) => y[0].length - x[0].length).map(([a, b]) => [Buffer.from(a, 'hex'), Buffer.from(b, 'hex')]);
}

export function applyCodeMap(bytes, map) {
  if (!map.length) return bytes;
  const out = [];
  for (let i = 0; i < bytes.length;) {
    const hit = map.find(([a]) => bytes.subarray(i, i + a.length).equals(a));
    if (hit) { out.push(...hit[1]); i += hit[0].length; continue; }
    // copy one character (2 bytes for codes >= 0x80)
    const n = bytes[i] >= 0x80 ? 2 : 1;
    out.push(...bytes.subarray(i, i + n)); i += n;
  }
  return Buffer.from(out);
}

// The item description area M2 rewrites after boot (item_text_patch.bin). The Turkish patch writes its own
// copy of that file (see patch.js), so the area is ours: only M2's other RAM patches stay blocked.
export const itemTextPatch = (m2) => m2.ram.find((r) => r.file === 'item_text_patch.bin') || null;
export const ramBlocked = (m2) => m2.ram.filter((r) => r.file !== 'item_text_patch.bin');
