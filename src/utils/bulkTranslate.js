// Bulk translation loop shared by the Dark Messiah / METAL GEAR editor and the automatic translator.
// It only drives the existing API call (translateKeyed) through a createFallbackRunner.
import { translateKeyed } from './geminiApi';

// Source text per request. ~40k characters stays far below Gemini's output limit even after
// Turkish expansion, so almost every file is translated in a single request.
const MAX_CHUNK_CHARS = 40000;
const MAX_CHUNK_ITEMS = 1500;
const MIN_SPLIT = 20;

// Row IDs sent to the API are the row's position inside its request ("r0", "r1", ...).
export const toEntries = (chunk) => chunk.map((b, k) => ({ id: 'r' + k, text: b.original }));

// items = [{ id, key, original }]
export function splitIntoChunks(list) {
  const chunks = [];
  let current = [];
  let size = 0;
  for (const it of list) {
    const len = it.original.length + (it.key || '').length + 8;
    if (current.length && (size + len > MAX_CHUNK_CHARS || current.length >= MAX_CHUNK_ITEMS)) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(it);
    size += len;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

// Translates `items` in as few requests as possible. Rows are sent with IDs and answers are matched by
// ID, so a skipped row can never shift the others. A cut-off JSON answer is re-sent as two halves; rows
// the model skipped are re-sent on their own (at most twice), then left untranslated.
//
//   runner         createFallbackRunner (keeps its key/model position between requests)
//   onTranslated   (Map itemId -> translation) after each answer
//   onProgress     ({ done, total, requests })
//   shouldStop     () => true to stop; getSignal() => AbortSignal for the running request
//
// Returns { done, skipped: items[], failed: count (every key/model failed), stopped, usage }.
//   thinking       optional thinking level sent with every request (see geminiApi generate())
//   contextFor     optional (chunk) => string: read-only context sent with a request, where row k of the
//                  chunk is "r<k>" (e.g. the whole scene the rows belong to)
export async function translateRowsInBulk(items, { runner, prompt, glossary = [], contextFor, thinking, shouldStop = () => false, getSignal = () => undefined, onTranslated = () => {}, onProgress = () => {} }) {
  const usage = { input: 0, output: 0, thoughts: 0, total: 0, requests: 0 };
  const total = items.length;
  let done = 0;
  let requests = 0;
  let failed = 0;
  const skipped = [];
  const retries = new Map();

  const requestChunk = async (chunk) => {
    const canSplit = chunk.length > MIN_SPLIT;
    const entries = toEntries(chunk);
    const context = contextFor ? contextFor(chunk) : '';
    const r = await runner.run(
      (key, model) => translateKeyed(entries, key, prompt, model, glossary, getSignal(), context, thinking),
      {
        shouldStop,
        // A cut-off JSON answer means the request was too big, not that the key/model is broken.
        onError: (err) => (canSplit && /JSON/i.test(err.message) ? 'abort' : undefined),
      },
    );
    if (r.error) return 'split';
    if (!r.ok) return null;
    const res = r.value;
    if (res.usage) {
      usage.input += res.usage.promptTokenCount || 0;
      usage.output += res.usage.candidatesTokenCount || 0;
      usage.thoughts += res.usage.thoughtsTokenCount || 0;
      usage.total += res.usage.totalTokenCount || 0;
      usage.requests++;
    }
    return new Map(chunk.flatMap((b, k) => (res.has('r' + k) ? [[b.id, res.get('r' + k)]] : [])));
  };

  const queue = splitIntoChunks(items);
  onProgress({ done, total, requests });
  while (queue.length && !shouldStop()) {
    const chunk = queue.shift();
    requests++;
    onProgress({ done, total, requests });
    const res = await requestChunk(chunk);
    if (res === 'split') {
      const mid = Math.ceil(chunk.length / 2);
      queue.unshift(chunk.slice(0, mid), chunk.slice(mid));
    } else if (res) {
      if (res.size) onTranslated(res);
      done += res.size;
      const again = [];
      for (const b of chunk.filter((x) => !res.has(x.id))) {
        const n = (retries.get(b.id) || 0) + 1;
        retries.set(b.id, n);
        if (n <= 2) again.push(b);
        else { skipped.push(b); done++; }
      }
      if (again.length) queue.unshift(again);
    } else if (!shouldStop()) {
      // Every key and model failed (usually quota or network): stop instead of burning more requests.
      failed = total - done;
      break;
    }
    onProgress({ done, total, requests });
  }
  return { done, skipped, failed, stopped: shouldStop(), usage };
}
