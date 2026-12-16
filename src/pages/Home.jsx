import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, BookOpen, Languages, Sparkles } from 'lucide-react';

export default function Home() {
  const [selectedGame, setSelectedGame] = useState(null);
  const navigate = useNavigate();

  const handleGameSelect = (game) => {
    setSelectedGame(game);
  };

  return (
    <div className="min-h-screen bg-gray-900 flex items-center justify-center p-6 overflow-y-auto font-sans text-white">
      <div className="w-full max-w-4xl relative min-h-[580px] flex items-center justify-center py-4">
        
        {/* Step 1: Game Selection */}
        <div 
          className={`absolute w-full max-w-md transition-all duration-500 ease-in-out flex flex-col gap-4 ${
            selectedGame ? '-translate-x-[150%] opacity-0 pointer-events-none' : 'translate-x-0 opacity-100'
          }`}
        >
          <div className="text-center mb-6">
            <h1 className="text-3xl font-bold text-gray-100 mb-2">Game Translator</h1>
            <p className="text-gray-400">Select a game to begin translation workflow</p>
          </div>
          
          <div className="bg-gray-800 rounded-lg p-2 shadow-2xl border border-gray-700">
            <button
              onClick={() => handleGameSelect('stalker')}
              className="w-full flex items-center justify-between p-4 rounded bg-gray-700/50 hover:bg-blue-600/30 border border-transparent hover:border-blue-500 transition-all text-left group"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-lg group-hover:text-blue-100 transition-colors">S.T.A.L.K.E.R.: Shadow of Chernobyl</span>
                <span className="text-xs text-gray-400 mt-1">XML Localization Files</span>
              </div>
              <ChevronRight className="text-gray-500 group-hover:text-blue-400 transition-colors" />
            </button>
            
            <button
              onClick={() => handleGameSelect('darkmessiah')}
              className="w-full flex items-center justify-between p-4 rounded bg-gray-700/50 hover:bg-red-700/30 border border-transparent hover:border-red-500 transition-all text-left group mt-2"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-lg group-hover:text-red-100 transition-colors">Dark Messiah of Might &amp; Magic</span>
                <span className="text-xs text-gray-400 mt-1">Source Localization Files · Tek Tıkla Kurulum</span>
              </div>
              <ChevronRight className="text-gray-500 group-hover:text-red-400 transition-colors" />
            </button>

            <button
              onClick={() => handleGameSelect('metalgear')}
              className="w-full flex items-center justify-between p-4 rounded bg-gray-700/50 hover:bg-emerald-700/30 border border-transparent hover:border-emerald-500 transition-all text-left group mt-2"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-lg group-hover:text-emerald-100 transition-colors">METAL GEAR &amp; METAL GEAR 2: Solid Snake</span>
                <span className="text-xs text-gray-400 mt-1">Master Collection · .raw Metin Dosyaları · Tek Tıkla Kurulum</span>
              </div>
              <ChevronRight className="text-gray-500 group-hover:text-emerald-400 transition-colors" />
            </button>

            <button
              onClick={() => handleGameSelect('metalgearsolid')}
              className="w-full flex items-center justify-between p-4 rounded bg-gray-700/50 hover:bg-amber-700/30 border border-transparent hover:border-amber-500 transition-all text-left group mt-2"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-lg group-hover:text-amber-100 transition-colors">METAL GEAR SOLID</span>
                <span className="text-xs text-gray-400 mt-1">Master Collection · Codec Konuşmaları (PS1 diskleri) · Tek Tıkla Kurulum</span>
              </div>
              <ChevronRight className="text-gray-500 group-hover:text-amber-400 transition-colors" />
            </button>

            <button
              onClick={() => handleGameSelect('peacewalker')}
              className="w-full flex items-center justify-between p-4 rounded bg-gray-700/50 hover:bg-sky-700/30 border border-transparent hover:border-sky-500 transition-all text-left group mt-2"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-lg group-hover:text-sky-100 transition-colors">METAL GEAR SOLID PEACE WALKER</span>
                <span className="text-xs text-gray-400 mt-1">Master Collection · Portekizce dil dosyaları · Tek Tıkla Kurulum</span>
              </div>
              <ChevronRight className="text-gray-500 group-hover:text-sky-400 transition-colors" />
            </button>

            <button
              onClick={() => handleGameSelect('gothic')}
              className="w-full flex items-center justify-between p-4 rounded bg-gray-700/50 hover:bg-orange-700/30 border border-transparent hover:border-orange-500 transition-all text-left group mt-2"
            >
              <div className="flex flex-col">
                <span className="font-semibold text-lg group-hover:text-orange-100 transition-colors">Gothic</span>
                <span className="text-xs text-gray-400 mt-1">Daedalus betikleri ve diyalog altyazıları · Tek Tıkla Kurulum</span>
              </div>
              <ChevronRight className="text-gray-500 group-hover:text-orange-400 transition-colors" />
            </button>

            <button disabled className="w-full flex items-center justify-between p-4 rounded text-left opacity-50 cursor-not-allowed mt-2">
              <div className="flex flex-col">
                <span className="font-medium text-gray-400">More games coming soon...</span>
              </div>
            </button>
          </div>
        </div>

        {/* Step 2: Tools Selection */}
        <div 
          className={`absolute w-full max-w-md transition-all duration-500 ease-in-out flex flex-col gap-4 ${
            selectedGame ? 'translate-x-0 opacity-100' : 'translate-x-[150%] opacity-0 pointer-events-none'
          }`}
        >
          <div className="text-center mb-4 relative">
            <button 
              onClick={() => setSelectedGame(null)}
              className="absolute left-0 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white flex items-center gap-1 text-sm font-medium transition-colors"
            >
              <ChevronRight className="rotate-180" size={16} /> Back
            </button>
            <h1 className="text-3xl font-bold text-gray-100 mb-2">Select Tool</h1>
            <p className={{ stalker: 'text-blue-300', darkmessiah: 'text-red-300', metalgear: 'text-emerald-300', metalgearsolid: 'text-amber-300', peacewalker: 'text-sky-300', gothic: 'text-orange-300' }[selectedGame] || 'text-gray-300'}>
              {{ stalker: 'S.T.A.L.K.E.R.: Shadow of Chernobyl', darkmessiah: 'Dark Messiah of Might & Magic', metalgear: 'METAL GEAR & METAL GEAR 2: Solid Snake', metalgearsolid: 'METAL GEAR SOLID', peacewalker: 'METAL GEAR SOLID PEACE WALKER', gothic: 'Gothic' }[selectedGame] || ''}
            </p>
          </div>
          
          <div className="flex flex-col gap-3">
            {selectedGame === 'stalker' ? (
              <>
                <button
                  onClick={() => navigate('/translator')}
                  className="w-full flex items-center p-5 rounded-lg bg-gray-800/80 hover:bg-gray-700/80 border border-gray-600 hover:border-blue-500 backdrop-blur-sm transition-all text-left group shadow-lg"
                >
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2 mb-1">
                      <Languages className="text-blue-400 group-hover:text-blue-300" size={20} />
                      <span className="font-bold text-lg text-white">İngilizceden Türkçeye Çeviri</span>
                    </div>
                    <span className="text-xs text-gray-400 leading-relaxed">Ana çeviri arayüzü. Gemini Yapay Zeka kullanarak XML dosyalarını toplu olarak çevirin ve düzenleyin.</span>
                  </div>
                </button>

                <button
                  onClick={() => navigate('/glossary')}
                  className="w-full flex items-center p-5 rounded-lg bg-gray-800/80 hover:bg-gray-700/80 border border-gray-600 hover:border-blue-500 backdrop-blur-sm transition-all text-left group shadow-lg"
                >
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2 mb-1">
                      <BookOpen className="text-blue-400 group-hover:text-blue-300" size={20} />
                      <span className="font-bold text-lg text-white">Özel Çeviri Sözlüğü (Glossary)</span>
                    </div>
                    <span className="text-xs text-gray-400 leading-relaxed">Oyun içi özel terimleri, fraksiyon adlarını ve çeviri kurallarını belirleyin. Model bu kurallara harfiyen uyar.</span>
                  </div>
                </button>

                <button
                  onClick={() => navigate('/deasciifier')}
                  className="w-full flex items-center p-5 rounded-lg bg-gray-800/80 hover:bg-gray-700/80 border border-gray-600 hover:border-blue-500 backdrop-blur-sm transition-all text-left group shadow-lg"
                >
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2 mb-1">
                      <Sparkles className="text-blue-400 group-hover:text-blue-300" size={20} />
                      <span className="font-bold text-lg text-white">Türkçe Karakter Restorasyonu</span>
                    </div>
                    <span className="text-xs text-gray-400 leading-relaxed">De-asciifier Algoritması. Çevrilmiş İngilizce karakterli metinlerinizi otomatik Türkçe karakterlere dönüştürün.</span>
                  </div>
                </button>
              </>
            ) : selectedGame === 'gothic' ? (
              <button
                onClick={() => navigate('/gothic')}
                className="w-full flex items-center p-5 rounded-lg bg-gray-800/80 hover:bg-gray-700/80 border border-gray-600 hover:border-orange-500 backdrop-blur-sm transition-all text-left group shadow-lg"
              >
                <div className="flex flex-col">
                  <div className="flex items-center gap-2 mb-1">
                    <Languages className="text-orange-400 group-hover:text-orange-300" size={20} />
                    <span className="font-bold text-lg text-white">Türkçe Yama Stüdyosu</span>
                  </div>
                  <span className="text-xs text-gray-400 leading-relaxed">Diyalogları (NPC NPC sırasıyla), eşyaları, kitapları, günlüğü ve menüleri çevirin. Yamayı oyuna tek tıkla kurun / kaldırın; Türkçe harfler fontlara eklenir, orijinal dosyalar yedeklenir.</span>
                </div>
              </button>
            ) : selectedGame === 'peacewalker' ? (
              <button
                onClick={() => navigate('/peacewalker')}
                className="w-full flex items-center p-5 rounded-lg bg-gray-800/80 hover:bg-gray-700/80 border border-gray-600 hover:border-sky-500 backdrop-blur-sm transition-all text-left group shadow-lg"
              >
                <div className="flex flex-col">
                  <div className="flex items-center gap-2 mb-1">
                    <Languages className="text-sky-400 group-hover:text-sky-300" size={20} />
                    <span className="font-bold text-lg text-white">Türkçe Yama Stüdyosu</span>
                  </div>
                  <span className="text-xs text-gray-400 leading-relaxed">Hikâye, telsiz, görev, eşya ve menü metinlerini çevirin. Yamayı oyuna tek tıkla kurun / kaldırın; Türkçe harfler fontlara eklenir, oyun Portekizce dil seçeneğiyle oynanır.</span>
                </div>
              </button>
            ) : selectedGame === 'metalgearsolid' ? (
              <button
                onClick={() => navigate('/metalgearsolid')}
                className="w-full flex items-center p-5 rounded-lg bg-gray-800/80 hover:bg-gray-700/80 border border-gray-600 hover:border-amber-500 backdrop-blur-sm transition-all text-left group shadow-lg"
              >
                <div className="flex flex-col">
                  <div className="flex items-center gap-2 mb-1">
                    <Languages className="text-amber-400 group-hover:text-amber-300" size={20} />
                    <span className="font-bold text-lg text-white">Türkçe Yama Stüdyosu</span>
                  </div>
                  <span className="text-xs text-gray-400 leading-relaxed">Codec (telsiz) konuşmalarını çevirin. Yamayı oyuna tek tıkla kurun / kaldırın; Türkçe harfler fonta eklenir, değiştirilen disk sektörleri yedeklenir.</span>
                </div>
              </button>
            ) : selectedGame === 'metalgear' ? (
              <button
                onClick={() => navigate('/metalgear')}
                className="w-full flex items-center p-5 rounded-lg bg-gray-800/80 hover:bg-gray-700/80 border border-gray-600 hover:border-emerald-500 backdrop-blur-sm transition-all text-left group shadow-lg"
              >
                <div className="flex flex-col">
                  <div className="flex items-center gap-2 mb-1">
                    <Languages className="text-emerald-400 group-hover:text-emerald-300" size={20} />
                    <span className="font-bold text-lg text-white">Türkçe Yama Stüdyosu</span>
                  </div>
                  <span className="text-xs text-gray-400 leading-relaxed">Telsiz konuşmalarını, eşya açıklamalarını ve menüleri çevirin. Yamayı oyuna tek tıkla kurun / kaldırın; orijinal dosyalar yedeklenir.</span>
                </div>
              </button>
            ) : (
              <button
                onClick={() => navigate('/darkmessiah')}
                className="w-full flex items-center p-5 rounded-lg bg-gray-800/80 hover:bg-gray-700/80 border border-gray-600 hover:border-red-500 backdrop-blur-sm transition-all text-left group shadow-lg"
              >
                <div className="flex flex-col">
                  <div className="flex items-center gap-2 mb-1">
                    <Languages className="text-red-400 group-hover:text-red-300" size={20} />
                    <span className="font-bold text-lg text-white">Türkçe Yama Stüdyosu</span>
                  </div>
                  <span className="text-xs text-gray-400 leading-relaxed">Altyazı, görev, menü ve eşya metinlerini çevirin. Yamayı oyuna tek tıkla kurun / kaldırın; Türkçe, İngilizceden ayrı bir dil olarak seçilir.</span>
                </div>
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
