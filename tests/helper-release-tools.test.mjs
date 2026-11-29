import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {VERSION} from '../helper/version.mjs';
import {checkNodeMatches} from '../helper/build/sea-build.mjs';

const run = (script, args) => spawnSync(process.execPath, [`helper/build/${script}`, ...args], {cwd: new URL('..', import.meta.url), encoding: 'utf8'});

test('version check (review focus 4): tag must match the helper version', () => {
  const ok = run('check-version.mjs', [`helper-v${VERSION}`]);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /^prerelease=false$/m);
  assert.ok(ok.stdout.split('\n').includes(`version=${VERSION}`));
  const rc = run('check-version.mjs', [`helper-v${VERSION}-rc.2`]);
  assert.equal(rc.status, 0);
  assert.match(rc.stdout, /^prerelease=true$/m);
  for (const bad of ['helper-v9.9.9', `v${VERSION}`, `helper-v${VERSION}-beta`, '']) {
    const res = run('check-version.mjs', [bad]);
    assert.equal(res.status, 1, bad);
    assert.match(res.stderr, /does not match/);
  }
});

test('build: refuses a non-official Node binary before doing anything else', {skip: process.platform === 'win32'}, () => {
  const res = run('build.mjs', ['--node', '/bin/sh']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /official Node\.js binary/);
});

test('smoke: usage error without an executable', () => {
  const res = run('smoke.mjs', []);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Usage: node helper\/build\/smoke\.mjs <executable>/);
});

test('build: an unsupported --target is reported before the Node size check', {skip: process.platform === 'win32'}, () => {
  const res = run('build.mjs', ['--target', 'freebsd-x64', '--node', '/bin/sh']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Unsupported target: freebsd-x64/);
});

test('checkNodeMatches: version and platform must match the build', () => {
  const ok = {nodeVersion: 'v24.1.0', hostVersion: 'v24.1.0', nodePlatformArch: 'linux/x64', target: 'linux-x64'};
  assert.equal(checkNodeMatches(ok), null);
  assert.match(checkNodeMatches({...ok, nodeVersion: 'v22.0.0\n'}), /must match the Node running the build \(v24\.1\.0\)/);
  assert.equal(checkNodeMatches({...ok, nodeVersion: 'v24.1.0\n', nodePlatformArch: 'linux/x64\n'}), null);
  assert.match(checkNodeMatches({...ok, target: 'macos-arm64'}), /--target macos-arm64 does not match the Node binary \(linux\/x64\)/);
  assert.match(checkNodeMatches({...ok, nodePlatformArch: 'freebsd/x64'}), /does not match the Node binary \(freebsd\/x64\)/);
});

test('smoke: a helper that never answers fails with a timeout instead of hanging', {timeout: 40000}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-helper-'));
  try {
    const fake = join(dir, 'fake.mjs');
    writeFileSync(fake, `import net from 'node:net';
if (process.argv.includes('--version')) { console.log(${JSON.stringify(VERSION)}); process.exit(0); }
net.createServer(() => {}).listen(Number(process.env.HELPER_PORT), '127.0.0.1', () => console.log('running at x'));
`);
    const start = Date.now();
    const res = run('smoke.mjs', [fake, '--runner', process.execPath]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /SMOKE FAIL: .*timeout/);
    assert.ok(Date.now() - start < 20000);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
