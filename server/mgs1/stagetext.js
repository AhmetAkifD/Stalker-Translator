// Screen texts of METAL GEAR SOLID kept in STAGE.DIR stages (see mgs_reversing libfs/cdstage.c, libgcl):
//  - Previous Operations ("preope"): the story of METAL GEAR and METAL GEAR 2, strings of one "chara" command
//    of the stage script; the overlay reads 4 button labels, then 13 pages x 7 lines (METAL GEAR) and
//    19 pages x 7 lines (METAL GEAR 2);
//  - Mission Log ("abst", shown by LOAD GAME): pages of option 'i' = [short line count, "", lines...];
//  - option / disc change screens: short strings of "chara" commands;
//  - the fixed strings of the Mission Log overlay (abst), changed in place.
// Not touched (tested in game, 2026-11-10): the title stage (M2 rewrites its texts and the PRESS START picture
// for the controller in use, and changing a string of its overlay left the game on a black screen), and the
// rank overlay (end of the game, not tested).
//
// Stage = [header sector: u16 1, u16 sectors, tags (u16 id, u8 mode, u8 ext, u32 size)] + groups, each on
// its own sectors. Cache tags ('c') give offsets inside one cache group whose total is the 0xFF tag.
// A stage whose text changes is rebuilt. M2 patches some of these stages at fixed disc positions while
// reading (button pictures, button names): such a stage is written in place when every byte M2 patches stays
// where it was; the disc change texts (abst, demosel, change) may move instead: the rebuilt copy is written
// to free disc space with M2's (Steam) texts applied and STAGE.DIR's table points at it. Moving a stage was
// tested in game.
import { parseGcx, buildGcx } from './gcl.js';
import { parseFont, addTurkishGlyphs } from './font.js';
import { decodeStageText, encodeStageText, decodeMgs1SaveName, encodeMgs1SaveName, wrapStageText, stagePageLines } from '../../src/utils/mgs1/mgs1Text.js';

const SECTOR = 2048;
const RAW = 2352;
const CMD_CHARA = 0x9906;
const OPT_I = 0x69, OPT_E = 0x65;
export const TEXT_STAGES = ['option', 'demosel', 'change', 'abst', 'preope'];
const UI_STAGES = new Set(['option', 'demosel', 'change', 'abst']);
// stages whose M2 patches only change texts: they may be moved (with M2's Steam texts applied to the copy)
const MOVABLE_WITH_M2 = new Set(['abst', 'demosel', 'change']);
const PREOPE = { buttons: 4, parts: [['mg1', 91], ['mg2', 133]], page: 7 };
// overlay strings changed in place (looked up as whole 0-terminated strings)
const FIXED = {
  abst: ['READ MISSION LOG?', 'YES', 'NO'],
};
// the stage loader puts small data archives 0x19000 bytes after the cache group (cdstage.c SetupNextFile)
const CACHE_LIMIT = 0x19000, SMALL_ARCHIVE = 0x13fff;

class StageError extends Error {}

// ---- STAGE.DIR ----
export function stageTable(dir) {
  const toc = dir.readUInt32LE(0);
  const list = [];
  for (let o = 4; o + 12 <= 4 + toc; o += 12) {
    list.push({ name: dir.toString('latin1', o, o + 8).replace(/\0[\s\S]*$/, ''), tocAt: o + 8, sector: dir.readUInt32LE(o + 8) });
  }
  const sorted = [...list].sort((a, b) => a.sector - b.sector);
  sorted.forEach((s, i) => { s.end = i + 1 < sorted.length ? sorted[i + 1].sector : dir.length / SECTOR; });
  return list;
}

function parseStage(buf) {
  const tags = [];
  for (let q = 4; q + 8 <= SECTOR && buf[q + 2]; q += 8) tags.push({ at: q, id: buf.readUInt16LE(q), mode: buf[q + 2], ext: buf[q + 3], v: buf.readUInt32LE(q + 4) });
  const groups = [];
  let pos = SECTOR;
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i];
    if (t.mode === 0x63) {
      let j = i;
      while (j < tags.length && tags[j].ext !== 0xff) j++;
      if (j === tags.length) throw new StageError('Sahnenin önbellek grubu kapanmıyor.');
      const total = tags[j].v, base = pos, ft = tags.slice(i, j);
      const files = ft.map((x, k) => ({ tag: x, data: buf.subarray(base + x.v, base + (k + 1 < ft.length ? ft[k + 1].v : total)) }));
      groups.push({ cache: true, files, end: tags[j], total });
      pos += Math.ceil(total / SECTOR) * SECTOR;
      i = j;
    } else {
      groups.push({ tag: t, data: buf.subarray(pos, pos + t.v) });
      pos += Math.ceil(t.v / SECTOR) * SECTOR;
    }
  }
  if (pos > buf.length) throw new StageError('Sahne beklenen yapıda değil.');
  return { header: buf.subarray(0, SECTOR), tags, groups, size: pos };
}

