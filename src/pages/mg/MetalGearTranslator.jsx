import { useEffect, useMemo } from 'react';
import DarkMessiahEditor from '../../components/darkmessiah/DarkMessiahEditor';
import MgPatchManager from '../../components/mg/MgPatchManager';
import GameTranslatorShell from '../../components/shared/GameTranslatorShell';
import { useGameTranslator, useGameSources, sourceEmptyHint, mergeGlossaryTerms } from '../../hooks/useGameTranslator';
import { useAiSettings } from '../../hooks/useAiSettings';
import { contextFileText } from '../../utils/patchTypes';
import { saveTextFile } from '../../utils/commonApi';
import { useGamePath } from '../../utils/darkmessiah/useGamePath';
import * as mgApi from '../../utils/mg/gameApi';
import { MG_FORMAT_RULES, checkMgFormatting } from '../../utils/mg/mgRaw';
import { GROUPS, loadSources, buildFiles, computeAllStats, createEditorSource, collectPatch } from '../../utils/mg/workspace';

const GAME_PATH_OPTIONS = { storageKey: 'mgGamePath', api: mgApi };
const DEFAULT_PROMPT = 'You are translating METAL GEAR (1987) and METAL GEAR 2: SOLID SNAKE (1990), classic military stealth action games, from English to Turkish. Use natural, fluent Turkish with a military radio (codec) tone: short, clear sentences. Address Snake informally ("sen"). Keep character names, code names and place names (Solid Snake, Big Boss, Gray Fox, Campbell, Holly White, Master Miller, Dr. Madnar, Outer Heaven, Zanzibar Land, FOXHOUND, Metal Gear) as they are.';
const MG_GLOSSARY_SEED = [
  { id: 'mg_1', original: 'Outer Heaven', translation: 'Outer Heaven', pronunciation: "Auter Hevın (Outer Heaven'a, Outer Heaven'ın)" },
  { id: 'mg_2', original: 'Zanzibar Land', translation: 'Zanzibar Land', pronunciation: "Zanzibar Land (Zanzibar Land'e, Zanzibar Land'in)" },
  { id: 'mg_3', original: 'Ration', translation: 'Erzak', pronunciation: '' },
  { id: 'mg_4', original: 'Card', translation: 'Kart', pronunciation: '' },
  { id: 'mg_5', original: 'Transceiver', translation: 'Telsiz', pronunciation: '' },
];
const EMPTY_HINT = 'Çevirilerin kaydedileceği bir klasör seçin (ör. Belgeler\\MG Türkçe). İngilizce metinler oyunun kendisinden okunur.';

export default function MetalGearTranslator() {
  const ai = useAiSettings({ promptKey: 'mgGeminiPrompt', defaultPrompt: DEFAULT_PROMPT });
  const game = useGamePath(GAME_PATH_OPTIONS);
  const gameRoot = game.validation?.ok ? game.validation.root : null;
  const t = useGameTranslator({ id: 'metalgear', patchTypeKey: 'mgPatchType', glossarySeed: MG_GLOSSARY_SEED, ai });
  const { trDir, setStats, patchType } = t;
  const src = useGameSources(gameRoot, loadSources);
  const { sources } = src; // { mg1: rows, mg2: rows }
  const files = useMemo(() => (sources ? buildFiles(sources) : []), [sources]);

  useEffect(() => {
    if (!trDir || !sources) { setStats({}); return; }
    let cancelled = false;
    computeAllStats(trDir, sources, files).then((s) => { if (!cancelled) setStats(s); });
    return () => { cancelled = true; };
  }, [trDir, sources, files, setStats]);

  // Glossaries are kept per game by file name: "MG1_..." only for METAL GEAR, "MG2_..." only for
  // METAL GEAR 2, any other name (e.g. Ana_Sozluk) for both games.
  const glossariesMap = t.glossaries.map;
  const glossaryByGame = useMemo(() => {
    const names = Object.keys(glossariesMap);
    return {
      mg1: mergeGlossaryTerms(glossariesMap, names.filter((n) => !/^mg2_/i.test(n))),
      mg2: mergeGlossaryTerms(glossariesMap, names.filter((n) => !/^mg1_/i.test(n))),
    };
  }, [glossariesMap]);

  const openFile = async (f) => {
    const io = createEditorSource(trDir, f, sources[f.game], {});
    return { items: await io.load(), save: io.save };
  };

  const editorSource = useMemo(() => (t.selectedFile && trDir && sources
    ? createEditorSource(trDir, t.selectedFile, sources[t.selectedFile.game], { formatRules: MG_FORMAT_RULES, check: checkMgFormatting })
    : null), [t.selectedFile, trDir, sources]);

  return (
    <GameTranslatorShell
      t={t}
      title="METAL GEAR & METAL GEAR 2 · TÜRKÇE YAMA"
      gameName="METAL GEAR & METAL GEAR 2: SOLID SNAKE"
      ready={!!trDir && !!sources}
      files={t.rootHandle ? files : []}
      groups={GROUPS}
      emptyHint={sourceEmptyHint({ rootHandle: t.rootHandle, gameRoot, ...src }, EMPTY_HINT)}
      workspaceLabel={files.length && t.rootHandle ? t.rootHandle.name : null}
      openFile={openFile}
      allowGlossaryImport
      promptHint="Telsiz kodlarını (\r \w \s \1 ...), |0 tuş yer tutucularını, {81A0} bayt kodlarını ve satır sonlarını koruma kuralları bu komutun sonuna otomatik eklenir."
      game={game}
      gamePath={{
        description: '"METAL GEAR.exe" dosyasının bulunduğu klasör (Steam: MG and MG2). Yama bu klasördeki metin dosyalarına kurulur.',
        placeholder: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\MG and MG2',
      }}
      auto={{
        promptFor: () => ai.prompt + MG_FORMAT_RULES,
        glossaryFor: (f) => glossaryByGame[f.game],
        onFileSaved: () => computeAllStats(trDir, sources, files).then(setStats),
      }}
      renderEditor={() => editorSource && (
        <DarkMessiahEditor
          {...t.editorProps}
          file={t.selectedFile}
          source={editorSource}
          manual={patchType === 'manual' ? { onSaveContext: () => saveTextFile('mg_baglam_ingilizce', contextFileText('METAL GEAR & METAL GEAR 2: SOLID SNAKE', [['mg1', 'METAL GEAR'], ['mg2', 'METAL GEAR 2: SOLID SNAKE']].map(([g, title]) => ({ title, rows: (sources[g] || []).map((r) => ({ text: r.text, group: r.section })) })))) } : null}
          glossary={glossaryByGame[t.selectedFile.game]}
        />
      )}
      renderPatch={() => (
        <MgPatchManager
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
