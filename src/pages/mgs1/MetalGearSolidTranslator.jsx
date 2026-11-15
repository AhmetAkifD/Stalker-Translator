import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Download, Wand2 } from 'lucide-react';
import DarkMessiahFileBrowser from '../../components/darkmessiah/DarkMessiahFileBrowser';
import DarkMessiahEditor from '../../components/darkmessiah/DarkMessiahEditor';
import GamePathSection from '../../components/darkmessiah/GamePathSection';
import Mgs1PatchManager from '../../components/mgs1/Mgs1PatchManager';
import { MGS1_GLOSSARIES } from '../../utils/mgs1/glossaryTerms';
import AutoTranslatePanel from '../../components/shared/AutoTranslatePanel';
import GlossaryEditor from '../../components/GlossaryEditor';
import AppHeader, { HeaderButton } from '../../components/shared/AppHeader';
import GlobalSearch from '../../components/shared/GlobalSearch';
import SettingsPage from '../../components/shared/SettingsPage';
import AiSettingsSection from '../../components/shared/AiSettingsSection';
import ReopenFolderBanner from '../../components/shared/ReopenFolderBanner';
import { useAiSettings } from '../../hooks/useAiSettings';
import { useRememberedFolder } from '../../hooks/useRememberedFolder';
import { useGamePath } from '../../utils/darkmessiah/useGamePath';
import * as mgs1Api from '../../utils/mgs1/gameApi';
import { loadSources, buildGroups, buildFiles, computeAllStats, createEditorSource, collectPatch, formatFor, needsMgs1Translation } from '../../utils/mgs1/workspace';
import { initGlossarySystem, loadAllGlossaries, saveGlossary, deleteGlossary } from '../../utils/glossaryManager';

const HANDLE_KEY = 'mgs1-workspace';
const GAME_PATH_OPTIONS = { storageKey: 'mgs1GamePath', api: mgs1Api };
const DEFAULT_PROMPT = 'You are translating METAL GEAR SOLID (1998), a cinematic military stealth action game, from English to Turkish. The texts are codec (radio) conversations between Solid Snake and his support team, and subtitles of cutscenes, voiced dialogue and videos. Use natural, fluent Turkish with a military radio tone; keep each character\'s personality (Campbell: commanding officer, Mei Ling: cheerful, quotes proverbs; Otacon: nervous engineer; Master Miller: drill instructor). Snake and his team address each other informally ("sen").';
const MGS1_GLOSSARY_SEED = [
  { id: 'mgs1_1', original: 'Shadow Moses', translation: 'Shadow Moses', pronunciation: "Şedov Mozis (Shadow Moses'a, Shadow Moses'ın)" },
  { id: 'mgs1_2', original: 'Ration', translation: 'Erzak', pronunciation: '' },
  { id: 'mgs1_3', original: 'Codec', translation: 'Codec', pronunciation: "Kodek (Codec'le)" },
  { id: 'mgs1_4', original: 'Card Key', translation: 'Kart Anahtar', pronunciation: '' },
  { id: 'mgs1_5', original: 'Nikita', translation: 'Nikita', pronunciation: '' },
  { id: 'mgs1_6', original: 'Stinger', translation: 'Stinger', pronunciation: '' },
];
const EMPTY_HINT = 'Çevirilerin kaydedileceği bir klasör seçin (ör. Belgeler\\MGS Türkçe). İngilizce metinler oyunun kendisinden okunur.';

