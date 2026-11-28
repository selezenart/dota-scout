import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {VERSION} from '../helper/version.mjs';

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
