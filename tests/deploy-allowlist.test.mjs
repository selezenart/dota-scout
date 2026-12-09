import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';

test('the helper install scripts are re-included in the Vercel upload allowlist', async () => {
  const allowed = new Set((await readFile('.vercelignore', 'utf8')).split('\n').map(line => line.trim()));
  for (const rule of ['!web/public', '!web/public/install.sh', '!web/public/install.ps1']) assert(allowed.has(rule), rule);
});

test('the build safety check accepts exactly the two install scripts at the site root', async () => {
  const source = await readFile('scripts/safety.mjs', 'utf8');
  const dist = new RegExp(source.match(/assert\(\/(\^dist[^\n]*?)\/\.test\(path\)/)[1]);
  assert(dist.test('dist/install.sh'));
  assert(dist.test('dist/install.ps1'));
  assert(!dist.test('dist/other.sh'));
  assert(!dist.test('dist/sub/install.sh'));
  assert(dist.test('dist/index.html'));
});

test('vite serves web/public from the site root', async () => {
  assert.match(await readFile('vite.config.js', 'utf8'), /publicDir:'public'/);
});

test('vercel.json serves the install scripts as UTF-8 text', async () => {
  const {headers} = JSON.parse(await readFile('vercel.json', 'utf8'));
  const rule = source => ({source, headers: [{key: 'Content-Type', value: 'text/plain; charset=utf-8'}]});
  // Other rules (security headers for every path) may sit alongside these two.
  for (const script of ['/install.sh', '/install.ps1']) {
    assert.deepEqual(headers.find(h => h.source === script), rule(script));
  }
});

test('every web runtime file is included in the Vercel upload allowlist', async () => {
  const allowed = new Set((await readFile('.vercelignore', 'utf8')).split('\n').map(line => line.trim()));
  const files = (await readdir('web', {withFileTypes: true}))
    .filter(entry => entry.isFile() && /\.(html|js|css|json)$/.test(entry.name))
    .map(entry => `web/${entry.name}`);
  assert.deepEqual(files.filter(file => !allowed.has(`!${file}`)), []);
});
