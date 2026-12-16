// Translatable text of Gothic (1): which strings of GOTHIC.DAT / MENU.DAT and which output units of OU.BIN
// the player reads, sorted into "files" for the translation page (one per NPC's dialogues, item category, ...).
//
// Row ids (stable for one game version):
//   ou:<blockName>          dialogue subtitle (OU.BIN + OU.CSL)
//   dat:<symbol>[:<k>]      string of GOTHIC.DAT ("#123" for the literal "\xFF123"; k = array element)
//   menu:<symbol>[:<k>]     string of MENU.DAT
import { analyzeCode, reachingSinks, classOf, isLiteral } from './daedalus.js';

// Places in the scripts whose string is shown on screen.
const GAME_SINKS = new Set([
  'C_ITEM.NAME', 'C_ITEM.DESCRIPTION', 'C_ITEM.TEXT', 'C_NPC.NAME', 'C_INFO.DESCRIPTION',
  'PRINT.PAR0', 'PRINTSCREEN.PAR0', 'PRINTDIALOG.PAR1', 'PRINTMULTI.PAR0', 'PRINTMULTI.PAR1', 'PRINTMULTI.PAR2',
  'PRINTMULTI.PAR3', 'PRINTMULTI.PAR4', 'INFO_ADDCHOICE.PAR1', 'LOG_CREATETOPIC.PAR0', 'LOG_ADDENTRY.PAR0',
  'LOG_ADDENTRY.PAR1', 'LOG_SETTOPICSTATUS.PAR0', 'DOC_PRINTLINE.PAR2', 'DOC_PRINTLINES.PAR2',
  'INTRODUCECHAPTER.PAR0', 'INTRODUCECHAPTER.PAR1',
]);
const MENU_SINKS = new Set(['C_MENU_ITEM.TEXT']);
// Log topics: their text is also the key the engine finds the topic by, so every use must get the same text
// (they are named constants used everywhere, so they are one row each).
const TOPIC_SINKS = new Set(['LOG_CREATETOPIC.PAR0', 'LOG_ADDENTRY.PAR0', 'LOG_SETTOPICSTATUS.PAR0']);

// Named constants the engine reads by name (not used in the scripts' code): mob focus names, status screen and
// spell texts, trade buttons ...
const isEngineConst = (s) => !s.name.includes('.') && !/^(MOB_|SPELLFX)/.test(s.name);
const looksLikeText = (str) => /[a-z]/.test(str) || / /.test(str);

// Item files by C_ITEM.mainflag (set in the instance or in its prototype).
const ITEM_KINDS = {
  ITEM_KAT_NF: 'Yakın dövüş silahları', ITEM_KAT_FF: 'Yaylar ve arbaletler', ITEM_KAT_MUN: 'Oklar ve cıvatalar',
  ITEM_KAT_ARMOR: 'Zırhlar', ITEM_KAT_FOOD: 'Yiyecek, içecek ve bitkiler', ITEM_KAT_DOCS: 'Yazılar ve kitaplar',
  ITEM_KAT_POTIONS: 'İksirler', ITEM_KAT_LIGHT: 'Işık kaynakları', ITEM_KAT_RUNE: 'Rünler ve parşömenler',
  ITEM_KAT_MAGIC: 'Muskalar ve yüzükler', ITEM_KAT_NONE: 'Anahtarlar ve çeşitli eşyalar',
};

const symId = (prefix, s, k) => `${prefix}:${isLiteral(s) ? '#' + s.name.slice(1) : s.name}${s.count > 1 ? ':' + k : ''}`;
const decode = (buf) => buf.toString('latin1').replace(/[\x80-\x9f]/g, (c) => CP1252_HIGH[c.charCodeAt(0)] || c);
const CP1252_HIGH = { 0x80: '€', 0x82: '‚', 0x84: '„', 0x85: '…', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x96: '–', 0x97: '—', 0x99: '™' };

const speakerVoice = (ou) => /_(\d+)_\d+$/.exec(ou)?.[1];

