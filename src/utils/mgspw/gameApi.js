const BASE = '/api/mgspw';

async function call(route, body) {
  const res = await fetch(BASE + route, body === undefined
    ? undefined
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error('Yerel yama servisine ulaşılamadı. Site "npm run dev" ile mi çalışıyor?');
  }
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export const detectGame = () => call('/detect');
export const validateGame = (gamePath) => call('/validate', { gamePath });
export const getStatus = (gamePath) => call('/status', { gamePath });
// { files: { story: [{ id, group, msg, en, pt, translatable }], items: [...], help: [...] } }
// The first call reads the English texts from the game archives (~15 s); later calls are cached.
export const getSource = (gamePath) => call('/source', { gamePath });
// files = { story: [{ id, text }], items: [...], help: [...] }
// patchType ('api' | 'manual') is only recorded, so the page can tell which patch is in the game
export const installPatch = (gamePath, files, patchType) => call('/install', { gamePath, files, patchType });
// Saves text to "<Desktop>/<name>_<time>.txt" -> { path }
export const saveRequestFile = (name, text) => call('/save-request', { name, text });
export const uninstallPatch =(gamePath) => call('/uninstall', { gamePath });
