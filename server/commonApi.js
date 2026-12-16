// Local API shared by every game page (/api/common): files the pages write for the user, such as an AI
// request saved without sending it, or the context file for translating in the Gemini app.
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createApiPlugin } from './apiUtils.js';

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

// Writes text built by a page to "<Desktop>/<name>_<time>.txt". body = { name, text } -> { path }
export async function saveToDesktop(body) {
  if (typeof body?.text !== 'string' || !body.text) throw new Error('Kaydedilecek metin yok.');
  const base = String(body.name || 'metin').replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_').slice(0, 80);
  const d = new Date(), two = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  const file = path.join(desktop(), `${base}_${stamp}.txt`);
  await fs.writeFile(file, body.text, 'utf8');
  return { ok: true, path: file };
}

export default function commonApi() {
  return createApiPlugin('common-api', '/api/common', async (route, body, method) => {
    if (method !== 'POST') return undefined;
    if (route === '/save-text') return saveToDesktop(body);
    return undefined;
  });
}
