// Core state of a game translation page (see components/shared/GameTranslatorShell.jsx, which draws it):
// working folder (remembered between visits), patch type, selected file and view, unsaved-changes and
// running-auto-translation guards, settings panel, glossaries and translation progress.
// A game page only adds where its English text comes from, how a file is opened and how the patch is built.
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRememberedFolder } from './useRememberedFolder';
import { usePatchType } from '../utils/patchTypes';
import { saveTextFile } from '../utils/commonApi';
import { initGlossarySystem, loadAllGlossaries, saveGlossary, deleteGlossary } from '../utils/glossaryManager';

const MAIN_GLOSSARY = 'Ana_Sozluk';

// Terms of the named glossaries merged by their English text. When a term is in several files, a copy that
// already has a Turkish translation wins over an empty one (e.g. imported lists that are still being filled in).
export function mergeGlossaryTerms(glossariesMap, names = Object.keys(glossariesMap)) {
  const byKey = new Map();
  for (const term of names.flatMap((n) => glossariesMap[n] || [])) {
    const key = (term?.original || '').trim().toLowerCase();
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev || (!prev.translation?.trim() && term.translation?.trim())) byKey.set(key, term);
  }
  return [...byKey.values()];
}

// The glossary files of the working folder (glossaries/*.json) and the glossary editor's handlers.
// load(handle) creates the main glossary from `seed` when missing; `newFolderGlossaries` ({ name: terms })
// are added only to a folder that had no main glossary yet.
export function useGlossaries({ seed = [], newFolderGlossaries = null } = {}) {
  const [handle, setHandle] = useState(null);
  const [map, setMap] = useState({});
  const [active, setActive] = useState(MAIN_GLOSSARY);
  const options = useRef({ seed, newFolderGlossaries });
  useEffect(() => { options.current = { seed, newFolderGlossaries }; });

  const load = useCallback(async (dir) => {
    const { seed: s, newFolderGlossaries: extra } = options.current;
    let isNew = true;
    if (extra) {
      try { await (await dir.getDirectoryHandle('glossaries')).getFileHandle(`${MAIN_GLOSSARY}.json`); isNew = false; } catch { /* new folder */ }
    }
    let glossaries = await initGlossarySystem(dir, s);
    if (extra && isNew) {
      for (const [name, terms] of Object.entries(extra)) if (!glossaries[name]) await saveGlossary(dir, name, terms);
      glossaries = await loadAllGlossaries(dir);
    }
    setHandle(dir);
    setMap(glossaries);
    setActive(glossaries[MAIN_GLOSSARY] ? MAIN_GLOSSARY : Object.keys(glossaries)[0] || '');
  }, []);

  const editorProps = {
    directoryHandle: handle,
    glossariesMap: map,
    activeGlossaryName: active,
    onSelectGlossary: setActive,
    onCreateGlossary: async (name) => {
      await saveGlossary(handle, name, []);
      setMap((prev) => ({ ...prev, [name]: [] }));
      setActive(name);
    },
    onDeleteGlossary: async (name) => {
      try {
        await deleteGlossary(handle, name);
        const next = { ...map };
        delete next[name];
        setMap(next);
        setActive(Object.keys(next)[0] || '');
      } catch (err) {
        alert(err.message);
      }
    },
    onRenameGlossary: async (oldName, newName) => {
      const data = map[oldName] || [];
      await saveGlossary(handle, newName, data);
      setMap((prev) => ({ ...prev, [newName]: data }));
      setActive(newName);
      alert(`"${oldName}" sözlüğü "${newName}" olarak kopyalandı! Eski dosya silinmedi.`);
    },
    onSaveGlossary: async (name, terms) => {
      await saveGlossary(handle, name, terms);
      setMap((prev) => ({ ...prev, [name]: terms }));
    },
    onMoveTerm: async (termId, fromName, toName) => {
      const term = map[fromName]?.find((t) => t.id === termId);
      if (!term) return;
      const newFrom = map[fromName].filter((t) => t.id !== termId);
      const newTo = [...(map[toName] || []), term];
      await saveGlossary(handle, fromName, newFrom);
      await saveGlossary(handle, toName, newTo);
      setMap((prev) => ({ ...prev, [fromName]: newFrom, [toName]: newTo }));
    },
  };

  const all = useMemo(() => mergeGlossaryTerms(map), [map]);
  return { map, all, load, editorProps };
}

// English text read from the game folder by the local service; reloaded when the game location changes.
// -> { sources, error, loading }
export function useGameSources(gameRoot, loadSources) {
  const [state, setState] = useState({ sources: null, error: null, loading: false });
  const loadRef = useRef(loadSources);
  useEffect(() => { loadRef.current = loadSources; });
  useEffect(() => {
    if (!gameRoot) { setState({ sources: null, error: null, loading: false }); return; }
    let cancelled = false;
    setState((s) => ({ ...s, error: null, loading: true }));
    loadRef.current(gameRoot)
      .then((sources) => { if (!cancelled) setState({ sources, error: null, loading: false }); })
      .catch((err) => { if (!cancelled) setState({ sources: null, error: err.message, loading: false }); });
    return () => { cancelled = true; };
  }, [gameRoot]);
  return state;
}

