import { useState, useEffect, useCallback } from 'react';
import { getStatus, installPatch, uninstallPatch } from '../../utils/mgspw/gameApi';
import { GROUPS, COPY_LIST_FILE, PATCH_TYPES, MANUAL_DIR } from '../../utils/mgspw/workspace';
import { Download, Trash2, Loader2, CheckCircle2, XCircle, RefreshCw, AlertTriangle, Gamepad2, Info, Settings } from 'lucide-react';

// `game` comes from useGamePath(); `collectPatch()` returns { story: [{ id, text }], items: [...], help: [...] }.
export default function PwPatchManager({ hasWorkspace, collectPatch, progress, game, onOpenSettings, sourceError, sourceLoading, patchType = 'api', onChangePatchType }) {
  const validation = game.validation;
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null); // { type, text }
  const [numbered, setNumbered] = useState(() => { try { return localStorage.getItem('mgspw_numbered_copies') === '1'; } catch { return false; } });
  const toggleNumbered = (v) => { setNumbered(v); try { localStorage.setItem('mgspw_numbered_copies', v ? '1' : '0'); } catch { /* ignore */ } };
  const [english, setEnglish] = useState(() => { try { return localStorage.getItem('mgspw_english_fallback') !== '0'; } catch { return true; } });
  const toggleEnglish = (v) => { setEnglish(v); try { localStorage.setItem('mgspw_english_fallback', v ? '1' : '0'); } catch { /* ignore */ } };

  const refresh = useCallback(async () => {
    if (!validation?.ok) { setStatus(null); return; }
    try {
      setStatus(await getStatus(validation.root));
    } catch (err) {
      setStatus(null);
      setMessage({ type: 'error', text: err.message });
    }
  }, [validation]);

  useEffect(() => { refresh(); }, [refresh]);

  const run = async (key, fn) => {
    setBusy(key);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ type: 'success', text });
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    }
    await refresh();
    setBusy('');
  };

  const handleInstall = () => run('install', async () => {
    const patch = await collectPatch({ numbered, english });
    const englishRows = Object.values(patch).reduce((s, rows) => s + rows.filter((r) => r.english).length, 0);
    const total = Object.values(patch).reduce((s, rows) => s + rows.length, 0) - englishRows;
    if (total === 0) throw new Error('Çalışma klasöründe henüz kaydedilmiş Türkçe satır yok.');
    const res = await installPatch(validation.root, patch, patchType);
    const parts = Object.keys(res.files).map((k) => `${GROUPS[k]?.title || k}: ${patch[k].filter((r) => !r.english).length.toLocaleString('tr-TR')} satır`);
    const note = numbered ? ` Kopya satırlar numaralı kuruldu; liste çalışma klasöründe: ${COPY_LIST_FILE}.` : '';
    const englishNote = englishRows ? ` Çevrilmemiş ${englishRows.toLocaleString('tr-TR')} satır İngilizce yazıldı.` : '';
    // radio lines that did not fit their room in the game stay Portuguese
    // radio lines and tapes that did not fit their room in the game stay Portuguese
    const englishIds = new Set([...(patch.radio || []), ...(patch.tapes || [])].filter((r) => r.english).map((r) => r.id));
    const tooLong = (k) => (res.files[k]?.tooLong || []).filter((id) => !englishIds.has(id)).length;
    const radioNote = [
      tooLong('radio') ? `${tooLong('radio').toLocaleString('tr-TR')} telsiz satırı` : null,
      tooLong('tapes') ? `${tooLong('tapes').toLocaleString('tr-TR')} kaset/brifing satırı` : null,
    ].filter(Boolean).join(' ve ');
    const radioNoteText = radioNote ? ` Uyarı: ${radioNote} oyundaki alanına sığmadığı için Portekizce kaldı (düzenleyicide "Uyarılı" filtresiyle bulunur; kısaltın).` : '';
    return `${PATCH_TYPES[patchType].title} kuruldu. ${parts.join(' · ')}.${englishNote}${radioNoteText}${note} Başlatıcıda dili "Português (Brasil)" seçin.`;
  });

  const handleUninstall = () => {
    if (!confirm('Türkçe yama oyundan kaldırılacak: değiştirilen metin, font ve doku dosyaları yedekten geri yüklenir. Çalışma klasöründeki çevirilerinize dokunulmaz. Devam edilsin mi?')) return;
    run('uninstall', async () => {
      const res = await uninstallPatch(validation.root);
      return `Yama kaldırıldı (${res.restored.length} dosya geri yüklendi). Oyun orijinal haline döndü.`;
    });
  };

  const pct = progress.total ? Math.round((progress.translated / progress.total) * 100) : 0;

  return (
    <div className="flex-1 overflow-y-auto bg-gray-50 p-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm px-5 py-4 flex items-center gap-3">
          <div className="bg-red-100 p-2 rounded-lg shrink-0"><Gamepad2 className="text-red-700" size={20} /></div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-gray-500 uppercase">Oyun Konumu</div>
            {validation?.ok ? (
              <div className="flex items-center gap-1.5 text-sm text-green-700 min-w-0">
                <CheckCircle2 size={15} className="shrink-0" />
                <span className="font-mono truncate" title={validation.root}>{validation.root}</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-sm text-red-600">
                <XCircle size={15} className="shrink-0" />
                <span>{game.detecting ? 'Oyun aranıyor...' : validation?.error || game.detectError || 'Oyun konumu ayarlanmadı.'}</span>
              </div>
            )}
          </div>
          <button onClick={onOpenSettings} className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold bg-gray-100 hover:bg-gray-200 rounded-md border border-gray-300 shrink-0">
            <Settings size={15} /> Değiştir
          </button>
        </section>

        {sourceLoading && (
          <div className="flex items-center gap-2 text-sm bg-blue-50 border border-blue-200 text-blue-800 rounded-md p-3">
            <Loader2 size={16} className="animate-spin shrink-0" /> İngilizce metinler oyun arşivlerinden okunuyor. İlk seferde 15–30 saniye sürebilir, sonra önbellekten gelir.
          </div>
        )}
        {sourceError && (
          <div className="flex items-start gap-2 text-sm bg-red-50 border border-red-200 text-red-700 rounded-md p-3">
            <XCircle size={16} className="shrink-0 mt-0.5" /> <span>Oyunun metinleri okunamadı: {sourceError}</span>
          </div>
        )}

        <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-gray-800">Türkçe Yama</h2>
            <button onClick={() => refresh()} disabled={!validation?.ok || !!busy} className="text-gray-500 hover:text-gray-800 disabled:opacity-40" title="Durumu yenile">
              <RefreshCw size={16} />
            </button>
          </div>

          {onChangePatchType && (
            <div className="mb-5">
              <div className="text-xs font-semibold text-gray-500 uppercase mb-1.5">Çeviri türü</div>
              <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden">
                {Object.entries(PATCH_TYPES).map(([key, t]) => (
                  <button
                    key={key}
                    onClick={() => onChangePatchType(key)}
                    disabled={!!busy}
                    className={`px-4 py-2 text-sm font-semibold ${patchType === key ? 'bg-red-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'} disabled:opacity-50`}
                  >
                    {t.title}
                  </button>
                ))}
              </div>
              <p className="text-xs text-gray-500 mt-1.5">
                {patchType === 'manual'
                  ? `Abonelik yaması: çeviriler çalışma klasöründeki "${MANUAL_DIR}" alt klasöründe ayrı tutulur. Düzenleyicide istek panoya kopyalanır, Gemini uygulamasının cevabı geri yapıştırılır; API kullanılmaz. Çevrilmemiş satırlar API yamasından tamamlanmaz.`
                  : 'API yaması: çeviriler çalışma klasöründe tutulur ve Gemini API ile çevrilir.'}
                {' '}Düzenleyici, arama, ilerleme ve kurulum seçili türü kullanır; oyunda aynı anda tek yama kurulu olur.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
              <div className="text-xs font-semibold text-gray-500 uppercase">Çeviri ilerlemesi ({PATCH_TYPES[patchType].short})</div>
              <div className="text-xl font-bold text-gray-800 mt-1">{pct}%</div>
              <div className="h-1.5 bg-gray-200 rounded-full mt-2 overflow-hidden"><div className="h-full bg-red-600" style={{ width: `${pct}%` }} /></div>
              <div className="text-xs text-gray-500 mt-1">{progress.translated.toLocaleString('tr-TR')} / {progress.total.toLocaleString('tr-TR')} satır</div>
            </div>
            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
              <div className="text-xs font-semibold text-gray-500 uppercase">Oyundaki durum</div>
              <div className={`text-base font-bold mt-1 ${status?.installed ? 'text-green-700' : 'text-gray-500'}`}>
                {!status ? '—' : status.installed ? `Kurulu: ${PATCH_TYPES[status.patchType]?.title || PATCH_TYPES.api.title}` : 'Kurulu değil'}
              </div>
              <div className="text-xs text-gray-500 mt-1 space-y-0.5">
                {status?.installed && Object.entries(status.text || {}).filter(([, t]) => t.installed).map(([k, t]) => (
                  <div key={k}>{GROUPS[k]?.title || k}: {t.rows.toLocaleString('tr-TR')} satır</div>
                ))}
                {status?.installed && <div>Türkçe harfli fontlar: {status.fontsInstalled ? 'kurulu' : 'eksik'}</div>}
              </div>
            </div>
          </div>

          {status?.running && (
            <div className="mb-4 flex items-center gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-md p-3">
              <AlertTriangle size={16} /> Oyun şu an açık. Kurma ve kaldırma için önce oyunu ve başlatıcısını kapatın.
            </div>
          )}
          {status?.replaced && (
            <div className="mb-4 flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-md p-3">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>Yama kurulduktan sonra bazı oyun dosyaları değişmiş (Steam güncellemesi veya "dosyaları doğrula"). Türkçe için yamayı yeniden kurun.</span>
            </div>
          )}

          <label className="mb-3 flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={english} onChange={(e) => toggleEnglish(e.target.checked)} className="mt-0.5 accent-red-600" />
            <span>
              <b>Çevrilmemiş satırlar İngilizce görünsün</b>: henüz çevirmediğin satırlar oyuna Portekizce yerine İngilizce yazılır,
              böylece oyunda gördüğün çevrilmemiş metni üstteki aramayla bulabilirsin. (İngilizcesi bulunamayan az sayıda satır Portekizce kalır.)
            </span>
          </label>
          <label className="mb-4 flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={numbered} onChange={(e) => toggleNumbered(e.target.checked)} className="mt-0.5 accent-red-600" />
            <span>
              <b>Kopyaları numaralı kur</b> (test için): aynı İngilizce metnin otomatik kopyalanan çevirileri oyuna "TAMAM 1", "TAMAM 2" diye yazılır.
              Böylece alanına sığmayan kopya bulunur; numarası düzenleyicide "kopya #2" etiketiyle ve genel aramada görünür.
              Liste <span className="font-mono">{COPY_LIST_FILE}</span> dosyasına kaydedilir. İşareti kaldırıp yeniden kurunca numaralar kalkar.
            </span>
          </label>

          <div className="flex flex-wrap gap-3">
            <button
              onClick={handleInstall}
              disabled={!hasWorkspace || !validation?.ok || !!busy || status?.running || !!sourceError}
              title={!hasWorkspace ? 'Önce çalışma klasörünü açın' : ''}
              className="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold bg-red-700 hover:bg-red-800 text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy === 'install' ? <Loader2 size={18} className="animate-spin" /> : <Download size={18} />}
              {status?.installed ? 'Yamayı Güncelle' : 'Yamayı Kur'}
            </button>
            <button
              onClick={handleUninstall}
              disabled={!validation?.ok || !status?.installed || !!busy || status?.running}
              className="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-bold bg-white hover:bg-gray-100 text-gray-800 border border-gray-300 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy === 'uninstall' ? <Loader2 size={18} className="animate-spin" /> : <Trash2 size={18} />}
              Yamayı Kaldır
            </button>
          </div>

          {message && (
            <div className={`mt-4 text-sm rounded-md p-3 border ${message.type === 'error' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-green-50 border-green-200 text-green-800'}`}>
              {message.text}
            </div>
          )}
        </section>

        <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 text-sm text-gray-600 space-y-2">
          <div className="flex items-center gap-2 font-bold text-gray-800"><Info size={16} /> Nasıl çalışır?</div>
          <p>Oyunun PC sürümüne eklenen <b>Brezilya Portekizcesi</b> metinleri <span className="font-mono">mgspw\EXLANG\Text</span> klasöründedir. Yama Türkçeyi bu dosyalara yazar; çevrilmemiş satırlar Portekizce kalır. <b>Başlatıcıda oyun dilini "Português (Brasil)" seçin.</b></p>
          <p>İngilizce metinler oyunun <span className="font-mono">MLG</span> arşivlerinden (STAGEDAT, SLOT.DAT) okunur; bu arşivlere dokunulmaz.</p>
          <p><b>Telsiz konuşmaları</b> (görev sırasında alttaki codec yazıları) Portekizce görev arşivindedir (<span className="font-mono">EXLANG\disc0_rel\002aba34.DAT</span>). Bloklar yerinde kalır; Türkçesi kendi bloğuna sığmayan satırın metni, aynı bölümde daha kısa çevrilmiş satırların bıraktığı boş yere yazılır. Yer bulamayan birkaç satır kurulumda Portekizce kalır ve kurulum mesajında sayılır. Değişen arşiv parçaları kendi yerlerine yazılır; orijinalleri yedeklenir. Portekizce dosyalarda hiç olmayan birkaç metni oyun çok dilli dosyalardan (<span className="font-mono">MLG\Text</span>) İspanyolca gösterir; bunlar "Portekizce dosyalarda olmayan metinler" grubundadır. <b>Kasetler ve brifingler</b> <span className="font-mono">EXLANG\disc0_rel\0076531d.DAT</span> dosyasındadır. Çeviri Portekizceden uzun olabilir: kurulum kaseti büyütür, sonraki kasetleri kaydırır ve oyunun kasetleri bulduğu dizini (<span className="font-mono">EXLANG\disc0_rel\009645fa.PDT</span> içindeki dört girdi, kendi yerlerine) günceller. Oyun altyazı satırlarını kendisi bölmez: ~60 karakterden uzun satırlar ekrandan taşabilir, düzenleyici bunları uyarır.</p>
          <p>Yama ayrıca fontlara Türkçe harf ekler: <span className="font-mono">FONT</span> klasöründeki iki fonta <b>ğ Ğ ş Ş ı İ</b>, <span className="font-mono">Text</span> klasöründeki köşeli başlık fontlarına (MOTHER BASE, görev hazırlama, ana menü…) <b>Ğ Ş İ Ç Ö Ü</b>. Köşeli fontlar yalnız düz ASCII okuduğu için bu altı büyük harf oyun dosyasına, oyunun hiç göstermediği <span className="font-mono">_ ^ {'{'} {'}'} | \</span> karakterleri olarak yazılır ve iki font türü de bunları Türkçe harf olarak çizer. Bu yüzden çeviride bu karakterler kullanılmamalı; köşeli fontta küçük harf görünmez, büyük harfli satırları büyük harfle yazın.</p>
          <p>İlk kurulumda orijinal dosyalar <span className="font-mono">turkce_yama\yedek</span> klasörüne kopyalanır; "Yamayı Kaldır" bunları geri koyar. Steam'in "Oyun dosyalarını doğrula" özelliği de orijinal dosyaları geri getirir.</p>
        </section>
      </div>
    </div>
  );
}
