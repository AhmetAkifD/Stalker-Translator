import { useEffect, useMemo } from 'react';
import DarkMessiahEditor from '../../components/darkmessiah/DarkMessiahEditor';
import Mgs1PatchManager from '../../components/mgs1/Mgs1PatchManager';
import GameTranslatorShell from '../../components/shared/GameTranslatorShell';
import { useGameTranslator, useGameSources, sourceEmptyHint, mergeGlossaryTerms } from '../../hooks/useGameTranslator';
import { useAiSettings } from '../../hooks/useAiSettings';
import { MGS1_GLOSSARIES } from '../../utils/mgs1/glossaryTerms';
import { contextFileText } from '../../utils/patchTypes';
import { saveTextFile } from '../../utils/commonApi';
import { useGamePath } from '../../utils/darkmessiah/useGamePath';
import * as mgs1Api from '../../utils/mgs1/gameApi';
import { loadSources, buildGroups, buildFiles, computeAllStats, createEditorSource, collectPatch, formatFor, needsMgs1Translation } from '../../utils/mgs1/workspace';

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
  const ai = useAiSettings({ promptKey: 'mgs1GeminiPrompt', defaultPrompt: DEFAULT_PROMPT });
  const game = useGamePath(GAME_PATH_OPTIONS);
  const gameRoot = game.validation?.ok ? game.validation.root : null;
  // a new working folder also gets the character / item / vehicle glossaries (translations left empty)
  const t = useGameTranslator({ id: 'mgs1', patchTypeKey: 'mgs1PatchType', glossarySeed: MGS1_GLOSSARY_SEED, newFolderGlossaries: MGS1_GLOSSARIES, ai });
  const { trDir, setStats, patchType } = t;
  const src = useGameSources(gameRoot, loadSources);
  const { sources } = src; // { calls, rows }
  const groups = useMemo(() => (sources ? buildGroups(sources) : {}), [sources]);
  const files = useMemo(() => (sources ? buildFiles(sources) : []), [sources]);

  useEffect(() => {
    if (!trDir || !sources) { setStats({}); return; }
    let cancelled = false;
    computeAllStats(trDir, sources, files).then((s) => { if (!cancelled) setStats(s); });
    return () => { cancelled = true; };
  }, [trDir, sources, files, setStats]);

  // Glossaries of the other Metal Gear games copied into this folder ("MG_...", "MG1_...", "MG2_...") are only
  // there for "Sözlükten aktar"; they are not used when translating METAL GEAR SOLID.
  const glossariesMap = t.glossaries.map;
  const glossary = useMemo(() => mergeGlossaryTerms(glossariesMap, Object.keys(glossariesMap).filter((n) => !/^mg[12]?_/i.test(n))), [glossariesMap]);

  const openFile = async (f) => {
    const io = createEditorSource(trDir, f, sources.rows, {});
    return { items: await io.load(), save: io.save, contextFor: io.contextFor };
  };

  const editorSource = useMemo(() => (t.selectedFile && trDir && sources
    ? createEditorSource(trDir, t.selectedFile, sources.rows, formatFor(t.selectedFile))
    : null), [t.selectedFile, trDir, sources]);

  return (
    <GameTranslatorShell
      t={t}
      title="METAL GEAR SOLID · TÜRKÇE YAMA"
      gameName="METAL GEAR SOLID"
      ready={!!trDir && !!sources}
      files={t.rootHandle ? files : []}
      groups={groups}
      emptyHint={sourceEmptyHint({ rootHandle: t.rootHandle, gameRoot, ...src }, EMPTY_HINT)}
      workspaceLabel={files.length && t.rootHandle ? t.rootHandle.name : null}
      openFile={openFile}
      glossary={glossary}
      allowGlossaryImport
      promptHint="Satır sınırı (codec en fazla 4, altyazı en fazla 2 satır, ~40 karakter), {9601} gibi bayt kodlarını koruma ve yasak karakter kuralları bu komutun sonuna otomatik eklenir."
      game={game}
      gamePath={{
        description: '"METAL GEAR SOLID.exe" dosyasının bulunduğu klasör (Steam: MGS1). Yama bu klasördeki windata\\alldata.bin dosyasına kurulur.',
        placeholder: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\MGS1',
      }}
      auto={{
        needsTranslation: needsMgs1Translation,
        promptFor: (f) => ai.prompt + formatFor(f).formatRules,
        onFileSaved: () => computeAllStats(trDir, sources, files).then(setStats),
      }}
      renderEditor={() => editorSource && (
        <DarkMessiahEditor
          {...t.editorProps}
          file={t.selectedFile}
          source={editorSource}
          manual={patchType === 'manual' ? { onSaveContext: () => saveTextFile('mgs1_baglam_ingilizce', contextFileText('METAL GEAR SOLID', [{ title: 'METAL GEAR SOLID', rows: sources.rows.map((r) => ({ text: r.text, group: r.call ?? r.kind ?? r.src })) }])) } : null}
          glossary={glossary}
        />
      )}
      renderPatch={() => (
        <Mgs1PatchManager
          hasWorkspace={!!trDir && !!sources}
          patchType={patchType}
          onChangePatchType={t.setPatchType}
          progress={t.progress}
          game={game}
          sourceError={src.error}
          onOpenSettings={() => t.setSettingsOpen(true)}
          collectPatch={() => collectPatch(trDir, sources)}
        />
      )}
    />
  );
}
