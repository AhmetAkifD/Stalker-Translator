import { useState } from 'react';
import { Bot, RotateCcw, Gauge, Loader2 } from 'lucide-react';
import ModelSelector from '../ModelSelector';
import ApiKeyList from './ApiKeyList';
import { SettingsSection } from './SettingsPage';
import { accentOf } from './theme';
import { THINKING_LEVELS } from '../../hooks/useAiSettings';
import { probeThinking } from '../../utils/geminiApi';

const levelLabel = (v) => THINKING_LEVELS.find((l) => l.value === v)?.label || v;

// Model selection, thinking level, system prompt and API key — identical for every game.
// `ai` is the object returned by useAiSettings(); `promptHint` is an optional game-specific note.
export default function AiSettingsSection({ ai, accent = 'blue', promptHint }) {
  const a = accentOf(accent);
  const [probe, setProbe] = useState(null); // null | { loading } | { model, rows } | { error }

  const runProbe = async () => {
    if (!ai.apiKey) return setProbe({ error: 'Önce bir API anahtarı girin.' });
    setProbe({ loading: true });
    try {
      const rows = await probeThinking(ai.apiKey, ai.model, ['', 'low', 'high']);
      setProbe({ model: ai.model, rows });
    } catch (err) {
      setProbe({ error: err.message });
    }
  };

  return (
    <SettingsSection
      icon={Bot}
      accent={accent}
      title="Yapay Zeka"
      description="API anahtarları, model listesi ve düşünme seviyesi tüm oyunlarda ortaktır; çeviri komutu bu oyuna özeldir."
    >
      <div className="space-y-5">
        <div className="flex flex-wrap gap-4 items-end">
          <ModelSelector selectedModel={ai.model} onSelectModel={ai.setModel} models={ai.models} setModels={ai.setModels} />
          <p className="text-xs text-gray-500 flex-1 min-w-[200px] pb-1.5">
            Seçili model başarısız olursa listede altındaki modeller sırayla denenir; hepsi başarısız olursa sıradaki API anahtarına geçilir. Sırayı ok tuşlarıyla değiştirebilirsiniz.
          </p>
        </div>

        <div>
          <div className="flex flex-wrap gap-4 items-end">
            <div className="w-64">
              <label className="block text-xs font-semibold text-gray-500 mb-1">Düşünme seviyesi</label>
              <select
                value={ai.thinkingSetting.value}
                onChange={(e) => ai.thinkingSetting.set(e.target.value)}
                className={`w-full border border-gray-300 rounded px-3 py-1.5 text-sm bg-white focus:ring-2 ${a.ring} outline-none`}
              >
                {THINKING_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
            </div>
            <p className="text-xs text-gray-500 flex-1 min-w-[200px] pb-1.5">
              Modelin cevap vermeden önce ne kadar düşüneceği; bütün oyunlarda ve bütün çeviri isteklerinde (tek satır, toplu, otomatik) kullanılır. "Modelin varsayılanı" seçilirse ayar gönderilmez ve model kendi seviyesini kullanır. Düşük seviye daha hızlıdır ve daha az düşünme tokeni harcar. Ayarı desteklemeyen modellerde (Gemini 2.5 ve öncesi) istek ayarsız tekrar gönderilir.
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={runProbe}
              disabled={probe?.loading}
              className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md bg-gray-100 text-gray-700 font-medium hover:bg-gray-200 disabled:opacity-50"
              title="Seçili modele her seviye için kısa bir istek gönderir (çok az token harcar)"
            >
              {probe?.loading ? <Loader2 size={13} className="animate-spin" /> : <Gauge size={13} />} Düşünme ayarını dene
            </button>
            {probe?.error && <span className="text-xs text-red-600">{probe.error}</span>}
          </div>
          {probe?.rows && (
            <table className="mt-2 text-xs border border-gray-200 rounded">
              <thead className="bg-gray-50 text-gray-500">
                <tr><th className="px-3 py-1 text-left">{probe.model}</th><th className="px-3 py-1 text-right">Düşünme tokeni</th><th className="px-3 py-1 text-right">Süre</th><th className="px-3 py-1 text-left">Not</th></tr>
              </thead>
              <tbody>
                {probe.rows.map((r) => (
                  <tr key={r.level} className="border-t border-gray-100">
                    <td className="px-3 py-1">{levelLabel(r.level)}</td>
                    <td className="px-3 py-1 text-right font-mono">{r.error ? '—' : r.thoughts}</td>
                    <td className="px-3 py-1 text-right font-mono">{(r.ms / 1000).toFixed(1)} sn</td>
                    <td className="px-3 py-1 text-gray-500">{r.error ? `Hata: ${r.error}` : r.dropped ? 'Model seviyeyi kabul etmedi, ayarsız gönderildi' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <ApiKeyList keys={ai.apiKeys} setKeys={ai.setApiKeys} accent={accent} />

        <div>
          <div className="flex items-center gap-2 mb-1">
            <label className="text-xs font-semibold text-gray-500">System Prompt</label>
            {ai.prompt !== ai.defaultPrompt && (
              <button type="button" onClick={ai.resetPrompt} className={`ml-auto flex items-center gap-1 text-xs ${a.link} hover:underline`}>
                <RotateCcw size={11} /> Varsayılana dön
              </button>
            )}
          </div>
          <textarea
            value={ai.prompt}
            onChange={(e) => ai.setPrompt(e.target.value)}
            rows={5}
            className={`w-full border border-gray-300 rounded-md px-3 py-2 text-sm leading-relaxed focus:ring-2 ${a.ring} outline-none resize-y`}
          />
          <p className="text-xs text-gray-500 mt-1">Bu komut her çeviri isteğinde yapay zekaya gönderilir.{promptHint ? ' ' + promptHint : ''}</p>
        </div>
      </div>
    </SettingsSection>
  );
}
