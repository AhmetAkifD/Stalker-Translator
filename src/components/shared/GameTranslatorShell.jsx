// Layout of a game translation page: header (search, patch type, Yama / Otomatik / Sözlük), file list,
// settings (AI + game location), reopen-folder banner and the main panel (glossary, automatic translation,
// editor or patch screen). State comes from useGameTranslator (hooks/useGameTranslator.js).
import { BookOpen, Download, Wand2 } from 'lucide-react';
import AppHeader, { HeaderButton } from './AppHeader';
import GlobalSearch from './GlobalSearch';
import SettingsPage from './SettingsPage';
import AiSettingsSection from './AiSettingsSection';
import ReopenFolderBanner from './ReopenFolderBanner';
import AutoTranslatePanel from './AutoTranslatePanel';
import ManualBatchPanel from './ManualBatchPanel';
import { PatchTypeBadge } from './PatchTypeSelector';
import GlossaryEditor from '../GlossaryEditor';
import DarkMessiahFileBrowser from '../darkmessiah/DarkMessiahFileBrowser';
import GamePathSection from '../darkmessiah/GamePathSection';

/**
 * t            - useGameTranslator() result
 * title        - header title; gameName - settings page title
 * ready        - the working folder and the English text are loaded (search, Otomatik)
 * notReadyHint - tooltip of Otomatik while not ready
 * files, groups, stats(optional: t.stats), emptyHint, workspaceLabel - file list
 * openFile(f)  - { items, save?, contextFor? } of a file: automatic translation and (default) global search
 * searchFile(f) - optional: { items } of a file for the global search, when it differs from openFile
 * glossary     - terms shown in the header count (default: all glossaries)
 * allowGlossaryImport - GlossaryEditor "Sözlükten aktar"
 * promptHint, game, gamePath ({ description, placeholder }) - settings page
 * auto         - AutoTranslatePanel props of the game (promptFor, glossaryFor, needsTranslation, onFileSaved...)
 * renderEditor() - the editor of t.selectedFile, or null while it cannot be shown
 * renderPatch()  - the patch screen
 */
export default function GameTranslatorShell({
  t, title, gameName, accent = 'red', ready, notReadyHint = 'Önce çalışma klasörünü ve oyun konumunu ayarlayın',
  files, groups, emptyHint, workspaceLabel, openFile, searchFile, glossary, allowGlossaryImport = false,
  promptHint, game, gamePath, auto, renderEditor, renderPatch,
}) {
  const { viewMode, settingsOpen, patchType, rootHandle } = t;
  const count = (glossary || t.glossaries.all).length;

  let content;
  if (viewMode === 'glossary' && rootHandle) {
    content = <GlossaryEditor {...t.glossaries.editorProps} allowImport={allowGlossaryImport} />;
  } else if (viewMode === 'auto' && ready && patchType === 'api') {
    content = (
      <AutoTranslatePanel
        files={files}
        groups={groups}
        stats={t.stats}
        initialFileId={t.selectedFile?.id}
        openFile={openFile}
        glossaryFor={() => glossary || t.glossaries.all}
        onFileSaved={(f, s) => t.setFileStats(f.id, s)}
        ai={t.ai}
        onRunningChange={t.setAutoRunning}
        accent={accent}
        {...auto}
      />
    );
  } else if (viewMode === 'auto' && ready && patchType === 'manual') {
    content = (
      <ManualBatchPanel
        scope={t.editorProps?.manual?.scope}
        files={files}
        groups={groups}
        stats={t.stats}
        initialFileId={t.selectedFile?.id}
        openFile={openFile}
        glossaryFor={() => glossary || t.glossaries.all}
        onFileSaved={(f, s) => t.setFileStats(f.id, s)}
        ai={t.ai}
        accent={accent}
        promptFor={auto?.promptFor}
        {...(auto?.glossaryFor ? { glossaryFor: auto.glossaryFor } : {})}
        {...(auto?.needsTranslation ? { needsTranslation: auto.needsTranslation } : {})}
        {...(auto?.isTranslatable ? { isTranslatable: auto.isTranslatable } : {})}
      />
    );
  } else if (viewMode === 'editor' && t.selectedFile) {
    content = renderEditor();
  }

  return (
    <div className="flex flex-col h-screen bg-gray-100 font-sans overflow-hidden">
      <AppHeader
        title={title}
        accent={accent}
        onBack={t.goHome}
        settingsOpen={settingsOpen}
        onToggleSettings={() => t.setSettingsOpen((o) => !o)}
      >
        <GlobalSearch files={files} openFile={searchFile || openFile} onOpen={t.openSearchResult} disabled={!ready} />
        {rootHandle && <PatchTypeBadge type={patchType} onClick={() => t.switchView('patch')} />}
        <HeaderButton icon={Download} label="Yama" accent={accent} active={viewMode === 'patch' && !settingsOpen} onClick={() => t.toggleView('patch')} />
        <HeaderButton
          icon={Wand2}
          label={patchType === 'manual' ? 'Toplu İstek' : 'Otomatik'}
          accent={accent}
          active={viewMode === 'auto' && !settingsOpen}
          disabled={!ready}
          title={!ready ? notReadyHint : patchType === 'manual' ? 'Birden çok dosya için tek istek kopyala, cevabı tek seferde yapıştır' : 'Otomatik çeviri'}
          onClick={() => t.toggleView('auto')}
        />
        <HeaderButton icon={BookOpen} label={`Sözlük (${count})`} accent={accent} active={viewMode === 'glossary' && !settingsOpen} disabled={!rootHandle} onClick={() => t.toggleView('glossary')} />
      </AppHeader>

      <div className="flex flex-1 min-h-0">
        <DarkMessiahFileBrowser
          files={files}
          groups={groups}
          emptyHint={emptyHint}
          stats={t.stats}
          selectedId={viewMode === 'editor' ? t.selectedFile?.id : null}
          onSelectFile={t.selectFile}
          onSelectDirectory={t.selectDirectory}
          onOpenPatch={() => t.switchView('patch')}
          patchActive={viewMode === 'patch' && !settingsOpen}
          workspaceLabel={workspaceLabel}
        />

        <main className="flex-1 flex flex-col min-w-0 bg-white relative">
          {settingsOpen && (
            <SettingsPage gameName={gameName} accent={accent} onClose={() => t.setSettingsOpen(false)}>
              <AiSettingsSection ai={t.ai} accent={accent} promptHint={promptHint} />
              <GamePathSection game={game} {...gamePath} />
            </SettingsPage>
          )}
          <ReopenFolderBanner folder={t.folder} />
          {content || renderPatch()}
        </main>
      </div>
    </div>
  );
}
