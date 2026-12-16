const BASE = '/api/gothic';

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
// English text of the game: { rows: [{ id, text, file, speaker?, note?, key? }], files: [{ id, group, label, hint }] }
export const getSource = (gamePath) => call('/source', { gamePath });
// rows = [{ id, text }]
export const installPatch = (gamePath, rows) => call('/install', { gamePath, rows });
export const uninstallPatch = (gamePath) => call('/uninstall', { gamePath });
