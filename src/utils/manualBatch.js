// Subscription patch, many files at once: the untranslated rows of consecutive files are put into ONE
// request (same format as the API request: keys "r0", "r1", ... numbered across all files), the answer is
// pasted back once and every file gets its rows. The UI is components/shared/ManualBatchPanel.jsx.
import { buildKeyedRequest } from './geminiApi';

const SEP = '\u0001'; // fileId SEP rowId in the pending list

const rowCost = (it) => it.original.length + (it.key || '').length + 8;

// files: [{ file, items, todo, contextFor? }] in order. Takes whole files while the rows to translate stay
// within `maxChars` (a first file that alone is larger is cut at the budget). Returns the parts used.
export function pickBatch(files, maxChars) {
  const out = [];
  let size = 0;
  for (const f of files) {
    if (!f.todo.length) continue;
    const cost = f.todo.reduce((s, it) => s + rowCost(it), 0);
    if (out.length && size + cost > maxChars) break;
    if (!out.length && cost > maxChars) {
      const part = [];
      let s = 0;
      for (const it of f.todo) { if (part.length && s + rowCost(it) > maxChars) break; part.push(it); s += rowCost(it); }
      out.push({ ...f, todo: part, cut: true });
      size = s;
      break;
    }
    out.push(f);
    size += cost;
  }
  return { parts: out, chars: size };
}

// One request for the picked parts: { text, ids (pending list), rows, files }.
// Each file's own context (contextFor) is kept, with its [rN] markers renumbered to the global keys.
export function buildBatchRequest(parts, { prompt, model, glossary = [], thinking }) {
  const entries = [];
  const ids = [];
  const sections = [];
  parts.forEach((p, n) => {
    const offset = entries.length;
    p.todo.forEach((it, k) => { entries.push({ id: 'r' + (offset + k), text: it.original }); ids.push(p.file.id + SEP + it.id); });
    const range = `r${offset}–r${offset + p.todo.length - 1}`;
    let ctx = p.contextFor ? p.contextFor(p.items, p.todo) : '';
    ctx = ctx.replace(/\[r(\d+)\]/g, (_, k) => `[r${offset + Number(k)}]`);
    sections.push(`### FILE ${n + 1}: ${p.file.label} (rows ${range})${ctx ? '\n' + ctx : ''}`);
  });
  const context = `This request contains rows of ${parts.length} separate files of the game. Each file below has its own context; translate every row in the context of its own file only.\n\n${sections.join('\n\n')}`;
  const r = buildKeyedRequest(entries, prompt, model, glossary, context, thinking);
  return { text: r.body.contents[0].parts[0].text, ids, rows: entries.length, files: parts.length };
}

// pending ids -> Map(fileId -> Map(rowIndexKey... )) helpers
export const splitPendingId = (s) => { const i = s.indexOf(SEP); return { fileId: s.slice(0, i), id: s.slice(i + 1) }; };

const KEY = (scope) => `manual-batch:${scope || 'game'}`;
export function readBatchPending(scope) {
  try { const v = localStorage.getItem(KEY(scope)); return v ? JSON.parse(v) : null; } catch { return null; }
}
export function writeBatchPending(scope, data) {
  const p = { ...data, at: Date.now() };
  try { localStorage.setItem(KEY(scope), JSON.stringify(p)); } catch { /* storage unavailable */ }
  return p;
}
export function clearBatchPending(scope) {
  try { localStorage.removeItem(KEY(scope)); } catch { /* storage unavailable */ }
}
