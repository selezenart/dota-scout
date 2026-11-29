// Bundles the real helper and runs it from an empty folder (no node_modules). Needs helper/node_modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import {access, mkdtemp, mkdir, writeFile, copyFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn, spawnSync} from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import {bundleHelper} from '../helper/build/sea-build.mjs';
import {VERSION} from '../helper/version.mjs';

const helperDir = fileURLToPath(new URL('../helper/', import.meta.url));
const hasSteamUser = await access(join(helperDir, 'node_modules', 'steam-user')).then(() => true, () => false);
const temps = [];
test.after(() => Promise.all(temps.map(d => rm(d, {recursive: true, force: true}))));

const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const {port} = s.address(); s.close(() => r(port)); }); });
const get = (port, path, headers = {}) => new Promise((resolve, reject) => {
  http.get({host: '127.0.0.1', port, path, headers: {Host: `127.0.0.1:${port}`, ...headers}}, res => {
    let body = ''; res.setEncoding('utf8'); res.on('data', c => body += c); res.on('end', () => resolve({status: res.statusCode, body}));
  }).on('error', reject);
});

test('bundle (review focus 1): one file runs without node_modules, loads steam-user, starts once', {skip: !hasSteamUser && 'helper/node_modules missing'}, async () => {
  const work = await mkdtemp(join(tmpdir(), 'helper-bundle-'));
  temps.push(work);
  const outfile = join(work, 'build', 'helper.cjs');
  await bundleHelper({helperDir, outfile});
  const run = join(work, 'run');
  const data = join(work, 'data');
  await mkdir(run); await mkdir(data);
  await copyFile(outfile, join(run, 'helper.cjs'));
  const version = spawnSync(process.execPath, ['helper.cjs', '--version'], {cwd: run, encoding: 'utf8'});
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), VERSION);
  // A dummy token makes the helper load steam-user; it must not report a missing dependency.
  const payload = Buffer.from(JSON.stringify({exp: 1900000000})).toString('base64url');
  await writeFile(join(data, 'bot-login-token.txt'), `x.${payload}.y`);
  const port = await freePort();
  const env = {...process.env, CAPTAINS_HELPER_DATA: data, HELPER_PORT: String(port), HELPER_NO_BROWSER: '1', HELPER_NO_UPDATE_CHECK: '1', HELPER_NO_LEGACY_MIGRATION: '1', HELPER_SETUP_PAGE_DIR: join(work, 'none'), HELPER_AUTOSTART: ''};
  for (const key of Object.keys(env)) if (/^(STEAM_|DOTA_)/.test(key)) delete env[key];
  const child = spawn(process.execPath, ['helper.cjs'], {cwd: run, env});
  let out = '';
  child.stdout.on('data', c => out += c);
  for (let i = 0; i < 50 && !out.includes('running at'); i++) await new Promise(r => setTimeout(r, 100));
  const status = JSON.parse((await get(port, '/status', {Origin: 'https://captains-board.vercel.app'})).body);
  assert.equal(status.version, VERSION);
  assert.notEqual(status.bot, 'missing-dependency');
  assert.equal((out.match(/running at/g) || []).length, 1, 'main ran exactly once');
  spawnSync(process.execPath, ['helper.cjs', '--stop'], {cwd: run, env});
  assert.equal(await new Promise(r => child.on('exit', r)), 0);
});
