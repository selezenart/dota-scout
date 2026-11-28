import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {launchTarget, launchAgentPlist, windowsStartupScript, linuxDesktopEntry, unsafeForLinux, autostartPaths, setAutostart, autostartState} from '../helper/autostart.mjs';

test('autostart: a single-file build runs itself; a repo run runs node server.mjs', () => {
  assert.deepEqual(launchTarget({sea: true, execPath: '/Users/a/.captains-helper/captains-helper', helperDir: '/x'}),
    {program: '/Users/a/.captains-helper/captains-helper', args: [], workDir: '/Users/a/.captains-helper'});
  assert.deepEqual(launchTarget({sea: false, execPath: '/usr/local/bin/node', helperDir: '/repo/helper'}),
    {program: '/usr/local/bin/node', args: ['/repo/helper/server.mjs'], workDir: '/repo/helper'});
  assert.deepEqual(launchTarget({sea: true, execPath: 'C:\\L\\CaptainsHelper\\captains-helper.exe', helperDir: 'C:\\x'}).workDir, 'C:\\L\\CaptainsHelper');
});

test('autostart: macOS and Windows entries use program and args', () => {
  const plist = launchAgentPlist({program: '/a/captains-helper', args: [], workDir: '/a', logPath: '/d/helper.log', env: {}});
  assert.match(plist, /<string>\/a\/captains-helper<\/string>\s*<\/array>/);
  const vbs = windowsStartupScript({program: 'C:\\L\\CaptainsHelper\\captains-helper.exe', args: [], workDir: 'C:\\L\\CaptainsHelper', logPath: 'C:\\D\\helper.log', env: {}});
  assert.ok(vbs.includes('shell.Run "cmd /c """"C:\\L\\CaptainsHelper\\captains-helper.exe"" >> ""C:\\D\\helper.log"" 2>&1""", 0, False'), vbs);
});

test('autostart: Linux desktop entry runs hidden with the log; unsafe paths are refused', () => {
  const entry = linuxDesktopEntry({program: '/home/a/.captains-helper/captains-helper', args: [], logPath: '/home/a/.config/captains-helper/helper.log'});
  assert.match(entry, /^\[Desktop Entry\]$/m);
  assert.ok(entry.includes(`Exec=env HELPER_AUTOSTART=1 sh -c '"/home/a/.captains-helper/captains-helper" >> "/home/a/.config/captains-helper/helper.log" 2>&1'`), entry);
  assert.match(entry, /^NoDisplay=true$/m);
  for (const bad of ["/a'b", '/a"b', '/a$b', '/a`b', '/a%b', '/a\\b', '/a\nb']) assert.equal(unsafeForLinux(bad), true, bad);
  assert.equal(unsafeForLinux('/home/a/.captains-helper/captains-helper'), false);
});

test('autostart: entry and log per system; the log lives in the data folder', () => {
  assert.deepEqual(autostartPaths({platform: 'darwin', env: {}, home: '/Users/a', dir: '/D'}), {entry: '/Users/a/Library/LaunchAgents/com.captainsdraft.helper.plist', log: '/D/helper.log'});
  assert.equal(autostartPaths({platform: 'linux', env: {}, home: '/home/a', dir: '/D'}).entry, '/home/a/.config/autostart/captains-helper.desktop');
  assert.equal(autostartPaths({platform: 'win32', env: {APPDATA: 'C:\\R'}, home: 'C:\\U', dir: 'C:\\D'}).entry, 'C:\\R\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\CaptainsDraftHelper.vbs');
});

