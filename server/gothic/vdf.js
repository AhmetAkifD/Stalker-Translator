// Gothic VDFS volumes (Data/*.vdf): [header 296 B][80 B entries][file data]
//   header = comment[256] + "PSVDSC_V2.00\r\n\r\n" + u32 entries, files, DOS timestamp, data size, root offset, entry size
//   entry  = name[64] (space padded) + u32 offset, size, type, attributes
//   type 0x80000000 = directory (offset = index of its first child entry), 0x40000000 = last entry of its directory
// When several volumes hold the same file, the game uses the one with the newest timestamp.
import fs from 'node:fs/promises';

const SIG = 'PSVDSC_V2.00\r\n\r\n';
const DIR = 0x80000000, LAST = 0x40000000;

// Reads the directory of a volume: { timestamp, files: [{ path, offset, size }] } (paths upper case, "/" separated)
export async function readVdfIndex(file) {
  const fh = await fs.open(file, 'r');
  try {
    const h = Buffer.alloc(296);
    await fh.read(h, 0, 296, 0);
    const sig = h.toString('latin1', 256, 272);
    if (!sig.startsWith('PSVDSC_V2.00')) throw new Error(`VDF tanınmadı: ${file}`);
    const n = h.readUInt32LE(272), timestamp = h.readUInt32LE(280), root = h.readUInt32LE(288);
    const eb = Buffer.alloc(n * 80);
    await fh.read(eb, 0, eb.length, root);
    const ents = [];
    for (let i = 0; i < n; i++) {
      const o = i * 80;
      ents.push({ name: eb.toString('latin1', o, o + 64).replace(/[ \0]+$/, ''), offset: eb.readUInt32LE(o + 64), size: eb.readUInt32LE(o + 68), type: eb.readUInt32LE(o + 72) });
    }
    const files = [];
    const walk = (start, prefix, depth) => {
      for (let i = start; i < ents.length && depth < 32; i++) {
        const e = ents[i];
        if (e.type & DIR) walk(e.offset, `${prefix}${e.name}/`, depth + 1);
        else files.push({ path: (prefix + e.name).toUpperCase(), offset: e.offset, size: e.size });
        if (e.type & LAST) break;
      }
    };
    if (ents.length) walk(0, '', 0);
    return { file, timestamp, files };
  } finally {
    await fh.close();
  }
}

export async function readVdfFile(volume, entry) {
  const fh = await fs.open(volume, 'r');
  try {
    const b = Buffer.alloc(entry.size);
    await fh.read(b, 0, entry.size, entry.offset);
    return b;
  } finally {
    await fh.close();
  }
}

export function dosTime(d = new Date()) {
  return (((d.getFullYear() - 1980) << 25) | ((d.getMonth() + 1) << 21) | (d.getDate() << 16) | (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) >>> 0;
}

// files: [{ path: '_WORK/DATA/TEXTURES/_COMPILED/X.TEX', data: Buffer }]
export function buildVdf(files, comment = '', timestamp = dosTime()) {
  // tree
  const root = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.toUpperCase().split('/');
    let d = root;
    for (const p of parts.slice(0, -1)) { if (!d.dirs.has(p)) d.dirs.set(p, { dirs: new Map(), files: [] }); d = d.dirs.get(p); }
    d.files.push({ name: parts[parts.length - 1], data: f.data });
  }
  // entries: each directory's children are one block; blocks are written breadth first
  const entries = [];
  const queue = [root];
  const blockStart = new Map();
  let next = 0;
  const blockSize = (d) => d.dirs.size + d.files.length;
  blockStart.set(root, 0); next = blockSize(root);
  const dataParts = [];
  let dataOff = 0;
  const pending = []; // file entries whose offset is fixed later
  while (queue.length) {
    const d = queue.shift();
    const kids = [...[...d.dirs].map(([name, sub]) => ({ name, sub })), ...d.files.map((f) => ({ name: f.name, file: f }))];
    kids.forEach((k, i) => {
      const last = i === kids.length - 1 ? LAST : 0;
      if (k.sub) {
        blockStart.set(k.sub, next); next += blockSize(k.sub);
        entries.push({ name: k.name, offset: blockStart.get(k.sub), size: 0, type: DIR | last, attr: 0x10 });
        queue.push(k.sub);
      } else {
        const e = { name: k.name, offset: 0, size: k.file.data.length, type: last, attr: 0x20 };
        entries.push(e);
        pending.push({ e, data: k.file.data });
      }
    });
  }
  const headerSize = 296 + entries.length * 80;
  for (const p of pending) { p.e.offset = headerSize + dataOff; dataParts.push(p.data); dataOff += p.data.length; }
  const h = Buffer.alloc(headerSize, 0);
  h.fill(0x1a, 0, 256);
  h.write(comment.slice(0, 255), 0, 'latin1');
  h.write(SIG, 256, 'latin1');
  h.writeUInt32LE(entries.length, 272);
  h.writeUInt32LE(pending.length, 276);
  h.writeUInt32LE(timestamp, 280);
  h.writeUInt32LE(dataOff, 284);
  h.writeUInt32LE(296, 288);
  h.writeUInt32LE(80, 292);
  entries.forEach((e, i) => {
    const o = 296 + i * 80;
    h.fill(0x20, o, o + 64);
    h.write(e.name.slice(0, 64), o, 'latin1');
    h.writeUInt32LE(e.offset, o + 64); h.writeUInt32LE(e.size, o + 68); h.writeUInt32LE(e.type >>> 0, o + 72); h.writeUInt32LE(e.attr, o + 76);
  });
  return Buffer.concat([h, ...dataParts]);
}
