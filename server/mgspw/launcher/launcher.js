// The game launcher (MGS_PW/launcher, a Unity app): its texts are in four "Text Data" tables (one column per
// language; the Turkish goes into the Portuguese column, shown when the launcher language is Portuguese),
// its Latin fonts are TextMeshPro SDF fonts without ğ Ğ ş Ş ı İ (added by glyphs.js), and the Addressables
// catalog checks every bundle by CRC32 + size, so the changed bundles' entries are updated too.
import zlib from 'node:zlib';
import { readBundle, writeBundle, parseSerialized, objectData, readTree, writeTree, rebuildSerialized } from './unity.js';
import { addTurkishGlyphs } from './glyphs.js';
import { encodeDxt1Gray } from './dxt1.js';

const AA = 'launcher/launcher_Data/StreamingAssets/aa';
const BUNDLES = `${AA}/StandaloneWindows64`;
export const LAUNCHER_TITLE = 'Başlatıcı (oyun menüsü)';
export const CATALOG_REL = `${AA}/catalog.bin`;
export const LAUNCHER_EXE = 'launcher.exe';

export const LAUNCHER_TABLES = {
  ui: { rel: `${BUNDLES}/defaultlocalgroup_assets_module/textdata/textdata_ui.asset.bundle`, title: 'Menüler' },
  mgspw: { rel: `${BUNDLES}/packedassetsmgspw_assets_module/textdata/textdata_mgspw.asset.bundle`, title: 'Oyun tanıtımı' },
  gdpr: { rel: `${BUNDLES}/defaultlocalgroup_assets_module/textdata/textdata_gdpr.asset.bundle`, title: 'Gizlilik' },
  terms: { rel: `${BUNDLES}/defaultlocalgroup_assets_module/textdata/textdata_terms.asset.bundle`, title: 'Kullanım koşulları' },
};
// the fonts the launcher uses for Latin languages ('' / DB, B, M styles)
export const LAUNCHER_FONTS = ['mg_sansserif-mdsdf', 'mg_sansserif-bdsdf', 'mg_sansserif-romansdf'].map((n) => `${BUNDLES}/defaultlocalgroup_assets_launcher/fonts/${n}.asset.bundle`);

// The two notices shown before the launcher menu are 1920x1080 DXT1 images (one per language, a PC and a
// PlayStation copy). Their text is offered as rows; the page draws the Turkish (noticeImage.js) and the
// install writes it into the Portuguese images. English / Portuguese transcribed from the images.
export const NOTICE_W = 1920, NOTICE_H = 1080;
const TEX = `${BUNDLES}/defaultlocalgroup_assets_launcher/textures`;
export const LAUNCHER_NOTICES = {
  notice: {
    title: 'Uyarı: eski ifadeler',
    bundles: [`${TEX}/other_pt/notice_01.png.bundle`, `${TEX}/ps_pt/notice_01.png.bundle`],
    en: 'This game contains expressions and themes which may be considered\noutdated.\nHowever, these elements have been included without alteration\nto preserve the historical context in which the game was made\nand the creator’s original vision. Player discretion is advised.',
    pt: 'Este jogo contém expressões e temas que podem ser considerados\nultrapassados.\nNo entanto, esses elementos foram incluídos sem alteração para preservar\no contexto histórico em que o jogo foi feito e a visão original do criador.\nRecomenda-se que o jogador tenha cautela ao jogar.',
  },
  photosensitive: {
    title: 'Uyarı: ışığa duyarlılık',
    bundles: [`${TEX}/other_pt/notice_02.png.bundle`, `${TEX}/ps_pt/notice_02.png.bundle`],
    en: 'Please play in a well-lit room while sitting or standing as far\naway from the screen as possible.\nIn rare cases, light flashes from the game may cause eye pain,\nheadaches, seizures, or blackouts. If you experience any of these\nsymptoms, please stop playing immediately and consult a doctor.\n\nSome controls may display with inputs/names used in the original\ngame. For more on controller inputs, please read the online manual\n(internet connection required).',
    pt: 'Por favor, jogue em um ambiente bem iluminado enquanto estiver sentado\nou em pé o mais longe possível da tela.\nEm casos raros, flashes de luz do jogo podem causar dor nos olhos,\ndores de cabeça, convulsões ou desmaios. Se você sentir algum desses\nsintomas, pare de jogar imediatamente e consulte um médico.\n\nAlguns controles podem ser exibidos com entradas/nomes usados no jogo\noriginal. Para mais informações sobre entradas de controle,\nconsulte o manual online (conexão com a internet necessária).',
  },
  // shown before multiplayer: a bold title line, then the text (layout 'titled' in noticeImage.js)
  matching: {
    title: 'Uyarı: kişisel veriler (çok oyunculu)',
    bundles: [`${TEX}/common_pt/matching.png.bundle`],
    en: 'About the Use of Personal Data for Matchmaking\nThis game uses anonymous personal data\nfor matchmaking during multiplayer sessions.\nThis personal data used for matchmaking\nis deleted shortly after the end of a multiplayer session.',
    pt: 'Sobre o Uso de Dados Pessoais para organizar partida\nEste jogo usa dados pessoais anônimos\npara organizar partidas durante sessões multijogador.\nEstes dados pessoais usados para organizar partidas\nsão excluídos logo após o término de uma sessão multijogador.',
  },
};
export const noticeRowId = (key) => `launcher:image:${key}`;
export const noticeRows = () => Object.entries(LAUNCHER_NOTICES).map(([key, n]) => ({
  id: noticeRowId(key), group: 'image', msg: n.title, en: n.en, pt: n.pt, translatable: true, image: true,
}));

