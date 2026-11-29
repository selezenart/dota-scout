// helper/setup-assets.mjs
// The setup page built from helper/setup-page (npm run build:helper-page): its index.html, into which
// the helper writes the per-run setup token, and the files under assets/. Served by exact name only.
import {readdir, readFile} from 'node:fs/promises';
import {extname, join} from 'node:path';

export const PAGE_MARK = '%%CAPTAINS_SETUP_TOKEN%%';
export const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const HEX64 = /^[0-9a-f]{64}$/;

// Never throws: a broken build (unreadable file, directory named like a script) must not stop the helper.
export async function loadSetupAssets(distDir) {
  try {
    const html = await readFile(join(distDir, 'index.html'), 'utf8');
    if (!html.includes(PAGE_MARK)) return null;
    const assets = new Map();
    const entries = await readdir(join(distDir, 'assets'), {withFileTypes: true}).catch(() => []);
    for (const entry of entries) {
      const type = TYPES[extname(entry.name)];
      if (!entry.isFile() || !type || !/^[\w.-]+$/.test(entry.name)) continue;
      assets.set(`/assets/${entry.name}`, {type, body: await readFile(join(distDir, 'assets', entry.name))});
    }
    return {html, assets};
  } catch {
    return null;
  }
}

// Inside the single-file helper the page is embedded as SEA assets listed in setup-page/manifest.json.
export function loadSeaSetupAssets(getAsset) {
  try {
    const keys = JSON.parse(getAsset('setup-page/manifest.json', 'utf8'));
    if (!Array.isArray(keys)) return null;
    const html = getAsset('setup-page/index.html', 'utf8');
    if (typeof html !== 'string' || !html.includes(PAGE_MARK)) return null;
    const assets = new Map();
    for (const key of keys) {
      const name = typeof key === 'string' && key.startsWith('setup-page/assets/') ? key.slice('setup-page/assets/'.length) : null;
      const type = name && /^[\w.-]+$/.test(name) ? TYPES[extname(name)] : null;
      if (!type) continue;
      assets.set(`/assets/${name}`, {type, body: Buffer.from(getAsset(key))});
    }
    return {html, assets};
  } catch {
    return null;
  }
}

export function pageWithToken(html, token) {
  if (!HEX64.test(token)) throw new Error('Invalid setup token');
  return html.split(PAGE_MARK).join(token);
}

// Shown when the page was not built (a run from the repository without npm run build:helper-page).
export function fallbackPage(token) {
  if (!HEX64.test(token)) throw new Error('Invalid setup token');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="captains-setup-token" content="${token}"><title>Captain's Draft Board helper</title>
<h1>Captain's Draft Board helper is running</h1>
<p>The setup page is not built. In the repository run <code>npm run build:helper-page</code> and restart the helper, or sign the bot in with <code>npm run bot-login</code> in the helper folder.</p>
<p>On the board, choose Setup → Enemy scouting → Detect live lineup.</p></html>`;
}
