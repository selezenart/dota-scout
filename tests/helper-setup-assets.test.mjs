// tests/helper-setup-assets.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp, mkdir, writeFile, rm, chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PAGE_MARK, PAGE_CSP, loadSetupAssets, loadSeaSetupAssets, pageWithToken, fallbackPage} from '../helper/setup-assets.mjs';
import {createHelperServer} from '../helper/server.mjs';

const HEX = 'c'.repeat(64);
const temps = [];
test.after(() => Promise.all(temps.map(dir => rm(dir, {recursive: true, force: true}))));

async function fakeDist({withMark = true} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'setup-page-'));
  temps.push(dir);
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), `<!doctype html><meta name="captains-setup-token" content="${withMark ? PAGE_MARK : 'x'}"><script type="module" crossorigin src="./assets/app-1.js"></script>`);
  await writeFile(join(dir, 'assets', 'app-1.js'), 'console.log(1)');
  await writeFile(join(dir, 'assets', 'app-1.css'), 'body{}');
  await writeFile(join(dir, 'assets', 'inter-1.woff2'), Buffer.from([0, 1, 2]));
  await writeFile(join(dir, 'assets', 'notes.txt'), 'not served');
  return dir;
}

function call({port, method = 'GET', path, headers = {}}) {
  return new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, method, path, headers: {Host: `127.0.0.1:${port}`, ...headers}}, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error', reject);
    req.end();
  });
}

async function withServer(options, run) {
  const server = createHelperServer({readConsoleLog: async () => null, getLocalAccountId: async () => null, allowedOrigins: ['https://captains-board.vercel.app'], port: 0, ...options});
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try { await run({server, port: server.address().port}); } finally { await new Promise(r => server.close(r)); }
}

test('setup assets: loads index.html and only known asset types', async () => {
  const loaded = await loadSetupAssets(await fakeDist());
  assert.match(loaded.html, /%%CAPTAINS_SETUP_TOKEN%%/);
  assert.deepEqual([...loaded.assets.keys()].sort(), ['/assets/app-1.css', '/assets/app-1.js', '/assets/inter-1.woff2']);
  assert.equal(loaded.assets.get('/assets/app-1.js').type, 'text/javascript; charset=utf-8');
  assert.equal(loaded.assets.get('/assets/inter-1.woff2').type, 'font/woff2');
});

test('setup assets (review focus 4): missing build or missing marker gives null', async () => {
  assert.equal(await loadSetupAssets(join(tmpdir(), 'no-such-setup-page-dir')), null);
  assert.equal(await loadSetupAssets(await fakeDist({withMark: false})), null);
});

test('setup assets: the token goes into the page only if it is 64 hex', () => {
  assert.equal(pageWithToken(`a ${PAGE_MARK} b ${PAGE_MARK}`, HEX), `a ${HEX} b ${HEX}`);
  for (const bad of ['', 'C'.repeat(64), `${'c'.repeat(63)}"`, 'c'.repeat(63)]) assert.throws(() => pageWithToken(PAGE_MARK, bad));
  assert.throws(() => fallbackPage('nope'));
});

test('setup assets: fallback page explains how to build, has the token, no inline script or style', () => {
  const html = fallbackPage(HEX);
  assert.match(html, /npm run build:helper-page/);
  assert.match(html, /npm run bot-login/);
  assert.ok(html.includes(`content="${HEX}"`));
  assert.ok(!/<script/i.test(html) && !/style=/i.test(html));
});

test('server: page and assets are served with CSP, nosniff and no CORS', async () => {
  const loaded = await loadSetupAssets(await fakeDist());
  await withServer({page: pageWithToken(loaded.html, HEX), assets: loaded.assets}, async ({port}) => {
    const page = await call({port, path: '/'});
    assert.equal(page.status, 200);
    assert.equal(page.headers['content-security-policy'], PAGE_CSP);
    assert.equal(page.headers['x-frame-options'], 'DENY');
    assert.ok(page.body.includes(HEX));
    const js = await call({port, path: '/assets/app-1.js', headers: {Origin: `http://127.0.0.1:${port}`}});
    assert.equal(js.status, 200);
    assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal(js.headers['x-content-type-options'], 'nosniff');
    assert.equal(js.headers['access-control-allow-origin'], undefined);
    assert.equal((await call({port, path: '/assets/app-1.css'})).status, 200);
  });
});

