// Subscription patch: one request for many files ("Toplu İstek"). Untranslated rows of the files from
// `start` on are gathered up to a character budget, copied as one request, and the pasted answer is
// distributed to the files and saved. Logic: utils/manualBatch.js; answer parsing: utils/manualTranslation.js.
import { useState, useEffect, useMemo } from 'react';
import { Layers, ClipboardCopy, ClipboardPaste, Loader2, X, ArrowRight } from 'lucide-react';
import { pickBatch, buildBatchRequest, splitPendingId, readBatchPending, writeBatchPending, clearBatchPending } from '../../utils/manualBatch';
import { parseManualAnswer } from '../../utils/manualTranslation';
import { accentOf } from './theme';

const fmt = (n) => Number(n || 0).toLocaleString('tr-TR');
const BUDGET_KEY = 'manual-batch-budget';

export default function ManualBatchPanel({
  scope, files = [], groups = {}, stats = {}, initialFileId = null, openFile,
  isTranslatable = (item) => !!item.original.trim(),
  needsTranslation = (item) => !item.translation.trim(),
  promptFor, glossaryFor = () => [], ai, onFileSaved = () => {}, accent = 'red',
}) {
  const a = accentOf(accent);
  const firstIndex = Math.max(0, files.findIndex((f) => f.id === initialFileId));
  const [startId, setStartId] = useState(files[firstIndex]?.id || '');
  const [endId, setEndId] = useState(files[files.length - 1]?.id || '');
  const [budget, setBudget] = useState(() => Number(localStorage.getItem(BUDGET_KEY)) || 40000);
  const [pending, setPending] = useState(() => readBatchPending(scope));
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [copyText, setCopyText] = useState(null); // request text when the automatic copy failed

  useEffect(() => { setPending(readBatchPending(scope)); }, [scope]);
  useEffect(() => {
    if (!files.some((f) => f.id === startId)) setStartId(files[firstIndex]?.id || '');
    if (!files.some((f) => f.id === endId)) setEndId(files[files.length - 1]?.id || '');
  }, [files]); // eslint-disable-line react-hooks/exhaustive-deps

  const startIndex = files.findIndex((f) => f.id === startId);
  const endIndex = files.findIndex((f) => f.id === endId);
  const range = useMemo(() => (startIndex >= 0 && endIndex >= startIndex ? files.slice(startIndex, endIndex + 1) : []), [files, startIndex, endIndex]);
  const label = (f) => `${f.group && groups[f.group] ? groups[f.group].title + ' · ' : ''}${f.label}`;
  const optionLabel = (f) => { const s = stats[f.id]; return `${label(f)}${s?.total ? ` · %${Math.round((s.translated / s.total) * 100)}` : ''}`; };

  const copyRequest = async () => {
    if (pending && !confirm(`Yapıştırılmamış bir toplu istek var (${pending.ids.length} satır, ${pending.files} dosya). Yerine yenisi hazırlansın mı?`)) return;
    setBusy('copy');
    setMessage(null);
    try {
      // open files in order until the budget is full (files without untranslated rows are skipped)
      const loaded = [];
      let chars = 0;
      let prompt0 = null;
      for (const f of range) {
        // one request has one prompt: stop at a file whose format rules differ (e.g. MGS1 codec vs subtitles)
        const pr = promptFor(f);
        if (prompt0 !== null && pr !== prompt0) break;
        const { items, contextFor } = await openFile(f);
        const todo = items.filter((it) => isTranslatable(it) && needsTranslation(it));
        if (!todo.length) continue;
        prompt0 = pr;
        loaded.push({ file: f, items, todo, contextFor });
        chars += todo.reduce((s, it) => s + it.original.length + (it.key || '').length + 8, 0);
        if (chars > budget) break;
      }
      const { parts } = pickBatch(loaded, budget);
      if (!parts.length) { setMessage({ type: 'info', text: 'Seçilen aralıkta çevrilmemiş satır yok.' }); return; }
      const r = buildBatchRequest(parts, { prompt: promptFor(parts[0].file), model: ai.model, glossary: glossaryFor(parts[0].file), thinking: ai.thinking });
      const last = parts[parts.length - 1];
      setPending(writeBatchPending(scope, { ids: r.ids, files: r.files, labels: parts.map((p) => p.file.label), lastFileId: last.file.id, cut: !!last.cut }));
      const what = `${r.files} dosya, ${fmt(r.rows)} satır, ${fmt(r.text.length)} karakter (${parts[0].file.label} → ${last.file.label}${last.cut ? ', son dosyanın bir kısmı' : ''})`;
      // Reading many files can take longer than the browser allows a click to write to the clipboard:
      // then the request is kept and copied by a second click.
      let copied = true;
      try { await navigator.clipboard.writeText(r.text); } catch { copied = false; }
      setCopyText(copied ? null : r.text);
      setMessage(copied
        ? { type: 'success', text: `İstek panoya kopyalandı: ${what}. Gemini'ye yapıştırın, cevabı "Cevabı Yapıştır" ile geri getirin.` }
        : { type: 'info', text: `İstek hazır: ${what}. Tarayıcı panoya otomatik yazmaya izin vermedi; "Panoya Kopyala" ile kopyalayın.` });
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setBusy('');
    }
  };

  const applyAnswer = async () => {
    let map;
    try {
      map = parseManualAnswer(pasteText, pending.ids);
    } catch (err) {
      return alert(err.message);
    }
    setBusy('paste');
    try {
      const byFile = new Map();
      for (const [key, tr] of map) {
        const { fileId, id } = splitPendingId(key);
        if (!byFile.has(fileId)) byFile.set(fileId, new Map());
        byFile.get(fileId).set(id, tr);
      }
      let rows = 0;
      for (const [fileId, got] of byFile) {
        const f = files.find((x) => x.id === fileId);
        if (!f) continue;
        const { items, save } = await openFile(f); // fresh copy: an earlier file may share translations
        const next = items.map((it) => (got.has(it.id) && needsTranslation(it) ? { ...it, translation: got.get(it.id), reviewed: true } : it));
        await save(next);
        const tr = next.filter(isTranslatable);
        onFileSaved(f, { total: tr.length, translated: tr.filter((it) => it.translation.trim()).length });
        rows += [...got.keys()].filter((id) => items.some((it) => it.id === id)).length;
      }
      const missing = pending.ids.length - map.size;
      const lastIdx = files.findIndex((f) => f.id === pending.lastFileId);
      clearBatchPending(scope);
      setPending(null);
      setCopyText(null);
      setPasteOpen(false);
      setPasteText('');
      // next request starts where this one ended
      if (lastIdx >= 0) {
        const next = pending.cut ? files[lastIdx] : files[lastIdx + 1];
        if (next && files.indexOf(next) <= endIndex) setStartId(next.id);
      }
      setMessage({ type: 'success', text: `${byFile.size} dosyaya ${fmt(rows)} satır yerleştirildi ve kaydedildi${missing ? `; ${missing} satır cevapta yoktu (boş kaldı, sonraki istekte tekrar gelir)` : ''}. Başlangıç bir sonraki dosyaya kaydırıldı.` });
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setBusy('');
    }
  };

  const copyAgain = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopyText(null);
      setMessage({ type: 'success', text: 'İstek panoya kopyalandı. Gemini\'ye yapıştırın, cevabı "Cevabı Yapıştır" ile geri getirin.' });
    } catch (err) {
      setMessage({ type: 'error', text: 'Panoya kopyalanamadı: ' + err.message });
    }
  };

  const changeBudget = (v) => { const n = Math.max(1000, Number(v) || 0); setBudget(n); localStorage.setItem(BUDGET_KEY, String(n)); };

  return (
    <div className="flex-1 overflow-y-auto bg-gray-50 p-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className={`${a.iconBg} p-2 rounded-lg`}><Layers className={a.icon} size={20} /></div>
            <div>
              <h2 className="text-lg font-bold text-gray-800">Toplu İstek (Abonelik)</h2>
              <p className="text-sm text-gray-500">Başlangıç dosyasından itibaren çevrilmemiş satırları, karakter sınırı dolana kadar birden çok dosyadan toplayıp tek istek yapar. Cevap tek seferde yapıştırılır, her dosyaya dağıtılıp kaydedilir.</p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <label className="flex-1 min-w-0">
              <span className="text-xs font-semibold text-gray-500">Başlangıç dosyası</span>
              <select value={startId} disabled={!!busy} onChange={(e) => setStartId(e.target.value)} className={`mt-1 w-full border border-gray-300 rounded-md px-2 py-2 text-sm bg-white focus:ring-2 ${a.ring} outline-none`}>
                {files.map((f) => <option key={f.id} value={f.id}>{optionLabel(f)}</option>)}
              </select>
            </label>
            <ArrowRight size={18} className="hidden sm:block text-gray-400 mb-2.5 shrink-0" />
            <label className="flex-1 min-w-0">
              <span className="text-xs font-semibold text-gray-500">En son dosya</span>
              <select value={endId} disabled={!!busy} onChange={(e) => setEndId(e.target.value)} className={`mt-1 w-full border border-gray-300 rounded-md px-2 py-2 text-sm bg-white focus:ring-2 ${a.ring} outline-none`}>
                {files.map((f, i) => <option key={f.id} value={f.id} disabled={i < startIndex}>{optionLabel(f)}</option>)}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 mt-3 text-sm text-gray-700">
            <span className="font-semibold text-gray-500 text-xs">Çevrilecek metin sınırı (karakter)</span>
            <input type="number" min={1000} step={1000} value={budget} disabled={!!busy} onChange={(e) => changeBudget(e.target.value)} className="w-28 border border-gray-300 rounded-md px-2 py-1 text-sm" />
            <span className="text-xs text-gray-400">Bağlam satırları bu sınıra dahil değil; kopyalanınca isteğin toplam uzunluğu gösterilir.</span>
          </label>

          <div className="flex flex-wrap items-center gap-3 mt-5">
            <button onClick={copyRequest} disabled={!range.length || !!busy} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold shadow-sm disabled:opacity-50 ${a.solid}`}>
              {busy === 'copy' ? <Loader2 size={16} className="animate-spin" /> : <ClipboardCopy size={16} />} İsteği Kopyala
            </button>
            {copyText && pending && (
              <button onClick={copyAgain} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold bg-amber-100 border border-amber-300 hover:bg-amber-200 text-amber-900">
                <ClipboardCopy size={16} /> Panoya Kopyala
              </button>
            )}
            <button onClick={() => setPasteOpen(true)} disabled={!pending || !!busy} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold bg-white border border-gray-300 hover:bg-gray-100 text-gray-800 disabled:opacity-50">
              {busy === 'paste' ? <Loader2 size={16} className="animate-spin" /> : <ClipboardPaste size={16} />} Cevabı Yapıştır{pending ? ` (${fmt(pending.ids.length)} satır, ${pending.files} dosya)` : ''}
            </button>
          </div>
          {pending && <div className="text-xs text-gray-500 mt-2 truncate" title={pending.labels?.join(', ')}>Bekleyen istek: {pending.labels?.join(', ')}</div>}

          {message && (
            <div className={`mt-4 text-sm rounded-md p-3 border ${message.type === 'error' ? 'bg-red-50 border-red-200 text-red-700' : message.type === 'info' ? 'bg-gray-50 border-gray-200 text-gray-700' : 'bg-green-50 border-green-200 text-green-800'}`}>{message.text}</div>
          )}
        </section>
      </div>

      {pasteOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setPasteOpen(false)}>
          <div className="bg-white rounded-lg shadow-xl w-full max-w-3xl p-4 flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-800">Gemini'nin cevabını yapıştırın</h3>
              <button onClick={() => setPasteOpen(false)} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
            </div>
            <p className="text-xs text-gray-500">Bekleyen istek: {fmt(pending?.ids.length)} satır, {pending?.files} dosya. Cevabı olduğu gibi yapıştırın; satırlar "r0, r1 ..." anahtarlarıyla eşleşir ve dosyalarına kaydedilir.</p>
            <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={14} className="w-full border border-gray-300 rounded-md p-2 font-mono text-xs" placeholder='{"r0": "...", "r1": "..."}' />
            <div className="flex justify-end gap-2">
              <button onClick={() => setPasteOpen(false)} className="px-3 py-1.5 rounded-md text-sm bg-gray-100 hover:bg-gray-200">Vazgeç</button>
              <button onClick={applyAnswer} disabled={!pasteText.trim() || !!busy} className={`px-3 py-1.5 rounded-md text-sm font-bold disabled:opacity-50 ${a.solid}`}>Dosyalara Yerleştir</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