test('autostart: Linux on/off writes and removes the entry, starts the helper, says untested', async () => {
  const home = await mkdtemp(join(tmpdir(), 'helper-auto-'));
  const dir = join(home, 'data');
  await mkdir(dir);
  const ran = [];
  const execPath = join(home, '.captains-helper', 'captains-helper');
  const deps = {platform: 'linux', env: {}, home, dir, sea: true, execPath, helperDir: '/x',
    run: async (cmd, args) => { ran.push([cmd, ...args]); return {ok: true, stdout: '', stderr: ''}; },
    hasToken: async () => true, hasSteamUser: async () => true};
  const on = await setAutostart(true, deps);
  assert.equal(on.ok, true);
  assert.match(on.message, /untested/i);
  assert.match(await readFile(join(home, '.config', 'autostart', 'captains-helper.desktop'), 'utf8'), /captains-helper/);
  assert.deepEqual(ran, [['sh', '-c', `HELPER_AUTOSTART=1 nohup "${execPath}" >> "${join(dir, 'helper.log')}" 2>&1 &`]]);
  assert.deepEqual(await autostartState(deps), {supported: true, on: true, untested: true});
  assert.equal((await setAutostart(true, {...deps, startNow: false})).ok, true);
  assert.equal(ran.length, 1);
  assert.equal((await setAutostart(false, deps)).ok, true);
  assert.deepEqual(await autostartState(deps), {supported: true, on: false, untested: true});
});

test('autostart: needs a signed-in bot; a repo run also needs steam-user', async () => {
  const base = {platform: 'linux', env: {}, home: '/h', dir: '/d', execPath: '/n', helperDir: '/r', run: async () => ({ok: true, stdout: '', stderr: ''})};
  assert.deepEqual(await setAutostart(true, {...base, sea: true, hasToken: async () => false, hasSteamUser: async () => true}),
    {ok: false, message: 'Sign the bot in first.'});
  assert.deepEqual(await setAutostart(true, {...base, sea: false, hasToken: async () => true, hasSteamUser: async () => false}),
    {ok: false, message: 'Install the helper dependency first: npm ci --ignore-scripts in the helper folder.'});
});

const mac = {skip: process.platform === 'win32'};
async function macDeps(inLaunchdJob, extra = {}) {
  const home = await mkdtemp(join(tmpdir(), 'helper-mac-'));
  const dir = join(home, 'data');
  await mkdir(dir);
  const calls = [];
  const entry = join(home, 'Library', 'LaunchAgents', 'com.captainsdraft.helper.plist');
  const deps = {platform: 'darwin', env: {}, home, dir, sea: true, execPath: join(home, '.captains-helper', 'captains-helper'), helperDir: '/x', inLaunchdJob,
    run: async (cmd, args) => { calls.push({cmd, args, entryExists: await readFile(entry).then(() => true, () => false)}); return {ok: true, stdout: '', stderr: ''}; },
    hasToken: async () => true, hasSteamUser: async () => true, ...extra};
  return {deps, calls, entry};
}

test('autostart macOS: turning off from inside the launchd job removes the entry and does not boot itself out', mac, async () => {
  const {deps, calls, entry} = await macDeps(true);
  await setAutostart(true, deps);
  calls.length = 0;
  const off = await setAutostart(false, deps);
  assert.equal(off.ok, true);
  assert.match(off.message, /next log-out/);
  assert.equal((await autostartState(deps)).on, false);
  assert.equal(await readFile(entry).then(() => true, () => false), false);
  assert.deepEqual(calls, []);
});

test('autostart macOS: turning off from the command line removes the entry before bootout', mac, async () => {
  const {deps, calls} = await macDeps(false);
  await setAutostart(true, deps);
  calls.length = 0;
  assert.equal((await setAutostart(false, deps)).ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[0], 'bootout');
  assert.equal(calls[0].entryExists, false);
});

test('autostart macOS: turning on from inside the launchd job writes the entry and runs no launchctl', mac, async () => {
  const {deps, calls, entry} = await macDeps(true);
  const on = await setAutostart(true, deps);
  assert.equal(on.ok, true);
  assert.match(await readFile(entry, 'utf8'), /com\.captainsdraft\.helper/);
  assert.deepEqual(calls, []);
});

test('autostart macOS: turning on from the command line boots out, then bootstraps', mac, async () => {
  const {deps, calls} = await macDeps(false);
  assert.equal((await setAutostart(true, deps)).ok, true);
  assert.deepEqual(calls.map(c => c.args[0]), ['bootout', 'bootstrap']);
});