function buildStage(st) {
  const header = Buffer.from(st.header);
  const parts = [];
  for (const g of st.groups) {
    if (g.cache) {
      const datas = [];
      let off = 0;
      g.files.forEach((f) => {
        header.writeUInt32LE(off, f.tag.at + 4);
        const pad = (4 - (f.data.length % 4)) % 4; // every offset and the total stay 4-byte aligned (as in all original stages)
        datas.push(f.data, Buffer.alloc(pad));
        off += f.data.length + pad;
      });
      header.writeUInt32LE(off, g.end.at + 4);
      const small = st.groups.some((x) => !x.cache && (x.tag.mode === 0x6e || x.tag.mode === 0x72) && x.data.length <= SMALL_ARCHIVE);
      if (small && off > CACHE_LIMIT && g.total <= CACHE_LIMIT) throw new StageError(`önbellek grubu oyunun sınırını aşıyor (${off - CACHE_LIMIT} bayt fazla)`);
      parts.push(...datas, Buffer.alloc(Math.ceil(off / SECTOR) * SECTOR - off));
    } else {
      header.writeUInt32LE(g.data.length, g.tag.at + 4);
      parts.push(g.data, Buffer.alloc(Math.ceil(g.data.length / SECTOR) * SECTOR - g.data.length));
    }
  }
  const total = SECTOR + parts.reduce((n, x) => n + x.length, 0);
  header.writeUInt16LE(total / SECTOR, 2);
  return Buffer.concat([header, ...parts]);
}

// Bytes of STAGE.DIR M2 rewrites while reading: [[start, end)] offsets in the file.
export function m2DirRanges(dirLength, dirLba, m2Raw) {
  const out = [];
  for (const r of m2Raw) {
    for (let raw = r.start; raw < r.end;) {
      const lba = Math.floor(raw / RAW), o = (raw % RAW) - 24, n = Math.min(r.end - raw, RAW - (raw % RAW));
      const a = (lba - dirLba) * SECTOR + Math.max(o, 0), b = (lba - dirLba) * SECTOR + Math.min(o + n, SECTOR);
      if (lba >= dirLba && a < dirLength && b > a) out.push([a, Math.min(b, dirLength)]);
      raw += n;
    }
  }
  return out;
}

// M2 rewrites some bytes of these stages while the disc is read: apply them to our copy of STAGE.DIR.
export function applyM2(dir, dirLba, m2Raw) {
  const out = Buffer.from(dir);
  for (const r of m2Raw) {
    if (!r.data) continue;
    for (let k = 0; k < r.data.length; k++) {
      const raw = r.start + k, lba = Math.floor(raw / RAW) - dirLba, o = (raw % RAW) - 24;
      if (lba >= 0 && lba * SECTOR < out.length && o >= 0 && o < SECTOR) out[lba * SECTOR + o] = r.data[k];
    }
  }
  return out;
}

// ---- font: glyph widths for wrapping (font.res of the "init" stage with the Turkish letters) ----
const FONT_HASH = 0xca68;
export function glyphWidths(dir) {
  const init = stageTable(dir).find((s) => s.name === 'init');
  if (!init) throw new StageError('STAGE.DIR içinde "init" bulunamadı.');
  const base = init.sector * SECTOR, rSize = dir.readUInt32LE(base + 8), g = base + SECTOR;
  for (let q = g; q + 8 <= g + rSize;) {
    const size = dir.readUInt32LE(q + 4);
    if (dir.readUInt16LE(q) === FONT_HASH && dir[q + 2] === 0x72) {
      const f = parseFont(addTurkishGlyphs(dir.subarray(q + 8, q + 8 + size)));
      return (code) => (code >= 32 && code < 128 ? f.glyphs[code - 32].w : 8);
    }
    q = (q + 8 + size + 3) & ~3;
  }
  throw new StageError('font.res bulunamadı.');
}

