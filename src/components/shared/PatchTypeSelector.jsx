import { PATCH_TYPES, MANUAL_DIR } from '../../utils/patchTypes';

// "API yaması / Abonelik yaması" switch for a patch screen (see utils/patchTypes.js).
export default function PatchTypeSelector({ type, onChange, disabled = false, accent = 'red' }) {
  const on = accent === 'blue' ? 'bg-blue-600 text-white' : 'bg-red-600 text-white';
  return (
    <div className="mb-5">
      <div className="text-xs font-semibold text-gray-500 uppercase mb-1.5">Çeviri türü</div>
      <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden">
        {Object.entries(PATCH_TYPES).map(([key, t]) => (
          <button
            key={key}
            type="button"
            onClick={() => onChange(key)}
            disabled={disabled}
            className={`px-4 py-2 text-sm font-semibold ${type === key ? on : 'bg-white text-gray-700 hover:bg-gray-50'} disabled:opacity-50`}
          >
            {t.title}
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-500 mt-1.5">
        {type === 'manual'
          ? `Abonelik yaması: çeviriler çalışma klasöründeki "${MANUAL_DIR}" alt klasöründe ayrı tutulur. Düzenleyicide istek panoya kopyalanır, Gemini uygulamasının cevabı geri yapıştırılır; API kullanılmaz. Çevrilmemiş satırlar API yamasından tamamlanmaz.`
          : 'API yaması: çeviriler çalışma klasöründe tutulur ve Gemini API ile çevrilir.'}
        {' '}Düzenleyici, arama, ilerleme ve kurulum seçili türü kullanır; oyunda aynı anda tek yama kurulu olur.
      </p>
    </div>
  );
}

// small header label that shows which patch is being edited
export function PatchTypeBadge({ type, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Şu an gösterilen, kaydedilen ve kurulan çeviriler. Değiştirmek için Yama ekranındaki seçiciyi kullanın."
      className={`text-xs font-bold px-2.5 py-1 rounded-full border ${type === 'manual' ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-white/10 text-white border-white/30'}`}
    >
      {PATCH_TYPES[type].title}
    </button>
  );
}
