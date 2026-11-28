import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Download, Wand2 } from 'lucide-react';
import DarkMessiahFileBrowser from '../../components/darkmessiah/DarkMessiahFileBrowser';
import DarkMessiahEditor from '../../components/darkmessiah/DarkMessiahEditor';
import GamePathSection from '../../components/darkmessiah/GamePathSection';
import PwPatchManager from '../../components/mgspw/PwPatchManager';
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
import * as pwApi from '../../utils/mgspw/gameApi';
import { PW_FORMAT_RULES, checkPwFormatting } from '../../utils/mgspw/pwText';
import { GROUPS, loadSources, buildFiles, computeAllStats, computeCopyNumbers, createEditorSource, collectPatch } from '../../utils/mgspw/workspace';
import { initGlossarySystem, saveGlossary, deleteGlossary } from '../../utils/glossaryManager';

const HANDLE_KEY = 'mgspw-workspace';
const GAME_PATH_OPTIONS = { storageKey: 'mgspwGamePath', api: pwApi };
const DEFAULT_PROMPT = 'You are translating METAL GEAR SOLID PEACE WALKER (1974, Costa Rica; Snake and Militaires Sans Frontières build Mother Base) from English to Turkish. Use natural, fluent Turkish. Codec and briefing lines are spoken military radio: short, clear sentences; characters address Snake informally ("sen") and Snake is called "Boss" by his men. Keep character names, code names and place names as they are.';
const PW_GLOSSARY_SEED = [
  { id: 'pw_1', original: 'Mother Base', translation: 'Mother Base', pronunciation: "Madır Beys (Mother Base'e, Mother Base'in)" },
  { id: 'pw_2', original: 'Militaires Sans Frontières', translation: 'Militaires Sans Frontières', pronunciation: 'Militer San Frontiyer (Sınır Tanımayan Askerler)' },
  { id: 'pw_3', original: 'Fulton Recovery', translation: 'Fulton Kurtarma', pronunciation: '' },
  { id: 'pw_4', original: 'Ration', translation: 'Erzak', pronunciation: '' },
  { id: 'pw_5', original: 'Cardboard Box', translation: 'Karton Kutu', pronunciation: '' },
  { id: 'pw_6', original: 'Boss', translation: 'Boss', pronunciation: '' },
];
const EMPTY_HINT = 'Çevirilerin kaydedileceği bir klasör seçin (ör. Belgeler\\Peace Walker Türkçe). İngilizce metinler oyunun kendisinden okunur.';

