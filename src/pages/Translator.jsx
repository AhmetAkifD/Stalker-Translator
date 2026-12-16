import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import FileBrowser from '../components/FileBrowser'
import Editor from '../components/Editor'
import XmlViewer from '../components/XmlViewer'
import GlossaryEditor from '../components/GlossaryEditor'
import SearchBar from '../components/SearchBar'
import AppHeader, { HeaderButton } from '../components/shared/AppHeader'
import SettingsPage from '../components/shared/SettingsPage'
import AiSettingsSection from '../components/shared/AiSettingsSection'
import { useAiSettings } from '../hooks/useAiSettings'
import { useRememberedFolder } from '../hooks/useRememberedFolder'
import ReopenFolderBanner from '../components/shared/ReopenFolderBanner'
import { BookOpen, Wand2 } from 'lucide-react'
import AutoTranslatePanel from '../components/shared/AutoTranslatePanel'
import { loadStalkerFile, saveStalkerFile } from '../utils/stalkerFiles'

const STALKER_DEFAULT_PROMPT = 'Translate this game dialogue to Turkish. Just return the translation without any markdown or quotes.'

import { readXmlFile } from '../utils/fileSystem'

export default function Translator({ initialMode = 'editor' }) {
  const [directoryHandle, setDirectoryHandle] = useState(null)
  const [originalFiles, setOriginalFiles] = useState([])
  const [translatedFiles, setTranslatedFiles] = useState([])
  const [backupFiles, setBackupFiles] = useState([])
  const [invalidFiles, setInvalidFiles] = useState(new Set())
  const [isFixing, setIsFixing] = useState(false)
  const [selectedFile, setSelectedFile] = useState(null)
  const [fileCategory, setFileCategory] = useState("original")
  const [targetItemId, setTargetItemId] = useState(null)
  const [viewMode, setViewMode] = useState(initialMode) // 'editor' | 'viewer' | 'glossary' | 'auto'
  const [autoRunning, setAutoRunning] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const ai = useAiSettings({ promptKey: 'geminiPrompt', defaultPrompt: STALKER_DEFAULT_PROMPT })
  const { apiKey, prompt, model, models } = ai

  useEffect(() => {
    if (initialMode) {
      setViewMode(initialMode);
    }
  }, [initialMode]);

  const [glossariesMap, setGlossariesMap] = useState({});
  const [activeGlossaryName, setActiveGlossaryName] = useState('Ana_Sozluk');

  const [sidebarWidth, setSidebarWidth] = useState(256)
  const [isResizing, setIsResizing] = useState(false)
  const navigate = useNavigate();

  const revalidateFiles = async () => {
    return new Set();
  };

  // Opens a working folder (picked now or remembered from the last visit).
  const openDirectory = async (dirHandle) => {
    try {
      setDirectoryHandle(dirHandle)

      const origFiles = []
      const transFiles = []
      const bckFiles = []
      
      for await (const entry of dirHandle.values()) {
        if (entry.kind === 'file' && entry.name.endsWith('.xml')) {
          origFiles.push(entry)
        } else if (entry.kind === 'directory' && entry.name === 'translated_files') {
          for await (const subEntry of entry.values()) {
            if (subEntry.kind === 'file' && subEntry.name.endsWith('.xml')) {
              transFiles.push(subEntry)
            }
          }
        } else if (entry.kind === 'directory' && entry.name === 'backups') {
          for await (const subEntry of entry.values()) {
            if (subEntry.kind === 'file' && subEntry.name.endsWith('.xml')) {
              bckFiles.push(subEntry)
            }
          }
        }
      }
      
      const sortedOrig = origFiles.sort((a, b) => a.name.localeCompare(b.name));
      const sortedTrans = transFiles.sort((a, b) => a.name.localeCompare(b.name));
      const sortedBck = bckFiles.sort((a, b) => a.name.localeCompare(b.name));

      setOriginalFiles(sortedOrig);
      setTranslatedFiles(sortedTrans);
      setBackupFiles(sortedBck);
      setSelectedFile(null);

      // Initialize Glossary System
      const { initGlossarySystem } = await import('../utils/glossaryManager.js');
      
      // Pass local storage legacy glossary if available
      let localLegacy = [];
      try {
        const saved = localStorage.getItem('geminiGlossary');
        if (saved) localLegacy = JSON.parse(saved);
      } catch (e) {}

      const loadedGlossaries = await initGlossarySystem(dirHandle, localLegacy);
      setGlossariesMap(loadedGlossaries);
      if (loadedGlossaries['Ana_Sozluk']) {
        setActiveGlossaryName('Ana_Sozluk');
      } else {
        setActiveGlossaryName(Object.keys(loadedGlossaries)[0] || '');
      }

      // Detect files that do not have <string_table> tag
      await revalidateFiles(sortedOrig, sortedTrans, sortedBck);
    } catch (error) {
      console.error(error);
    }
  }

  const folder = useRememberedFolder('stalker-workspace', openDirectory)

  const handleSelectDirectory = async () => {
    try {
      const dirHandle = await window.showDirectoryPicker({ id: 'stalker', mode: 'readwrite' })
      await openDirectory(dirHandle)
      await folder.remember(dirHandle)
    } catch (error) {
      if (error.name !== 'AbortError') console.error(error)
    }
  }

  const handleCreateGlossary = async (name) => {
    if (!directoryHandle) return;
    const { saveGlossary } = await import('../utils/glossaryManager.js');
    await saveGlossary(directoryHandle, name, []);
    setGlossariesMap(prev => ({ ...prev, [name]: [] }));
    setActiveGlossaryName(name);
  };

  const handleDeleteGlossary = async (name) => {
    if (!directoryHandle) return;
    const { deleteGlossary } = await import('../utils/glossaryManager.js');
    try {
      await deleteGlossary(directoryHandle, name);
      const newMap = { ...glossariesMap };
      delete newMap[name];
      setGlossariesMap(newMap);
      const remaining = Object.keys(newMap);
      setActiveGlossaryName(remaining[0] || '');
    } catch (err) {
      alert(err.message);
    }
  };

  const handleRenameGlossary = async (oldName, newName) => {
    if (!directoryHandle) return;
    const { saveGlossary } = await import('../utils/glossaryManager.js');
    const dataToCopy = glossariesMap[oldName] || [];
    await saveGlossary(directoryHandle, newName, dataToCopy);
    setGlossariesMap(prev => ({ ...prev, [newName]: dataToCopy }));
    setActiveGlossaryName(newName);
    alert(`"${oldName}" sözlüğü "${newName}" olarak kopyalandı! Eski dosya silinmedi.`);
  };

  const handleSaveGlossary = async (name, newTerms) => {
    if (!directoryHandle) return;
    const { saveGlossary } = await import('../utils/glossaryManager.js');
    await saveGlossary(directoryHandle, name, newTerms);
    setGlossariesMap(prev => ({ ...prev, [name]: newTerms }));
  };

  const handleMoveTerm = async (termId, fromName, toName) => {
    if (!directoryHandle) return;
    const term = glossariesMap[fromName]?.find(t => t.id === termId);
    if (!term) return;

    const newFrom = glossariesMap[fromName].filter(t => t.id !== termId);
    const newTo = [...(glossariesMap[toName] || []), term];

    const { saveGlossary } = await import('../utils/glossaryManager.js');
    await saveGlossary(directoryHandle, fromName, newFrom);
    await saveGlossary(directoryHandle, toName, newTo);

    setGlossariesMap(prev => ({
      ...prev,
      [fromName]: newFrom,
      [toName]: newTo
    }));
  };

  // Flatten and deduplicate all glossaries for the API
  const flatGlossary = [];
  const seenOriginals = new Set();
  const seenIds = new Set();
  
  for (const term of Object.values(glossariesMap).flat()) {
    if (!term) continue;
    const lowerOriginal = (term.original || "").trim().toLowerCase();
    
    // Deduplicate by original text or exact ID
    if (lowerOriginal && !seenOriginals.has(lowerOriginal) && !seenIds.has(term.id)) {
      seenOriginals.add(lowerOriginal);
      seenIds.add(term.id);
      flatGlossary.push(term);
    }
  }


  // Leaving the automatic translator while it runs stops it (after asking).
  const changeView = (mode) => {
    setSettingsOpen(false);
    if (mode === viewMode) return;
    if (viewMode === 'auto' && autoRunning && !confirm('Otomatik çeviri sürüyor. Durdurulsun mu? (O ana kadar çevrilenler kaydedildi.)')) return;
    setViewMode(mode);
  };

  // Automatic translator: the English source files of the working folder, in sidebar order.
  const autoFiles = originalFiles.map((h) => ({ id: h.name, label: h.name, handle: h }));
  const openAutoFile = async (f) => {
    const { xml, items } = await loadStalkerFile(directoryHandle, f.handle, 'original');
    return {
      items: items.map((i) => ({ id: i.id, key: i.id, original: i.originalText || '', translation: i.translatedText || '' })),
      save: (next) => saveStalkerFile(directoryHandle, f.handle, xml, next.map((n) => ({ id: n.id, originalText: n.original, translatedText: n.translation })), 'original'),
    };
  };

  const handleFixBrokenFiles = async () => {
    // Disabled
  };

  const startResizing = (e) => setIsResizing(true)
  const stopResizing = () => setIsResizing(false)
  const resize = (e) => {
    if (isResizing) {
      setSidebarWidth(Math.max(200, Math.min(e.clientX, 800)))
    }
  }

  return (
    <div 
      className="flex flex-col h-screen bg-gray-100 font-sans"
      onMouseMove={resize}
      onMouseUp={stopResizing}
      onMouseLeave={stopResizing}
    >
      <AppHeader
        title="S.T.A.L.K.E.R.: SHADOW OF CHERNOBYL · XML ÇEVİRİ"
        accent="blue"
        onBack={() => (!autoRunning || confirm('Otomatik çeviri sürüyor. Durdurulsun mu?')) && navigate('/')}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
      >
        <div className="mr-2">
          <SearchBar
            directoryHandle={directoryHandle}
            files={originalFiles}
            onSelectResult={(fileHandle, id) => {
              if (viewMode === 'auto' && autoRunning && !confirm('Otomatik çeviri sürüyor. Durdurulsun mu?')) return;
              setSettingsOpen(false);
              setViewMode('editor');
              setSelectedFile(fileHandle);
              setTargetItemId(id);
            }}
          />
        </div>
        <HeaderButton
          icon={BookOpen}
          label={`Sözlük (${flatGlossary.length})`}
          accent="blue"
          disabled={!directoryHandle}
          title={directoryHandle ? undefined : 'Önce bir klasör seçin'}
          active={viewMode === 'glossary' && !settingsOpen}
          onClick={() => changeView(viewMode === 'glossary' ? 'editor' : 'glossary')}
        />
        <HeaderButton
          icon={Wand2}
          label="Otomatik"
          accent="blue"
          disabled={!directoryHandle}
          title={directoryHandle ? 'Otomatik çeviri' : 'Önce bir klasör seçin'}
          active={viewMode === 'auto' && !settingsOpen}
          onClick={() => changeView(viewMode === 'auto' ? 'editor' : 'auto')}
        />
      </AppHeader>

      {/* Main Content */}
      <ReopenFolderBanner folder={folder} />

      <main className="flex-1 flex overflow-hidden">
        <FileBrowser 
          originalFiles={originalFiles} 
          translatedFiles={translatedFiles}
          backupFiles={backupFiles}
          sidebarWidth={sidebarWidth}
          invalidFiles={invalidFiles}
          viewMode={viewMode}
          onViewModeChange={changeView}
          onFixBrokenFiles={handleFixBrokenFiles}
          isFixing={isFixing}
          onSelectFile={(f, category = "original") => {
            setSettingsOpen(false);
            setSelectedFile(f);
            setFileCategory(category);
            setTargetItemId(null);
          }} 
          selectedFile={selectedFile}
          onSelectDirectory={handleSelectDirectory}
        />
        
        {/* Resizer Handle */}
        <div 
          className="w-1 cursor-col-resize hover:bg-blue-400 bg-gray-200 active:bg-blue-600 transition-colors shrink-0"
          onMouseDown={startResizing}
        />

        <div className="flex-1 flex min-w-0 relative">
        {settingsOpen && (
          <SettingsPage gameName="S.T.A.L.K.E.R.: Shadow of Chernobyl" accent="blue" onClose={() => setSettingsOpen(false)}>
            <AiSettingsSection ai={ai} accent="blue" />
          </SettingsPage>
        )}
        {viewMode === 'editor' ? (
          <Editor
            fileHandle={selectedFile} 
            fileCategory={fileCategory}
            directoryHandle={directoryHandle}
            apiKey={apiKey}
            apiKeys={ai.apiKeys}
            prompt={prompt}
            selectedModel={model}
            targetItemId={targetItemId}
            onClearTargetItem={() => setTargetItemId(null)}
            onSwitchToViewer={() => setViewMode('viewer')}
            onFixCurrentFile={() => handleFixBrokenFiles(selectedFile?.name)}
            isFixing={isFixing}
            fallbackModels={models}
            glossary={flatGlossary}
            onOpenGlossary={() => setViewMode('glossary')}
          />
        ) : viewMode === 'auto' ? (
          <AutoTranslatePanel
            files={autoFiles}
            initialFileId={fileCategory === 'original' ? selectedFile?.name : null}
            openFile={openAutoFile}
            promptFor={() => prompt}
            glossaryFor={() => flatGlossary}
            ai={ai}
            onRunningChange={setAutoRunning}
            accent="blue"
            disabledReason={!directoryHandle ? 'Önce bir çalışma klasörü seçin.' : autoFiles.length ? null : 'Klasörde İngilizce XML dosyası yok.'}
          />
        ) : viewMode === 'viewer' ? (
          <XmlViewer 
            fileHandle={selectedFile} 
            onSwitchToEditor={() => setViewMode('editor')}
            onFixCurrentFile={() => handleFixBrokenFiles(selectedFile?.name)}
            isFixing={isFixing}
          />
        ) : (
          <GlossaryEditor 
            directoryHandle={directoryHandle}
            glossariesMap={glossariesMap}
            activeGlossaryName={activeGlossaryName}
            onSelectGlossary={setActiveGlossaryName}
            onCreateGlossary={handleCreateGlossary}
            onRenameGlossary={handleRenameGlossary}
            onDeleteGlossary={handleDeleteGlossary}
            onSaveGlossary={handleSaveGlossary}
            onMoveTerm={handleMoveTerm}
          />
        )}
        </div>
      </main>
    </div>
  )
}