test('server: assets refuse other sites, other methods, unknown and traversal paths', async () => {
  const loaded = await loadSetupAssets(await fakeDist());
  await withServer({assets: loaded.assets}, async ({port}) => {
    assert.equal((await call({port, path: '/assets/app-1.js', headers: {Origin: 'https://captains-board.vercel.app'}})).status, 403);
    assert.equal((await call({port, path: '/assets/app-1.js', headers: {Origin: 'https://evil.example'}})).status, 403);
    assert.equal((await call({port, method: 'POST', path: '/assets/app-1.js'})).status, 405);
    assert.equal((await call({port, path: '/assets/notes.txt'})).status, 404);
    assert.equal((await call({port, path: '/assets/%2e%2e/index.html'})).status, 404);
    assert.equal((await call({port, path: '/assets/app-1.js', headers: {Host: `evil.example:${port}`}})).status, 421);
  });
});

test('setup assets: a directory named like a script is skipped, loading never throws', async () => {
  const dir = await fakeDist();
  await mkdir(join(dir, 'assets', 'bad.js'));
  const loaded = await loadSetupAssets(dir);
  assert.deepEqual([...loaded.assets.keys()].sort(), ['/assets/app-1.css', '/assets/app-1.js', '/assets/inter-1.woff2']);
});

test('setup assets: an unreadable asset never makes loading throw', {skip: process.platform === 'win32' || process.getuid?.() === 0}, async () => {
  const dir = await fakeDist();
  await chmod(join(dir, 'assets', 'app-1.js'), 0o000);
  const loaded = await loadSetupAssets(dir);
  assert.ok(loaded === null || !loaded.assets.has('/assets/app-1.js'));
});

test('sea assets: the page is read from the executable by manifest', () => {
  const files = {
    'setup-page/manifest.json': JSON.stringify(['setup-page/index.html', 'setup-page/assets/app-1.js', 'setup-page/assets/inter-1.woff2', 'setup-page/assets/notes.txt']),
    'setup-page/index.html': `<meta name="captains-setup-token" content="${PAGE_MARK}">`,
    'setup-page/assets/app-1.js': 'console.log(1)',
    'setup-page/assets/inter-1.woff2': 'woff',
    'setup-page/assets/notes.txt': 'skip',
  };
  const getAsset = (key, encoding) => {
    if (!(key in files)) throw new Error('No such asset');
    return encoding ? files[key] : new TextEncoder().encode(files[key]).buffer;
  };
  const loaded = loadSeaSetupAssets(getAsset);
  assert.match(loaded.html, /%%CAPTAINS_SETUP_TOKEN%%/);
  assert.deepEqual([...loaded.assets.keys()].sort(), ['/assets/app-1.js', '/assets/inter-1.woff2']);
  assert.equal(loaded.assets.get('/assets/app-1.js').type, 'text/javascript; charset=utf-8');
  assert.equal(loaded.assets.get('/assets/app-1.js').body.toString('utf8'), 'console.log(1)');
});

test('sea assets (review focus 3): missing manifest, page or marker gives null, never a throw', () => {
  assert.equal(loadSeaSetupAssets(() => { throw new Error('none'); }), null);
  assert.equal(loadSeaSetupAssets(key => (key === 'setup-page/manifest.json' ? '["setup-page/index.html"]' : '<p>no marker</p>')), null);
  assert.equal(loadSeaSetupAssets(key => (key === 'setup-page/manifest.json' ? 'not json' : '')), null);
});

test('server: assets without Origin refuse cross-site and same-site fetches', async () => {
  const loaded = await loadSetupAssets(await fakeDist());
  await withServer({assets: loaded.assets}, async ({port}) => {
    const get = headers => call({port, path: '/assets/app-1.js', headers}).then(r => r.status);
    assert.equal(await get({'Sec-Fetch-Site': 'cross-site'}), 403);
    assert.equal(await get({'Sec-Fetch-Site': 'same-site'}), 403);
    assert.equal(await get({'Sec-Fetch-Site': 'same-origin'}), 200);
    assert.equal(await get({'Sec-Fetch-Site': 'none'}), 200);
    assert.equal(await get({}), 200);
  });
});

test('server: the default status page has no inline style', async () => {
  await withServer({}, async ({port}) => {
    const page = await call({port, path: '/'});
    assert.equal(page.status, 200);
    assert.ok(!/style=/i.test(page.body));
  });
});

test('server: setSetup can hand over assets after start', async () => {
  const loaded = await loadSetupAssets(await fakeDist());
  await withServer({}, async ({server, port}) => {
    assert.equal((await call({port, path: '/assets/app-1.js'})).status, 404);
    server.setSetup({setupApi: null, page: fallbackPage(HEX), assets: loaded.assets});
    assert.equal((await call({port, path: '/assets/app-1.js'})).status, 200);
  });
});
