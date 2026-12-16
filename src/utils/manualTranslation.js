// "Subscription patch" (utils/patchTypes.js): translating by hand in the Gemini app instead of the API.
// The request is the same text the API would get (buildKeyedRequest); it is copied to the clipboard and
// remembered as "pending" (its row IDs, per game and file). The answer is pasted back and matched to the
// rows by the same keys ("r0", "r1", ...). The UI is components/shared/ManualTranslateBar.jsx.
import { buildKeyedRequest } from './geminiApi';
import { splitIntoChunks, toEntries } from './bulkTranslate';

// The first request (chunk) for `rows`, as plain text: { text, ids, rows: total rows, parts: number of chunks }.
// opts: { prompt, model, glossary, contextFor, thinking } as for the API.
export function buildManualRequest(rows, { prompt, model, glossary = [], contextFor, thinking } = {}) {
  const chunks = splitIntoChunks(rows);
  const chunk = chunks[0] || [];
  const r = buildKeyedRequest(toEntries(chunk), prompt, model, glossary, contextFor ? contextFor(chunk) : '', thinking);
  return { text: r.body.contents[0].parts[0].text, ids: chunk.map((b) => b.id), rows: rows.length, parts: chunks.length };
}

// ---- the pending request of a file (localStorage) ----
// `scope` is the game id; requests saved before it existed used only the file id.
const pendingKey = (scope, fileId) => `manual-request:${scope ? `${scope}:` : ''}${fileId || 'file'}`;

export function readPending(scope, fileId) {
  try {
    const v = localStorage.getItem(pendingKey(scope, fileId)) ?? (scope ? localStorage.getItem(pendingKey(null, fileId)) : null);
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}

export function writePending(scope, fileId, ids) {
  const p = { ids, at: Date.now() };
  try { localStorage.setItem(pendingKey(scope, fileId), JSON.stringify(p)); } catch { /* storage unavailable */ }
  return p;
}

export function clearPending(scope, fileId) {
  try {
    localStorage.removeItem(pendingKey(scope, fileId));
    if (scope) localStorage.removeItem(pendingKey(null, fileId));
  } catch { /* storage unavailable */ }
}

// Reads {"r0": "...", "r1": "..."} whose values may contain unescaped quotes: each value runs from its key to
// the last quote before the next `, "rN":` (or the closing brace). Returns null when no key is found.
export function parseLooseKeyed(text) {
  const keyRe = /"(r\d+)"\s*:\s*"/g;
  const keys = [...text.matchAll(keyRe)];
  if (!keys.length) return null;
  const out = {};
  keys.forEach((m, i) => {
    const start = m.index + m[0].length;
    const stop = i + 1 < keys.length ? keys[i + 1].index : text.length;
    const chunk = text.slice(start, stop);
    const end = chunk.lastIndexOf('"');
    if (end < 0) return;
    const raw = chunk.slice(0, end);
    let value;
    try { value = JSON.parse(`"${raw.replace(/\\"/g, '"').replace(/"/g, '\\"')}"`); } // bare and escaped quotes alike
    catch { value = raw.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\'); }
    out[m[1]] = value;
  });
  return out;
}

// The answer as Gemini wrote it (code fences and any text around the JSON object are skipped) -> Map of
// row id -> translation for the pending `ids`. `isKnownId` drops rows that are no longer in the file.
// Throws an Error with a message for the user when nothing can be read.
export function parseManualAnswer(answer, ids, isKnownId = () => true) {
  const t = answer.trim().replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```\s*$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('Cevapta bir JSON nesnesi bulunamadı.');
  let parsed;
  try {
    parsed = JSON.parse(t.slice(a, b + 1));
  } catch (err) {
    // Chat apps often show (and copy) the answer with the backslashes of \" removed, so quotes inside a
    // text are bare. The keys are known ("r0", "r1", ...): split at them and read each value on its own.
    parsed = parseLooseKeyed(t.slice(a, b + 1));
    if (!parsed) throw new Error('Cevap okunamadı (JSON bozuk): ' + err.message);
  }
  const map = new Map();
  ids.forEach((id, k) => {
    const v = parsed['r' + k];
    if (typeof v === 'string' && v.trim() && isKnownId(id)) map.set(id, v);
  });
  if (!map.size) throw new Error('Cevaptaki anahtarlar bu isteğin satırlarıyla eşleşmedi.');
  return map;
}
