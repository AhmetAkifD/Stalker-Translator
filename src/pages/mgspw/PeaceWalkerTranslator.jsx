import { useState, useEffect, useMemo, useRef } from 'react';
import DarkMessiahEditor from '../../components/darkmessiah/DarkMessiahEditor';
import PwPatchManager from '../../components/mgspw/PwPatchManager';
import GameTranslatorShell from '../../components/shared/GameTranslatorShell';
import { useGameTranslator, useGameSources, sourceEmptyHint } from '../../hooks/useGameTranslator';
import { useAiSettings } from '../../hooks/useAiSettings';
import { useGamePath } from '../../utils/darkmessiah/useGamePath';
import * as pwApi from '../../utils/mgspw/gameApi';
import { PW_FORMAT_RULES, checkPwFormatting } from '../../utils/mgspw/pwText';
import { GROUPS, loadSources, buildFiles, computeAllStats, computeCopyNumbers, createEditorSource, collectPatch, buildContextText } from '../../utils/mgspw/workspace';
import { saveTextFile } from '../../utils/commonApi';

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
  const ai = useAiSettings({ promptKey: 'mgspwGeminiPrompt', defaultPrompt: DEFAULT_PROMPT });
  const game = useGamePath(GAME_PATH_OPTIONS);
  const gameRoot = game.validation?.ok ? game.validation.root : null;
  const t = useGameTranslator({ id: 'mgspw', patchTypeKey: 'mgspwPatchType', glossarySeed: PW_GLOSSARY_SEED, ai });
  const { trDir, setStats, patchType } = t;
  const src = useGameSources(gameRoot, loadSources);
  const { sources } = src; // { story: rows, items: rows, help: rows }
  const allRows = useMemo(() => sources || {}, [sources]);
  const files = useMemo(() => (sources ? buildFiles(sources) : []), [sources]);

  const [copyNums, setCopyNums] = useState(new Map()); // row id -> copy number (numbered copies)
  const copyNumsRef = useRef(copyNums);
  copyNumsRef.current = copyNums;
  const copyNumbers = { get: (id) => copyNumsRef.current.get(id) };

  useEffect(() => {
    if (!trDir || !sources) { setStats({}); return; }
    let cancelled = false;
    computeAllStats(trDir, sources, files).then((s) => { if (!cancelled) setStats(s); });
    computeCopyNumbers(trDir, sources).then((m) => { if (!cancelled) setCopyNums(m); });
    return () => { cancelled = true; };
  }, [trDir, sources, files, setStats]);

  const editorSource = useMemo(() => (t.selectedFile && trDir && sources
    ? createEditorSource(trDir, t.selectedFile, allRows[t.selectedFile.key], { formatRules: PW_FORMAT_RULES, check: checkPwFormatting, copyNumbers: { get: (id) => copyNumsRef.current.get(id) } })
    : null), [t.selectedFile, trDir, sources, allRows]);

  return (
    <GameTranslatorShell
      t={t}
      title="METAL GEAR SOLID PEACE WALKER · TÜRKÇE YAMA"
      gameName="METAL GEAR SOLID PEACE WALKER"
      ready={!!trDir && !!sources}
      files={t.rootHandle ? files : []}
      groups={GROUPS}
      emptyHint={sourceEmptyHint({ rootHandle: t.rootHandle, gameRoot, ...src }, EMPTY_HINT, 'Metinler oyun arşivlerinden okunuyor (ilk seferde 15–30 saniye)...')}
      workspaceLabel={files.length && t.rootHandle ? t.rootHandle.name : null}
      openFile={async (f) => {
        const io = createEditorSource(trDir, f, allRows[f.key], {});
        return { items: await io.load(), save: io.save };
      }}
      // the search also shows the copy numbers
      searchFile={async (f) => ({ items: await createEditorSource(trDir, f, allRows[f.key], { copyNumbers }).load() })}
      allowGlossaryImport
      promptHint="Renk ve tuş etiketlerini (<C=...> <I=...>), $1 / %d / %s yer tutucularını, büyük harf kuralını ve satır sonlarını koruma kuralları bu komutun sonuna otomatik eklenir."
      game={game}
      gamePath={{
        description: '"MGS_PW" klasörü (içinde mgspw ve launcher klasörleri olan). Yama mgspw klasöründeki metin, font ve doku dosyalarına kurulur.',
        placeholder: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\MGS_PW',
      }}
      auto={{
        promptFor: () => ai.prompt + PW_FORMAT_RULES,
        onFileSaved: () => computeAllStats(trDir, sources, files).then(setStats),
      }}
      renderEditor={() => editorSource && (
        <DarkMessiahEditor
          {...t.editorProps}
          file={t.selectedFile}
          source={editorSource}
          manual={patchType === 'manual' ? { onSaveContext: () => saveTextFile('pw_baglam_ingilizce', buildContextText(sources)) } : null}
          glossary={t.glossaries.all}
          onSaved={(s) => { t.setFileStats(t.selectedFile.id, s); computeCopyNumbers(trDir, sources).then(setCopyNums); }}
        />
      )}
      renderPatch={() => (
        <PwPatchManager
          hasWorkspace={!!trDir && !!sources}
          patchType={patchType}
          onChangePatchType={t.setPatchType}
          progress={t.progress}
          game={game}
          sourceError={src.error}
          sourceLoading={src.loading}
          onOpenSettings={() => t.setSettingsOpen(true)}
          collectPatch={(options) => collectPatch(trDir, sources, options)}
        />
      )}
    />
  );
}
