import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, accessSync, constants, chmodSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve('web/public/install.sh');
const skip = platform() === 'win32' ? 'install.sh is for macOS and Linux' : false;
const temps = [];
const servers = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); temps.push(d); return d; };
test.after(() => { for (const s of servers) s.close(); for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function hostTarget() {
  if (platform() === 'darwin') {
    const arm = spawnSync('sysctl', ['-n', 'hw.optional.arm64'], { encoding: 'utf8' }).stdout.trim() === '1';
    const target = arm ? 'macos-arm64' : 'macos-x64';
    return { target, asset: `captains-helper-${target}.zip` };
  }
  return { target: 'linux-x64', asset: 'captains-helper-linux-x64.tar.gz' };
}

const sha = (file) => crypto.createHash('sha256').update(readFileSync(file)).digest('hex');

async function setup({ sums = 'good', serveAsset = true } = {}) {
  const { target, asset } = hostTarget();
  const root = tmp('ch-srv-');
  if (serveAsset) {
    const build = tmp('ch-build-');
    const exe = join(build, `captains-helper-${target}`);
    writeFileSync(exe, '#!/bin/sh\necho "$0 $*" >> "$HOME/calls.log"\nexit 0\n');
    chmodSync(exe, 0o755);
    const out = join(root, asset);
    if (asset.endsWith('.zip')) execFileSync('zip', ['-q', out, `captains-helper-${target}`], { cwd: build });
    else execFileSync('tar', ['-czf', out, `captains-helper-${target}`], { cwd: build });
    const hash = sums === 'bad' ? '0'.repeat(64) : sha(out);
    const name = sums === 'missing' ? 'some-other-file' : asset;
    writeFileSync(join(root, 'SHA256SUMS'), `${hash}  ${name}\n`);
  } else {
    writeFileSync(join(root, 'SHA256SUMS'), `${'0'.repeat(64)}  ${asset}\n`);
  }
  const server = http.createServer((req, res) => {
    const f = join(root, req.url.split('?')[0].replace(/^\/+/, ''));
    if (!req.url.includes('..') && existsSync(f)) { res.writeHead(200); res.end(readFileSync(f)); }
    else { res.writeHead(404); res.end('no'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}` };
}

// spawnSync would block this process's event loop and starve the test HTTP server.
function run(home, base) {
  return new Promise((done) => {
    import('node:child_process').then(({ spawn }) => {
      const p = spawn('sh', [SCRIPT], { env: { PATH: process.env.PATH, HOME: home, CAPTAINS_HELPER_BASE_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = ''; let stderr = '';
      p.stdout.on('data', (d) => { stdout += d; });
      p.stderr.on('data', (d) => { stderr += d; });
      p.on('close', (status) => done({ status, stdout, stderr }));
    });
  });
}

function installOld(home) {
  const dir = join(home, '.captains-helper');
  mkdirSync(dir, { recursive: true });
  const exe = join(dir, 'captains-helper');
  writeFileSync(exe, '#!/bin/sh\necho "old $*" >> "$HOME/calls.log"\nexit 0\n');
  chmodSync(exe, 0o755);
  return exe;
}

async function waitForLog(home, re, ms = 3000) {
  const f = join(home, 'calls.log');
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (existsSync(f) && re.test(readFileSync(f, 'utf8'))) return readFileSync(f, 'utf8');
    await new Promise((r) => setTimeout(r, 50));
  }
  return existsSync(f) ? readFileSync(f, 'utf8') : '';
}

test('installs the helper and starts setup', { skip }, async () => {
  const { url } = await setup();
  const home = tmp('ch-home-');
  const r = await run(home, url);
  assert.equal(r.status, 0, r.stderr);
  accessSync(join(home, '.captains-helper', 'captains-helper'), constants.X_OK);
  assert.match(await waitForLog(home, /--setup/), /--setup/);
});

test('an update stops the old helper before the new one starts', { skip }, async () => {
  const { url } = await setup();
  const home = tmp('ch-home-');
  installOld(home);
  const r = await run(home, url);
  assert.equal(r.status, 0, r.stderr);
  const log = await waitForLog(home, /--setup/);
  const stop = log.indexOf('old --stop');
  assert.ok(stop >= 0, log);
  assert.ok(log.indexOf('--setup') > stop, log);
});

test('a wrong checksum installs nothing and keeps the old helper', { skip }, async () => {
  const { url } = await setup({ sums: 'bad' });
  const home = tmp('ch-home-');
  const exe = installOld(home);
  const before = readFileSync(exe);
  const r = await run(home, url);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Checksum/);
  assert.deepEqual(readFileSync(exe), before);
  assert.equal(existsSync(join(home, 'calls.log')), false);
});

test('a wrong checksum on a fresh machine leaves no file', { skip }, async () => {
  const { url } = await setup({ sums: 'bad' });
  const home = tmp('ch-home-');
  const r = await run(home, url);
  assert.notEqual(r.status, 0);
  assert.equal(existsSync(join(home, '.captains-helper', 'captains-helper')), false);
});

test('SHA256SUMS without the asset line installs nothing', { skip }, async () => {
  const { url } = await setup({ sums: 'missing' });
  const home = tmp('ch-home-');
  const r = await run(home, url);
  assert.notEqual(r.status, 0);
  assert.equal(existsSync(join(home, '.captains-helper', 'captains-helper')), false);
});

test('a missing asset (404) keeps the old helper', { skip }, async () => {
  const { url } = await setup({ serveAsset: false });
  const home = tmp('ch-home-');
  const exe = installOld(home);
  const before = readFileSync(exe);
  const r = await run(home, url);
  assert.notEqual(r.status, 0);
  assert.deepEqual(readFileSync(exe), before);
});

test('a non-http base URL is refused', { skip }, async () => {
  const home = tmp('ch-home-');
  const r = await run(home, 'file:///tmp');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /must start with http/);
});

test('shellcheck passes when installed', { skip: skip || (spawnSync('shellcheck', ['--version']).error ? 'shellcheck not installed' : false) }, () => {
  const r = spawnSync('shellcheck', [SCRIPT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
});
