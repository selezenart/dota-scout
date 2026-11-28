import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';

const read = path => readFile(new URL(`../helper/${path}`, import.meta.url), 'utf8');
const repo = new URL('..', import.meta.url);

test('entry: no top-level await, so the helper can be bundled as CommonJS', async () => {
  for (const file of ['server.mjs', 'autostart.mjs', 'sea-entry.mjs']) {
    const offenders = (await read(file)).split('\n').filter(line => /^\S.*\bawait\b/.test(line) && !/^\s*(\/\/|\*)/.test(line) && !/^(export )?(async )?function\b/.test(line));
    assert.deepEqual(offenders, [], file);
  }
});

test('entry: server exports main and both CLIs stand down inside a bundle', async () => {
  assert.match(await read('server.mjs'), /export async function main\(\)/);
  for (const file of ['server.mjs', 'autostart.mjs']) assert.match(await read(file), /globalThis\.__CAPTAINS_HELPER_BUNDLE__/);
  assert.match(await read('sea-entry.mjs'), /import \{main\} from '\.\/server\.mjs'/);
});

test('entry: running server.mjs directly still works (--version)', () => {
  const result = spawnSync(process.execPath, ['helper/server.mjs', '--version'], {cwd: repo, encoding: 'utf8'});
  assert.equal(result.status, 0);
  assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('entry: running autostart.mjs directly still prints usage', () => {
  const result = spawnSync(process.execPath, ['helper/autostart.mjs', 'nope'], {cwd: repo, encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage: node autostart\.mjs on\|off\|status/);
});
