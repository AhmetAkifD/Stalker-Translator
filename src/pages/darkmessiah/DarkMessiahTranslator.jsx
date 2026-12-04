import { useState, useEffect, useMemo } from 'react';
import DarkMessiahEditor from '../../components/darkmessiah/DarkMessiahEditor';
import PatchManager from '../../components/darkmessiah/PatchManager';
import GameTranslatorShell from '../../components/shared/GameTranslatorShell';
import { useGameTranslator } from '../../hooks/useGameTranslator';
import { useAiSettings } from '../../hooks/useAiSettings';
import { useGamePath } from '../../utils/darkmessiah/useGamePath';
import { resolveResourceDir, loadManifest, computeStats, collectPatchFiles, createDarkMessiahSource, GROUPS, filesForPatchType, buildContextText } from '../../utils/darkmessiah/workspace';
import { saveTextFile } from '../../utils/commonApi';
import { DM_FORMAT_RULES } from '../../utils/darkmessiah/valveLocalization';

const DEFAULT_PROMPT = 'You are translating Dark Messiah of Might and Magic, a dark fantasy action RPG, from English to Turkish. Use natural, fluent Turkish that fits a medieval fantasy setting. Keep character and place names (Sareth, Leanna, Xana, Arantir, Phenrig, Menelag, Stonehelm, Ashan) as they are.';
const DM_GLOSSARY_SEED = [
  { id: 'dm_1', original: 'Skull of Shadows', translation: 'Gölgeler Kafatası', pronunciation: '' },
  { id: 'dm_2', original: 'Stonehelm', translation: 'Stonehelm', pronunciation: "Stonhelm (Stonehelm'e, Stonehelm'in)" },
  { id: 'dm_3', original: 'Sareth', translation: 'Sareth', pronunciation: "Sareth (Sareth'e, Sareth'in)" },
  { id: 'dm_4', original: 'Arantir', translation: 'Arantir', pronunciation: "Arantir (Arantir'e, Arantir'in)" },
];

export default function DarkMessiahTranslator() {
  const [resource, setResource] = useState(null); // { resourceDir, label }
  const [manifest, setManifest] = useState([]);
  const ai = useAiSettings({ promptKey: 'dmGeminiPrompt', defaultPrompt: DEFAULT_PROMPT });
  const game = useGamePath();

  // The working folder is the unpacked VPK; the subscription patch keeps its Turkish files under
  // resource/abonelik/ (no patch type folder: the paths change, see filesForPatchType).
  const t = useGameTranslator({
    id: 'darkmessiah',
    patchTypeKey: 'dmPatchType',
    patchTypeFolder: false,
    glossarySeed: DM_GLOSSARY_SEED,
    ai,
    onOpen: async (handle) => {
      const res = await resolveResourceDir(handle);
      if (!res) {
        alert('Bu klasörde "mm/resource/english" ve "mm_itemnames_english.txt" bulunamadı. Lütfen çıkarılmış VPK klasörünü (ör. "vpk unpacked") seçin.');
        return false;
      }
      setResource(res);
      setManifest(await loadManifest(res.resourceDir));
      return true;
    },
  });
  const { patchType, setStats } = t;
  const files = useMemo(() => filesForPatchType(manifest, patchType), [manifest, patchType]);

  // progress of the selected patch type
  useEffect(() => {
    if (!resource || !files.length) { setStats({}); return; }
    let cancelled = false;
    (async () => {
      const all = {};
      for (const f of files) all[f.id] = await computeStats(resource.resourceDir, f);
      if (!cancelled) setStats(all);
    })();
    return () => { cancelled = true; };
  }, [resource, files, setStats]);

  const openFile = async (f) => {
    const io = createDarkMessiahSource(resource.resourceDir, f);
    return { items: await io.load(), save: io.save };
  };

  return (
    <GameTranslatorShell
      t={t}
      title="DARK MESSIAH OF MIGHT & MAGIC · TÜRKÇE YAMA"
      gameName="Dark Messiah of Might & Magic"
      ready={!!resource}
      notReadyHint="Önce çalışma klasörünü açın"
      files={files}
      groups={GROUPS}
      workspaceLabel={resource?.label}
      openFile={openFile}
      promptHint="Tuş kodlarını (%+use%), \n satır sonlarını ve <...> ses açıklamalarını koruma kuralları bu komutun sonuna otomatik eklenir."
      game={game}
      auto={{ promptFor: () => ai.prompt + DM_FORMAT_RULES }}
      renderEditor={() => resource && (
        <DarkMessiahEditor
          {...t.editorProps}
          file={t.selectedFile}
          resourceDir={resource.resourceDir}
          manual={patchType === 'manual' ? { onSaveContext: async () => saveTextFile('dm_baglam_ingilizce', await buildContextText(resource.resourceDir, files)) } : null}
          glossary={t.glossaries.all}
        />
      )}
      renderPatch={() => (
        <PatchManager
          hasWorkspace={!!resource}
          patchType={patchType}
          onChangePatchType={t.setPatchType}
          progress={t.progress}
          game={game}
          onOpenSettings={() => t.setSettingsOpen(true)}
          collectPatch={() => collectPatchFiles(resource.resourceDir, files)}
        />
      )}
    />
  );
}
