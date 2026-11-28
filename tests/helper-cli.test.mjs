// tests/helper-cli.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, stat, access, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import {parseCommand, stopRunning, uninstall, writeSetupToken, installKind, openBrowser, spawnDetached} from '../helper/cli.mjs';
import {FILES} from '../helper/paths.mjs';
import {VERSION} from '../helper/version.mjs';

const REPO = new URL('..', import.meta.url);
const refused = async () => { throw Object.assign(new Error('refused'), {code: 'ECONNREFUSED'}); };
const made = [];
const tempDir = async () => { const dir = await mkdtemp(join(tmpdir(), 'helper-cli-')); made.push(dir); return dir; };
test.after(async () => { for (const dir of made) await rm(dir, {recursive: true, force: true}); });

// A helper run by a test sees only what the test gives it: no real Steam key, no legacy files, no browser.
const helperEnv = (dir, extra = {}) => {
  const env = {...process.env};
  for (const key of Object.keys(env)) if (/^(STEAM_|DOTA_)/.test(key) || key === 'HELPER_ALLOWED_ORIGINS') delete env[key];
  return {...env, CAPTAINS_HELPER_DATA: dir, HELPER_NO_LEGACY_MIGRATION: '1', HELPER_NO_BROWSER: '1', HELPER_NO_UPDATE_CHECK: '1', HELPER_AUTOSTART: '', ...extra};
};

test('cli: commands', () => {
  assert.equal(parseCommand([]), 'run');
  assert.equal(parseCommand(['--setup']), 'setup');
  assert.equal(parseCommand(['--version']), 'version');
  assert.equal(parseCommand(['--stop']), 'stop');
  assert.equal(parseCommand(['--uninstall']), 'uninstall');
  assert.equal(parseCommand(['--nope']), 'help');
});

test('cli: setup token is random, 64 hex, private, and replaced each start', async () => {
  const dir = await tempDir();
  const a = await writeSetupToken(dir), b = await writeSetupToken(dir);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);
  assert.equal(await readFile(join(dir, FILES.setupToken), 'utf8'), b);
  if (process.platform !== 'win32') assert.equal((await stat(join(dir, FILES.setupToken))).mode & 0o777, 0o600);
});

test('cli: --stop sends the saved token from the local origin', async () => {
  const dir = await tempDir();
  await writeFile(join(dir, FILES.setupToken), 'f'.repeat(64));
  const sent = [];
  const request = async (options, body) => { sent.push({options, body}); return {status: 200}; };
  assert.deepEqual(await stopRunning({dir, port: 8765, request}), {stopped: true, message: 'The helper was stopped.'});
  assert.equal(sent[0].options.path, '/setup/stop');
  assert.equal(sent[0].options.method, 'POST');
  assert.equal(sent[0].options.headers.Origin, 'http://127.0.0.1:8765');
  assert.equal(sent[0].options.headers['X-Setup-Token'], 'f'.repeat(64));
  assert.equal(sent[0].options.headers['Content-Type'], 'application/json');
  assert.equal(sent[0].body, '{}');
});

test('cli: --stop when nothing runs', async () => {
  assert.deepEqual(await stopRunning({dir: await tempDir(), port: 8765, request: refused}), {stopped: false, message: 'The helper is not running.'});
});

test('cli: --uninstall turns off autostart, removes sign-in data and the single file', async () => {
  const dir = await tempDir();
  for (const name of [FILES.token, FILES.account, FILES.setupToken]) await writeFile(join(dir, name), 'x');
  const calls = [];
  const lines = await uninstall({
    dir, port: 8765, sea: true, execPath: '/Users/a/.captains-helper/captains-helper', platform: 'darwin',
    setAutostart: async on => { calls.push(['autostart', on]); return {ok: true, message: 'off'}; },
    request: refused,
    unlink: async path => calls.push(['unlink', path]),
    spawnDetached: () => calls.push(['spawn']),
  });
  assert.deepEqual(calls, [['autostart', false], ['unlink', '/Users/a/.captains-helper/captains-helper']]);
  for (const name of [FILES.token, FILES.account, FILES.setupToken]) await assert.rejects(access(join(dir, name)));
  assert.ok(lines.some(line => /Deauthorize all other devices/.test(line)));
});

