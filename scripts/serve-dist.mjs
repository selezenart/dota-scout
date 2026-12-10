// Serves the built site (dist/) with the same headers vercel.json sends, for the end-to-end
// tests: node scripts/serve-dist.mjs [port]. /api/* answers 404, like a deployment whose
// functions are not configured, so the app runs in local practice mode.
import {createServer} from 'node:http';
import {readFileSync, existsSync, statSync} from 'node:fs';
import {join, extname, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.argv[2] || 4400);
const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2'};
// vercel.json sources here are literal paths or "/(.*)".
const matches = (source, path) => source === '/(.*)' || source === path;

createServer((req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, 'http://local').pathname); }
  catch { res.statusCode = 400; return res.end('Bad request'); }
  for (const rule of config.headers || []) if (matches(rule.source, path)) for (const h of rule.headers) res.setHeader(h.key, h.value);
  if (path.startsWith('/api/')) { res.statusCode = 404; res.setHeader('Content-Type', 'application/json'); return res.end('{}'); }
  let file = normalize(join(root, path === '/' ? 'index.html' : path));
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`dist on http://127.0.0.1:${port}`));
