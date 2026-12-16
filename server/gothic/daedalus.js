// Gothic compiled Daedalus scripts (_work/data/scripts/_compiled/GOTHIC.DAT, MENU.DAT).
//
// File = [u8 version][u32 n][u32 sortTable[n]][n symbols][u32 codeSize][code]
// Symbol = [u32 named][name '\n' if named][u32 offset/rtype][u32 props][5 x u32 code span]
//          [values when not a class member][i32 parent]
//   props: count = bits 0-11, type = bits 12-15 (1 float, 2 int, 3 string, 4 class, 5 func, 6 prototype,
//   7 instance), flags = bits 16-21 (1 const, 2 return, 4 class member, 8 external, 16 merged)
//   string values are '\n' terminated, so a value can change length without touching anything else:
//   code addresses and symbol indexes stay the same.
//
// The scripts hold both the text the player reads and technical strings (waypoints, animations, file names,
// output unit names). Which is which is worked out from the byte code: a string is shown to the player when its
// value ends up in one of the SINKS below (directly, through script function parameters, variables or
// ConcatStrings). String literals are separate symbols named "\xFF<number>", one per place they are used.

const T_STRING = 3, T_FUNC = 5, T_PROTO = 6, T_INST = 7;
const F_CONST = 1, F_RETURN = 2, F_MEMBER = 4, F_EXTERNAL = 8;

export function parseDat(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let o = 0;
  const u32 = () => { const v = b.readUInt32LE(o); o += 4; return v; };
  const i32 = () => { const v = b.readInt32LE(o); o += 4; return v; };
  const line = () => { const e = b.indexOf(10, o); if (e < 0) throw new Error('Bozuk DAT dosyası (dize sonu yok).'); const s = b.subarray(o, e); o = e + 1; return s; };
  const version = b[o++];
  const n = u32();
  const sortStart = o;
  o += 4 * n;
  const syms = [];
  for (let i = 0; i < n; i++) {
    const start = o;
    const named = u32();
    const name = named ? line().toString('latin1') : '';
    const offset = u32(), props = u32();
    const s = { i, name, offset, count: props & 0xfff, type: (props >> 12) & 0xf, flags: (props >> 16) & 0x3f };
    o += 20; // code span
    const head = [start, o];
    if (!(s.flags & F_MEMBER)) {
      if (s.type === 1 || s.type === 2) o += 4 * s.count;
      else if (s.type === T_STRING) { s.strings = []; for (let k = 0; k < s.count; k++) s.strings.push(line()); }
      else if (s.type === 4) o += 4;
      else if (s.type === T_FUNC || s.type === T_PROTO || s.type === T_INST) s.address = i32();
    }
    s.parent = i32();
    s.head = head; // bytes before the values
    s.tail = [o - 4, o]; // parent
    s.valStart = head[1];
    s.valEnd = o - 4;
    syms.push(s);
  }
  const codeSize = u32();
  const code = b.subarray(o, o + codeSize);
  o += codeSize;
  if (o !== b.length) throw new Error('Tanınmayan DAT dosyası (sonda fazladan veri).');
  return { version, buf: b, sortStart, syms, code, codeStart: o - codeSize };
}

// values: Map(symbolIndex -> [Buffer per array element]) for string symbols to change.
export function buildDat(dat, values) {
  const parts = [dat.buf.subarray(0, 1 + 4 + 4 * dat.syms.length)];
  for (const s of dat.syms) {
    const v = values.get(s.i);
    if (!v) { parts.push(dat.buf.subarray(s.head[0], s.tail[1])); continue; }
    if (s.type !== T_STRING || !s.strings || v.length !== s.strings.length) throw new Error(`Değiştirilemeyen sembol: ${s.name}`);
    parts.push(dat.buf.subarray(s.head[0], s.head[1]));
    for (const str of v) {
      if (str.includes(10)) throw new Error(`Metinde satır sonu olamaz: ${s.name}`);
      parts.push(str, Buffer.of(10));
    }
    parts.push(dat.buf.subarray(s.tail[0], s.tail[1]));
  }
  parts.push(dat.buf.subarray(dat.codeStart - 4));
  return Buffer.concat(parts);
}

