import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TARGETS, targetFor, executableName, inlineSteamPem, stubLzma, pageAssets, seaConfig} from '../helper/build/sea-build.mjs';

const temps = [];
test.after(() => Promise.all(temps.map(d => rm(d, {recursive: true, force: true}))));

test('sea build: targets and file names', () => {
  assert.deepEqual(TARGETS, ['windows-x64', 'macos-arm64', 'macos-x64', 'linux-x64']);
  assert.equal(targetFor('win32', 'x64'), 'windows-x64');
  assert.equal(targetFor('darwin', 'arm64'), 'macos-arm64');
  assert.equal(targetFor('darwin', 'x64'), 'macos-x64');
  assert.equal(targetFor('linux', 'x64'), 'linux-x64');
  assert.throws(() => targetFor('linux', 'arm64'), /Unsupported system/);
  assert.equal(executableName('windows-x64'), 'captains-helper-windows-x64.exe');
  assert.equal(executableName('macos-arm64'), 'captains-helper-macos-arm64');
  assert.throws(() => executableName('freebsd-x64'), /Unsupported target/);
});

test('sea build (review focus 2): dependency patches apply exactly once or fail loudly', () => {
  const crypto = "var x = 1;\nvar g_PubkeySystem = require('fs').readFileSync(__dirname + '/system.pem');\n";
  assert.equal(inlineSteamPem(crypto, '-----BEGIN-----\nAB\n'), 'var x = 1;\nvar g_PubkeySystem = Buffer.from("-----BEGIN-----\\nAB\\n");\n');
  assert.throws(() => inlineSteamPem('var g = 1;', 'pem'), /steam-crypto pattern changed/);
  assert.equal(stubLzma("const LZMA = requireWithFallback('lzma-native', 'lzma');"), 'const LZMA = null;');
  assert.throws(() => stubLzma('const LZMA = require("lzma");'), /cdn_compression pattern changed/);
});

test('sea build (review focus 3): page assets need a built page with the token marker', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sea-page-'));
  temps.push(dir);
  await assert.rejects(pageAssets(dir), /Setup page not built/);
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<meta content="nope">');
  await assert.rejects(pageAssets(dir), /Setup page not built/);
  await writeFile(join(dir, 'index.html'), '<meta name="captains-setup-token" content="%%CAPTAINS_SETUP_TOKEN%%">');
  await writeFile(join(dir, 'assets', 'app-1.js'), 'x');
  await writeFile(join(dir, 'assets', 'inter-1.woff2'), 'x');
  await mkdir(join(dir, 'assets', 'weird.js'));
  const entries = await pageAssets(dir);
  assert.deepEqual(entries.map(e => e.key).sort(), ['setup-page/assets/app-1.js', 'setup-page/assets/inter-1.woff2', 'setup-page/index.html']);
});

test('sea build: SEA config is portable and lists the page', () => {
  const config = seaConfig({main: '/o/helper.cjs', output: '/o/sea-prep.blob', assets: [{key: 'setup-page/index.html', path: '/d/index.html'}], manifestPath: '/o/manifest.json'});
  assert.deepEqual(config, {
    main: '/o/helper.cjs',
    output: '/o/sea-prep.blob',
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    useSnapshot: false,
    assets: {'setup-page/index.html': '/d/index.html', 'setup-page/manifest.json': '/o/manifest.json'},
  });
});
