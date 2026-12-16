import { useState, useRef, useEffect, useMemo } from 'react';
import { Wand2, Play, Square, Loader2, CheckCircle2, XCircle, Circle, AlertTriangle, ArrowRight } from 'lucide-react';
import { createFallbackRunner } from '../../utils/aiFallback';
import { translateRowsInBulk } from '../../utils/bulkTranslate';
import { accentOf } from './theme';

const fmt = (n) => Number(n || 0).toLocaleString('tr-TR');

// Automatic translator for every game. Goes through the files (pages) from `start` to `end` in sidebar
// order: first the files with nothing translated yet, then the half-done ones. Only untranslated rows are
// sent, through the same bulk loop the editor uses (translateRowsInBulk -> translateKeyed), and each file
// is saved as soon as it is done.
//
// files      [{ id, label, group? }] in sidebar order;  groups { [group]: { title } } (optional)
// openFile   async (file) => { items: [{ id, key, original, translation }], save(items) }
// isTranslatable(item)  rows that may be sent (default: English text not empty)
// needsTranslation(item)  rows to send (default: no translation yet); rows the AI answered get `reviewed: true`
// promptFor(file) / glossaryFor(file)   prompt (with the game's format rules) and glossary for a file
// ai         { apiKey, apiKeys, model, models }
// onFileSaved(file, { total, translated })   to refresh the sidebar
// onRunningChange(bool)
export default function AutoTranslatePanel({
  files = [],
  groups = {},
  stats = {},
  initialFileId = null,
  openFile,
  isTranslatable = (item) => !!item.original.trim(),
  needsTranslation = (item) => !item.translation.trim(),
  promptFor,
  glossaryFor = () => [],
  ai,
  onFileSaved = () => {},
  onRunningChange = () => {},
  accent = 'red',
  disabledReason = null,
}) {
  const a = accentOf(accent);
  const firstIndex = Math.max(0, files.findIndex((f) => f.id === initialFileId));
  const [startId, setStartId] = useState(files[firstIndex]?.id || '');
  const [endId, setEndId] = useState(files[files.length - 1]?.id || '');
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState({}); // file id -> { state, done, total, note }
  const [current, setCurrent] = useState(null); // { phase, fileLabel, done, total, requests, using }
  const [summary, setSummary] = useState(null);
  const stopRef = useRef(false);
  const controllerRef = useRef(null);

  // Keep the selection valid when the file list arrives or changes.
  useEffect(() => {
    if (!files.some((f) => f.id === startId)) setStartId(files[firstIndex]?.id || '');
    if (!files.some((f) => f.id === endId)) setEndId(files[files.length - 1]?.id || '');
  }, [files]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { onRunningChange(running); }, [running, onRunningChange]);
  // Leaving the panel stops the run.
  useEffect(() => () => { stopRef.current = true; controllerRef.current?.abort(); }, []);

  const startIndex = files.findIndex((f) => f.id === startId);
  const endIndex = files.findIndex((f) => f.id === endId);
  const range = useMemo(
    () => (startIndex >= 0 && endIndex >= startIndex ? files.slice(startIndex, endIndex + 1) : []),
    [files, startIndex, endIndex],
  );

  const optionLabel = (f) => {
    const s = stats[f.id];
    const pct = s?.total ? ` · %${Math.round((s.translated / s.total) * 100)}` : '';
    const g = f.group && groups[f.group] ? `${groups[f.group].title} · ` : '';
    return `${g}${f.label}${pct}`;
  };

  const setFileStatus = (id, s) => setStatus((prev) => ({ ...prev, [id]: { ...prev[id], ...s } }));

  const run = async () => {
    const keys = (ai.apiKeys?.length ? ai.apiKeys : [ai.apiKey]).filter((k) => k?.trim());
    if (!keys.length) return alert('Önce sağ üstteki Ayarlar bölümünden Gemini API anahtarınızı girin.');
    if (!range.length) return alert('Geçerli bir başlangıç ve bitiş sayfası seçin (bitiş, başlangıçtan sonra olmalı).');

    stopRef.current = false;
    setRunning(true);
    setSummary(null);
    setStatus({});

    // 1) Scan the range: how much of each file is already translated (always from the files themselves).
    const scanned = [];
    for (let i = 0; i < range.length && !stopRef.current; i++) {
      const f = range[i];
      setCurrent({ phase: 'scan', fileLabel: f.label, done: i, total: range.length });
      try {
        const { items } = await openFile(f);
        const rows = items.filter(isTranslatable);
        const translated = rows.filter((it) => !needsTranslation(it)).length;
        scanned.push({ file: f, total: rows.length, translated });
        setFileStatus(f.id, { state: 'waiting', done: translated, total: rows.length });
      } catch (err) {
        setFileStatus(f.id, { state: 'error', note: 'Okunamadı: ' + err.message });
      }
    }
    if (stopRef.current) { setRunning(false); setCurrent(null); return; }

    const fresh = scanned.filter((s) => s.total > 0 && s.translated === 0);
    const partial = scanned.filter((s) => s.translated > 0 && s.translated < s.total);
    for (const s of scanned) if (s.total === 0 || s.translated === s.total) setFileStatus(s.file.id, { state: 'skip', note: s.total ? 'Zaten çevrilmiş' : 'Çevrilecek satır yok' });
    const rowsOf = (list) => list.reduce((n, s) => n + s.total - s.translated, 0);
    if (!fresh.length && !partial.length) {
      setRunning(false);
      setCurrent(null);
      setSummary({ files: 0, rows: 0, skipped: 0, failed: 0, usage: null, message: 'Seçilen aralıkta çevrilecek satır yok.' });
      return;
    }
    if (!confirm(`Otomatik çeviri:\n\n1) Hiç çevrilmemiş ${fresh.length} sayfa (${fmt(rowsOf(fresh))} satır)\n2) Yarım kalmış ${partial.length} sayfa (${fmt(rowsOf(partial))} satır)\n\nYalnızca çevrilmemiş satırlar gönderilir; mevcut çeviriler değişmez. Her sayfa bitince kaydedilir. Devam edilsin mi?`)) {
      setRunning(false);
      setCurrent(null);
      return;
    }

    // 2) Translate: one runner for the whole run, so a used-up key is not retried on every file.
    let using = null;
    const runner = createFallbackRunner({
      apiKeys: keys, models: ai.models, selectedModel: ai.model,
      onSwitch: (c) => { using = `Anahtar ${c.keyIndex + 1} · ${c.model}`; setCurrent((p) => (p ? { ...p, using } : p)); },
    });
    const total = { files: 0, rows: 0, skipped: 0, failed: 0, usage: { input: 0, output: 0, thoughts: 0, total: 0, requests: 0 } };
    let fatal = null;

    const phases = [['fresh', fresh], ['partial', partial]];
    for (const [phase, list] of phases) {
      for (const s of list) {
        if (stopRef.current || fatal) break;
        const f = s.file;
        setFileStatus(f.id, { state: 'running' });
        try {
          const { items, save, contextFor } = await openFile(f); // fresh copy (an earlier file may share translations)
          const todo = items.filter((it) => isTranslatable(it) && needsTranslation(it));
          if (!todo.length) { setFileStatus(f.id, { state: 'skip', note: 'Çevrilecek satır kalmadı' }); continue; }
          const got = new Map();
          controllerRef.current = new AbortController();
          setCurrent({ phase, fileLabel: f.label, done: 0, total: todo.length, requests: 0, using });
          const res = await translateRowsInBulk(todo, {
            runner,
            prompt: promptFor(f),
            glossary: glossaryFor(f),
            thinking: ai.thinking,
            contextFor: contextFor ? (chunk) => contextFor(items, chunk) : undefined,
            shouldStop: () => stopRef.current,
            getSignal: () => controllerRef.current?.signal,
            onTranslated: (m) => m.forEach((v, k) => got.set(k, v)),
            onProgress: (p) => setCurrent({ phase, fileLabel: f.label, ...p, using }),
          });
          controllerRef.current = null;
          for (const k of Object.keys(total.usage)) total.usage[k] += res.usage[k];
          if (got.size) {
            const next = items.map((it) => (got.has(it.id) ? { ...it, translation: got.get(it.id), reviewed: true } : it));
            await save(next);
            const rows = next.filter(isTranslatable);
            onFileSaved(f, { total: rows.length, translated: rows.filter((it) => it.translation.trim()).length });
            total.files++;
            total.rows += got.size;
          }
          total.skipped += res.skipped.length;
          if (res.failed) { total.failed += res.failed; fatal = 'Tüm API anahtarları ve modeller hata verdi (kota veya bağlantı sorunu olabilir; ayrıntı tarayıcı konsolunda).'; }
          const left = todo.length - got.size;
          setFileStatus(f.id, {
            state: res.failed ? 'error' : stopRef.current ? 'stopped' : left ? 'partial' : 'done',
            done: s.translated + got.size,
            note: res.failed ? 'API hatası' : left ? `${left} satır çevrilemedi` : '',
          });
        } catch (err) {
          console.error(err);
          setFileStatus(f.id, { state: 'error', note: err.message });
        }
      }
    }

    controllerRef.current = null;
    setRunning(false);
    setCurrent(null);
    setSummary({ ...total, message: fatal || (stopRef.current ? 'Durduruldu. O ana kadar çevrilenler kaydedildi.' : 'Tamamlandı.') });
  };

  const stop = () => { stopRef.current = true; controllerRef.current?.abort(); };

  const icon = (st) => {
    switch (st?.state) {
      case 'running': return <Loader2 size={14} className="animate-spin text-blue-600" />;
      case 'done': return <CheckCircle2 size={14} className="text-green-600" />;
      case 'partial': case 'stopped': return <AlertTriangle size={14} className="text-amber-600" />;
      case 'error': return <XCircle size={14} className="text-red-600" />;
      case 'skip': return <CheckCircle2 size={14} className="text-gray-400" />;
      default: return <Circle size={14} className="text-gray-300" />;
    }
  };

  const phaseText = { scan: 'Sayfalar taranıyor', fresh: '1/2 · Hiç çevrilmemiş sayfalar', partial: '2/2 · Yarım kalmış sayfalar' };

  return (
    <div className="flex-1 overflow-y-auto bg-gray-50 p-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className={`${a.iconBg} p-2 rounded-lg`}><Wand2 className={a.icon} size={20} /></div>
            <div>
              <h2 className="text-lg font-bold text-gray-800">Otomatik Çeviri</h2>
              <p className="text-sm text-gray-500">Seçilen aralıkta önce hiç çevrilmemiş sayfaları, sonra yarım kalanları yukarıdan aşağı çevirir. Yalnızca boş satırlar gönderilir; her sayfa bitince kaydedilir.</p>
            </div>
          </div>

          {disabledReason ? (
            <div className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-md p-3">{disabledReason}</div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <label className="flex-1 min-w-0">
                  <span className="text-xs font-semibold text-gray-500">Başlangıç sayfası</span>
                  <select value={startId} disabled={running} onChange={(e) => setStartId(e.target.value)} className={`mt-1 w-full border border-gray-300 rounded-md px-2 py-2 text-sm bg-white focus:ring-2 ${a.ring} outline-none`}>
                    {files.map((f) => <option key={f.id} value={f.id}>{optionLabel(f)}</option>)}
                  </select>
                </label>
                <ArrowRight size={18} className="hidden sm:block text-gray-400 mb-2.5 shrink-0" />
                <label className="flex-1 min-w-0">
                  <span className="text-xs font-semibold text-gray-500">Bitiş sayfası</span>
                  <select value={endId} disabled={running} onChange={(e) => setEndId(e.target.value)} className={`mt-1 w-full border border-gray-300 rounded-md px-2 py-2 text-sm bg-white focus:ring-2 ${a.ring} outline-none`}>
                    {files.map((f, i) => <option key={f.id} value={f.id} disabled={i < startIndex}>{optionLabel(f)}</option>)}
                  </select>
                </label>
              </div>
              <div className="text-xs text-gray-500 mt-2">{range.length ? `${range.length} sayfa seçili.` : 'Bitiş sayfası başlangıçtan önce olamaz.'}</div>

              <div className="flex items-center gap-3 mt-5">
                {running ? (
                  <button onClick={stop} className="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold bg-red-100 hover:bg-red-200 text-red-700 border border-red-200">
                    <Square size={14} className="fill-red-700" /> Durdur
                  </button>
                ) : (
                  <button onClick={run} disabled={!range.length} className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold shadow-sm disabled:opacity-50 ${a.solid}`}>
                    <Play size={16} /> Başlat
                  </button>
                )}
                {current && (
                  <div className="text-sm text-gray-600 min-w-0">
                    <div className="font-semibold text-gray-800">{phaseText[current.phase]}</div>
                    <div className="truncate">
                      {current.fileLabel} · {current.phase === 'scan' ? `${current.done + 1}/${current.total}` : `${current.done}/${current.total} satır · istek ${current.requests}`}
                      {current.using ? ` · ${current.using}` : ''}
                    </div>
                  </div>
                )}
              </div>

              {summary && (
                <div className={`mt-4 text-sm rounded-md p-3 border ${summary.failed ? 'bg-red-50 border-red-200 text-red-700' : 'bg-green-50 border-green-200 text-green-800'}`}>
                  <div className="font-semibold">{summary.message}</div>
                  {summary.usage && (
                    <div className="mt-1">
                      {summary.files} sayfa kaydedildi · {fmt(summary.rows)} satır çevrildi
                      {summary.skipped ? ` · ${summary.skipped} satırı model atladı` : ''}
                      {summary.failed ? ` · ${summary.failed} satır API hatası yüzünden kaldı` : ''}
                      {summary.usage.requests ? ` · ${fmt(summary.usage.total)} token (${fmt(summary.usage.input)} giriş + ${fmt(summary.usage.output)} çıkış${summary.usage.thoughts ? ` + ${fmt(summary.usage.thoughts)} düşünme` : ''})` : ''}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {!disabledReason && range.length > 0 && (
          <section className="bg-white rounded-xl border border-gray-200 shadow-sm">
            <div className="px-5 py-3 border-b border-gray-100 text-sm font-bold text-gray-700">Seçilen sayfalar</div>
            <ul className="divide-y divide-gray-100 max-h-[50vh] overflow-y-auto">
              {range.map((f) => {
                const st = status[f.id];
                const s = st?.total !== undefined ? st : stats[f.id] ? { done: stats[f.id].translated, total: stats[f.id].total } : null;
                return (
                  <li key={f.id} className="flex items-center gap-2 px-5 py-2 text-sm">
                    {icon(st)}
                    <span className="flex-1 min-w-0 truncate text-gray-700">{f.group && groups[f.group] ? <span className="text-gray-400">{groups[f.group].title} · </span> : null}{f.label}</span>
                    {st?.note && <span className="text-xs text-gray-500 truncate max-w-[40%]">{st.note}</span>}
                    <span className="text-xs text-gray-500 shrink-0">{s ? `${s.done}/${s.total}` : '…'}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