// gray: Buffer w*h (rows top-down) -> new notice bundle
export function patchLauncherNotice(bytes, gray) {
  const bundle = readBundle(bytes);
  const file = bundle.files.find((f) => !f.name.endsWith('.resS'));
  const sf = parseSerialized(file.data);
  const tex = sf.objects.find((o) => o.type.classId === 28);
  const t = readTree(tex.type.nodes, objectData(sf, tex));
  if (t.m_TextureFormat !== 10 || t.m_Width !== NOTICE_W || t.m_Height !== NOTICE_H || t.m_MipCount !== 1) throw new Error('Başlatıcı uyarı görüntüsü beklenen biçimde değil.');
  if (gray.length !== NOTICE_W * NOTICE_H) throw new Error('Uyarı görüntüsünün boyutu yanlış.');
  const res = bundle.files.find((f) => f.name.endsWith('.resS'));
  const off = Number(t.m_StreamData.offset), size = Number(t.m_StreamData.size);
  const dxt = encodeDxt1Gray(gray, NOTICE_W, NOTICE_H);
  if (dxt.length !== size) throw new Error('Uyarı görüntüsü boyutu tutmuyor.');
  const newRes = Buffer.from(res.data);
  dxt.copy(newRes, off);
  return writeBundle(bundle, bundle.files.map((f) => ({ name: f.name, flags: f.flags, data: f === res ? newRes : f.data })));
}

const rowId = (table, id) => `launcher:${table}:${id}`;
const NONE = 'none'; // the tables' placeholder for a missing translation

// the bundle's serialized file and the MonoBehaviour whose tree has `field`
function findObject(bundle, field) {
  const file = bundle.files.find((f) => !f.name.endsWith('.resS'));
  const sf = parseSerialized(file.data);
  for (const o of sf.objects) {
    if (o.type.classId !== 114 || !o.type.nodes) continue;
    const value = readTree(o.type.nodes, objectData(sf, o));
    if (field in value) return { file, sf, obj: o, value };
  }
  throw new Error(`Başlatıcı paketinde ${field} bulunamadı.`);
}

function repack(bundle, found, newValue, extra = {}) {
  const data = rebuildSerialized(found.sf, new Map([[found.obj.pathId, writeTree(found.obj.type.nodes, newValue)]]));
  return writeBundle(bundle, bundle.files.map((f) => ({ name: f.name, flags: f.flags, data: f === found.file ? data : extra[f.name] || f.data })));
}

// rows for the page: [{ id, group, msg, en, pt, translatable }]
export function launcherRows(table, bytes) {
  const { value } = findObject(readBundle(bytes), 'TextDataList');
  return value.TextDataList.map((r) => ({
    id: rowId(table, r.id),
    group: table,
    msg: r.id,
    en: r.english === NONE ? '' : r.english,
    pt: r.portuguese === NONE ? '' : r.portuguese,
    translatable: /\p{L}/u.test(r.english) && r.english !== NONE,
  }));
}

// translations: Map(row id -> text) -> { data, rows }
export function patchLauncherTable(table, bytes, translations) {
  const bundle = readBundle(bytes);
  const found = findObject(bundle, 'TextDataList');
  let rows = 0;
  for (const r of found.value.TextDataList) {
    const t = translations.get(rowId(table, r.id));
    if (typeof t === 'string' && t.trim()) { r.portuguese = t.replace(/\r\n/g, '\n'); rows++; }
  }
  return { data: rows ? repack(bundle, found, found.value) : null, rows };
}

// adds ğ Ğ ş Ş ı İ to one launcher font bundle -> new bytes (null if it already has them)
export function patchLauncherFont(bytes) {
  const bundle = readBundle(bytes);
  const found = findObject(bundle, 'm_GlyphTable');
  const tex = found.sf.objects.find((o) => o.type.classId === 28);
  const t = readTree(tex.type.nodes, objectData(found.sf, tex));
  if (t.m_TextureFormat !== 1) throw new Error('Başlatıcı fontunun atlası beklenen biçimde (Alpha8) değil.');
  const res = bundle.files.find((f) => f.name.endsWith('.resS'));
  const off = Number(t.m_StreamData.offset), w = t.m_Width, h = t.m_Height;
  const atlas = { w, h, d: Uint8Array.from(res.data.subarray(off, off + w * h)) };
  if (!addTurkishGlyphs(found.value, atlas)) return null;
  const newRes = Buffer.from(res.data);
  Buffer.from(atlas.d.buffer, atlas.d.byteOffset, atlas.d.length).copy(newRes, off);
  return repack(bundle, found, found.value, { [res.name]: newRes });
}

// The Addressables catalog: each bundle's entry holds CRC32 of its decompressed data + its file size
// (little-endian u32 pair). changes: [{ before: bytes, after: bytes }]
export function patchCatalog(catalog, changes) {
  const out = Buffer.from(catalog);
  const key = (bytes) => { const b = Buffer.alloc(8); b.writeUInt32LE(zlib.crc32(readBundle(bytes).data) >>> 0, 0); b.writeUInt32LE(bytes.length, 4); return b; };
  for (const { before, after } of changes) {
    const k = key(before), at = out.indexOf(k);
    if (at < 0 || out.indexOf(k, at + 1) >= 0) throw new Error('Başlatıcı kataloğunda paket kaydı bulunamadı.');
    key(after).copy(out, at);
  }
  return out;
}
