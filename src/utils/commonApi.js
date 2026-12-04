// Local service shared by every game page (server/commonApi.js).
export async function saveTextFile(name, text) {
  let res;
  try {
    res = await fetch('/api/common/save-text', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, text }) });
  } catch {
    throw new Error('Yerel servise ulaşılamadı. Site "npm run dev" ile mi çalışıyor?');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'Yerel servis yeniden başlatılmalı (npm run dev).');
  return data.path;
}