// dat: parsed GOTHIC.DAT, menu: parsed MENU.DAT, ou: parsed OU.BIN
// Returns { rows: [{ id, text, file, speaker?, note? }], files: [{ id, group, label, hint }] }
export function buildCatalog(dat, menu, ou) {
  const rows = [];
  const files = new Map();
  const addFile = (id, group, label, hint, order) => { if (!files.has(id)) files.set(id, { id, group, label, hint, order }); return id; };

  // ---------- GOTHIC.DAT ----------
  const S = dat.syms;
  const a = analyzeCode(dat);
  const shown = reachingSinks(dat, a.edges, GAME_SINKS);
  const topic = reachingSinks(dat, a.edges, TOPIC_SINKS);
  const strVal = (i, k = 0) => (S[i]?.strings?.[k] ? decode(S[i].strings[k]) : '');

  // owner of a function: the instance (C_INFO, C_ITEM ...) it belongs to, through choice functions
  const rootOwner = (i) => {
    let x = i;
    for (let k = 0; k < 20; k++) {
      const s = S[x];
      if (!s || s.type === 7) return x;
      const o = a.funcOwner.get(x);
      if (o == null || o < 0) return x;
      x = o;
    }
    return x;
  };
  // NPC display names (first literal assigned to C_NPC.NAME in each NPC instance)
  const npcName = new Map();
  const nameSink = a.byName.get('C_NPC.NAME')?.i;
  for (const u of a.uses) if (u.sink === nameSink && !npcName.has(u.owner)) { const s = [...u.syms][0]; npcName.set(u.owner, strVal(s)); }
  const hero = new Set(['OTHER', 'HERO'].map((n) => a.byName.get(n)?.i));

  // where each output unit and each literal is first used
  const firstUse = new Map(); // literal sym -> use
  for (const u of a.uses) for (const s of u.syms) if (S[s].strings && isLiteral(S[s]) && !firstUse.has(s)) firstUse.set(s, u);

  const itemKind = (inst) => {
    for (let p = inst, k = 0; p && k < 8; p = p.parent >= 0 ? S[p.parent] : null, k++) {
      const flag = a.memberSets.get(p.i)?.get('C_ITEM.MAINFLAG');
      if (flag) return ITEM_KINDS[flag] || 'Diğer eşyalar';
    }
    return 'Diğer eşyalar';
  };
  const infoOf = (owner) => { const r = rootOwner(owner); return S[r] && classOf(dat, S[r]) === 'C_INFO' ? r : null; };
  const npcFile = (npc) => {
    const inst = S[npc].name, nm = npcName.get(npc) || inst;
    return addFile(`dlg:${inst}`, 'dialog', `${nm} · ${inst}`, `${inst} ile konuşmalar (seçenekler, replikler, günlük notları)`, nm.toLowerCase() + inst);
  };
  const dialogFile = (info) => {
    const npc = a.npcOf.get(info);
    const inst = npc != null ? S[npc]?.name : null;
    if (!inst) {
      // ambient dialogues given to many NPCs at run time (INFO_BAU_2_..., INFO_FINDNPC_OC ...)
      const parts = S[info].name.replace(/^(INFO|DIA)_/, '').split('_');
      const num = parts.findIndex((p) => /^\d+$/.test(p));
      const key = parts.slice(0, num >= 0 && num < 3 ? num + 1 : Math.min(2, parts.length - 1) || 1).join('_');
      return addFile(`dlg:*${key}`, 'dialog', `Ortak · ${key}`, 'Oyunda birçok NPC\'ye verilen ortak diyaloglar', '~' + key.toLowerCase());
    }
    return npcFile(npc);
  };
  const ownerFile = (owner) => {
    const info = infoOf(owner);
    if (info != null) return { file: dialogFile(info), order: [S[info].address, 0] };
    const r = rootOwner(owner);
    const rs = S[r];
    const cls = rs ? classOf(dat, rs) : null;
    if (cls === 'C_ITEM') { const label = itemKind(rs); return { file: addFile(`item:${label}`, 'items', label, 'Eşya adları, açıklamaları ve yazıları', label), order: [rs.address, 0] }; }
    if (cls === 'C_NPC') return { file: addFile('npcnames', 'other', 'Karakter adları', 'NPC adları (C_NPC.name)', '1'), order: [rs.address, 0] };
    return { file: addFile('scripts', 'other', 'Diğer oyun metinleri', 'Ekran mesajları, bölüm başlıkları ve diğer betik metinleri', '3'), order: [rs?.address ?? 0, 0] };
  };

  // dialogue lines
  const ouByName = new Map(ou.lines.map((l) => [l.name.toUpperCase(), l]));
  const ouDone = new Set();
  // Lines of functions shared by several dialogues (or of helper functions) are placed by their name:
  // "Info_Saturas_BRINGFOCUS_14_01" -> dialogue INFO_SATURAS_BRINGFOCUS, "B_Gravo_..." -> Gravo's file.
  const infoByName = new Map(S.filter((x) => x.type === 7 && classOf(dat, x) === 'C_INFO').map((x) => [x.name, x.i]));
  const npcByToken = new Map();
  for (const npc of new Set(a.npcOf.values())) {
    if (!S[npc]) continue;
    for (const t of [(npcName.get(npc) || '').replace(/[^A-Za-z]/g, '').toUpperCase(), S[npc].name.split('_').pop()]) if (t && !npcByToken.has(t)) npcByToken.set(t, npc);
  }
  const guessInfo = (name) => {
    const parts = name.toUpperCase().split('_');
    for (let n = parts.length - 2; n >= 2; n--) { const i = infoByName.get(parts.slice(0, n).join('_')); if (i != null) return i; }
    return null;
  };
  for (const o of a.outputs) {
    const line = ouByName.get(o.ou.toUpperCase());
    if (!line || ouDone.has(line.name)) continue;
    ouDone.add(line.name);
    const info = infoOf(o.owner) ?? guessInfo(line.name);
    const tokenNpc = info == null ? npcByToken.get(line.name.split('_')[1]?.toUpperCase()) : null;
    const file = info != null ? dialogFile(info) : tokenNpc != null ? npcFile(tokenNpc) : ownerFile(o.owner).file;
    let speaker = null;
    if (o.speaker != null && hero.has(o.speaker)) speaker = 'Kahraman';
    else if (info != null) { const npc = a.npcOf.get(info); speaker = npcName.get(npc) || S[npc]?.name || null; }
    else if (speakerVoice(line.name) === '15') speaker = 'Kahraman';
    rows.push({ id: `ou:${line.name}`, text: decode(line.text.value), file, speaker, sort: [file, (info != null ? S[info].address : 0), o.pc] });
  }

  // script strings
  for (const s of S) {
    if (s.type !== 3 || !s.strings || !s.count || !(s.flags & 1)) continue;
    if (!s.name) continue;
    const literal = isLiteral(s);
    const used = a.edges.has(s.i);
    if (used && !shown(s.i)) continue;
    if (!used && (literal || !isEngineConst(s))) continue;
    for (let k = 0; k < s.count; k++) {
      const text = strVal(s.i, k);
      if (!text.trim() || (!used && !looksLikeText(text))) continue;
      const row = { id: symId('dat', s, k), text };
      if (literal) {
        const u = firstUse.get(s.i);
        if (!u) continue;
        const { file, order } = ownerFile(u.owner);
        row.file = file;
        row.sort = [file, order[0], u.pc];
        if (u.joined) row.note = 'Bu parça başka metinlerle (sayı, isim vb.) birleştirilerek gösterilir: baştaki ve sondaki boşlukları koru.';
        if (u.sink === a.byName.get('INFO_ADDCHOICE.PAR1')?.i || u.sink === a.byName.get('C_INFO.DESCRIPTION')?.i) row.speaker = 'Seçenek';
      } else if (used && topic(s.i)) {
        row.file = addFile('topics', 'log', 'Görev başlıkları', 'Günlükteki görev adları', '0');
        row.sort = [row.file, s.i, k];
        row.note = 'Görev başlığı: günlükte bu isimle gösterilir.';
      } else {
        const label = /^MOBNAME_/.test(s.name) ? 'Nesne adları' : 'Sabit metinler';
        row.file = addFile(label === 'Nesne adları' ? 'mobnames' : 'consts', 'other', label, label === 'Nesne adları' ? 'Sandık, kapı gibi kullanılabilir nesnelerin adları' : 'Durum ekranı, büyü/yetenek adları, ticaret ve diğer sabitler', label === 'Nesne adları' ? '2' : '0');
        row.sort = [row.file, s.i, k];
        if (s.count > 1) row.key = `${s.name}[${k}]`;
      }
      if (/\|/.test(text)) row.note = (row.note ? row.note + ' ' : '') + '"|" işaretleri seçenekleri ayırır; aynı sayıda bırak.';
      row.key = row.key || (literal ? null : s.name);
      rows.push(row);
    }
  }

  // ---------- MENU.DAT ----------
  if (menu) {
    const m = analyzeCode(menu);
    const mShown = reachingSinks(menu, m.edges, MENU_SINKS);
    const mFirst = new Map();
    for (const u of m.uses) for (const s of u.syms) if (!mFirst.has(s)) mFirst.set(s, u);
    const file = addFile('menu', 'menu', 'Menüler', 'Ana menü, ayarlar, kayıt ekranları', '0');
    for (const s of menu.syms) {
      if (s.type !== 3 || !s.strings || !s.count || !(s.flags & 1) || !s.name) continue;
      const used = m.edges.has(s.i);
      if (used && !mShown(s.i)) continue;
      if (!used && (isLiteral(s) || !isEngineConst(s) || !/^MENU_TEXT/.test(s.name))) continue;
      for (let k = 0; k < s.count; k++) {
        const text = decode(s.strings[k]);
        if (!text.trim()) continue;
        const u = mFirst.get(s.i);
        const owner = u ? menu.syms[u.owner]?.name : s.name;
        const row = { id: symId('menu', s, k), text, file, key: owner, sort: [file, u ? u.pc : 1e9, s.i] };
        if (/[|#]/.test(text)) row.note = '"|" (ve "#") işaretleri seçenekleri ayırır; aynı sayıda bırak.';
        rows.push(row);
      }
    }
  }

  // ---------- output units not used by any script line (SVM, ambient talk) ----------
  for (const l of ou.lines) {
    if (ouDone.has(l.name)) continue;
    ouDone.add(l.name);
    const svm = /^SVM_(\d+)_/i.exec(l.name);
    const file = svm
      ? addFile(`svm:${svm[1].padStart(2, '0')}`, 'svm', `Ses ${svm[1]}`, `SVM_${svm[1]}: bu sesi kullanan NPC'lerin ortak replikleri (selam, uyarı, kavga)`, svm[1].padStart(3, '0'))
      : addFile('ou:other', 'other', 'Diğer replikler', 'Betiklerde doğrudan geçmeyen konuşma satırları', '4');
    rows.push({ id: `ou:${l.name}`, text: decode(l.text.value), file, sort: [file, 0, rows.length] });
  }

  rows.sort((x, y) => (x.sort[0] < y.sort[0] ? -1 : x.sort[0] > y.sort[0] ? 1 : x.sort[1] - y.sort[1] || x.sort[2] - y.sort[2]));
  for (const r of rows) delete r.sort;
  const GROUP_ORDER = ['dialog', 'svm', 'items', 'log', 'other', 'menu'];
  const fileList = [...files.values()].sort((x, y) => GROUP_ORDER.indexOf(x.group) - GROUP_ORDER.indexOf(y.group)
    || String(x.order).localeCompare(String(y.order), 'tr'));
  return { rows, files: fileList };
}