// Text shown in the empty file list of a game whose English text comes from the game folder.
export const sourceEmptyHint = ({ rootHandle, gameRoot, error }, noFolderHint, loadingHint = 'Metinler yükleniyor...') => (
  !rootHandle ? noFolderHint
    : !gameRoot ? 'Önce Ayarlar bölümünden oyun konumunu ayarlayın.'
      : error ? 'Oyunun metinleri okunamadı.'
        : loadingHint);

/**
 * options:
 *   id            - short game id: the remembered folder (`<id>-workspace`) and the folder picker's id
 *   patchTypeKey  - localStorage key of the selected patch type
 *   patchTypeFolder (default true) - the subscription patch lives in the working folder's "abonelik"
 *                   subfolder (trDir); false when the game resolves its own paths (Dark Messiah)
 *   onOpen(handle) - optional: checks/loads the chosen folder before it is used; return false to reject it
 *   glossarySeed, newFolderGlossaries - see useGlossaries
 *   ai            - useAiSettings() result (editor and automatic translation use it)
 *   contextFile   - optional { name, build() }: the game's whole English text for the subscription patch
 *                   (build returns the text, e.g. with contextFileText; may be async). Saved to the Desktop
 *                   as <name>_<time>.txt by the editor's "Bağlam Dosyası" button.
 */
export function useGameTranslator({ id, patchTypeKey, patchTypeFolder = true, onOpen, glossarySeed, newFolderGlossaries, ai, contextFile }) {
  const navigate = useNavigate();
  const [rootHandle, setRootHandle] = useState(null);
  const [stats, setStats] = useState({});
  const [selectedFile, setSelectedFile] = useState(null);
  const [searchTarget, setSearchTarget] = useState(null); // row id to show after a global search
  const [dirty, setDirty] = useState(false);
  const [viewMode, setViewMode] = useState('patch'); // patch | editor | glossary | auto
  const [autoRunning, setAutoRunning] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const confirmDiscard = () => (!dirty || confirm('Kaydedilmemiş değişiklikler kaybolacak. Devam edilsin mi?'))
    && (!autoRunning || confirm('Otomatik çeviri sürüyor. Durdurulsun mu? (O ana kadar çevrilenler kaydedildi.)'));

  // which set of translations is shown, saved and installed (utils/patchTypes.js); trDir is its folder
  const [patchType, setPatchType, trDir] = usePatchType(patchTypeKey, patchTypeFolder ? rootHandle : null, {
    confirm: () => confirmDiscard(),
    onSwitch: (t) => { setDirty(false); if (t === 'manual') setViewMode((v) => (v === 'auto' ? 'patch' : v)); },
  });

  const glossaries = useGlossaries({ seed: glossarySeed, newFolderGlossaries });
  const onOpenRef = useRef(onOpen);
  useEffect(() => { onOpenRef.current = onOpen; });
  const contextRef = useRef(contextFile);
  useEffect(() => { contextRef.current = contextFile; });
  const loadGlossaries = glossaries.load;

  const openWorkspace = useCallback(async (handle) => {
    if (onOpenRef.current && (await onOpenRef.current(handle)) === false) return false;
    setRootHandle(handle);
    setSelectedFile(null);
    setViewMode('patch');
    await loadGlossaries(handle);
    return true;
  }, [loadGlossaries]);

  const folder = useRememberedFolder(`${id}-workspace`, openWorkspace);

  const selectDirectory = async () => {
    if (!confirmDiscard()) return;
    try {
      const handle = await window.showDirectoryPicker({ id, mode: 'readwrite' });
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

  // Header toggles: clicking the active view goes back to the file being edited (or the patch panel).
  const toggleView = (mode) => switchView(viewMode === mode && !settingsOpen ? (selectedFile ? 'editor' : 'patch') : mode);

  const selectFile = (f) => {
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

  const progress = useMemo(() => Object.values(stats).reduce(
    (acc, s) => ({ total: acc.total + s.total, translated: acc.translated + s.translated }),
    { total: 0, translated: 0 },
  ), [stats]);

  const setFileStats = (fileId, s) => setStats((prev) => ({ ...prev, [fileId]: s }));

  // Subscription patch: copy the request / paste the answer in the editor (components/shared/ManualTranslateBar.jsx).
  const manual = patchType === 'manual' ? {
    scope: id,
    onSaveContext: contextFile ? async () => {
      const c = contextRef.current;
      return saveTextFile(c.name, await c.build());
    } : null,
  } : null;

  // Props every game passes to DarkMessiahEditor; the page adds file, source/resourceDir, glossary...
  const editorProps = ai && {
    apiKey: ai.apiKey,
    apiKeys: ai.apiKeys,
    prompt: ai.prompt,
    selectedModel: ai.model,
    fallbackModels: ai.models,
    thinking: ai.thinking,
    onSaveRequest: saveTextFile,
    manual,
    onOpenGlossary: () => switchView('glossary'),
    onDirtyChange: setDirty,
    targetId: searchTarget,
    onTargetShown: () => setSearchTarget(null),
    onSaved: (s) => selectedFile && setFileStats(selectedFile.id, s),
  };

  return {
    rootHandle, patchType, setPatchType, trDir,
    stats, setStats, setFileStats, progress,
    selectedFile, viewMode, settingsOpen, setSettingsOpen, autoRunning, setAutoRunning,
    confirmDiscard, switchView, toggleView, selectFile, openSearchResult, selectDirectory,
    goHome: () => confirmDiscard() && navigate('/'),
    folder, glossaries, ai, editorProps,
  };
}
