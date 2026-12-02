// Local API used by the METAL GEAR SOLID PEACE WALKER page (Master Collection, Steam folder "MGS_PW").
// Texts, archives and fonts are handled in server/mgspw/.
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { exists, steamGameCandidates, isProcessRunning, createApiPlugin } from './apiUtils.js';
import { gamePaths, requiredFiles, readSource, install, uninstall, status, TEXT_FILES } from './mgspw/patch.js';

const BASE = '/api/mgspw';
const GAME_DIR_NAME = 'MGS_PW';
const EXE = 'METAL GEAR SOLID PEACE WALKER.exe';

// Accepts the MGS_PW folder, its mgspw subfolder or the exe itself.
function normalizeGameRoot(input) {
  if (typeof input !== 'string') return '';
  let p = input.trim().replace(/^"+|"+$/g, '');
  if (!p) return '';
  if (/\.exe$/i.test(p)) p = path.dirname(p);
  if (/[\\/]mgspw[\\/]?$/i.test(p)) p = path.dirname(p);
  return path.resolve(p);
}

async function validateGame(input) {
  const root = normalizeGameRoot(input);
  if (!root) return { ok: false, error: 'Oyun yolu boş.' };
  const p = gamePaths(root);
  if (!(await exists(p.exe))) return { ok: false, root, error: `Bu klasörde "mgspw\\${EXE}" bulunamadı.` };
  for (const rel of requiredFiles()) {
    if (!(await exists(path.join(root, ...rel.split('/'))))) return { ok: false, root, error: `Oyun dosyası bulunamadı: ${rel}` };
  }
  for (const f of ['009645fa.PDT', '002aba34.DAT', '002aba34.KEY']) {
    if (!(await exists(path.join(p.mlg, 'disc0_rel', f)))) return { ok: false, root, error: `Oyun dosyası bulunamadı: mgspw/MLG/disc0_rel/${f}` };
  }
  return { ok: true, root, exe: p.exe };
}

async function detectGame() {
  for (const c of await steamGameCandidates(GAME_DIR_NAME)) {
    const v = await validateGame(c);
    if (v.ok) return v;
  }
  return { ok: false, error: 'Oyun otomatik bulunamadı. Lütfen MGS_PW klasörünü (içinde mgspw klasörü olan) elle girin.' };
}

const isRunning = async () => (await isProcessRunning(EXE)) || (await isProcessRunning('launcher.exe'));

async function requireGame(body, { closed = false } = {}) {
  const v = await validateGame(body?.gamePath);
  if (!v.ok) throw new Error(v.error);
  if (closed && (await isRunning())) throw new Error('Oyun açık. Lütfen önce oyunu ve başlatıcısını kapatın.');
  return v.root;
}

// The user's Desktop folder (may be redirected, e.g. to OneDrive).
let desktopDir = null;
function desktop() {
  if (desktopDir) return desktopDir;
  try {
    if (process.platform === 'win32') {
      desktopDir = execFileSync('powershell', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop')"], { windowsHide: true, encoding: 'utf8' }).trim();
    }
  } catch { /* fall back below */ }
  if (!desktopDir) desktopDir = path.join(os.homedir(), 'Desktop');
  return desktopDir;
}

// Writes an AI request (text built by the page; nothing is sent to the API) to a .txt file on the Desktop.
async function saveToDesktop(body) {
  if (typeof body?.text !== 'string' || !body.text) throw new Error('Kaydedilecek metin yok.');
  const base = String(body.name || 'api_istegi').replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_').slice(0, 80);
  const d = new Date(), two = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  const file = path.join(desktop(), `${base}_${stamp}.txt`);
  await fs.writeFile(file, body.text, 'utf8');
  return { ok: true, path: file };
}

export default function mgspwApi() {
  return createApiPlugin('mgspw-api', BASE, async (route, body, method) => {
    if (method === 'GET') return route === '/detect' ? detectGame() : undefined;
    switch (route) {
      case '/validate': return validateGame(body.gamePath);
      case '/status': {
        const v = await validateGame(body.gamePath);
        if (!v.ok) return { valid: false, error: v.error, root: v.root };
        return { valid: true, root: v.root, ...status(v.root), titles: Object.fromEntries(Object.entries(TEXT_FILES).map(([k, f]) => [k, f.title])), running: await isRunning() };
      }
      case '/source': return readSource(await requireGame(body));
      case '/install': {
        const root = await requireGame(body, { closed: true });
        return { ok: true, ...(await install(root, body.files && typeof body.files === 'object' ? body.files : {}, body.patchType === 'manual' ? 'manual' : 'api')) };
      }
      case '/save-request': return saveToDesktop(body);
      case '/uninstall': return { ok: true, restored: uninstall(await requireGame(body, { closed: true })) };
      default: return undefined;
    }
  });
}
