// Buttons of the subscription patch in an editor: "Bağlam Dosyası", "İsteği Kopyala", "Cevabı Yapıştır"
// and the paste dialog. The logic is in utils/manualTranslation.js; any editor can use it.
import { useState, useEffect } from 'react';
import { Loader2, FileText, ClipboardCopy, ClipboardPaste, X } from 'lucide-react';
import { buildManualRequest, readPending, writePending, clearPending, parseManualAnswer } from '../../utils/manualTranslation';

/**
 * manual     - { scope, onSaveContext }: scope is the game id (keeps pending requests apart),
 *              onSaveContext() saves the game's English text and returns where (optional)
 * fileId     - the open file
 * rows       - rows the request is built from (the rows "Toplu Çevir" would send)
 * request    - { prompt, model, glossary, contextFor, thinking } as for the API
 * isKnownId  - id => the row is still in the file
 * onApply(map) - puts the pasted translations (row id -> text) into the editor
 */
export default function ManualTranslateBar({ manual, fileId, rows, request, isKnownId, onApply, accent = 'red' }) {
  const scope = manual?.scope;
  const [pending, setPending] = useState(() => readPending(scope, fileId));
  useEffect(() => { setPending(readPending(scope, fileId)); }, [scope, fileId]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [busy, setBusy] = useState(false);

  const copyRequest = async () => {
    if (rows.length === 0) return alert('Bu görünümde çevrilecek satır yok.');
    const r = buildManualRequest(rows, request);
    try {
      await navigator.clipboard.writeText(r.text);
    } catch (err) {
      return alert('Panoya kopyalanamadı: ' + err.message);
    }
    setPending(writePending(scope, fileId, r.ids));
    alert(`İstek panoya kopyalandı: ${r.ids.length} satır${r.parts > 1 ? ` (görünümdeki ${r.rows} satırın ilk parçası; cevabı yapıştırdıktan sonra kalanlar için tekrar kopyalayın)` : ''}.\n\nGemini'ye yapıştırın (bağlam dosyasını da ekleyin), cevabı "Cevabı Yapıştır" ile geri getirin.`);
  };

  const applyAnswer = () => {
    if (!pending) return alert('Önce "İsteği Kopyala" ile bir istek hazırlayın.');
    let map;
    try {
      map = parseManualAnswer(pasteText, pending.ids, isKnownId);
    } catch (err) {
      return alert(err.message);
    }
    onApply(map);
    const missing = pending.ids.length - map.size;
    clearPending(scope, fileId);
    setPending(null);
    setPasteOpen(false);
    setPasteText('');
    alert(`${map.size} satır yerleştirildi${missing ? `, ${missing} satır cevapta yoktu (boş kaldı)` : ''}. Kaydetmeyi unutmayın.`);
  };

  const saveContext = async () => {
    setBusy(true);
    try {
      const where = await manual.onSaveContext();
      alert(`Bağlam dosyası kaydedildi:\n${where}\n\nGemini'de sohbete bu dosyayı ekleyin; aynı sohbette birden çok istek gönderebilirsiniz.`);
    } catch (err) {
      alert('Bağlam dosyası kaydedilemedi: ' + err.message);
    } finally {
      setBusy(false);
    }
  };

  const small = 'flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md bg-gray-100 text-gray-700 font-medium hover:bg-gray-200 disabled:opacity-50';
  const primary = accent === 'blue' ? 'bg-blue-600 hover:bg-blue-700' : 'bg-red-600 hover:bg-red-700';
  const gradient = accent === 'blue' ? 'from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700' : 'from-red-600 to-orange-600 hover:from-red-700 hover:to-orange-700';

  return (
    <>
      {manual?.onSaveContext && (
        <button onClick={saveContext} disabled={busy} title="Oyunun bütün İngilizce metnini masaüstüne kaydeder; Gemini sohbetine dosya olarak ekleyin" className={small}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} Bağlam Dosyası
        </button>
      )}
      <button onClick={copyRequest} disabled={rows.length === 0} title="API'ye gidecek isteğin aynısını panoya kopyalar (görünümdeki çevrilmemiş satırlar)" className={small}>
        <ClipboardCopy size={13} /> İsteği Kopyala
      </button>
      <button
        onClick={() => setPasteOpen(true)}
        disabled={!pending}
        title={pending ? `Bekleyen istek: ${pending.ids.length} satır` : 'Önce "İsteği Kopyala"'}
        className={`flex items-center gap-1.5 bg-gradient-to-r ${gradient} text-white px-3 py-1.5 rounded-md text-sm font-bold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed`}
      >
        <ClipboardPaste size={16} /> Cevabı Yapıştır{pending ? ` (${pending.ids.length})` : ''}
      </button>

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
              <button onClick={applyAnswer} disabled={!pasteText.trim()} className={`px-3 py-1.5 rounded-md text-sm font-bold ${primary} text-white disabled:opacity-50`}>Satırlara Yerleştir</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