test('cli: --uninstall on Windows deletes the running .exe after it exits', async () => {
  const calls = [];
  await uninstall({dir: await tempDir(), port: 8765, sea: true, execPath: 'C:\\L\\CaptainsHelper\\captains-helper.exe', platform: 'win32',
    setAutostart: async () => ({ok: true, message: ''}), request: async () => ({status: 200}),
    unlink: async () => calls.push(['unlink']), spawnDetached: (cmd, args) => calls.push([cmd, ...args])});
  assert.deepEqual(calls, [['cmd.exe', '/d', '/c', 'ping -n 3 127.0.0.1 >nul & del /f /q "C:\\L\\CaptainsHelper\\captains-helper.exe"']]);
});

test('cli: --uninstall on Windows does not run del for a path cmd would expand', async () => {
  const calls = [];
  const lines = await uninstall({dir: await tempDir(), port: 8765, sea: true, execPath: 'C:\\100%\\PATH%\\captains-helper.exe', platform: 'win32',
    setAutostart: async () => ({ok: true, message: ''}), request: refused, unlink: async () => calls.push('unlink'), spawnDetached: () => calls.push('spawn')});
  assert.deepEqual(calls, []);
  assert.ok(lines.includes('Delete C:\\100%\\PATH%\\captains-helper.exe yourself.'));
});

test('cli: --uninstall says what stays in the data folder', async () => {
  const dir = await tempDir();
  const lines = await uninstall({dir, port: 8765, sea: false, execPath: '/usr/bin/node', platform: 'linux', setAutostart: async () => ({ok: true, message: ''}), request: refused});
  assert.ok(lines.includes(`steam-key.txt (if any) and helper.log are still in ${dir}; delete that folder to remove everything.`));
});

test('cli: --uninstall from the repo keeps the scripts', async () => {
  const calls = [];
  await uninstall({dir: await tempDir(), port: 8765, sea: false, execPath: '/usr/bin/node', platform: 'linux', setAutostart: async () => ({ok: true, message: ''}),
    request: async () => ({status: 200}), unlink: async path => calls.push(path), spawnDetached: () => calls.push('spawn')});
  assert.deepEqual(calls, []);
});

test('cli: install kind', () => {
  assert.equal(installKind({sea: true, execPath: '/Users/a/.captains-helper/captains-helper', installDir: '/Users/a/.captains-helper'}), 'script');
  assert.equal(installKind({sea: true, execPath: 'C:\\L\\CaptainsHelper\\captains-helper.exe', installDir: 'C:\\L\\CaptainsHelper'}), 'script');
  assert.equal(installKind({sea: true, execPath: '/Users/a/Downloads/captains-helper-macos-arm64', installDir: '/Users/a/.captains-helper'}), 'download');
  assert.equal(installKind({sea: false, execPath: '/usr/bin/node', installDir: '/x'}), 'repo');
});

test('cli: opens the page with the system browser', () => {
  const calls = [];
  const spawnDetached = (cmd, args) => calls.push([cmd, ...args]);
  for (const platform of ['darwin', 'win32', 'linux']) openBrowser('http://127.0.0.1:8765/', {platform, spawnDetached});
  assert.deepEqual(calls, [['open', 'http://127.0.0.1:8765/'], ['explorer.exe', 'http://127.0.0.1:8765/'], ['xdg-open', 'http://127.0.0.1:8765/']]);
});

test('server: --version prints the version and exits', async () => {
  const child = spawn(process.execPath, ['helper/server.mjs', '--version'], {cwd: REPO, env: helperEnv(await tempDir())});
  let out = '';
  child.stdout.on('data', c => out += c);
  assert.equal(await new Promise(r => child.on('exit', r)), 0);
  assert.equal(out.trim(), VERSION);
});

