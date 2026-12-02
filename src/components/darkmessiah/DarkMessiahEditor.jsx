import { useState, useEffect, useMemo, useRef } from 'react';
import { translateText, translateKeyed, countKeyedTokens, matchGlossaryTerms, buildKeyedRequest } from '../../utils/geminiApi';
import { createDarkMessiahSource } from '../../utils/darkmessiah/workspace';
import { translateRowsInBulk, splitIntoChunks, toEntries } from '../../utils/bulkTranslate';
import { checkFormatting, DM_FORMAT_RULES } from '../../utils/darkmessiah/valveLocalization';
import { createFallbackRunner } from '../../utils/aiFallback';
import { Save, Loader2, Zap, Copy, Check, BookOpen, Search, AlertTriangle, ChevronLeft, ChevronRight, Square, Calculator, Link2, FileText, ClipboardCopy, ClipboardPaste, X } from 'lucide-react';
import { handleTranslationTab, TRANSLATION_FIELD } from '../../utils/translationFieldNav';

const fmt = (n) => Number(n || 0).toLocaleString('tr-TR');

const PAGE_SIZE = 50;

// Reads {"r0": "...", "r1": "..."} whose values may contain unescaped quotes: each value runs from its key to
// the last quote before the next `, "rN":` (or the closing brace). Returns null when no key is found.
function parseLooseKeyed(text) {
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

// Some game rows have an empty (or whitespace-only) English text, e.g. "Arantir_striking0" "".
const isEmptyRow = (item) => !item.original.trim();

// `source` (optional) lets another game reuse this editor: { load(): items, save(items), formatRules, check(original, translation) }.
// `source.contextFor(items, chunk)` (optional) returns read-only context (e.g. the whole scene) sent with each AI request.
// items = [{ id, key, original, translation }]. Without it the Dark Messiah files in `resourceDir` are used
// (createDarkMessiahSource).
export default function DarkMessiahEditor({
  file,
  resourceDir,
  source = null,
  apiKey,
  apiKeys = [],
  prompt,
  selectedModel,
  fallbackModels = [],
  thinking, // optional thinking level sent with every request (undefined: the model's default)
  onSaveRequest, // optional async (name, text) => path: shows a button that saves the bulk request as text (not sent)
  // optional: translate by hand in another AI app (no API): { onSaveContext: async () => path }. The request is
  // copied (same text the API would get), the answer is pasted back and matched by the same row IDs.
  manual = null,
  glossary = [],
  onOpenGlossary = () => {},
  onSaved = () => {},
  onDirtyChange = () => {},
  targetId = null, // row to show (from the global search); onTargetShown is called once it is on screen
  onTargetShown = () => {},
}) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true); // true from the start: no "no rows" flash before the first load
  const [dirty, setDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [translatingId, setTranslatingId] = useState(null);
  const [bulk, setBulk] = useState(null); // { done, total }
  const [copiedId, setCopiedId] = useState(null);
  const abortRef = useRef(false);
  const controllerRef = useRef(null);
  // Token info: estimate before a bulk run (input tokens) and real usage reported after it.
  const [tokenEstimate, setTokenEstimate] = useState(null); // { loading } | { tokens, requests, rows, estimated }
  const [lastUsage, setLastUsage] = useState(null); // { input, output, total, requests }

  const io = useMemo(() => source || createDarkMessiahSource(resourceDir, file), [source, resourceDir, file]);
  const fullPrompt = prompt + (source ? source.formatRules : DM_FORMAT_RULES);
  const checkRow = source ? source.check : checkFormatting;
  const contextFor = source?.contextFor ? (chunk) => source.contextFor(items, chunk) : undefined;
  const keys = apiKeys.length ? apiKeys : [apiKey];
  const newRunner = (onSwitch) => createFallbackRunner({ apiKeys: keys, models: fallbackModels, selectedModel, onSwitch });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const loaded = await io.load();
        if (cancelled) return;
        setItems(loaded);
        setDirty(false);
        setSaveStatus('');
        setPage(0);
      } catch (err) {
        console.error(err);
        alert('Dosya okunamadı: ' + err.message);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [io]);

  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  // Leaving the file (or the page) cancels a running bulk translation.
  useEffect(() => () => {
    abortRef.current = true;
    controllerRef.current?.abort();
  }, [file]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const warnings = useMemo(() => {
    const m = new Map();
    for (const it of items) {
      const p = checkRow(it.original, it.translation);
      if (p.length) m.set(it.id, p);
    }
    return m;
  }, [items, checkRow]);

  // Rows whose English text is empty have nothing to translate: they are never sent to the AI
  // and are left out of the progress counts (the game shows them empty either way).
  const translatable = items.filter((i) => !isEmptyRow(i));
  const translatedCount = translatable.filter((i) => i.translation.trim()).length;

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    return items.filter((it) => {
      if (filter === 'untranslated' && (it.translation.trim() || isEmptyRow(it))) return false;
      if (filter === 'translated' && !it.translation.trim()) return false;
      if (filter === 'warnings' && !warnings.has(it.id)) return false;
      if (!q) return true;
      return [it.key, it.original, it.translation].some((s) => s.toLocaleLowerCase('tr').includes(q));
    });
  }, [items, filter, query, warnings]);

  // Rows "Toplu Çevir" would send right now (untranslated, non-empty, in the current filter/search).
  // A source may also send rows that have a translation (source.needsTranslation, e.g. shared ones to review).
  const needsWork = source?.needsTranslation || ((i) => !i.translation.trim());
  const todoRows = useMemo(() => visible.filter((i) => needsWork(i) && !isEmptyRow(i)), [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  // Glossary terms that appear in the rows "Toplu Çevir" would send (when nothing is left to translate:
  // in the whole file). Same matching as the API requests, so this is what the model receives.
  const matchedTerms = useMemo(() => {
    const rows = todoRows.length ? todoRows : items.filter((i) => !isEmptyRow(i));
    return matchGlossaryTerms(glossary, rows.map((r) => r.original));
  }, [glossary, todoRows, items]);

  // An old estimate no longer matches once the rows, prompt, model or glossary change.
  useEffect(() => { setTokenEstimate(null); }, [todoRows, fullPrompt, selectedModel, glossary]);

  // Counts the input tokens of every request a bulk run would send (one per chunk).
  const estimateTokens = async (rows) => {
    const chunks = splitIntoChunks(rows);
    setTokenEstimate({ loading: true });
    const counts = await Promise.all(chunks.map((c) => countKeyedTokens(toEntries(c), apiKey, fullPrompt, selectedModel, glossary, contextFor ? contextFor(c) : '')));
    const est = {
      tokens: counts.reduce((s, c) => s + c.tokens, 0),
      estimated: counts.some((c) => c.estimated),
      requests: chunks.length,
      rows: rows.length,
    };
    setTokenEstimate(est);
    return est;
  };

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageItems = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  // Search result: clear the filters, go to the row's page, mark it and scroll to it.
  const [highlightId, setHighlightId] = useState(null);
  useEffect(() => {
    if (loading || !targetId) return;
    const index = items.findIndex((i) => i.id === targetId);
    onTargetShown();
    if (index < 0) return;
    setFilter('all');
    setQuery('');
    setPage(Math.floor(index / PAGE_SIZE));
    setHighlightId(targetId);
    setTimeout(() => document.getElementById(`dm-row-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
  }, [loading, targetId, items]); // eslint-disable-line react-hooks/exhaustive-deps

  // fromAi: answers of the bulk translation (marked `reviewed`, see AutoTranslatePanel)
  const updateTranslations = (updates, fromAi = false) => {
    setItems((prev) => prev.map((it) => (updates.has(it.id) ? { ...it, translation: updates.get(it.id), ...(fromAi ? { reviewed: true } : {}) } : it)));
    setDirty(true);
    setSaveStatus('Kaydedilmemiş değişiklikler var');
  };

  const handleSave = async () => {
    setSaveStatus('Kaydediliyor...');
    try {
      await io.save(items);
      setDirty(false);
      setSaveStatus('Kaydedildi');
      const nonEmpty = items.filter((i) => !isEmptyRow(i));
      onSaved({ total: nonEmpty.length, translated: nonEmpty.filter((i) => i.translation.trim()).length });
      setTimeout(() => setSaveStatus((s) => (s === 'Kaydedildi' ? '' : s)), 3000);
    } catch (err) {
      console.error(err);
      setSaveStatus('Kayıt hatası: ' + err.message);
    }
  };

  const handleTranslateSingle = async (item) => {
    if (isEmptyRow(item)) return;
    if (!apiKey) return alert('Önce sağ üstteki Ayarlar bölümünden Gemini API anahtarınızı girin.');
    setTranslatingId(item.id);
    const res = await newRunner().run(async (key, m) => {
      // With a scene context the row goes through the keyed request, so the model sees the whole scene.
      const t = contextFor
        ? (await translateKeyed(toEntries([item]), key, fullPrompt, m, glossary, undefined, contextFor([item]), thinking)).get('r0')
        : await translateText(item.original, key, fullPrompt, m, glossary, thinking);
      if (!t) throw new Error('Boş cevap');
      return t;
    });
    if (res.ok) updateTranslations(new Map([[item.id, res.value]]));
    else alert('Çeviri tüm API anahtarları ve modellerde başarısız oldu (ayrıntı tarayıcı konsolunda).');
    setTranslatingId(null);
  };

  // Like the S.T.A.L.K.E.R. editor, the whole selection goes in as few requests as possible.
  // Only very large files are split (by text size) so a single answer is never cut off.
  // The loop itself is shared with the automatic translator (translateRowsInBulk).
  const handleBulkTranslate = async () => {
    if (!apiKey) return alert('Önce sağ üstteki Ayarlar bölümünden Gemini API anahtarınızı girin.');
    const todo = todoRows;
    if (todo.length === 0) return alert('Bu görünümde çevrilmemiş satır yok.');
    const chunks = splitIntoChunks(todo);
    // Reuse the estimate on screen when it is still valid (it is cleared whenever the rows change).
    const est = tokenEstimate && !tokenEstimate.loading ? tokenEstimate : await estimateTokens(todo);
    if (!confirm(`${todo.length} çevrilmemiş satır yapay zekayla çevrilecek (${chunks.length} API isteği).\nGönderilecek metin: ${est.estimated ? 'yaklaşık ' : ''}${fmt(est.tokens)} token (cevap tokenleri buna dahil değil).\n\nDevam edilsin mi?`)) return;

    abortRef.current = false;
    controllerRef.current = new AbortController();
    let using = null; // shown on the stop button after a switch: "Anahtar 2 · model"
    setBulk({ done: 0, total: todo.length, requests: 0, using });
    const runner = newRunner((c) => {
      using = `Anahtar ${c.keyIndex + 1} · ${c.model}`;
      setBulk((b) => (b ? { ...b, using } : b));
    });

    const { skipped, failed, usage } = await translateRowsInBulk(todo, {
      runner,
      prompt: fullPrompt,
      glossary,
      contextFor,
      thinking,
      shouldStop: () => abortRef.current,
      getSignal: () => controllerRef.current?.signal,
      onTranslated: (m) => updateTranslations(m, true),
      onProgress: (p) => setBulk({ ...p, using }),
    });
    controllerRef.current = null;
    setBulk(null);
    if (usage.requests) setLastUsage(usage);
    if (failed) alert(`Tüm API anahtarları ve modeller hata verdiği için ${failed} satır çevrilemedi (kota veya bağlantı sorunu olabilir; ayrıntı tarayıcı konsolunda). Çevrilenler korunur, "Toplu Çevir" ile kalanlara devam edebilirsiniz.`);
    else if (skipped.length) alert(`Model ${skipped.length} satırı tekrar denemelere rağmen çevirmedi; bu satırlar boş bırakıldı ve diğer çevirileri etkilemedi:\n${skipped.slice(0, 10).map((b) => b.key.trim()).join(', ')}${skipped.length > 10 ? ', ...' : ''}`);
  };

  // Writes the requests "Toplu Çevir" would send right now to a text file. Nothing goes to the API.
  const [savingRequest, setSavingRequest] = useState(false);
  const handleSaveRequest = async () => {
    const todo = todoRows;
    if (todo.length === 0) return alert('Bu görünümde gönderilecek satır yok.');
    const chunks = splitIntoChunks(todo);
    const label = file?.label || file?.name || 'dosya';
    const head = [
      'API isteği (GÖNDERİLMEDİ, yalnızca kaydedildi)',
      `Dosya: ${label}`,
      `Tarih: ${new Date().toLocaleString('tr-TR')}`,
      `Model: ${selectedModel}${fallbackModels.length > 1 ? ` (hata olursa sırayla: ${fallbackModels.filter((m) => m !== selectedModel).join(', ')})` : ''}`,
      `Düşünme seviyesi: ${thinking || 'gönderilmiyor (modelin varsayılanı)'}`,
      `Satır: ${todo.length} · İstek: ${chunks.length}`,
      '',
    ];
    const parts = chunks.map((c, i) => {
      const r = buildKeyedRequest(toEntries(c), fullPrompt, selectedModel, glossary, contextFor ? contextFor(c) : '', thinking);
      return [
        `==================== İstek ${i + 1}/${chunks.length} (${c.length} satır) ====================`,
        `POST ${r.endpoint}`,
        `generationConfig: ${JSON.stringify(r.body.generationConfig)}`,
        '--- Gönderilen metin (contents[0].parts[0].text) ---',
        r.body.contents[0].parts[0].text,
        '',
      ].join('\n');
    });
    setSavingRequest(true);
    try {
      const where = await onSaveRequest(`api_istegi_${label}`, [...head, ...parts].join('\n'));
      setSaveStatus('İstek kaydedildi');
      alert(`İstek metin belgesi olarak kaydedildi (API'ye gönderilmedi):\n${where}`);
    } catch (err) {
      alert('İstek kaydedilemedi: ' + err.message);
    } finally {
      setSavingRequest(false);
    }
  };

  // ---- manual mode: copy the request, paste the answer ----
  const pendingKey = `manual-request:${file?.id || 'file'}`;
  const [pending, setPending] = useState(() => { try { return JSON.parse(localStorage.getItem(pendingKey) || 'null'); } catch { return null; } });
  useEffect(() => { try { setPending(JSON.parse(localStorage.getItem(pendingKey) || 'null')); } catch { setPending(null); } }, [pendingKey]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [manualBusy, setManualBusy] = useState(false);

  const handleCopyRequest = async () => {
    const todo = todoRows;
    if (todo.length === 0) return alert('Bu görünümde çevrilecek satır yok.');
    const chunks = splitIntoChunks(todo);
    const chunk = chunks[0];
    const r = buildKeyedRequest(toEntries(chunk), fullPrompt, selectedModel, glossary, contextFor ? contextFor(chunk) : '', thinking);
    try {
      await navigator.clipboard.writeText(r.body.contents[0].parts[0].text);
    } catch (err) {
      return alert('Panoya kopyalanamadı: ' + err.message);
    }
    const p = { ids: chunk.map((b) => b.id), at: Date.now() };
    try { localStorage.setItem(pendingKey, JSON.stringify(p)); } catch { /* storage unavailable */ }
    setPending(p);
    alert(`İstek panoya kopyalandı: ${chunk.length} satır${chunks.length > 1 ? ` (görünümdeki ${todo.length} satırın ilk parçası; cevabı yapıştırdıktan sonra kalanlar için tekrar kopyalayın)` : ''}.\n\nGemini'ye yapıştırın (bağlam dosyasını da ekleyin), cevabı "Cevabı Yapıştır" ile geri getirin.`);
  };

  // The answer as Gemini wrote it: code fences and any text around the JSON object are skipped.
  const handleApplyAnswer = () => {
    if (!pending) return alert('Önce "İsteği Kopyala" ile bir istek hazırlayın.');
    let t = pasteText.trim().replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```\s*$/, '');
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b < a) return alert('Cevapta bir JSON nesnesi bulunamadı.');
    let parsed;
    try {
      parsed = JSON.parse(t.slice(a, b + 1));
    } catch (err) {
      // Chat apps often show (and copy) the answer with the backslashes of \" removed, so quotes inside a
      // text are bare. The keys are known ("r0", "r1", ...): split at them and read each value on its own.
      parsed = parseLooseKeyed(t.slice(a, b + 1));
      if (!parsed) return alert('Cevap okunamadı (JSON bozuk): ' + err.message);
    }
    const map = new Map();
    pending.ids.forEach((id, k) => {
      const v = parsed['r' + k];
      if (typeof v === 'string' && v.trim() && items.some((it) => it.id === id)) map.set(id, v);
    });
    if (!map.size) return alert('Cevaptaki anahtarlar bu isteğin satırlarıyla eşleşmedi.');
    updateTranslations(map, true);
    const missing = pending.ids.length - map.size;
    try { localStorage.removeItem(pendingKey); } catch { /* ignore */ }
    setPending(null);
    setPasteOpen(false);
    setPasteText('');
    alert(`${map.size} satır yerleştirildi${missing ? `, ${missing} satır cevapta yoktu (boş kaldı)` : ''}. Kaydetmeyi unutmayın.`);
  };

  const handleSaveContext = async () => {
    setManualBusy(true);
    try {
      const where = await manual.onSaveContext();
      alert(`Bağlam dosyası kaydedildi:\n${where}\n\nGemini'de sohbete bu dosyayı ekleyin; aynı sohbette birden çok istek gönderebilirsiniz.`);
    } catch (err) {
      alert('Bağlam dosyası kaydedilemedi: ' + err.message);
    } finally {
      setManualBusy(false);
    }
  };

  const handleStop = () => {
    abortRef.current = true;
    controllerRef.current?.abort();
  };

  const handleCopyOriginal = (item) => {
    updateTranslations(new Map([[item.id, item.original]]));
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  if (loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-gray-500">
        <Loader2 className="w-10 h-10 animate-spin mb-4 text-red-600" />
        <p className="text-lg font-medium">Dosya yükleniyor...</p>
      </div>
    );
  }

  const filterBtn = (id, label, count) => (
    <button
      key={id}
      onClick={() => { setFilter(id); setPage(0); }}
      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${filter === id ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-200'}`}
    >
      {label} <span className="opacity-70">({count})</span>
    </button>
  );

  return (
    <div className="flex flex-col h-full bg-white w-full min-w-0">
      <div className="sticky top-0 z-10 border-b border-gray-200 bg-white/95 backdrop-blur shadow-sm">
        <div className="flex items-center justify-between gap-3 p-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex flex-col min-w-0">
              <h2 className="text-lg font-bold text-gray-800 truncate" title={file.subtitle || file.turkishSegs.join('/')}>{file.label}</h2>
              <span className="text-xs font-mono text-gray-500 truncate">{file.subtitle || `${file.englishSegs.join('/')} → ${file.turkishSegs.join('/')}`}</span>
            </div>
            <div className="relative group shrink-0">
              <button
                onClick={onOpenGlossary}
                title="Sözlüğü aç"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-md text-sm font-medium transition-colors border border-indigo-200"
              >
                <BookOpen size={16} />
                {glossary.length > 0 ? <>{glossary.length} Terim <span className="text-indigo-500">(Eşleşen: {matchedTerms.length})</span></> : 'Sözlük'}
              </button>
              {matchedTerms.length > 0 && (
                <div className="absolute top-full mt-1 left-0 w-72 bg-white border border-gray-200 shadow-xl rounded-md z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 overflow-hidden">
                  <div className="px-3 py-2 bg-indigo-50 border-b border-indigo-100 text-xs font-bold text-indigo-800">
                    Yapay zekaya gönderilecek terimler ({matchedTerms.length})
                    <div className="font-normal text-indigo-600 mt-0.5">
                      {todoRows.length ? `Toplu Çevir'in göndereceği ${todoRows.length} satırda geçenler` : 'Bu dosyada geçenler'}
                    </div>
                  </div>
                  <div className="max-h-60 overflow-y-auto p-1.5 space-y-1">
                    {matchedTerms.map((term) => (
                      <div key={term.id ?? term.original} className="text-[11px] leading-tight flex flex-col px-2 py-1.5 hover:bg-gray-50 rounded border border-transparent hover:border-gray-100">
                        <span className="font-bold text-gray-800">{term.original}</span>
                        <span className="text-gray-500 font-medium">➜ {term.translation}</span>
                        {term.pronunciation?.trim() && <span className="text-gray-400 italic">Okunuş: {term.pronunciation}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {manual && (
              <>
                <button
                  onClick={handleSaveContext}
                  disabled={manualBusy}
                  title="Oyunun bütün İngilizce metnini masaüstüne kaydeder; Gemini sohbetine dosya olarak ekleyin"
                  className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-gray-100 text-gray-700 font-medium hover:bg-gray-200 disabled:opacity-50"
                >
                  {manualBusy ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} Bağlam Dosyası
                </button>
                <button
                  onClick={handleCopyRequest}
                  disabled={todoRows.length === 0}
                  title="API'ye gidecek isteğin aynısını panoya kopyalar (görünümdeki çevrilmemiş satırlar)"
                  className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-gray-100 text-gray-700 font-medium hover:bg-gray-200 disabled:opacity-50"
                >
                  <ClipboardCopy size={13} /> İsteği Kopyala
                </button>
                <button
                  onClick={() => setPasteOpen(true)}
                  disabled={!pending}
                  title={pending ? `Bekleyen istek: ${pending.ids.length} satır` : 'Önce "İsteği Kopyala"'}
                  className="flex items-center gap-1.5 bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-700 hover:to-orange-700 text-white px-3 py-1.5 rounded-md text-sm font-bold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ClipboardPaste size={16} /> Cevabı Yapıştır{pending ? ` (${pending.ids.length})` : ''}
                </button>
              </>
            )}
            {!manual && !bulk && todoRows.length > 0 && (
              tokenEstimate?.loading ? (
                <span className="flex items-center gap-1.5 text-xs text-gray-500 px-2">
                  <Loader2 size={12} className="animate-spin" /> Hesaplanıyor
                </span>
              ) : tokenEstimate ? (
                <button
                  onClick={() => estimateTokens(todoRows)}
                  title={`Toplu Çevir ile gönderilecek ${tokenEstimate.rows} satırın giriş tokeni (${tokenEstimate.requests} istek). Cevap tokenleri buna dahil değildir. Yeniden hesaplamak için tıklayın.`}
                  className="text-xs px-2.5 py-1.5 rounded-md bg-gray-100 text-gray-700 font-medium hover:bg-gray-200"
                >
                  {tokenEstimate.estimated ? '≈' : '~'}{fmt(tokenEstimate.tokens)} token · {tokenEstimate.requests} istek
                </button>
              ) : (
                <button
                  onClick={() => estimateTokens(todoRows)}
                  disabled={!apiKey}
                  title={apiKey ? 'Toplu Çevir ile gönderilecek metnin token sayısını hesapla' : 'Sağ üstteki Ayarlar bölümünden API anahtarı girin'}
                  className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-gray-100 text-gray-700 font-medium hover:bg-gray-200 disabled:opacity-50"
                >
                  <Calculator size={13} /> Token Hesapla
                </button>
              )
            )}
            {!manual && onSaveRequest && !bulk && (
              <button
                onClick={handleSaveRequest}
                disabled={savingRequest || todoRows.length === 0}
                title="Toplu Çevir'in şu an göndereceği isteği masaüstüne metin belgesi olarak kaydeder; API'ye hiçbir şey gönderilmez"
                className="flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-gray-100 text-gray-700 font-medium hover:bg-gray-200 disabled:opacity-50"
              >
                {savingRequest ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} İsteği Kaydet
              </button>
            )}
            {manual ? null : bulk ? (
              <button
                onClick={handleStop}
                title={`${bulk.requests}. API isteği bekleniyor${bulk.using ? ` (şu an: ${bulk.using})` : ''}`}
                className="flex items-center gap-1.5 bg-red-100 hover:bg-red-200 text-red-700 px-3 py-1.5 rounded-md text-sm font-bold border border-red-200"
              >
                <Loader2 size={16} className="animate-spin" />
                {bulk.done}/{bulk.total} · İstek {bulk.requests}{bulk.using ? ` · ${bulk.using}` : ''} · Durdur
                <Square size={12} className="fill-red-700" />
              </button>
            ) : (
              <button
                onClick={handleBulkTranslate}
                disabled={!apiKey || items.length === 0}
                title={apiKey ? 'Görünümdeki çevrilmemiş satırları çevir' : 'Sağ üstteki Ayarlar bölümünden API anahtarı girin'}
                className="flex items-center gap-1.5 bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-700 hover:to-orange-700 text-white px-3 py-1.5 rounded-md text-sm font-bold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Zap size={16} className="text-yellow-200 fill-yellow-200" />
                Toplu Çevir
              </button>
            )}
            <span className="text-sm font-medium text-gray-500 min-w-[140px] text-right">{saveStatus}</span>
            <button
              onClick={handleSave}
              disabled={!dirty || !!bulk}
              className={`flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-bold transition-all shadow-sm ${dirty && !bulk ? 'bg-green-600 hover:bg-green-700 text-white' : 'bg-gray-200 text-gray-400 cursor-not-allowed'}`}
            >
              <Save size={18} />
              Kaydet
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3 px-3 pb-3 flex-wrap">
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
            {filterBtn('all', 'Tümü', items.length)}
            {filterBtn('untranslated', 'Çevrilmemiş', translatable.length - translatedCount)}
            {filterBtn('translated', 'Çevrilmiş', translatedCount)}
            {filterBtn('warnings', 'Uyarılı', warnings.size)}
          </div>
          <div className="relative flex-1 min-w-[180px] max-w-md">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(0); }}
              placeholder="Anahtar, orijinal veya çeviride ara..."
              className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-2 focus:ring-red-500 outline-none"
            />
          </div>
          <div className="text-xs text-gray-500 ml-auto">
            İlerleme: <b className="text-gray-700">{translatedCount}/{translatable.length}</b> ({translatable.length ? Math.round((translatedCount / translatable.length) * 100) : 100}%)
            {items.length > translatable.length && <span className="text-gray-400"> · {items.length - translatable.length} boş satır</span>}
            {lastUsage && (
              <span
                className="ml-2 pl-2 border-l border-gray-300"
                title={`Son toplu çeviride API'nin bildirdiği gerçek kullanım (${lastUsage.requests} başarılı istek). Giriş: gönderilen metin, çıkış: gelen çeviri.`}
              >
                Son toplu çeviri: <b className="text-gray-700">{fmt(lastUsage.total)}</b> token ({fmt(lastUsage.input)} giriş + {fmt(lastUsage.output)} çıkış{lastUsage.thoughts ? ` + ${fmt(lastUsage.thoughts)} düşünme` : ''})
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 bg-gray-50">
        <div className="max-w-6xl mx-auto space-y-3 pb-6">
          {pageItems.map((item) => {
            const problems = warnings.get(item.id);
            return (
              <div key={item.id} id={`dm-row-${item.id}`} className={`bg-white rounded-xl shadow-sm border overflow-hidden ${problems ? 'border-amber-300' : 'border-gray-200'} ${highlightId === item.id ? 'ring-2 ring-yellow-400' : ''}`}>
                <div className="flex">
                  <div className="w-1/2 p-4 bg-gray-50/60 border-r border-gray-100 min-w-0">
                    <div className="flex items-center justify-between mb-2 gap-2">
                      <span className="text-[11px] font-mono font-semibold text-gray-400 truncate" title={item.key.trim()}>{item.key.trim()}</span>
                      <button
                        onClick={() => handleCopyOriginal(item)}
                        className="text-gray-400 hover:text-red-600 transition-colors shrink-0"
                        title="Orijinali çeviriye kopyala"
                      >
                        {copiedId === item.id ? <Check size={14} className="text-green-500" /> : <Copy size={14} />}
                      </button>
                    </div>
                    {isEmptyRow(item)
                      ? <p className="text-gray-400 italic">(İngilizce metin boş — çevrilecek bir şey yok)</p>
                      : <p className="text-gray-800 whitespace-pre-wrap break-words leading-relaxed">{item.original}</p>}
                  </div>
                  <div className="w-1/2 p-4 min-w-0">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold text-red-700 uppercase tracking-wider">Türkçe</span>
                      {!manual && <button
                        onClick={() => handleTranslateSingle(item)}
                        disabled={translatingId === item.id || !!bulk || !apiKey || isEmptyRow(item)}
                        className="text-xs bg-red-50 hover:bg-red-100 text-red-700 px-3 py-1 rounded-full font-semibold flex items-center gap-1 disabled:opacity-50"
                      >
                        {translatingId === item.id ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} className="fill-red-600" />}
                        Yapay Zeka
                      </button>}
                    </div>
                    <textarea
                      value={item.translation}
                      onChange={(e) => updateTranslations(new Map([[item.id, e.target.value]]))}
                      onKeyDown={handleTranslationTab}
                      {...TRANSLATION_FIELD}
                      className="w-full min-h-[72px] p-2 border border-gray-200 rounded-md resize-y focus:ring-2 focus:ring-red-400 focus:outline-none text-gray-800 leading-relaxed placeholder-gray-300"
                      placeholder="Boş bırakılırsa oyunda İngilizcesi görünür..."
                    />
                    {item.hint && item.translation === item.shared && (
                      <div className="mt-1.5 flex items-start gap-1.5 text-xs text-indigo-700">
                        <Link2 size={13} className="shrink-0 mt-0.5" />
                        <span>{item.hint}</span>
                      </div>
                    )}
                    {problems && (
                      <div className="mt-1.5 flex items-start gap-1.5 text-xs text-amber-700">
                        <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                        <span>{problems.join(' · ')}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {visible.length === 0 && (
            <div className="text-center p-12 bg-white rounded-xl border border-gray-200 border-dashed text-gray-500 font-medium">
              Bu görünümde satır yok.
            </div>
          )}
        </div>
      </div>

      {pageCount > 1 && (
        <div className="border-t border-gray-200 bg-white px-4 py-2 flex items-center justify-center gap-3 text-sm">
          <button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="p-1 rounded hover:bg-gray-100 disabled:opacity-30"><ChevronLeft size={18} /></button>
          <span className="text-gray-600">Sayfa <b>{currentPage + 1}</b> / {pageCount} · {visible.length} satır</span>
          <button disabled={currentPage >= pageCount - 1} onClick={() => setPage(currentPage + 1)} className="p-1 rounded hover:bg-gray-100 disabled:opacity-30"><ChevronRight size={18} /></button>
        </div>
      )}
      {pasteOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setPasteOpen(false)}>
          <div className="bg-white rounded-lg shadow-xl w-full max-w-3xl p-4 flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-800">Gemini'nin cevabını yapıştırın</h3>
              <button onClick={() => setPasteOpen(false)} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
            </div>
            <p className="text-xs text-gray-500">Bekleyen istek: {pending?.ids.length || 0} satır. Cevabı olduğu gibi yapıştırın; kod bloğu ve açıklamalar atlanır, satırlar "r0, r1 ..." anahtarlarıyla eşleşir.</p>
            <textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={14} className="w-full border border-gray-300 rounded-md p-2 font-mono text-xs" placeholder='{"r0": "...", "r1": "..."}' />
            <div className="flex justify-end gap-2">
              <button onClick={() => setPasteOpen(false)} className="px-3 py-1.5 rounded-md text-sm bg-gray-100 hover:bg-gray-200">Vazgeç</button>
              <button onClick={handleApplyAnswer} disabled={!pasteText.trim()} className="px-3 py-1.5 rounded-md text-sm font-bold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50">Satırlara Yerleştir</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
