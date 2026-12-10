import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import net from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, accessSync, constants, chmodSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { setInstallerKey } from '../helper/build/set-installer-key.mjs';

const skip = platform() === 'win32' ? 'install.sh is for macOS and Linux' : false;
const temps = [];
const servers = [];
const listeners = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); temps.push(d); return d; };
// Tests run a copy of install.sh that trusts a throwaway release key, and sign what they serve with it.
const RELEASE_KEY = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
const OTHER_KEY = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
const SCRIPT = (() => {
  const dir = tmp('ch-installer-');
  for (const name of ['install.sh', 'install.ps1']) writeFileSync(join(dir, name), readFileSync(resolve('web/public', name)));
  setInstallerKey(RELEASE_KEY.publicKey.export({ type: 'spki', format: 'pem' }), dir);
  return join(dir, 'install.sh');
})();
const signSums = (root, sig) => {
  const sums = join(root, 'SHA256SUMS');
  if (sig === 'missing') return;
  const key = sig === 'other-key' ? OTHER_KEY.privateKey : RELEASE_KEY.privateKey;
  writeFileSync(join(root, 'SHA256SUMS.sig'), crypto.sign('sha256', readFileSync(sums), key));
  if (sig === 'tampered') writeFileSync(sums, readFileSync(sums, 'utf8') + `${'1'.repeat(64)}  extra-file\n`);
};
test.after(() => {
  for (const d of temps) for (const l of ['old', 'new']) {
    try { process.kill(Number(readFileSync(join(d, `${l}.pid`), 'utf8')), 'SIGKILL'); } catch {}
  }
  for (const c of listeners) try { c.kill('SIGKILL'); } catch {}
  for (const s of servers) s.close(); for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function hostTarget() {
  if (platform() === 'darwin') {
    const arm = spawnSync('sysctl', ['-n', 'hw.optional.arm64'], { encoding: 'utf8' }).stdout.trim() === '1';
    const target = arm ? 'macos-arm64' : 'macos-x64';
    return { target, asset: `captains-helper-${target}.zip` };
  }
  return { target: 'linux-x64', asset: 'captains-helper-linux-x64.tar.gz' };
}

const sha = (file) => crypto.createHash('sha256').update(readFileSync(file)).digest('hex');

async function setup({ sums = 'good', serveAsset = true, sig = 'good' } = {}) {
  const { target, asset } = hostTarget();
  const root = tmp('ch-srv-');
  if (serveAsset) {
    const build = tmp('ch-build-');
    const exe = join(build, `captains-helper-${target}`);
    writeFileSync(exe, fakeScript('new'));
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
  signSums(root, sig);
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
function run(home, base, extra = {}) {
  return new Promise((done) => {
    const p = spawn('sh', [SCRIPT], { env: { PATH: process.env.PATH, HOME: home, CAPTAINS_HELPER_BASE_URL: base, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => done({ status, stdout, stderr }));
  });
}

async function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

// Tiny /status listener standing in for a helper; logs "<label> listening" once bound, exits after 8 s.
const SERVER_JS = tmp('ch-fake-') + '/server.mjs';
writeFileSync(SERVER_JS, `import http from 'node:http'; import fs from 'node:fs';
const [port, label] = process.argv.slice(2);
const s = http.createServer((q, r) => r.end('{}'));
s.on('error', () => process.exit(1));
s.listen(Number(port), '127.0.0.1', () => { fs.appendFileSync(process.env.HOME + '/calls.log', label + ' listening\\n'); });
setTimeout(() => process.exit(0), 8000);
`);

// Fake helper script. --setup starts a listener (unless FAKE_NO_LISTEN); --stop ends it ~0.4 s later, like the real one.
function fakeScript(label) {
  return `#!/bin/sh
echo "${label} $*" >> "$HOME/calls.log"
case "$1" in
  --setup) if [ -z "\${FAKE_NO_LISTEN:-}" ]; then "${process.execPath}" "${SERVER_JS}" "\$HELPER_PORT" ${label} </dev/null >/dev/null 2>&1 & echo $! > "$HOME/${label}.pid"; fi ;;
  --stop) if [ -f "$HOME/${label}.pid" ]; then ( sleep 0.4; kill "$(cat "$HOME/${label}.pid")" 2>/dev/null ) </dev/null >/dev/null 2>&1 & fi ;;
esac
exit 0
`;
}

function installOld(home, port) {
  if (port) {
    const c = spawn(process.execPath, [SERVER_JS, String(port), 'old'], { env: { ...process.env, HOME: home }, stdio: 'ignore' });
    listeners.push(c);
    writeFileSync(join(home, 'old.pid'), String(c.pid));
  }
  const dir = join(home, '.captains-helper');
  mkdirSync(dir, { recursive: true });
  const exe = join(dir, 'captains-helper');
  writeFileSync(exe, fakeScript('old'));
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
  const port = await freePort();
  const r = await run(home, url, { HELPER_PORT: String(port) });
  assert.equal(r.status, 0, r.stderr);
  accessSync(join(home, '.captains-helper', 'captains-helper'), constants.X_OK);
  const log = await waitForLog(home, /new listening/);
  assert.match(log, /^new --setup/m);
  assert.match(log, /new listening/);
  assert.match(r.stdout, /Installed to/);
});

test('an update waits for the old helper to let go, then starts the new one', { skip }, async () => {
  const { url } = await setup();
  const home = tmp('ch-home-');
  const port = await freePort();
  installOld(home, port);
  await waitForLog(home, /old listening/);
  const r = await run(home, url, { HELPER_PORT: String(port) });
  assert.equal(r.status, 0, r.stderr);
  const log = await waitForLog(home, /new listening/);
  const stop = log.indexOf('old --stop');
  assert.ok(stop >= 0, log);
  assert.ok(log.indexOf('new --setup') > stop, log);
  assert.ok(!/^old --setup/m.test(log), log);
  assert.match(log, /new listening/);
});

test('a helper that does not start is reported', { skip }, async () => {
  const { url } = await setup();
  const home = tmp('ch-home-');
  const port = await freePort();
  const r = await run(home, url, { HELPER_PORT: String(port), FAKE_NO_LISTEN: '1' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /did not start/);
});

test('a bad HELPER_PORT is refused', { skip }, async () => {
  const { url } = await setup();
  const home = tmp('ch-home-');
  const r = await run(home, url, { HELPER_PORT: '80;x' });
  assert.notEqual(r.status, 0);
  assert.equal(existsSync(join(home, '.captains-helper', 'captains-helper')), false);
});

for (const [sig, reason] of [['missing', /SHA256SUMS\.sig/], ['other-key', /not signed with the Captain's Draft Board release key/], ['tampered', /not signed with the Captain's Draft Board release key/]]) {
  test(`a ${sig} release signature installs nothing and keeps the old helper`, { skip }, async () => {
    const { url } = await setup({ sig });
    const home = tmp('ch-home-');
    const exe = installOld(home);
    const before = readFileSync(exe);
    const r = await run(home, url);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, reason);
    assert.deepEqual(readFileSync(exe), before);
    assert.equal(existsSync(join(home, 'calls.log')), false);
  });
}

test('the shipped installers carry a real RSA-3072+ release key (set with set-installer-key.mjs)', () => {
  const sh = readFileSync(resolve('web/public/install.sh'), 'utf8');
  const pem = sh.match(/-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/)?.[0];
  assert.ok(pem, 'install.sh has no release public key yet: run node helper/build/set-installer-key.mjs <public.pem>');
  const key = crypto.createPublicKey(pem);
  assert.equal(key.asymmetricKeyType, 'rsa');
  assert.ok(key.asymmetricKeyDetails.modulusLength >= 3072);
  const ps1 = readFileSync(resolve('web/public/install.ps1'), 'utf8');
  const { n, e } = key.export({ format: 'jwk' });
  assert.ok(ps1.includes(`$keyModulus = '${Buffer.from(n, 'base64url').toString('base64')}'`), 'install.ps1 holds the same key');
  assert.ok(ps1.includes(`$keyExponent = '${Buffer.from(e, 'base64url').toString('base64')}'`));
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