export const isLiteral = (s) => s.name.charCodeAt(0) === 0xff;

// Opcodes with an operand.
const OP_ARG4 = new Set([61, 62, 64, 65, 67, 75, 76, 80]);
const OP = { RET: 60, CALL: 61, CALLEXTERN: 62, PUSHINT: 64, PUSHVAR: 65, PUSHINST: 67, ASSIGNSTR: 70, ASSIGNFUNC: 72, ASSIGN: 9, JUMPF: 76, ARRAYVAR: 245 };

// Walks the byte code once with a small stack model. Returns
//   edges: Map(sym -> Set(sym)) string value flows (value -> variable / parameter / member / function result)
//   uses:  [{ pc, owner, syms, sink }] every place a string value is stored or passed
//   outputs: [{ pc, owner, ou, speaker }] AI_Output calls (ou = output unit name)
//   funcOwner: Map(func -> instance/function that refers to it), npcOf: Map(C_INFO instance -> npc instance)
export function analyzeCode(dat) {
  const S = dat.syms, c = dat.code;
  const byName = new Map(S.map((s) => [s.name, s]));
  const starts = S.filter((s) => (s.type === T_FUNC || s.type === T_PROTO || s.type === T_INST) && !(s.flags & (F_EXTERNAL | F_MEMBER)) && s.address >= 0)
    .sort((a, b) => a.address - b.address);
  const byAddr = new Map();
  for (const s of starts) if (!byAddr.has(s.address)) byAddr.set(s.address, s);
  const concat = byName.get('CONCATSTRINGS')?.i;
  const aiOutput = byName.get('AI_OUTPUT')?.i;
  const addChoice = byName.get('INFO_ADDCHOICE')?.i;
  const infoNpc = byName.get('C_INFO.NPC')?.i;

  const edges = new Map();
  const isStr = (i) => S[i].type === T_STRING || (S[i].type === T_FUNC && S[i].offset === T_STRING);
  const edge = (a, b) => { if (!isStr(a)) return; let e = edges.get(a); if (!e) edges.set(a, e = new Set()); e.add(b); };
  const uses = [], outputs = [], funcOwner = new Map(), npcOf = new Map(), choiceOrder = [];
  const callers = new Map(); // script function -> Set(owner) calling it
  const memberSets = new Map(); // owner -> Map(member name -> name of the constant assigned to it)
  const EMPTY = { syms: new Set() };

  let pc = 0, fi = 0, cur = null, st = [];
  const pop = () => (st.length ? st.pop() : EMPTY);
  while (pc < c.length) {
    while (fi < starts.length && starts[fi].address <= pc) { cur = starts[fi++]; st = []; }
    const at = pc;
    const op = c[pc++];
    let arg = 0;
    if (OP_ARG4.has(op)) { arg = c.readInt32LE(pc); pc += 4; } else if (op === OP.ARRAYVAR) { arg = c.readUInt32LE(pc); pc += 5; }
    const owner = cur ? cur.i : -1;
    if (op <= 8 || (op >= 11 && op <= 18)) { pop(); pop(); st.push(EMPTY); }
    else if (op === OP.ASSIGN) {
      const t = pop(), v = pop();
      if (infoNpc != null && t.sym === infoNpc && v.int != null) npcOf.set(owner, v.int);
      if (t.sym != null && S[t.sym].flags & F_MEMBER && v.sym != null && S[v.sym].flags & F_CONST) {
        let m = memberSets.get(owner); if (!m) memberSets.set(owner, m = new Map());
        if (!m.has(S[t.sym].name)) m.set(S[t.sym].name, S[v.sym].name);
      }
    } else if ((op >= 19 && op <= 22) || op === 71 || op === 73 || op === 74) { pop(); pop(); }
    else if (op === OP.ASSIGNFUNC) {
      pop(); const v = pop();
      if (v.int != null && S[v.int] && !funcOwner.has(v.int)) funcOwner.set(v.int, owner);
    } else if (op === OP.ASSIGNSTR) {
      const t = pop(), v = pop();
      for (const s of v.syms) for (const x of t.syms) edge(s, x);
      if (v.syms.size && t.sym != null) uses.push({ pc: at, owner, syms: v.syms, sink: t.sym, joined: !!v.joined });
    } else if (op >= 30 && op <= 33) { pop(); st.push(EMPTY); }
    else if (op === OP.RET) {
      if (cur && cur.flags & F_RETURN) {
        const v = pop();
        for (const s of v.syms) edge(s, cur.i);
        if (v.syms.size) uses.push({ pc: at, owner, syms: v.syms, sink: cur.i, joined: !!v.joined });
      }
    } else if (op === OP.CALL || op === OP.CALLEXTERN) {
      const f = op === OP.CALL ? byAddr.get(arg) : S[arg];
      if (!f) continue;
      const n = f.type === T_FUNC ? f.count : 0;
      const args = [];
      for (let k = 0; k < n; k++) args.unshift(pop());
      if (f.i === concat) { st.push({ syms: new Set([...args[0].syms, ...args[1].syms]), joined: true }); continue; }
      args.forEach((a, k) => {
        const p = f.i + 1 + k;
        for (const s of a.syms) edge(s, p);
        if (a.syms.size) uses.push({ pc: at, owner, syms: a.syms, sink: p, joined: !!a.joined });
      });
      if (f.i === aiOutput && args.length === 3) {
        const lit = [...args[2].syms].find((s) => S[s].strings);
        if (lit != null) outputs.push({ pc: at, owner, ou: S[lit].strings[0].toString('latin1'), speaker: [...args[0].syms][0] ?? null });
      }
      if (f.i === addChoice && args.length === 3 && args[2].int != null) {
        if (!funcOwner.has(args[2].int)) funcOwner.set(args[2].int, owner);
        choiceOrder.push({ pc: at, owner, func: args[2].int });
      }
      if (op === OP.CALL) { let cs = callers.get(f.i); if (!cs) callers.set(f.i, cs = new Set()); cs.add(owner); }
      if (f.flags & F_RETURN) st.push({ syms: new Set([f.i]) });
    } else if (op === OP.PUSHINT) st.push({ syms: new Set(), int: arg });
    else if (op === OP.PUSHVAR || op === OP.PUSHINST || op === OP.ARRAYVAR) st.push({ syms: new Set([arg]), sym: arg, int: op === OP.PUSHINST ? arg : undefined });
    else if (op === OP.JUMPF) pop();
  }
  // a helper function called from one place only belongs to its caller (e.g. a dialogue's sub-functions)
  for (const [f, cs] of callers) if (cs.size === 1 && !funcOwner.has(f)) { const o = [...cs][0]; if (o !== f) funcOwner.set(f, o); }
  return { edges, uses, outputs, funcOwner, npcOf, choiceOrder, memberSets, byName };
}

// Symbols (by index) whose string value reaches one of `sinks` (symbol names).
export function reachingSinks(dat, edges, sinks) {
  const S = dat.syms;
  const memo = new Map();
  const visit = (i, stack) => {
    if (memo.has(i)) return memo.get(i);
    if (stack.has(i)) return false;
    if (sinks.has(S[i].name)) { memo.set(i, true); return true; }
    stack.add(i);
    let r = false;
    for (const t of edges.get(i) || []) if (visit(t, stack)) { r = true; break; }
    stack.delete(i);
    memo.set(i, r);
    return r;
  };
  return (i) => visit(i, new Set());
}

// Class of an instance / prototype symbol (e.g. "C_ITEM"), or null.
export function classOf(dat, s) {
  let p = s;
  for (let k = 0; k < 8 && p; k++) {
    if (p.type === 4) return p.name;
    p = p.parent >= 0 ? dat.syms[p.parent] : null;
  }
  return null;
}
