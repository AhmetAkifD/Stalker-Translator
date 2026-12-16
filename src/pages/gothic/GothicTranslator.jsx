import { useEffect, useMemo } from 'react';
import DarkMessiahEditor from '../../components/darkmessiah/DarkMessiahEditor';
import GothicPatchManager from '../../components/gothic/GothicPatchManager';
import GameTranslatorShell from '../../components/shared/GameTranslatorShell';
import { useGameTranslator, useGameSources, sourceEmptyHint } from '../../hooks/useGameTranslator';
import { useAiSettings } from '../../hooks/useAiSettings';
import { contextFileText } from '../../utils/patchTypes';
import { useGamePath } from '../../utils/darkmessiah/useGamePath';
import * as gothicApi from '../../utils/gothic/gameApi';
import { GOTHIC_FORMAT_RULES, checkGothicFormatting } from '../../utils/gothic/gothicText';
import { GROUPS, loadSources, buildFiles, computeAllStats, createEditorSource, collectPatch } from '../../utils/gothic/workspace';

const GAME_PATH_OPTIONS = { storageKey: 'gothicGamePath', api: gothicApi };
const DEFAULT_PROMPT = 'You are translating Gothic (2001), a dark fantasy role-playing game by Piranha Bytes, from English to Turkish. The nameless hero is thrown into a penal colony of ore mines, sealed by a magic Barrier; three rival camps (Old Camp, New Camp, the Sect in the swamp) fight over ore and power. Use natural, fluent, slightly rough Turkish: prisoners, guards and rogues talk informally ("sen") and bluntly, sometimes with insults; mages, gurus and ore barons speak more solemnly. Keep personal names (Diego, Gomez, Xardas, Lester, Gorn, Milten, Saturas, Y\'Berion, Cor Kalom ...) as they are.';
const GOTHIC_GLOSSARY_SEED = [
  { id: 'g1_1', original: 'Old Camp', translation: 'Eski Kamp', pronunciation: '' },
  { id: 'g1_2', original: 'New Camp', translation: 'Yeni Kamp', pronunciation: '' },
  { id: 'g1_3', original: 'Swamp Camp', translation: 'Bataklık Kampı', pronunciation: '' },
  { id: 'g1_4', original: 'Brotherhood of the Sleeper', translation: 'Uyuyan Kardeşliği', pronunciation: '' },
  { id: 'g1_5', original: 'Sleeper', translation: 'Uyuyan', pronunciation: '' },
  { id: 'g1_6', original: 'Barrier', translation: 'Bariyer', pronunciation: '' },
  { id: 'g1_7', original: 'Colony', translation: 'Koloni', pronunciation: '' },
  { id: 'g1_8', original: 'ore', translation: 'cevher', pronunciation: '' },
  { id: 'g1_9', original: 'Ore Baron', translation: 'Cevher Baronu', pronunciation: '' },
  { id: 'g1_10', original: 'Shadow', translation: 'Gölge', pronunciation: '' },
  { id: 'g1_11', original: 'Digger', translation: 'Kazıcı', pronunciation: '' },
  { id: 'g1_12', original: 'Guard', translation: 'Muhafız', pronunciation: '' },
  { id: 'g1_13', original: 'Mercenary', translation: 'Paralı Asker', pronunciation: '' },
  { id: 'g1_14', original: 'Rogue', translation: 'Haydut', pronunciation: '' },
  { id: 'g1_15', original: 'Novice', translation: 'Acemi', pronunciation: '' },
  { id: 'g1_16', original: 'Templar', translation: 'Tapınakçı', pronunciation: '' },
  { id: 'g1_17', original: 'Magician of Fire', translation: 'Ateş Büyücüsü', pronunciation: '' },
  { id: 'g1_18', original: 'Magician of Water', translation: 'Su Büyücüsü', pronunciation: '' },
  { id: 'g1_19', original: 'swampweed', translation: 'bataklık otu', pronunciation: '' },
  { id: 'g1_20', original: 'Old Mine', translation: 'Eski Maden', pronunciation: '' },
];
const EMPTY_HINT = 'Çevirilerin kaydedileceği bir klasör seçin (ör. Belgeler\\Gothic Türkçe). İngilizce metinler oyunun kendisinden okunur.';

export default function GothicTranslator() {
  const ai = useAiSettings({ promptKey: 'gothicGeminiPrompt', defaultPrompt: DEFAULT_PROMPT });
  const game = useGamePath(GAME_PATH_OPTIONS);
  const gameRoot = game.validation?.ok ? game.validation.root : null;
  const t = useGameTranslator({ id: 'gothic', patchTypeKey: 'gothicPatchType', glossarySeed: GOTHIC_GLOSSARY_SEED, ai,
    contextFile: {
      name: 'gothic_baglam_ingilizce',
      build: () => contextFileText('Gothic', [{ title: 'Gothic', rows: sources.rows.map((r) => ({ text: r.speaker ? `(${r.speaker}) ${r.text}` : r.text, group: labelOf.get(r.file) || r.file })) }]),
    },
  });
  const { trDir, setStats, patchType } = t;
  const src = useGameSources(gameRoot, loadSources);
  const { sources } = src; // { rows, files }
  const files = useMemo(() => (sources ? buildFiles(sources) : []), [sources]);

  useEffect(() => {
    if (!trDir || !sources) { setStats({}); return; }
    let cancelled = false;
    computeAllStats(trDir, sources, files).then((s) => { if (!cancelled) setStats(s); });
    return () => { cancelled = true; };
  }, [trDir, sources, files, setStats]);

  const openFile = async (f) => {
    const io = createEditorSource(trDir, f, sources.rows, {});
    return { items: await io.load(), save: io.save, contextFor: io.contextFor };
  };

  const editorSource = useMemo(() => (t.selectedFile && trDir && sources
    ? createEditorSource(trDir, t.selectedFile, sources.rows, { formatRules: GOTHIC_FORMAT_RULES, check: checkGothicFormatting })
    : null), [t.selectedFile, trDir, sources]);

  const labelOf = useMemo(() => new Map(files.map((f) => [f.id, f.label])), [files]);

  return (
    <GameTranslatorShell
      t={t}
      title="GOTHIC · TÜRKÇE YAMA"
      gameName="Gothic"
      ready={!!trDir && !!sources}
      files={t.rootHandle ? files : []}
      groups={GROUPS}
      emptyHint={sourceEmptyHint({ rootHandle: t.rootHandle, gameRoot, ...src }, EMPTY_HINT)}
      workspaceLabel={files.length && t.rootHandle ? t.rootHandle.name : null}
      openFile={openFile}
      allowGlossaryImport
      promptHint="Tek satır kuralı, | ve # ayraçlarını ve birleştirilen parçalardaki boşlukları koruma kuralları bu komutun sonuna otomatik eklenir."
      game={game}
      gamePath={{
        description: 'Gothic\'in ana klasörü (içinde system\\GOTHIC.EXE olan; Steam: Gothic). Yama bu klasördeki _work\\Data\\Scripts dosyalarına kurulur.',
        placeholder: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Gothic',
      }}
      auto={{
        promptFor: () => ai.prompt + GOTHIC_FORMAT_RULES,
        onFileSaved: () => computeAllStats(trDir, sources, files).then(setStats),
      }}
      renderEditor={() => editorSource && (
        <DarkMessiahEditor
          {...t.editorProps}
          file={t.selectedFile}
          source={editorSource}
          glossary={t.glossaries.all}
        />
      )}
      renderPatch={() => (
        <GothicPatchManager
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
