import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {VERSION} from '../helper/version.mjs';
import {RELEASES_API, parseVersion, isNewer, createUpdateCheck} from '../helper/update-check.mjs';

const reply = body => async () => ({ok: true, json: async () => body});
const page = tag => `https://github.com/selezenart/dota-scout/releases/tag/${tag}`;

test('version: matches helper/package.json', async () => {
  const pkg = JSON.parse(await readFile(new URL('../helper/package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, pkg.version);
});

test('update: parses helper tags and compares numerically', () => {
  assert.deepEqual(parseVersion('helper-v1.10.0'), [1, 10, 0]);
  assert.deepEqual(parseVersion('0.2.0'), [0, 2, 0]);
  assert.equal(parseVersion('v1.0.0'), null);
  assert.equal(parseVersion('helper-v1.0.0-beta.1'), null);
  assert.equal(isNewer('helper-v1.10.0', '1.9.9'), true);
  assert.equal(isNewer('helper-v0.2.0', '0.2.0'), false);
  assert.equal(isNewer('garbage', '0.2.0'), false);
});

test('update: reports a newer release with its GitHub page, with a User-Agent', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({url, init}); return reply({tag_name: 'helper-v0.3.0', html_url: page('helper-v0.3.0')})(); };
  const updates = createUpdateCheck({currentVersion: '0.2.0', fetchImpl});
  await updates.check();
  assert.deepEqual(updates.available(), {version: '0.3.0', url: page('helper-v0.3.0')});
  assert.equal(seen[0].url, RELEASES_API);
  assert.equal(seen[0].init.headers['User-Agent'], 'captains-draft-helper');
});

test('update: asks at most once a day, and again an hour after a failure', async () => {
  let clock = 0, calls = 0, fail = true;
  const fetchImpl = async () => { calls++; if (fail) throw new Error('offline'); return reply({tag_name: 'helper-v0.2.0', html_url: page('helper-v0.2.0')})(); };
  const updates = createUpdateCheck({currentVersion: '0.2.0', fetchImpl, now: () => clock});
  await updates.check();
  assert.equal(updates.available(), null);
  clock = 30 * 60e3; await updates.check(); assert.equal(calls, 1);
  clock = 61 * 60e3; fail = false; await updates.check(); assert.equal(calls, 2);
  clock += 23 * 3600e3; await updates.check(); assert.equal(calls, 2);
  clock += 2 * 3600e3; await updates.check(); assert.equal(calls, 3);
});

test('update (review focus 5): other tags and foreign links never show an update', async () => {
  for (const body of [
    {tag_name: 'v9.9.9', html_url: page('v9.9.9')},
    {tag_name: '9.9.9', html_url: page('9.9.9')},
    {tag_name: 'helper-v9.9.9-rc.1', html_url: page('helper-v9.9.9-rc.1')},
    {tag_name: 'helper-v9.9.9', html_url: 'https://evil.example/releases/'},
    {tag_name: 'helper-v9.9.9', html_url: 'https://github.com/someone-else/dota-scout/releases/tag/helper-v9.9.9'},
    null,
  ]) {
    const updates = createUpdateCheck({currentVersion: '0.2.0', fetchImpl: reply(body)});
    await updates.check();
    assert.equal(updates.available(), null, JSON.stringify(body));
  }
});
