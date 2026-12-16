import { useState, useEffect, useCallback } from 'react';
import PatchTypeSelector from '../shared/PatchTypeSelector';
import { getStatus, installPatch, uninstallPatch } from '../../utils/mgs1/gameApi';
import { Download, Trash2, Loader2, CheckCircle2, XCircle, RefreshCw, AlertTriangle, Gamepad2, Info, Settings } from 'lucide-react';

// `game` comes from useGamePath(); `collectPatch()` returns [{ id, en, text }].
export default function Mgs1PatchManager({ hasWorkspace, collectPatch, progress, game, onOpenSettings, sourceError, patchType = 'api', onChangePatchType }) {
  const validation = game.validation;
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);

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
    const rows = await collectPatch();
    if (rows.length === 0) throw new Error('Çalışma klasöründe henüz kaydedilmiş Türkçe satır yok.');
    const res = await installPatch(validation.root, rows);
    const discs = Object.entries(res.discs);
    const replaced = [...new Set(discs.flatMap(([, r]) => r.replaced))];
    const unknown = [...new Set(discs.flatMap(([, r]) => r.unknown))];
    const skipped = discs.reduce((s, [, r]) => s + r.skipped, 0);
    let text = `Yama kuruldu: ${discs.map(([id, r]) => `${status?.discTitles?.[id] || id}: ${r.rows} codec, ${r.subtitleRows} altyazı satırı`).join(' · ')}; menüler: ${res.menu?.rows || 0} satır; ana menü ekranları: ${res.screens?.rows || 0} satır.`;
    if (replaced.length) text += ` Fontta olmayan harfler en yakın harfle yazıldı: ${replaced.join(' ')}.`;
    if (unknown.length) text += ` Oyunda kullanılamayan karakterler "?" oldu: ${unknown.join(' ')}.`;
    if (skipped) text += ` ${skipped} satırın İngilizcesi diskte farklı olduğu için atlandı.`;
    return text;
  });

  const handleUninstall = () => {
    if (!confirm('Türkçe yama oyundan kaldırılacak: değiştirilen disk sektörleri yedekten geri yüklenir. Çalışma klasöründeki çevirilerinize dokunulmaz. Devam edilsin mi?')) return;
    run('uninstall', async () => {
      await uninstallPatch(validation.root);
      return 'Yama kaldırıldı. Oyun orijinal İngilizce haline döndü.';
    });
  };

  const pct = progress.total ? Math.round((progress.translated / progress.total) * 100) : 0;
  const replacedOutside = status && Object.values(status.discs || {}).some((d) => d.replaced);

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

          {onChangePatchType && <PatchTypeSelector type={patchType} onChange={onChangePatchType} disabled={!!busy} />}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-5">
            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
              <div className="text-xs font-semibold text-gray-500 uppercase">Çeviri ilerlemesi</div>
              <div className="text-xl font-bold text-gray-800 mt-1">{pct}%</div>
              <div className="h-1.5 bg-gray-200 rounded-full mt-2 overflow-hidden"><div className="h-full bg-red-600" style={{ width: `${pct}%` }} /></div>
              <div className="text-xs text-gray-500 mt-1">{progress.translated} / {progress.total} satır</div>
            </div>
            {['disc1', 'disc2'].map((id) => {
              const s = status?.discs?.[id];
              return (
                <div key={id} className="rounded-lg bg-gray-50 border border-gray-200 p-3">
                  <div className="text-xs font-semibold text-gray-500 uppercase">{status?.discTitles?.[id] || id} (İngilizce)</div>
                  <div className={`text-base font-bold mt-1 ${s?.installed ? 'text-green-700' : 'text-gray-500'}`}>
                    {!s ? '—' : s.installed ? 'Kurulu' : 'Kurulu değil'}
                  </div>
                  <div className="text-xs text-gray-500 mt-1">{s?.installed ? `${s.rows} codec · ${s.subtitleRows} altyazı satırı` : s?.replaced ? 'Disk sonradan değişmiş' : ''}</div>
                </div>
              );
            })}
            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3">
              <div className="text-xs font-semibold text-gray-500 uppercase">Menüler</div>
              <div className={`text-base font-bold mt-1 ${status?.menu?.installed ? 'text-green-700' : 'text-gray-500'}`}>
                {!status ? '—' : status.menu?.installed ? 'Kurulu' : 'Kurulu değil'}
              </div>
              <div className="text-xs text-gray-500 mt-1">{status?.menu?.installed ? `${status.menu.rows} satır` : ''}</div>
            </div>
          </div>

          {status?.running && (
            <div className="mb-4 flex items-center gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-md p-3">
              <AlertTriangle size={16} /> Oyun şu an açık. Kurma ve kaldırma için önce oyunu kapatın.
            </div>
          )}
          {replacedOutside && (
            <div className="mb-4 flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-md p-3">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>Yama kurulduktan sonra oyun dosyası değişmiş (Steam güncellemesi veya "dosyaları doğrula"). Türkçe metinler için yamayı yeniden kurun.</span>
            </div>
          )}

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
          <p>Metinler <span className="font-mono">windata\alldata.bin</span> içindeki İngilizce PS1 disklerinde durur: telsiz (codec) konuşmaları <span className="font-mono">RADIO.DAT</span>, ara sahne altyazıları <span className="font-mono">DEMO.DAT</span>, sesli diyalog altyazıları <span className="font-mono">VOX.DAT</span>, video altyazıları <span className="font-mono">ZMOVIE.STR</span> içinde. Yama iki diske de uygulanır; çevrilmemiş satırlar İngilizce kalır. Oyunu <b>İngilizce</b> sürümle oynayın.</p>
          <p>Codec metni İngilizceden uzun olabilir: yeni RADIO.DAT diskin sonundaki boş alana yazılır, oyunun çağrı adresleri güncellenir. Bir çağrının komut bloğu en fazla 64 KB olabilir (141.80 çağrılarından biri bu sınıra çok yakın).</p>
          <p>Altyazılar sahnenin kendi verisiyle birlikte durur. Bir sahnenin altyazısı, o sahnenin diskteki boş yeri kadar uzayabilir (sol listede her sahnenin "boş yer" bilgisi yazar). Sığmayan sahne olursa kurulum hiçbir şey yazmadan durur ve hangi sahnelerin kısaltılması gerektiğini söyler.</p>
          <p>Eşya ve silah menüleri, açıklamalar ve menü mesajları M2'nin oyunu başlattığı RAM görüntülerinde (<span className="font-mono">mgs_en_disc1</span>, <span className="font-mono">mgs_us_disc1</span>) durur; yama ikisine de uygulanır. Bu dosyalar orijinal boyutlarında yeniden sıkıştırılır; orijinalleri yedeklenir.</p>
          <p>Oyunun İngilizce fontuna <b>ç ğ ı ö ş ü Ç Ğ İ Ö Ş Ü</b> harfleri eklenir. Bunlar için oyunun (neredeyse) hiç kullanmadığı <span className="font-mono">[ ] ^ \ = + &amp; &lt; &gt; _ ` *</span> karakterlerinin yeri kullanıldığından çeviride bu karakterler kullanılamaz.</p>
          <p>Telsiz kutusu en fazla <b>4 satır</b>, altyazılar en fazla <b>2 satır</b> ve satır başına yaklaşık <b>40 karakter</b> gösterir; daha uzun satırları oyun kendisi bölüp kaydırır.</p>
          <p>Değiştirilen disk sektörlerinin orijinalleri <span className="font-mono">turkce_yama\yedek</span> klasörüne kaydedilir; "Yamayı Kaldır" bunları geri yazar. Altyazı uzayınca sahnenin geri kalanı da kaydığı için, bütün altyazılar çevrildiğinde bu yedek birkaç yüz MB olabilir.</p>
        </section>
      </div>
    </div>
  );
}