// ---- texts ----
const PARA_END = /[.!?]["')]?$/;
const ABBREV = /\b(?:Dr|Mr|Mrs|Ms|St)\.$/;
const joinLines = (lines) => lines.reduce((s, l) => (!s ? l : /[A-Za-z]-$/.test(s) && !/--$/.test(s) ? s + l : s + ' ' + l), '');

// lines -> paragraphs [{ blanks (empty lines before it), lines, text }]
function paragraphs(lines) {
  const out = [];
  let cur = null, blanks = 0, prev = '';
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) { if (cur) { out.push(cur); cur = null; } blanks++; prev = ''; continue; }
    if (cur && PARA_END.test(prev) && !ABBREV.test(prev) && /^["'(]?[A-Z0-9]/.test(t)) { out.push(cur); cur = null; }
    if (!cur) { cur = { blanks, lines: [] }; blanks = 0; }
    cur.lines.push(t);
    prev = t;
  }
  if (cur) out.push(cur);
  for (const p of out) p.text = joinLines(p.lines);
  return out;
}
const pageText = (paras) => paras.flatMap((p) => [...Array(p.blanks).fill(''), p.text]).join('\n');

function walkItems(items, fn, inCmd = null) {
  for (const it of items) {
    fn(it, inCmd);
    if (it.items) walkItems(it.items, fn, it.cmd !== undefined ? it : inCmd);
  }
}
function scriptItems(gcx, fn) {
  for (const pr of gcx.order) walkItems(pr.block.items, fn);
  walkItems(gcx.script.items, fn);
}
const isIdentifier = (t) => /^[a-z0-9_]+(\.[a-z0-9]+)?$/.test(t);
const strText = (it) => decodeStageText(it.bytes);
// Mission Log place names are written like the codec save screen: two bytes per character (80 xx, 90 01 = space)
const isPlace = (b) => b.length >= 2 && b.length % 2 === 0 && b.every((x, i) => i % 2 || x === 0x80 || x === 0x90);
const uiText = (it) => (isPlace(it.bytes) ? decodeMgs1SaveName(it.bytes) : strText(it));

// Everything translatable in one copy of STAGE.DIR (already patched by M2).
function extract(dir) {
  const table = stageTable(dir);
  const stages = [];
  for (const name of TEXT_STAGES) {
    const e = table.find((s) => s.name === name);
    if (!e) continue;
    const buf = dir.subarray(e.sector * SECTOR, e.end * SECTOR);
    let st;
    try { st = parseStage(buf); } catch { continue; }
    const s = { name, entry: e, st, scripts: [], story: null, pages: [], ui: [], fixed: [] };
    for (const g of st.groups.filter((x) => x.cache)) {
      for (const f of g.files.filter((x) => x.tag.ext === 0x67)) {
        let gcx;
        try { gcx = parseGcx(f.data); } catch { continue; }
        const sc = { file: f, gcx };
        s.scripts.push(sc);
        const inPage = new Set();
        scriptItems(gcx, (it, cmd) => {
          if (it.opt === undefined || !cmd || cmd.cmd !== CMD_CHARA) return;
          const strs = it.items.filter((x) => x.str);
          if (name === 'preope' && it.opt === OPT_E && strs.length >= PREOPE.buttons + PREOPE.parts.reduce((n, [, c]) => n + c, 0)) {
            s.story = { strs };
            strs.forEach((x) => inPage.add(x));
          } else if (name === 'abst' && it.opt === OPT_I && it.items[0]?.raw?.length === 3 && it.items[0].raw[0] === 0x01 && strs.length >= 2 && it.items.slice(1).every((x) => x.str)) {
            s.pages.push({ limit: it.items[0].raw.readInt16BE(1), strs });
            strs.forEach((x) => inPage.add(x));
          }
        });
        if (UI_STAGES.has(name)) {
          scriptItems(gcx, (it, cmd) => {
            if (!it.str || inPage.has(it) || !cmd || cmd.cmd !== CMD_CHARA) return;
            const t = uiText(it).trim();
            if (!t || !/[A-Za-z]/.test(t) || isIdentifier(t)) return;
            s.ui.push(it);
          });
        }
      }
    }
    const sb = st.groups.find((g) => !g.cache && g.tag.mode === 0x73 && g.tag.ext === 0x62);
    if (sb && FIXED[name]) {
      for (const en of FIXED[name]) {
        const needle = Buffer.from(en + '\0', 'latin1');
        for (let p = sb.data.indexOf(needle); p >= 0; p = sb.data.indexOf(needle, p + 1)) {
          if (p > 0 && sb.data[p - 1] !== 0) continue;
          // the zero bytes up to the next 4-byte boundary belong to the string when it starts on one
          const room = p % 4 === 0 ? ((p + en.length + 1 + 3) & ~3) - p - 1 : en.length;
          s.fixed.push({ group: sb, at: p, en, room });
        }
      }
    }
    if (s.story || s.pages.length || s.ui.length || s.fixed.length) stages.push(s);
  }
  return stages;
}

function storyParts(story) {
  let at = PREOPE.buttons;
  return PREOPE.parts.map(([key, count]) => {
    const strs = story.strs.slice(at, at + count);
    at += count;
    return { key, strs, paras: paragraphs(strs.map(strText)) };
  });
}

// Rows shown in the editor: [{ id, kind: story|log|place|ui|fixed, text, part?, max? }]
// dirs: copies of STAGE.DIR (disc 1 first), already patched by M2.
export function stageRows(dirs) {
  const story = new Map(), log = new Map(), ui = new Map(), place = new Map(), fixed = new Map();
  for (const dir of dirs) {
    const widthOf = glyphWidths(dir);
    for (const s of extract(dir)) {
      if (s.story) {
        for (const p of storyParts(s.story)) {
          p.paras.forEach((para, k) => { const id = `stage:story:${p.key}:${k}`; if (!story.has(id)) story.set(id, { id, kind: 'story', part: p.key, text: para.text }); });
        }
      }
      for (const pg of s.pages) {
        const t = pageText(paragraphs(pg.strs.slice(1).map(strText)));
        if (!t.trim()) continue;
        // the editor checks a page with the same wrapping as the installer: line limit and pixel width
        const lines = Math.min(pg.limit, pg.strs.length - 1);
        const px = Math.max(...pg.strs.map((x) => x.bytes.reduce((n, c) => n + widthOf(c), 0)));
        const r = log.get(t);
        if (r) { r.lines = Math.min(r.lines, lines); r.px = Math.min(r.px, px); }
        else log.set(t, { id: `stage:log:${log.size}`, kind: 'log', text: t, lines, px });
      }
      for (const it of s.ui) {
        const t = uiText(it).trim();
        if (isPlace(it.bytes)) { if (!place.has(t)) place.set(t, { id: `stage:place:${place.size}`, kind: 'place', text: t }); }
        else if (!ui.has(t)) ui.set(t, { id: `stage:ui:${ui.size}`, kind: 'ui', text: t });
      }
      for (const fx of s.fixed) {
        const r = fixed.get(fx.en);
        if (r) r.max = Math.min(r.max, fx.room);
        else fixed.set(fx.en, { id: `stage:fixed:${fixed.size}`, kind: 'fixed', text: fx.en.trim(), en: fx.en, max: fx.room });
      }
    }
  }
  return [...story.values(), ...log.values(), ...place.values(), ...ui.values(), ...[...fixed.values()].map(({ en, ...r }) => r)]; // eslint-disable-line no-unused-vars
}

// Wraps a paragraph to the pixel width of the longest English line.
const wrapper = (widthOf, limit) => (text) => wrapStageText(text, widthOf, limit);

// glyph widths of bytes 32..127, sent to the editor for its line checks
export function widthTable(dir) {
  const widthOf = glyphWidths(dir);
  return Array.from({ length: 96 }, (_, i) => widthOf(32 + i));
}

const setStr = (it, text, notes) => {
  const enc = encodeStageText(text);
  enc.replaced.forEach((c) => notes.replaced.add(c)); enc.unknown.forEach((c) => notes.unknown.add(c));
  if (enc.bytes.length > 254) throw new StageError(`satır çok uzun: ${text.slice(0, 40)}…`);
  it.bytes = Buffer.from(enc.bytes);
};

// translations: Map(id -> { en, text }). -> { stages: [{ name, entry, data }], applied, skipped, replaced, unknown, problems }
// dirs: [{ discId, dir, pristine, m2Ranges }]: STAGE.DIR patched by M2, as stored, and the bytes M2 patches
// (m2DirRanges). The result is per disc: [{ name, entry, data, inPlace? }].
export function buildStageTexts(dirs, translations, { force = [] } = {}) {
  const rows = stageRows(dirs.map((d) => d.dir));
  const tr = { story: new Map(), log: new Map(), place: new Map(), ui: new Map(), fixed: new Map() };
  let applied = 0, skipped = 0;
  const rowById = new Map(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    const t = translations.get(r.id);
    if (!t || !t.text.trim()) continue;
    if (t.en !== undefined && t.en !== r.text) { skipped++; continue; }
    tr[r.kind].set(r.kind === 'story' ? r.id : r.text, t.text);
    applied++;
  }
  const notes = { replaced: new Set(), unknown: new Set() };
  const problems = [];
  const out = {};
  for (const { discId, dir, pristine, m2Ranges = [] } of dirs) {
    const widthOf = glyphWidths(dir);
    const changed = [];
    const applyTexts = (s) => {
      let touched = false;
      if (s.story) {
        for (const p of storyParts(s.story)) {
          const ids = p.paras.map((_, k) => `stage:story:${p.key}:${k}`);
          if (!ids.some((id) => tr.story.has(id) && rowById.get(id)?.text === p.paras[ids.indexOf(id)].text)) continue;
          const limit = Math.max(...p.strs.map((x) => x.bytes.reduce((n, c) => n + widthOf(c), 0)));
          const wrap = wrapper(widthOf, limit);
          const lines = [];
          p.paras.forEach((para, k) => {
            for (let b = 0; b < para.blanks; b++) lines.push('');
            const t = rowById.get(ids[k])?.text === para.text ? tr.story.get(ids[k]) : undefined;
            if (t) lines.push(...wrap(t.replace(/\s*\n\s*/g, ' '))); else lines.push(...para.lines);
          });
          if (lines.length > p.strs.length) {
            problems.push(`Previous Operations (${p.key === 'mg1' ? 'METAL GEAR' : 'METAL GEAR 2'}): çeviri ${lines.length} satır tutuyor, ekranda ${p.strs.length} satır (${p.strs.length / PREOPE.page} sayfa x ${PREOPE.page}) var; ${lines.length - p.strs.length} satır kısaltın.`);
            continue;
          }
          p.strs.forEach((it, k) => setStr(it, lines[k] || '', notes));
          touched = true;
        }
      }
      for (const pg of s.pages) {
        const t = tr.log.get(pageText(paragraphs(pg.strs.slice(1).map(strText))));
        if (!t) continue;
        const limit = Math.max(...pg.strs.map((x) => x.bytes.reduce((n, c) => n + widthOf(c), 0)));
        const lines = stagePageLines(t, widthOf, limit);
        if (lines.length > pg.limit || lines.length > pg.strs.length - 1) {
          problems.push(`Mission Log sayfası "${t.slice(0, 50)}…": ${lines.length} satır tutuyor, sayfa en fazla ${Math.min(pg.limit, pg.strs.length - 1)} satır gösterir.`);
          continue;
        }
        pg.strs.slice(1).forEach((it, k) => setStr(it, lines[k] || '', notes));
        touched = true;
      }
      for (const it of s.ui) {
        if (isPlace(it.bytes)) {
          const t = tr.place.get(uiText(it).trim());
          if (!t) continue;
          const enc = encodeMgs1SaveName(t.trim());
          enc.replaced.forEach((c) => notes.replaced.add(c)); enc.unknown.forEach((c) => notes.unknown.add(c));
          it.bytes = Buffer.from(enc.bytes);
          touched = true;
          continue;
        }
        const en = strText(it), t = tr.ui.get(en.trim());
        if (!t) continue;
        let text = t.trim();
        // texts centred with spaces keep their width
        if (en !== en.trim() && text.length < en.length) {
          const pad = en.length - text.length, left = Math.floor(pad / 2);
          text = ' '.repeat(left) + text + ' '.repeat(pad - left);
        }
        setStr(it, text, notes);
        touched = true;
      }
      for (const fx of s.fixed) {
        const t = tr.fixed.get(fx.en.trim());
        if (!t) continue;
        let text = t.trim();
        if (fx.en !== fx.en.trim() && text.length < fx.en.length) text = text.padStart(fx.en.length);
        const enc = encodeStageText(text);
        enc.replaced.forEach((c) => notes.replaced.add(c)); enc.unknown.forEach((c) => notes.unknown.add(c));
        if (enc.bytes.length > fx.room) { problems.push(`"${fx.en.trim()}" yazısının çevirisi en fazla ${fx.room} karakter olabilir.`); continue; }
        if (!fx.group.copy) { fx.group.copy = Buffer.from(fx.group.data); }
        fx.group.copy.fill(0, fx.at, fx.at + fx.room + 1);
        Buffer.from(enc.bytes).copy(fx.group.copy, fx.at);
        touched = true;
      }
      return touched;
    };
    const build = (s) => {
      for (const sc of s.scripts) sc.file.data = buildGcx(sc.gcx);
      for (const g of s.st.groups) if (g.copy) g.data = g.copy;
      try { return buildStage(s.st); } catch (err) {
        if (!(err instanceof StageError)) throw err;
        problems.push(`"${s.name}" ekranı: ${err.message}.`);
        return null;
      }
    };
    const plain = pristine ? new Map(extract(pristine).map((s) => [s.name, s])) : new Map();
    for (const s of extract(dir)) {
      const base = s.entry.sector * SECTOR, room = (s.entry.end - s.entry.sector) * SECTOR;
      const m2Here = m2Ranges.filter(([a, b]) => a < base + room && b > base);
      const forced = force.includes(s.name);
      if (m2Here.length && plain.has(s.name)) {
        // in place, from the stage as stored (M2 patches it at run time): every byte M2 rewrites must stay
        const p = plain.get(s.name);
        if (applyTexts(p) || forced) {
          const data = build(p);
          const keeps = data && data.length <= room && m2Here.every(([a, b]) => {
            for (let o = Math.max(a, base); o < Math.min(b, base + room); o++) if (data[o - base] !== pristine[o]) return false;
            return true;
          });
          if (keeps) { changed.push({ name: s.name, entry: s.entry, data, inPlace: true }); continue; }
        }
      }
      if (!applyTexts(s) && !forced) continue;
      if (m2Here.length && !MOVABLE_WITH_M2.has(s.name)) {
        problems.push(`"${s.name}" ekranının yazıları oyundaki yerine sığmıyor; bu ekrandaki çevirileri biraz kısaltın.`);
        continue;
      }
      const data = build(s);
      if (data) changed.push({ name: s.name, entry: s.entry, data });
    }
    out[discId] = changed;
  }
  return { stages: out, applied, skipped, replaced: notes.replaced, unknown: notes.unknown, problems: [...new Set(problems)] };
}

// Every 32-bit integer value of every stage script (GCL type 0x09): used to tell which voiced dialogue
// streams the stages play themselves (vox codes), see patch.js. The "sound" stage (sound test) lists
// every codec voice of disc 2 and is left out.
export function gclInts(dir) {
  const out = new Set();
  for (const e of stageTable(dir).filter((x) => x.name !== 'sound')) {
    let st;
    try { st = parseStage(dir.subarray(e.sector * SECTOR, e.end * SECTOR)); } catch { continue; }
    for (const g of st.groups.filter((x) => x.cache)) {
      for (const f of g.files.filter((x) => x.tag.ext === 0x67)) {
        let gcx;
        try { gcx = parseGcx(f.data); } catch { continue; }
        scriptItems(gcx, (it) => { if (it.raw && it.raw[0] === 0x09 && it.raw.length === 5) out.add(it.raw.readUInt32BE(1)); });
      }
    }
  }
  return out;
}

// unchanged round trip of every text stage (used by the tests)
export function roundTrip(dir) {
  const bad = [];
  for (const s of extract(dir)) {
    for (const sc of s.scripts) sc.file.data = buildGcx(sc.gcx);
    const b = buildStage(s.st);
    const orig = dir.subarray(s.entry.sector * SECTOR, s.entry.sector * SECTOR + b.length);
    if (!b.equals(orig) || b.length !== s.st.size) bad.push(s.name);
  }
  return bad;
}
