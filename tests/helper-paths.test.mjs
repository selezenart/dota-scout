import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, stat, chmod, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {FILES, dataDir, installDir, dataFile, prepareDataDir} from '../helper/paths.mjs';

test('paths: data folder per system, env override wins', () => {
  assert.equal(dataDir({platform: 'win32', env: {APPDATA: 'C:\\Users\\a\\AppData\\Roaming'}, home: 'C:\\Users\\a'}), 'C:\\Users\\a\\AppData\\Roaming\\CaptainsHelper');
  assert.equal(dataDir({platform: 'darwin', env: {}, home: '/Users/a'}), '/Users/a/Library/Application Support/CaptainsHelper');
  assert.equal(dataDir({platform: 'linux', env: {}, home: '/home/a'}), '/home/a/.config/captains-helper');
  assert.equal(dataDir({platform: 'linux', env: {XDG_CONFIG_HOME: '/cfg'}, home: '/home/a'}), '/cfg/captains-helper');
  assert.equal(dataDir({platform: 'darwin', env: {CAPTAINS_HELPER_DATA: '/tmp/x'}, home: '/Users/a'}), '/tmp/x');
});

test('paths: install folder per system', () => {
  assert.equal(installDir({platform: 'win32', env: {LOCALAPPDATA: 'C:\\L'}, home: 'C:\\Users\\a'}), 'C:\\L\\CaptainsHelper');
  assert.equal(installDir({platform: 'darwin', env: {}, home: '/Users/a'}), '/Users/a/.captains-helper');
  assert.equal(installDir({platform: 'linux', env: {}, home: '/home/a'}), '/home/a/.captains-helper');
});

test('paths: dataFile names', () => {
  assert.equal(dataFile('/d', 'token'), join('/d', FILES.token));
  assert.throws(() => dataFile('/d', 'nope'), /Unknown helper file/);
});

test('paths: copies the legacy token and key once, private, and keeps newer data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'helper-paths-'));
  const legacy = join(root, 'legacy'), dir = join(root, 'data');
  await mkdir(legacy);
  await writeFile(join(legacy, FILES.token), 'old-token');
  await writeFile(join(legacy, FILES.steamKey), 'KEY');
  assert.deepEqual(await prepareDataDir({dir, legacyDir: legacy, log: () => {}}), {ok: true, migrated: [FILES.token, FILES.steamKey]});
  assert.equal(await readFile(join(dir, FILES.token), 'utf8'), 'old-token');
  if (process.platform !== 'win32') assert.equal((await stat(join(dir, FILES.token))).mode & 0o777, 0o600);
  await writeFile(join(dir, FILES.token), 'new-token');
  assert.deepEqual((await prepareDataDir({dir, legacyDir: legacy, log: () => {}})).migrated, []);
  assert.equal(await readFile(join(dir, FILES.token), 'utf8'), 'new-token');
});

test('paths (review focus 4): a data folder that cannot be created is reported, not thrown', async t => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('needs POSIX permissions as a normal user');
  const root = await mkdtemp(join(tmpdir(), 'helper-paths-'));
  await chmod(root, 0o500);
  t.after(() => chmod(root, 0o700));
  const logs = [];
  assert.deepEqual(await prepareDataDir({dir: join(root, 'data'), legacyDir: null, log: m => logs.push(m)}), {ok: false, migrated: []});
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Could not create the helper data folder/);
});
