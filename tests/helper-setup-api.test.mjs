// tests/helper-setup-api.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {Readable} from 'node:stream';
import {createHelperServer} from '../helper/server.mjs';
import {createSetupApi, setupRequestAllowed} from '../helper/setup-api.mjs';
import {PAGE_CSP} from '../helper/setup-assets.mjs';

const BOARD = 'https://captains-board.vercel.app';
const TOKEN = 'a'.repeat(64);

function fakes() {
  const calls = [];
  return {
    calls,
    signIn: {
      start: async body => { calls.push(['start', body.accountName]); return {step: 'signing-in'}; },
      submitCode: code => { calls.push(['code', code]); return {step: 'signing-in'}; },
      cancel: () => calls.push(['cancel']),
      state: () => ({step: 'idle'}),
    },
    controller: {signOut: async () => calls.push(['signOut']), checkNow: async () => ({ok: true})},
    autostart: {set: async on => { calls.push(['autostart', on]); return {ok: true, message: 'done'}; }, state: async () => ({supported: true, on: false, untested: false})},
  };
}

async function withHelper(run) {
  const f = fakes();
  let stopped = 0, board = 0, port = 0;
  const setupApi = createSetupApi({setupToken: TOKEN, port: () => port, getState: async () => ({bot: {state: 'not-set-up', accountName: 'bot_1'}}), ...f, onStop: () => stopped++});
  const server = createHelperServer({
    readConsoleLog: async () => null, getLocalAccountId: async () => null, allowedOrigins: [BOARD], port: 0,
    setupApi, publicStatus: () => ({version: '0.2.0', update: null, bot: 'not-set-up', consoleLog: false}), onBoardRequest: () => board++,
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  try { await run({port, calls: f.calls, stopped: () => stopped, board: () => board}); } finally { await new Promise(r => server.close(r)); }
}

function call({port, method = 'POST', path, headers = {}, body}) {
  return new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, method, path, headers: {Host: `127.0.0.1:${port}`, ...headers}}, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', c => text += c);
      res.on('end', () => {
        let json = text;
        try { json = JSON.parse(text); } catch { /* plain text */ }
        resolve({status: res.statusCode, headers: res.headers, json});
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

const good = port => ({Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', 'X-Setup-Token': TOKEN});
const without = (headers, ...names) => Object.fromEntries(Object.entries(headers).filter(([k]) => !names.includes(k)));

test('setup api: requests from the setup page itself are accepted, without CORS headers', async () => {
  await withHelper(async ({port, calls}) => {
    const res = await call({port, path: '/setup/sign-in', headers: good(port), body: {accountName: 'bot_1', password: 'pw'}});
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, {signIn: {step: 'signing-in'}});
    assert.equal(res.headers['access-control-allow-origin'], undefined);
    const viaLocalhost = await call({port, path: '/setup/autostart', headers: {...good(port), Origin: `http://localhost:${port}`, Host: `localhost:${port}`}, body: {on: true}});
    assert.deepEqual(viaLocalhost.json, {ok: true, message: 'done'});
    assert.deepEqual(calls, [['start', 'bot_1'], ['autostart', true]]);
  });
});

test('setup api: every guard refuses and nothing runs', async () => {
  await withHelper(async ({port, calls}) => {
    const cases = [
      ['no token', without(good(port), 'X-Setup-Token'), 403],
      ['wrong token', {...good(port), 'X-Setup-Token': 'b'.repeat(64)}, 403],
      ['board origin', {...good(port), Origin: BOARD}, 403],
      ['other site', {...good(port), Origin: 'https://evil.example'}, 403],
      ['no origin', without(good(port), 'Origin'), 403],
      ['form post', {...good(port), 'Content-Type': 'application/x-www-form-urlencoded'}, 415],
      ['text post', {...good(port), 'Content-Type': 'text/plain'}, 415],
      ['rebinding host', {...good(port), Host: `evil.example:${port}`}, 421],
    ];
    for (const [name, headers, status] of cases) {
      const res = await call({port, path: '/setup/sign-out', headers, body: {}});
      assert.equal(res.status, status, name);
      assert.equal(res.headers['access-control-allow-origin'], undefined, name);
    }
    assert.equal((await call({port, method: 'GET', path: '/setup/sign-out', headers: good(port)})).status, 405);
    assert.deepEqual(calls, []);
  });
});

test('setup api: state needs the token and refuses cross-site reads', async () => {
  await withHelper(async ({port}) => {
    const ok = await call({port, method: 'GET', path: '/setup/state', headers: {'X-Setup-Token': TOKEN, 'Sec-Fetch-Site': 'same-origin'}});
    assert.equal(ok.status, 200);
    assert.equal(ok.json.bot.accountName, 'bot_1');
    assert.equal(ok.headers['access-control-allow-origin'], undefined);
    assert.equal((await call({port, method: 'GET', path: '/setup/state'})).status, 403);
    assert.equal((await call({port, method: 'GET', path: '/setup/state', headers: {'X-Setup-Token': TOKEN, 'Sec-Fetch-Site': 'cross-site'}})).status, 403);
    assert.equal((await call({port, method: 'GET', path: '/setup/state', headers: {'X-Setup-Token': TOKEN, Origin: BOARD}})).status, 403);
  });
});

test('setup api: oversized, malformed and unknown requests are refused', async () => {
  await withHelper(async ({port, calls}) => {
    assert.equal((await call({port, path: '/setup/sign-in', headers: good(port), body: 'x'.repeat(5000)})).status, 413);
    assert.equal((await call({port, path: '/setup/sign-in', headers: good(port), body: '{not json'})).status, 400);
    assert.equal((await call({port, path: '/setup/sign-in', headers: good(port), body: '[1]'})).status, 400);
    assert.equal((await call({port, path: '/setup/autostart', headers: good(port), body: {on: 'yes'}})).status, 400);
    assert.equal((await call({port, path: '/setup/unknown', headers: good(port), body: {}})).status, 404);
    assert.deepEqual(calls, []);
  });
});

test('setup api: an error from sign-in comes back as 400 with its message', async () => {
  const f = fakes();
  f.signIn.start = async () => { throw new Error('Enter the bot account password.'); };
  const api = createSetupApi({setupToken: TOKEN, port: 1, getState: async () => ({}), ...f, onStop: () => {}});
  const request = Object.assign(Readable.from([Buffer.from('{"accountName":"bot","password":""}')]), {
    method: 'POST', url: '/setup/sign-in',
    headers: {host: '127.0.0.1:1', origin: 'http://127.0.0.1:1', 'content-type': 'application/json', 'x-setup-token': TOKEN},
  });
  const sent = [];
  await api.handle(request, (status, headers, body) => sent.push({status, body: JSON.parse(body)}));
  assert.deepEqual(sent, [{status: 400, body: {error: 'Enter the bot account password.'}}]);
});

test('setup api: stop answers first, then stops', async () => {
  await withHelper(async ({port, stopped}) => {
    assert.deepEqual((await call({port, path: '/setup/stop', headers: good(port), body: {}})).json, {ok: true});
    await new Promise(r => setImmediate(r));
    assert.equal(stopped(), 1);
  });
});

test('status: the board can read version and readiness only; other sites cannot', async () => {
  await withHelper(async ({port}) => {
    const res = await call({port, method: 'GET', path: '/status', headers: {Origin: BOARD}});
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], BOARD);
    assert.deepEqual(Object.keys(res.json).sort(), ['bot', 'consoleLog', 'update', 'version']);
    assert.equal((await call({port, method: 'GET', path: '/status', headers: {Origin: 'https://evil.example'}})).status, 403);
    assert.equal((await call({port, method: 'GET', path: '/status', headers: {'Sec-Fetch-Site': 'cross-site'}})).status, 403);
  });
});

test('status: a board lineup request counts as "board connected"', async () => {
  await withHelper(async ({port, board}) => {
    await call({port, method: 'GET', path: '/live-roster', headers: {Origin: BOARD}});
    await call({port, method: 'GET', path: '/live-roster'});
    assert.equal(board(), 1);
  });
});

test('setup page: cannot be framed by other sites, before or after setSetup', async () => {
  const server = createHelperServer({readConsoleLog: async () => null, getLocalAccountId: async () => null, allowedOrigins: [BOARD], port: 0});
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const first = await call({port, method: 'GET', path: '/'});
    assert.equal(first.status, 200);
    assert.equal(first.headers['x-frame-options'], 'DENY');
    assert.equal(first.headers['content-security-policy'], PAGE_CSP);
    server.setSetup({setupApi: null, page: '<p>x</p>'});
    const second = await call({port, method: 'GET', path: '/'});
    assert.equal(second.json, '<p>x</p>');
    assert.equal(second.headers['x-frame-options'], 'DENY');
    assert.equal(second.headers['content-security-policy'], PAGE_CSP);
  } finally { await new Promise(r => server.close(r)); }
});

test('setupRequestAllowed: unit checks', () => {
  const base = {method: 'POST', port: 8765, setupToken: TOKEN, headers: {origin: 'http://127.0.0.1:8765', 'content-type': 'application/json; charset=utf-8', 'x-setup-token': TOKEN}};
  assert.equal(setupRequestAllowed(base), true);
  assert.equal(setupRequestAllowed({...base, headers: {...base.headers, 'x-setup-token': TOKEN.slice(1)}}), false);
  assert.equal(setupRequestAllowed({...base, setupToken: ''}), false);
  assert.equal(setupRequestAllowed({...base, method: 'PUT'}), false);
});