test('server (review focus 1): a second helper exits and keeps the first one\'s setup token', async () => {
  const dir = await tempDir();
  const blocker = net.createServer();
  await new Promise(r => blocker.listen(0, '127.0.0.1', r));
  await writeFile(join(dir, FILES.setupToken), 'e'.repeat(64));
  const child = spawn(process.execPath, ['helper/server.mjs'], {cwd: REPO, env: helperEnv(dir, {HELPER_PORT: String(blocker.address().port)})});
  let err = '';
  child.stderr.on('data', c => err += c);
  const code = await new Promise(r => child.on('exit', r));
  blocker.close();
  assert.equal(code, 1);
  assert.match(err, /already running/);
  assert.equal(await readFile(join(dir, FILES.setupToken), 'utf8'), 'e'.repeat(64));
});

test('server: runs without a bot, serves /status, and --stop ends it', async () => {
  const dir = await tempDir();
  const probe = net.createServer();
  await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  const env = helperEnv(dir, {HELPER_PORT: String(port)});
  const child = spawn(process.execPath, ['helper/server.mjs'], {cwd: REPO, env});
  let out = '';
  child.stdout.on('data', c => out += c);
  for (let i = 0; i < 50 && !out.includes('running at'); i++) await new Promise(r => setTimeout(r, 100));
  const status = await new Promise((resolve, reject) => {
    http.get({host: '127.0.0.1', port, path: '/status', headers: {Host: `127.0.0.1:${port}`, Origin: 'https://captains-board.vercel.app'}}, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', c => text += c);
      res.on('end', () => resolve(JSON.parse(text)));
    }).on('error', reject);
  });
  assert.equal(status.version, VERSION);
  assert.equal(status.bot, 'not-set-up');
  const stop = spawn(process.execPath, ['helper/server.mjs', '--stop'], {cwd: REPO, env});
  let stopOut = '';
  stop.stdout.on('data', c => stopOut += c);
  await new Promise(r => stop.on('exit', r));
  assert.match(stopOut, /The helper was stopped/);
  assert.equal(await new Promise(r => child.on('exit', r)), 0);
  // Repo mode must not have pulled the checkout's own secrets into the test's data folder.
  await assert.rejects(access(join(dir, FILES.token)));
  await assert.rejects(access(join(dir, FILES.steamKey)));
});

test('cli: a missing opener command does not crash the process', async () => {
  spawnDetached('captains-no-such-command-xyz', []);
  await new Promise(r => setTimeout(r, 300));
});

test('cli: --uninstall keeps the program while a helper still runs', async () => {
  const dir = await tempDir();
  await writeFile(join(dir, FILES.token), 'x');
  for (const platform of ['darwin', 'win32']) {
    const calls = [];
    const lines = await uninstall({dir, port: 8765, sea: true, execPath: '/Users/a/.captains-helper/captains-helper', platform,
      setAutostart: async on => { calls.push(['autostart', on]); return {ok: true, message: 'off'}; },
      request: async () => ({status: 403}), unlink: async () => calls.push(['unlink']), spawnDetached: () => calls.push(['spawn'])});
    assert.deepEqual(calls, [['autostart', false]]);
    assert.ok(lines.includes('The helper is still running, so its program was not removed. Close it, then run --uninstall again.'));
  }
  await assert.rejects(access(join(dir, FILES.token)));
});

test('server: a bad HELPER_PORT is refused before listening', async () => {
  const dir = await tempDir();
  const child = spawn(process.execPath, ['helper/server.mjs'], {cwd: REPO, env: helperEnv(dir, {HELPER_PORT: 'abc'})});
  let err = '';
  child.stderr.on('data', c => err += c);
  assert.equal(await new Promise(r => child.on('exit', r)), 1);
  assert.match(err, /HELPER_PORT must be a number from 1 to 65535\./);
});
