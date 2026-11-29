// Starts a built helper and checks it the way a player would see it. Exit 0 = good.
import {spawn, spawnSync} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import net from 'node:net';
import http from 'node:http';
import {VERSION} from '../version.mjs';

const [exe, ...rest] = process.argv.slice(2);
if (!exe) {
  console.error('Usage: node helper/build/smoke.mjs <executable> [--runner <command> <args…>]');
  process.exit(1);
}
const runnerAt = rest.indexOf('--runner');
const runner = runnerAt >= 0 ? rest.slice(runnerAt + 1) : [];
const command = runner.length ? runner[0] : exe;
const prefix = runner.length ? [...runner.slice(1), exe] : [];

const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const {port} = s.address(); s.close(() => r(port)); }); });
const get = (port, path, headers = {}) => new Promise((resolve, reject) => {
  const req = http.get({host: '127.0.0.1', port, path, timeout: 10000, headers: {Host: `127.0.0.1:${port}`, ...headers}}, res => {
    let body = ''; res.setEncoding('utf8'); res.on('data', c => body += c); res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body}));
  });
  req.on('timeout', () => req.destroy(new Error(`GET ${path} timeout`)));
  req.on('error', reject);
});

const data = await mkdtemp(join(tmpdir(), 'helper-smoke-'));
const port = await freePort();
const env = {...process.env, CAPTAINS_HELPER_DATA: data, HELPER_PORT: String(port), HELPER_NO_BROWSER: '1', HELPER_NO_UPDATE_CHECK: '1', HELPER_AUTOSTART: ''};
await writeFile(join(data, 'bot-login-token.txt'), `x.${Buffer.from(JSON.stringify({exp: 1900000000})).toString('base64url')}.y`);
let child = null;
let childErr = () => '';
try {
  const version = spawnSync(command, [...prefix, '--version'], {env, encoding: 'utf8'});
  if (version.status !== 0 || version.stdout.trim() !== VERSION) throw new Error(`--version printed "${String(version.stdout).trim()}" (exit ${version.status})`);
  child = spawn(command, prefix, {env});
  let out = '';
  let err = '';
  child.stdout.on('data', c => out += c);
  child.stderr.on('data', c => err += c);
  childErr = () => err;
  for (let i = 0; i < 100 && !out.includes('running at'); i++) await new Promise(r => setTimeout(r, 100));
  if (!out.includes('running at')) throw new Error(`helper did not start:\n${out}${err}`);
  const page = await get(port, '/');
  if (page.status !== 200) throw new Error(`/ answered ${page.status}`);
  if (!String(page.headers['content-security-policy'] || '').includes("frame-ancestors 'none'")) throw new Error('/ has no strict CSP');
  if (!/name="captains-setup-token" content="[0-9a-f]{64}"/.test(page.body)) throw new Error('/ has no setup token');
  if (!/<script type="module"[^>]*src="\.\/assets\//.test(page.body)) throw new Error('/ is not the built setup page (help page served?)');
  const status = JSON.parse((await get(port, '/status', {Origin: 'https://captains-board.vercel.app'})).body);
  if (status.version !== VERSION) throw new Error(`/status version ${status.version}`);
  if (status.bot === 'missing-dependency' || status.bot === 'not-set-up') throw new Error(`bot state ${status.bot}: steam-user did not load`);
  const asset = /src="\.\/assets\/([^"]+\.js)"/.exec(page.body);
  if (!asset) throw new Error('/ names no page script');
  const script = await get(port, `/assets/${asset[1]}`);
  if (script.status !== 200 || !String(script.headers['content-type'] || '').includes('javascript')) throw new Error(`/assets/${asset[1]} answered ${script.status} ${script.headers['content-type']}`);
  spawnSync(command, [...prefix, '--stop'], {env});
  let timer;
  const code = await new Promise(r => { child.on('exit', r); timer = setTimeout(() => r('timeout'), 10000); });
  clearTimeout(timer);
  if (code !== 0) throw new Error(`--stop did not end the helper (exit ${code})`);
  child = null;
  console.log(`SMOKE OK ${exe} ${VERSION}`);
} catch (error) {
  console.error(`SMOKE FAIL: ${error.message}${childErr() ? `\nhelper stderr:\n${childErr()}` : ''}`);
  process.exitCode = 1;
} finally {
  child?.kill();
  await rm(data, {recursive: true, force: true});
}