export default function PeaceWalkerTranslator() {
  const navigate = useNavigate();
  const [rootHandle, setRootHandle] = useState(null);
  const [sources, setSources] = useState(null); // { story: rows, items: rows, help: rows }
  const [sourceError, setSourceError] = useState(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [stats, setStats] = useState({});
  const [copyNums, setCopyNums] = useState(new Map()); // row id -> copy number (numbered copies)
  const copyNumsRef = useRef(copyNums);
  copyNumsRef.current = copyNums;
  const [selectedFile, setSelectedFile] = useState(null);
  const [searchTarget, setSearchTarget] = useState(null); // row id to show after a global search
  const [dirty, setDirty] = useState(false);
  const [viewMode, setViewMode] = useState('patch'); // patch | editor | glossary | auto
  const [autoRunning, setAutoRunning] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const ai = useAiSettings({ promptKey: 'mgspwGeminiPrompt', defaultPrompt: DEFAULT_PROMPT, thinkingKey: 'mgspwThinkingLevel', defaultThinking: 'low' });
  const game = useGamePath(GAME_PATH_OPTIONS);
  const gameRoot = game.validation?.ok ? game.validation.root : null;

  const [glossariesMap, setGlossariesMap] = useState({});
  const [activeGlossaryName, setActiveGlossaryName] = useState('Ana_Sozluk');

  const files = useMemo(() => (sources ? buildFiles(sources) : []), [sources]);
  const allRows = useMemo(() => sources || {}, [sources]);

  // English text comes from the game folder (local service); reload it when the game location changes.
  useEffect(() => {
    if (!gameRoot) { setSources(null); return; }
    let cancelled = false;
    setSourceError(null);
    setSourceLoading(true);
    loadSources(gameRoot)
      .then((s) => { if (!cancelled) setSources(s); })
      .catch((err) => { if (!cancelled) { setSources(null); setSourceError(err.message); } })
      .finally(() => { if (!cancelled) setSourceLoading(false); });
    return () => { cancelled = true; };
  }, [gameRoot]);

  useEffect(() => {
    if (!rootHandle || !sources) { setStats({}); return; }
    let cancelled = false;
    computeAllStats(rootHandle, sources, files).then((s) => { if (!cancelled) setStats(s); });
    computeCopyNumbers(rootHandle, sources).then((m) => { if (!cancelled) setCopyNums(m); });
    return () => { cancelled = true; };
  }, [rootHandle, sources, files]);

  const openWorkspace = useCallback(async (handle) => {
    setRootHandle(handle);
    setSelectedFile(null);
    setViewMode('patch');
    const glossaries = await initGlossarySystem(handle, PW_GLOSSARY_SEED);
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
      const handle = await window.showDirectoryPicker({ id: 'mgspw', mode: 'readwrite' });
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
    ? createEditorSource(rootHandle, selectedFile, allRows[selectedFile.key], { formatRules: PW_FORMAT_RULES, check: checkPwFormatting, copyNumbers: { get: (id) => copyNumsRef.current.get(id) } })
    : null), [selectedFile, rootHandle, sources, allRows]);

  const progress = useMemo(() => Object.values(stats).reduce(
    (acc, s) => ({ total: acc.total + s.total, translated: acc.translated + s.translated }),
    { total: 0, translated: 0 },
  ), [stats]);

  // ---- glossary handlers (same behaviour as the other games) ----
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

  const glossary = useMemo(() => {
    const byKey = new Map();
    for (const term of Object.values(glossariesMap).flat()) {
      const key = (term?.original || '').trim().toLowerCase();
      if (!key) continue;
      const prev = byKey.get(key);
      if (!prev || (!prev.translation?.trim() && term.translation?.trim())) byKey.set(key, term);
    }
    return [...byKey.values()];
  }, [glossariesMap]);

  const toggleView = (mode) => switchView(viewMode === mode && !settingsOpen ? (selectedFile ? 'editor' : 'patch') : mode);

  const workspaceLabel = rootHandle ? rootHandle.name : null;
  const emptyHint = !rootHandle ? EMPTY_HINT
    : !gameRoot ? 'Önce Ayarlar bölümünden oyun konumunu ayarlayın.'
      : sourceError ? 'Oyunun metinleri okunamadı.'
        : 'Metinler oyun arşivlerinden okunuyor (ilk seferde 15–30 saniye)...';

  return (
    <div className="flex flex-col h-screen bg-gray-100 font-sans overflow-hidden">
      <AppHeader
        title="METAL GEAR SOLID PEACE WALKER · TÜRKÇE YAMA"
        accent="red"
        onBack={() => confirmDiscard() && navigate('/')}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
      >
        <GlobalSearch
          files={files}
          openFile={async (f) => ({ items: await createEditorSource(rootHandle, f, allRows[f.key], { copyNumbers: { get: (id) => copyNumsRef.current.get(id) } }).load() })}
          onOpen={openSearchResult}
          disabled={!rootHandle || !sources}
        />
        <HeaderButton icon={Download} label="Yama" accent="red" active={viewMode === 'patch' && !settingsOpen} onClick={() => toggleView('patch')} />
        <HeaderButton icon={Wand2} label="Otomatik" accent="red" active={viewMode === 'auto' && !settingsOpen} disabled={!rootHandle || !sources} title={rootHandle && sources ? 'Otomatik çeviri' : 'Önce çalışma klasörünü ve oyun konumunu ayarlayın'} onClick={() => toggleView('auto')} />
        <HeaderButton icon={BookOpen} label={`Sözlük (${glossary.length})`} accent="red" active={viewMode === 'glossary' && !settingsOpen} disabled={!rootHandle} onClick={() => toggleView('glossary')} />
      </AppHeader>

      <div className="flex flex-1 min-h-0">
        <DarkMessiahFileBrowser
          files={rootHandle ? files : []}
          groups={GROUPS}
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
            <SettingsPage gameName="METAL GEAR SOLID PEACE WALKER" accent="red" onClose={() => setSettingsOpen(false)}>
              <AiSettingsSection
                ai={ai}
                accent="red"
                promptHint="Renk ve tuş etiketlerini (<C=...> <I=...>), $1 / %d / %s yer tutucularını, büyük harf kuralını ve satır sonlarını koruma kuralları bu komutun sonuna otomatik eklenir."
              />
              <GamePathSection
                game={game}
                description='"MGS_PW" klasörü (içinde mgspw ve launcher klasörleri olan). Yama mgspw klasöründeki metin, font ve doku dosyalarına kurulur.'
                placeholder="C:\Program Files (x86)\Steam\steamapps\common\MGS_PW"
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
              groups={GROUPS}
              stats={stats}
              initialFileId={selectedFile?.id}
              openFile={async (f) => {
                const io = createEditorSource(rootHandle, f, allRows[f.key], {});
                return { items: await io.load(), save: io.save };
              }}
              promptFor={() => ai.prompt + PW_FORMAT_RULES}
              glossaryFor={() => glossary}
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
              thinking={ai.thinking}
              onSaveRequest={async (name, text) => (await pwApi.saveRequestFile(name, text)).path}
              glossary={glossary}
              onOpenGlossary={() => switchView('glossary')}
              onDirtyChange={setDirty}
              targetId={searchTarget}
              onTargetShown={() => setSearchTarget(null)}
              onSaved={(s) => { setStats((prev) => ({ ...prev, [selectedFile.id]: s })); computeCopyNumbers(rootHandle, sources).then(setCopyNums); }}
            />
          ) : (
            <PwPatchManager
              hasWorkspace={!!rootHandle && !!sources}
              progress={progress}
              game={game}
              sourceError={sourceError}
              sourceLoading={sourceLoading}
              onOpenSettings={() => setSettingsOpen(true)}
              collectPatch={(options) => collectPatch(rootHandle, sources, options)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
