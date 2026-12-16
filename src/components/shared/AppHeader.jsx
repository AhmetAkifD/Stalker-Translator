import { ArrowLeft, Settings, Loader2 } from 'lucide-react';
import { accentOf } from './theme';
import { useAiActivity } from '../../utils/aiActivity';

// Shows which API key and model the AI request running right now is trying (any page, any request).
function AiActivityBadge() {
  const a = useAiActivity();
  if (!a) return null;
  return (
    <div
      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-900/60 border border-emerald-700 text-emerald-100 text-xs font-medium shrink-0 whitespace-nowrap"
      title={`Yapay zeka isteği sürüyor: Anahtar ${a.keyIndex + 1}/${a.keyCount} (${a.keyLabel}) · ${a.model} · deneme ${a.attempt}/${a.attempts}${a.count > 1 ? ` · aynı anda ${a.count} istek` : ''}`}
    >
      <Loader2 size={13} className="animate-spin shrink-0" />
      <span>
        <span className="text-emerald-300">Anahtar {a.keyIndex + 1}/{a.keyCount} · </span>
        <span className="font-mono">{a.model}</span>
        {a.attempt > 1 && <span className="text-amber-300"> · deneme {a.attempt}/{a.attempts}</span>}
        {a.count > 1 && <span className="text-emerald-300"> · {a.count} istek</span>}
      </span>
    </div>
  );
}

// Common top bar for every game page: back button, title, page-specific actions, settings button (top right).
export default function AppHeader({ title, accent = 'blue', onBack, settingsOpen = false, onToggleSettings, children }) {
  const a = accentOf(accent);
  return (
    <header className="h-12 bg-gray-900 border-b border-gray-800 flex items-center px-4 gap-3 shrink-0">
      <button onClick={onBack} className="text-gray-400 hover:text-white transition-colors" title="Ana Menüye Dön">
        <ArrowLeft size={20} />
      </button>
      <div className="h-4 w-px bg-gray-700" />
      <h1 className="text-white font-bold text-sm tracking-wide truncate">{title}</h1>
      <AiActivityBadge />

      <div className="ml-auto flex items-center gap-1">
        {children}
        {onToggleSettings && (
          <>
            <div className="h-5 w-px bg-gray-700 mx-1" />
            <button
              onClick={onToggleSettings}
              title="Bu oyunun ayarları"
              className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 text-sm font-medium transition-colors ${settingsOpen ? a.solid : 'text-gray-300 hover:text-white hover:bg-gray-800'}`}
            >
              <Settings size={17} />
              <span className="hidden sm:inline">Ayarlar</span>
            </button>
          </>
        )}
      </div>
    </header>
  );
}

// Button style for actions placed inside the header (glossary, patch, ...).
export function HeaderButton({ icon: Icon, label, active = false, accent = 'blue', onClick, disabled, title }) {
  const a = accentOf(accent);
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title || label}
      className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 text-sm font-medium transition-colors disabled:opacity-40 ${active ? a.solid : 'text-gray-300 hover:text-white hover:bg-gray-800'}`}
    >
      <Icon size={17} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
