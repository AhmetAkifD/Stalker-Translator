// Two separate sets of translations for every game ("patch types"):
//   api    - translated with the Gemini API; kept in the working folder itself (as before)
//   manual - "subscription patch": translated by hand in the Gemini app (request copied, answer pasted
//            back); kept in the working folder's "abonelik" subfolder with the same file names
// The selected type decides what the editor shows and saves, the progress, the search and what is
// installed. The glossary is shared (working folder). A new game page gets all of this by using
// usePatchType + translationDir for its translation folder, PatchTypeSelector on its patch screen,
// PatchTypeBadge in its header and the editor's `manual` prop (see DarkMessiahEditor).
import { useState, useCallback, useEffect } from 'react';

export const PATCH_TYPES = {
  api: { title: 'API yaması', short: 'API' },
  manual: { title: 'Abonelik yaması', short: 'Abonelik' },
};
export const MANUAL_DIR = 'abonelik';

// the folder that holds the selected type's translation files
export const translationDir = (root, type) => (type === 'manual' ? root.getDirectoryHandle(MANUAL_DIR, { create: true }) : Promise.resolve(root));

const read = (key) => { try { return localStorage.getItem(key) === 'manual' ? 'manual' : 'api'; } catch { return 'api'; } };

// [type, setType, dir]: dir is the translation folder for the type (null until resolved). `confirm` is
// asked before switching (e.g. about unsaved changes) and may return false to keep the current type.
export function usePatchType(storageKey, rootHandle, { confirm = () => true, onSwitch = () => {} } = {}) {
  const [type, setTypeState] = useState(() => read(storageKey));
  const [dir, setDir] = useState(null);
  useEffect(() => {
    if (!rootHandle) { setDir(null); return; }
    let cancelled = false;
    setDir(null);
    translationDir(rootHandle, type)
      .then((d) => { if (!cancelled) setDir(d); })
      .catch((err) => { if (!cancelled) alert('Abonelik klasörü açılamadı: ' + err.message); });
    return () => { cancelled = true; };
  }, [rootHandle, type]);
  const setType = useCallback((t) => {
    if (t === type || !confirm()) return;
    onSwitch(t);
    setTypeState(t);
    try { localStorage.setItem(storageKey, t); } catch { /* storage unavailable */ }
  }, [type, storageKey, confirm, onSwitch]);
  return [type, setType, dir];
}

// Reference file for the Gemini app: the game's whole English text (each text once), by section and
// conversation. sections: [{ title, rows: [{ text, group }] }]
export function contextFileText(gameName, sections) {
  const seen = new Set();
  const out = [
    `${gameName} - complete English text of the game, for reference only.`,
    'Do NOT translate this file. Use it only to understand the story, the characters, the situations and the',
    'terms, so that the requested lines are translated consistently. Requests come as separate messages.',
    '',
  ];
  for (const { title, rows } of sections) {
    out.push('', `===== ${title} =====`);
    let group;
    for (const r of rows) {
      const t = (r.text || '').trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      if (group !== undefined && r.group !== group) out.push('');
      group = r.group;
      out.push(t.replace(/\r?\n/g, ' / '));
    }
  }
  return out.join('\n');
}
