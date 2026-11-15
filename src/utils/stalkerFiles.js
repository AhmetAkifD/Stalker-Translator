// S.T.A.L.K.E.R. XML files: reading with earlier translations, and saving. Used by the editor and the
// automatic translator. Working folder layout:
//   <folder>/*.xml                 English source files
//   <folder>/backups/*.xml         Turkish translations (UTF-8, Turkish letters)
//   <folder>/translated_files/*.xml  the same with Turkish letters replaced (what the game uses)
import { extractTranslations, applyTranslations } from './xmlUtils';
import { readXmlFile, saveFileToFolder } from './fileSystem';
import { replaceTurkishCharacters } from './turkishReplacer';

// Map(id -> text) of the file with the same name in `folder` (null = the working folder itself), or null.
async function readSiblingTexts(directoryHandle, folder, name) {
  try {
    const dir = folder ? await directoryHandle.getDirectoryHandle(folder) : directoryHandle;
    const xml = await readXmlFile(await dir.getFileHandle(name));
    return new Map(extractTranslations(xml).map(i => [i.id, i.originalText]));
  } catch {
    return null;
  }
}

// Returns { xml, items: [{ id, originalText, translatedText }], doneIds: Set }.
// English source ("original"): translations saved earlier (backups/<same name>) are put into
// translatedText, so bulk translation skips them and saving keeps them.
// Saved copy ("backups"/"translated_files"): rows whose text differs from the English source were
// translated before; their ids are in doneIds.
export async function loadStalkerFile(directoryHandle, fileHandle, category = 'original') {
  const xml = await readXmlFile(fileHandle);
  const items = extractTranslations(xml);
  const doneIds = new Set();
  if (directoryHandle) {
    if (category === 'original') {
      const saved = await readSiblingTexts(directoryHandle, 'backups', fileHandle.name);
      for (const item of items) {
        const tr = saved?.get(item.id);
        if (tr && tr.trim() && tr !== item.originalText) item.translatedText = tr;
      }
    } else {
      const english = await readSiblingTexts(directoryHandle, null, fileHandle.name);
      for (const item of items) {
        if (english?.has(item.id) && english.get(item.id) !== item.originalText) doneIds.add(item.id);
      }
    }
  }
  return { xml, items, doneIds };
}

// Writes translated_files/<name> (Turkish letters replaced) and, unless the open file is itself from
// translated_files, backups/<name> (Turkish letters kept).
export async function saveStalkerFile(directoryHandle, fileHandle, xml, items, category = 'original') {
  const xmlTr = applyTranslations(xml, items);
  const ascii = extractTranslations(xmlTr).map(item => ({ ...item, translatedText: replaceTurkishCharacters(item.originalText) }));
  const xmlEn = applyTranslations(xmlTr, ascii);
  await saveFileToFolder(directoryHandle, fileHandle, 'translated_files', xmlEn);
  if (category !== 'translated_files') await saveFileToFolder(directoryHandle, fileHandle, 'backups', xmlTr);
}
