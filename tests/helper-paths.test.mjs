import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, stat, chmod, mkdir, rm, access} from 'node:fs/promises';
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

const tempRoot = async t => {
  const root = await mkdtemp(join(tmpdir(), 'helper-paths-'));
  t.after(async () => { await chmod(root, 0o700).catch(() => {}); await chmod(join(root, 'legacy'), 0o700).catch(() => {}); await rm(root, {recursive: true, force: true}); });
  return root;
};
const gone = path => access(path).then(() => false, () => true);

test('paths: moves the legacy token and key once, private, and keeps newer data', async t => {
  const root = await tempRoot(t);
  const legacy = join(root, 'legacy'), dir = join(root, 'data');
  await mkdir(legacy);
  await writeFile(join(legacy, FILES.token), 'old-token');
  await writeFile(join(legacy, FILES.steamKey), 'KEY');
  assert.deepEqual(await prepareDataDir({dir, legacyDir: legacy, log: () => {}}), {ok: true, migrated: [FILES.token, FILES.steamKey]});
  assert.equal(await readFile(join(dir, FILES.token), 'utf8'), 'old-token');
  if (process.platform !== 'win32') {
    assert.equal((await stat(join(dir, FILES.token))).mode & 0o777, 0o600);
    assert.equal((await stat(join(dir, FILES.steamKey))).mode & 0o777, 0o600);
  }
  assert.ok(await gone(join(legacy, FILES.token)));
  assert.ok(await gone(join(legacy, FILES.steamKey)));
  await writeFile(join(dir, FILES.token), 'new-token');
  assert.deepEqual((await prepareDataDir({dir, legacyDir: legacy, log: () => {}})).migrated, []);
  assert.equal(await readFile(join(dir, FILES.token), 'utf8'), 'new-token');
});

test('paths: signing out (deleting the data copy) is not undone by the next start', async t => {
  const root = await tempRoot(t);
  const legacy = join(root, 'legacy'), dir = join(root, 'data');
  await mkdir(legacy);
  await writeFile(join(legacy, FILES.token), 'old-token');
  await prepareDataDir({dir, legacyDir: legacy, log: () => {}});
  await rm(join(dir, FILES.token));
  assert.deepEqual((await prepareDataDir({dir, legacyDir: legacy, log: () => {}})).migrated, []);
  assert.ok(await gone(join(dir, FILES.token)));
});

test('paths: an existing data copy leaves the legacy file alone', async t => {
  const root = await tempRoot(t);
  const legacy = join(root, 'legacy'), dir = join(root, 'data');
  await mkdir(legacy); await mkdir(dir);
  await writeFile(join(legacy, FILES.steamKey), 'OLD');
  await writeFile(join(dir, FILES.steamKey), 'NEW');
  assert.deepEqual((await prepareDataDir({dir, legacyDir: legacy, log: () => {}})).migrated, []);
  assert.equal(await readFile(join(dir, FILES.steamKey), 'utf8'), 'NEW');
  assert.equal(await readFile(join(legacy, FILES.steamKey), 'utf8'), 'OLD');
});

test('paths: if the old file cannot be deleted, one line says to delete it yourself', async t => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('needs POSIX permissions as a normal user');
  const root = await tempRoot(t);
  const legacy = join(root, 'legacy'), dir = join(root, 'data');
  await mkdir(legacy);
  await writeFile(join(legacy, FILES.token), 'SECRET-TOKEN');
  await chmod(legacy, 0o500);
  const logs = [];
  assert.deepEqual((await prepareDataDir({dir, legacyDir: legacy, log: m => logs.push(m)})).migrated, [FILES.token]);
  assert.deepEqual(logs, [`Delete ${join(legacy, FILES.token)} yourself; it is now kept in ${dir}.`]);
  assert.ok(!logs.join('').includes('SECRET-TOKEN'));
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
