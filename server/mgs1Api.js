// Local API used by the METAL GEAR SOLID page (Master Collection, Steam folder "MGS1").
// The codec texts live in RADIO.DAT on the English PS1 discs inside windata/alldata.bin; see server/mgs1/.
import path from 'node:path';
import { exists, steamGameCandidates, isProcessRunning, createApiPlugin } from './apiUtils.js';
import { gamePaths, readSource, install, uninstall, status, DISCS } from './mgs1/patch.js';

const BASE = '/api/mgs1';
const GAME_DIR_NAME = 'MGS1';
const EXE = 'METAL GEAR SOLID.exe';

function normalizeGameRoot(input) {
  if (typeof input !== 'string') return '';
  let p = input.trim().replace(/^"+|"+$/g, '');
  if (!p) return '';
  if (/\.exe$/i.test(p)) p = path.dirname(p);
  if (/[\\/]windata[\\/]?$/i.test(p)) p = path.dirname(p);
  return path.resolve(p);
}

async function validateGame(input) {
  const root = normalizeGameRoot(input);
  if (!root) return { ok: false, error: 'Oyun yolu boş.' };
  const p = gamePaths(root);
  if (!(await exists(path.join(root, EXE)))) return { ok: false, root, error: `Bu klasörde "${EXE}" bulunamadı.` };
  for (const f of ['alldata.bin', 'alldata.psb.m']) {
    if (!(await exists(path.join(p.windata, f)))) return { ok: false, root, error: `windata\\${f} bulunamadı.` };
  }
  return { ok: true, root, exe: path.join(root, EXE) };
}

async function detectGame() {
  for (const c of await steamGameCandidates(GAME_DIR_NAME)) {
    const v = await validateGame(c);
    if (v.ok) return v;
  }
  return { ok: false, error: `Oyun otomatik bulunamadı. Lütfen "${EXE}" dosyasının bulunduğu klasörü elle girin.` };
}

const isRunning = () => isProcessRunning(EXE);

async function requireGame(body, { closed = false } = {}) {
  const v = await validateGame(body?.gamePath);
  if (!v.ok) throw new Error(v.error);
  if (closed && (await isRunning())) throw new Error('Oyun açık. Lütfen önce oyunu kapatın.');
  return v.root;
}

export default function mgs1Api() {
  return createApiPlugin('mgs1-api', BASE, async (route, body, method) => {
    if (method === 'GET') return route === '/detect' ? detectGame() : undefined;
    switch (route) {
      case '/validate': return validateGame(body.gamePath);
      case '/status': {
        const v = await validateGame(body.gamePath);
        if (!v.ok) return { valid: false, error: v.error, root: v.root };
        return { valid: true, root: v.root, ...status(v.root), discTitles: Object.fromEntries(Object.entries(DISCS).map(([k, d]) => [k, d.title])), running: await isRunning() };
      }
      case '/source': return readSource(await requireGame(body));
      case '/install': {
        const root = await requireGame(body, { closed: true });
        return { ok: true, discs: install(root, Array.isArray(body.rows) ? body.rows : []) };
      }
      case '/uninstall': return { ok: true, restored: uninstall(await requireGame(body, { closed: true })) };
      default: return undefined;
    }
  });
}
