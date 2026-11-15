import { useState, useRef, useEffect } from 'react';
import { Search, Loader2, FileText, X } from 'lucide-react';

const MAX_RESULTS = 300;
const lower = (s) => (s || '').toLocaleLowerCase('tr');

// Part of `text` around the first match, with the match marked.
function Snippet({ text, q }) {
  const i = q ? lower(text).indexOf(q) : -1;
  if (i < 0) return <span>{text.length > 140 ? text.slice(0, 140) + '…' : text}</span>;
  const start = Math.max(0, i - 50);
  const end = Math.min(text.length, i + q.length + 80);
  return (
    <span>
      {start > 0 && '…'}{text.slice(start, i)}
      <mark className="bg-yellow-200 rounded px-0.5">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length, end)}{end < text.length && '…'}
    </span>
  );
}

// Searches every file of a game for a text in the original or the translation.
//   files: [{ id, label }]   openFile(f) -> { items: [{ id, key, original, translation }] }
//   onOpen(file, itemId): show that row in the editor
export default function GlobalSearch({ files, openFile, onOpen, disabled, accent = 'red' }) {
  const [query, setQuery] = useState('');
  const [state, setState] = useState(null); // { q, results, done, total, truncated, running }
  const [open, setOpen] = useState(false);
  const runRef = useRef(0);
  const boxRef = useRef(null);

  useEffect(() => {
    const close = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const search = async (e) => {
    e?.preventDefault();
    const q = lower(query.trim());
    if (!q || disabled) return;
    const run = ++runRef.current;
    const results = [];
    setOpen(true);
    setState({ q, results: [], done: 0, total: files.length, truncated: false, running: true });
    for (let n = 0; n < files.length; n++) {
      const f = files[n];
      let items = [];
      try { items = (await openFile(f)).items; } catch (err) { console.error(err); }
      if (run !== runRef.current) return; // a newer search started
      for (const it of items) {
        const inOriginal = lower(it.original).includes(q) || lower(it.key).includes(q);
        const inTranslation = lower(it.translation).includes(q);
        if (inOriginal || inTranslation) results.push({ file: f, item: it, inOriginal, inTranslation });
        if (results.length >= MAX_RESULTS) break;
      }
      const truncated = results.length >= MAX_RESULTS;
      setState({ q, results: [...results], done: n + 1, total: files.length, truncated, running: !truncated && n + 1 < files.length });
      if (truncated) return;
    }
  };

  const clear = () => { runRef.current++; setQuery(''); setState(null); setOpen(false); };
  const ring = accent === 'blue' ? 'focus:ring-blue-500' : 'focus:ring-red-500';

  return (
    <div ref={boxRef} className="relative mr-2">
      <form onSubmit={search} className="relative flex items-center">
        <Search size={14} className="absolute left-2.5 text-gray-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => state && setOpen(true)}
          placeholder={disabled ? 'Arama için çalışma klasörünü açın' : 'Tüm dosyalarda ara (orijinal ve çeviri)...'}
          disabled={disabled}
          className={`w-80 border border-gray-300 rounded-md pl-8 pr-16 py-1.5 text-xs outline-none focus:ring-2 ${ring} bg-gray-50 focus:bg-white disabled:opacity-50`}
        />
        <div className="absolute right-1.5 flex items-center gap-1">
          {query && <button type="button" onClick={clear} className="text-gray-400 hover:text-gray-600 p-0.5"><X size={12} /></button>}
          <button type="submit" disabled={disabled || !query.trim()} className="bg-gray-800 hover:bg-gray-900 text-white px-2 py-0.5 rounded text-[11px] font-medium disabled:opacity-40">
            Ara
          </button>
        </div>
      </form>

      {open && state && (
        <div className="absolute right-0 mt-2 w-[32rem] max-h-[70vh] bg-white border border-gray-200 rounded-lg shadow-xl z-50 flex flex-col overflow-hidden">
          <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-gray-700 flex items-center gap-1.5">
              {state.running && <Loader2 size={12} className="animate-spin" />}
              {state.results.length}{state.truncated ? '+' : ''} sonuç
              {state.running && <span className="font-normal text-gray-500">· {state.done}/{state.total} dosya tarandı</span>}
              {state.truncated && <span className="font-normal text-gray-500">· ilk {MAX_RESULTS} gösteriliyor, aramayı daraltın</span>}
            </span>
            <button onClick={() => setOpen(false)} className="text-gray-400 hover:text-gray-600"><X size={14} /></button>
          </div>
          <div className="overflow-y-auto divide-y divide-gray-100">
            {state.results.map(({ file, item, inOriginal, inTranslation }) => (
              <button
                key={`${file.id}\u0000${item.id}`}
                onClick={() => { setOpen(false); onOpen(file, item.id); }}
                className="w-full text-left px-3 py-2 hover:bg-gray-50 text-xs flex flex-col gap-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-gray-800 min-w-0">
                    <FileText size={13} className="shrink-0 text-gray-400" />
                    <span className="truncate">{file.label || file.id}</span>
                  </span>
                  <span className="text-[10px] font-mono text-gray-400 truncate max-w-[45%]" title={item.key}>{item.key}</span>
                </div>
                <div className="text-gray-600 break-words">
                  <span className="font-medium text-gray-500">Orijinal: </span>
                  <Snippet text={item.original} q={inOriginal ? state.q : null} />
                </div>
                {item.translation && (
                  <div className="text-green-700 break-words">
                    <span className="font-medium">Çeviri: </span>
                    <Snippet text={item.translation} q={inTranslation ? state.q : null} />
                  </div>
                )}
              </button>
            ))}
            {!state.running && state.results.length === 0 && (
              <div className="p-6 text-center text-xs text-gray-500">Hiçbir dosyada bulunamadı.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