export default function MetalGearSolidTranslator() {
  const navigate = useNavigate();
  const [rootHandle, setRootHandle] = useState(null);
  const [sources, setSources] = useState(null); // { calls, rows }
  const [sourceError, setSourceError] = useState(null);
  const [stats, setStats] = useState({});
  const [selectedFile, setSelectedFile] = useState(null);
  const [searchTarget, setSearchTarget] = useState(null); // row id to show after a global search
  const [dirty, setDirty] = useState(false);
  const [viewMode, setViewMode] = useState('patch'); // patch | editor | glossary | auto
  const [autoRunning, setAutoRunning] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const ai = useAiSettings({ promptKey: 'mgs1GeminiPrompt', defaultPrompt: DEFAULT_PROMPT });
  const game = useGamePath(GAME_PATH_OPTIONS);
  const gameRoot = game.validation?.ok ? game.validation.root : null;

  const [glossariesMap, setGlossariesMap] = useState({});
  const [activeGlossaryName, setActiveGlossaryName] = useState('Ana_Sozluk');

  const groups = useMemo(() => (sources ? buildGroups(sources) : {}), [sources]);
  const files = useMemo(() => (sources ? buildFiles(sources) : []), [sources]);

  useEffect(() => {
    if (!gameRoot) { setSources(null); return; }
    let cancelled = false;
    setSourceError(null);
    loadSources(gameRoot)
      .then((s) => { if (!cancelled) setSources(s); })
      .catch((err) => { if (!cancelled) { setSources(null); setSourceError(err.message); } });
    return () => { cancelled = true; };
  }, [gameRoot]);

  useEffect(() => {
    if (!rootHandle || !sources) { setStats({}); return; }
    let cancelled = false;
    computeAllStats(rootHandle, sources, files).then((s) => { if (!cancelled) setStats(s); });
    return () => { cancelled = true; };
  }, [rootHandle, sources, files]);

  const openWorkspace = useCallback(async (handle) => {
    setRootHandle(handle);
    setSelectedFile(null);
    setViewMode('patch');
    let isNew = true;
    try { await (await handle.getDirectoryHandle('glossaries')).getFileHandle('Ana_Sozluk.json'); isNew = false; } catch { /* new folder */ }
    let glossaries = await initGlossarySystem(handle, MGS1_GLOSSARY_SEED);
    // a new working folder also gets the character / item / vehicle glossaries (translations left empty)
    if (isNew) {
      for (const [name, terms] of Object.entries(MGS1_GLOSSARIES)) if (!glossaries[name]) await saveGlossary(handle, name, terms);
      glossaries = await loadAllGlossaries(handle);
    }
    setGlossariesMap(glossaries);
    setActiveGlossaryName(glossaries['Ana_Sozluk'] ? 'Ana_Sozluk' : Object.keys(glossaries)[0] || '');
    return true;
  }, []);

  const folder = useRememberedFolder(HANDLE_KEY, openWorkspace);

  const confirmDiscard = () => (!dirty || confirm('Kaydedilmemiş değişiklikler kaybolacak. Devam edilsin mi?'))
    && (!autoRunning || confirm('Otomatik çeviri sürüyor. Durdurulsun mu? (O ana kadar çevrilenler kaydedildi.)'));

  const handleSelectDirectory = async () => {
    if (!confirmDiscard()) return;
    try {
      const handle = await window.showDirectoryPicker({ id: 'mgs1', mode: 'readwrite' });
      setDirty(false);
      if (await openWorkspace(handle)) await folder.remember(handle);
    } catch (err) {
      if (err.name !== 'AbortError') alert('Klasör açılamadı: ' + err.message);
    }
  };

  const switchView = (mode) => {
    setSettingsOpen(false);
    if (mode === viewMode) return;
    if (((mode !== 'editor' && viewMode === 'editor') || viewMode === 'auto') && !confirmDiscard()) return;
    if (mode !== 'editor') setDirty(false);
    setViewMode(mode);
  };

  const handleSelectFile = (f) => {
    setSettingsOpen(false);
    if (f.id === selectedFile?.id && viewMode === 'editor') return;
    if ((viewMode === 'editor' || viewMode === 'auto') && !confirmDiscard()) return;
    setDirty(false);
    setSelectedFile(f);
    setViewMode('editor');
  };

  // Global search result: open its file (asking about unsaved changes) and show the row.
  const openSearchResult = (f, itemId) => {
    setSettingsOpen(false);
    if (f.id !== selectedFile?.id || viewMode !== 'editor') {
      if ((viewMode === 'editor' || viewMode === 'auto') && !confirmDiscard()) return;
      setDirty(false);
      setSelectedFile(f);
      setViewMode('editor');
    }
    setSearchTarget(itemId);
  };

  const editorSource = useMemo(() => (selectedFile && rootHandle && sources
    ? createEditorSource(rootHandle, selectedFile, sources.rows, formatFor(selectedFile))
    : null), [selectedFile, rootHandle, sources]);

  const progress = useMemo(() => Object.values(stats).reduce(
    (acc, s) => ({ total: acc.total + s.total, translated: acc.translated + s.translated }),
    { total: 0, translated: 0 },
  ), [stats]);

  const handleCreateGlossary = async (name) => {
    await saveGlossary(rootHandle, name, []);
    setGlossariesMap((prev) => ({ ...prev, [name]: [] }));
    setActiveGlossaryName(name);
  };
  const handleDeleteGlossary = async (name) => {
    try {
      await deleteGlossary(rootHandle, name);
      const next = { ...glossariesMap };
      delete next[name];
      setGlossariesMap(next);
      setActiveGlossaryName(Object.keys(next)[0] || '');
    } catch (err) {
      alert(err.message);
    }
  };
  const handleRenameGlossary = async (oldName, newName) => {
    const data = glossariesMap[oldName] || [];
    await saveGlossary(rootHandle, newName, data);
    setGlossariesMap((prev) => ({ ...prev, [newName]: data }));
    setActiveGlossaryName(newName);
    alert(`"${oldName}" sözlüğü "${newName}" olarak kopyalandı! Eski dosya silinmedi.`);
  };
  const handleSaveGlossary = async (name, terms) => {
    await saveGlossary(rootHandle, name, terms);
    setGlossariesMap((prev) => ({ ...prev, [name]: terms }));
  };
  const handleMoveTerm = async (termId, fromName, toName) => {
    const term = glossariesMap[fromName]?.find((t) => t.id === termId);
    if (!term) return;
    const newFrom = glossariesMap[fromName].filter((t) => t.id !== termId);
    const newTo = [...(glossariesMap[toName] || []), term];
    await saveGlossary(rootHandle, fromName, newFrom);
    await saveGlossary(rootHandle, toName, newTo);
    setGlossariesMap((prev) => ({ ...prev, [fromName]: newFrom, [toName]: newTo }));
  };

  // Glossaries of the other Metal Gear games copied into this folder ("MG_...", "MG1_...", "MG2_...") are only
  // there for "Sözlükten aktar"; they are not used when translating METAL GEAR SOLID.
  const flatGlossary = useMemo(() => {
    const byKey = new Map();
    const names = Object.keys(glossariesMap).filter((n) => !/^mg[12]?_/i.test(n));
    for (const term of names.flatMap((n) => glossariesMap[n])) {
      const key = (term?.original || '').trim().toLowerCase();
      if (!key) continue;
      const prev = byKey.get(key);
      if (!prev || (!prev.translation?.trim() && term.translation?.trim())) byKey.set(key, term);
    }
    return [...byKey.values()];
  }, [glossariesMap]);

  const toggleView = (mode) => switchView(viewMode === mode && !settingsOpen ? (selectedFile ? 'editor' : 'patch') : mode);

  const workspaceLabel = rootHandle ? rootHandle.name : null;
  const emptyHint = !rootHandle ? EMPTY_HINT : !gameRoot ? 'Önce Ayarlar bölümünden oyun konumunu ayarlayın.' : sourceError ? 'Oyunun metinleri okunamadı.' : 'Metinler yükleniyor...';

  return (
    <div className="flex flex-col h-screen bg-gray-100 font-sans overflow-hidden">
      <AppHeader
        title="METAL GEAR SOLID · TÜRKÇE YAMA"
        accent="red"
        onBack={() => confirmDiscard() && navigate('/')}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
      >
        <GlobalSearch
          files={files}
          openFile={async (f) => ({ items: await createEditorSource(rootHandle, f, sources.rows, {}).load() })}
          onOpen={openSearchResult}
          disabled={!rootHandle || !sources}
        />
        <HeaderButton icon={Download} label="Yama" accent="red" active={viewMode === 'patch' && !settingsOpen} onClick={() => toggleView('patch')} />
        <HeaderButton icon={Wand2} label="Otomatik" accent="red" active={viewMode === 'auto' && !settingsOpen} disabled={!rootHandle || !sources} title={rootHandle && sources ? 'Otomatik çeviri' : 'Önce çalışma klasörünü ve oyun konumunu ayarlayın'} onClick={() => toggleView('auto')} />
        <HeaderButton icon={BookOpen} label={`Sözlük (${flatGlossary.length})`} accent="red" active={viewMode === 'glossary' && !settingsOpen} disabled={!rootHandle} onClick={() => toggleView('glossary')} />
      </AppHeader>

      <div className="flex flex-1 min-h-0">
        <DarkMessiahFileBrowser
          files={rootHandle ? files : []}
          groups={groups}
          emptyHint={emptyHint}
          stats={stats}
          selectedId={viewMode === 'editor' ? selectedFile?.id : null}
          onSelectFile={handleSelectFile}
          onSelectDirectory={handleSelectDirectory}
          onOpenPatch={() => switchView('patch')}
          patchActive={viewMode === 'patch' && !settingsOpen}
          workspaceLabel={files.length ? workspaceLabel : null}
        />

        <main className="flex-1 flex flex-col min-w-0 bg-white relative">
          {settingsOpen && (
            <SettingsPage gameName="METAL GEAR SOLID" accent="red" onClose={() => setSettingsOpen(false)}>
              <AiSettingsSection
                ai={ai}
                accent="red"
                promptHint="Satır sınırı (codec en fazla 4, altyazı en fazla 2 satır, ~40 karakter), {9601} gibi bayt kodlarını koruma ve yasak karakter kuralları bu komutun sonuna otomatik eklenir."
              />
              <GamePathSection
                game={game}
                description='"METAL GEAR SOLID.exe" dosyasının bulunduğu klasör (Steam: MGS1). Yama bu klasördeki windata\alldata.bin dosyasına kurulur.'
                placeholder="C:\Program Files (x86)\Steam\steamapps\common\MGS1"
              />
            </SettingsPage>
          )}
          <ReopenFolderBanner folder={folder} />

          {viewMode === 'glossary' && rootHandle ? (
            <GlossaryEditor
              directoryHandle={rootHandle}
              glossariesMap={glossariesMap}
              activeGlossaryName={activeGlossaryName}
              onSelectGlossary={setActiveGlossaryName}
              onCreateGlossary={handleCreateGlossary}
              onRenameGlossary={handleRenameGlossary}
              onDeleteGlossary={handleDeleteGlossary}
              onSaveGlossary={handleSaveGlossary}
              onMoveTerm={handleMoveTerm}
              allowImport
            />
          ) : viewMode === 'auto' && rootHandle && sources ? (
            <AutoTranslatePanel
              files={files}
              groups={groups}
              stats={stats}
              initialFileId={selectedFile?.id}
              openFile={async (f) => {
                const io = createEditorSource(rootHandle, f, sources.rows, {});
                return { items: await io.load(), save: io.save, contextFor: io.contextFor };
              }}
              needsTranslation={needsMgs1Translation}
              promptFor={(f) => ai.prompt + formatFor(f).formatRules}
              glossaryFor={() => flatGlossary}
              ai={ai}
              onFileSaved={() => computeAllStats(rootHandle, sources, files).then(setStats)}
              onRunningChange={setAutoRunning}
              accent="red"
            />
          ) : viewMode === 'editor' && selectedFile && editorSource ? (
            <DarkMessiahEditor
              file={selectedFile}
              source={editorSource}
              apiKey={ai.apiKey}
              apiKeys={ai.apiKeys}
              prompt={ai.prompt}
              selectedModel={ai.model}
              fallbackModels={ai.models}
              glossary={flatGlossary}
              onOpenGlossary={() => switchView('glossary')}
              onDirtyChange={setDirty}
              targetId={searchTarget}
              onTargetShown={() => setSearchTarget(null)}
              onSaved={(s) => setStats((prev) => ({ ...prev, [selectedFile.id]: s }))}
            />
          ) : (
            <Mgs1PatchManager
              hasWorkspace={!!rootHandle && !!sources}
              progress={progress}
              game={game}
              sourceError={sourceError}
              onOpenSettings={() => setSettingsOpen(true)}
              collectPatch={() => collectPatch(rootHandle, sources)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
