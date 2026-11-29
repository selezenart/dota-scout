// tests/helper-bot-controller.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createBotController} from '../helper/bot-controller.mjs';
import {jwt} from './helper-fakes.js';

function controller({token = jwt({exp: 1800000000}), dota = false, ...rest} = {}) {
  const store = {token, deleted: 0};
  const started = [];
  const c = createBotController({
    loadSteamUser: async () => function SteamUser() {},
    readToken: async () => store.token,
    deleteToken: async () => { store.token = ''; store.deleted++; },
    isDotaRunning: async () => dota,
    tokenFile: '/tmp/none',
    log: () => {},
    onSecret: () => {},
    startBotImpl: options => {
      const bot = {options, stopped: false, stop() { this.stopped = true; }, lookupLobby: async id => ({lobby: id})};
      started.push(bot);
      return bot;
    },
    checkTimeoutMs: 50,
    ...rest,
  });
  return {c, store, started};
}

test('controller (review focus 3): no, empty or garbage token means not set up', async () => {
  for (const token of ['', '   \n', null]) {
    const {c} = controller({token});
    await c.init();
    assert.deepEqual(c.status(), {state: 'not-set-up', reason: null, tokenExpiresAt: null});
  }
  const {c} = controller({token: 'not-a-jwt'});
  await c.init();
  assert.deepEqual(c.status(), {state: 'waiting-for-dota', reason: null, tokenExpiresAt: null});
});

test('controller: signing out while a token is still being read does not bring it back', async () => {
  let release;
  const pending = new Promise(r => { release = r; });
  const {c, started} = controller({readToken: () => pending, dota: true});
  const using = c.useToken('fresh');
  await c.signOut();
  release(jwt({exp: 1800000000}));
  await using;
  assert.equal(c.status().state, 'not-set-up');
  await c.check();
  assert.equal(started.length, 0);
});

test('controller: a missing steam-user is reported', async () => {
  const {c} = controller({loadSteamUser: async () => { throw new Error('no module'); }});
  await c.init();
  assert.equal(c.status().state, 'missing-dependency');
});

test('controller: waits for Dota, then follows the bot, and shows the expiry date', async () => {
  const {c, started} = controller({dota: true});
  await c.init();
  assert.equal(c.status().state, 'waiting-for-dota');
  assert.equal(c.status().tokenExpiresAt, new Date(1800000000 * 1000).toISOString());
  await c.check();
  started[0].options.onStatus('ready');
  assert.equal(c.status().state, 'ready');
  assert.deepEqual(await c.lookupLobby('5'), {lobby: '5'});
});

test('controller: a rejected token stays visible after Dota closes', async () => {
  let dota = true, clock = 0;
  const {c, started} = controller({isDotaRunning: async () => dota, now: () => clock});
  await c.init();
  await c.check();
  started[0].options.onStatus('rejected', 'AccessDenied');
  dota = false; clock = 200000;
  await c.check();
  assert.deepEqual([c.status().state, c.status().reason], ['rejected', 'AccessDenied']);
});

test('controller: a new token replaces the old bot and clears the rejection', async () => {
  const {c, store, started} = controller({dota: true});
  await c.init();
  await c.check();
  started[0].options.onStatus('rejected', 'AccessDenied');
  store.token = jwt({exp: 1900000000}); // sign-in saves the file before calling useToken
  await c.useToken(store.token);
  assert.equal(started[0].stopped, true);
  assert.equal(c.status().state, 'waiting-for-dota');
  assert.equal(c.status().tokenExpiresAt, new Date(1900000000 * 1000).toISOString());
});

test('controller: sign out stops the bot and deletes the token', async () => {
  const {c, store, started} = controller({dota: true});
  await c.init();
  await c.check();
  await c.signOut();
  assert.equal(started[0].stopped, true);
  assert.equal(store.deleted, 1);
  assert.equal(c.status().state, 'not-set-up');
});

test('controller: check now signs in briefly and reports valid, rejected or no answer', async () => {
  const ok = controller();
  await ok.c.init();
  const pending = ok.c.checkNow();
  ok.started[0].options.onStatus('connecting');
  assert.deepEqual(await pending, {ok: true});
  assert.equal(ok.started[0].stopped, true);
  assert.equal(ok.c.status().state, 'waiting-for-dota');

  const bad = controller();
  await bad.c.init();
  const failing = bad.c.checkNow();
  bad.started[0].options.onStatus('rejected', 'AccessDenied');
  assert.deepEqual(await failing, {ok: false, reason: 'AccessDenied'});
  assert.equal(bad.c.status().state, 'rejected');

  const slow = controller();
  await slow.c.init();
  assert.deepEqual(await slow.c.checkNow(), {ok: false, reason: 'Steam did not answer. Try again.'});
  assert.equal(slow.started[0].stopped, true);
  assert.equal(slow.c.status().state, 'waiting-for-dota');
});

test('controller: check now while the bot is already signed in just reports it', async () => {
  const {c, started} = controller({dota: true});
  await c.init();
  await c.check();
  started[0].options.onStatus('ready');
  assert.deepEqual(await c.checkNow(), {ok: true});
  assert.equal(started.length, 1);
});

test('controller: check now without a token', async () => {
  const {c} = controller({token: ''});
  await c.init();
  assert.deepEqual(await c.checkNow(), {ok: false, reason: 'The bot is not set up.'});
});

test('controller: sign out during check now cancels it and the old bot cannot change anything', async () => {
  const {c, started} = controller();
  await c.init();
  const pending = c.checkNow();
  await new Promise(r => setImmediate(r));
  await c.signOut();
  assert.deepEqual(await pending, {ok: false, reason: 'Cancelled.'});
  assert.equal(started[0].stopped, true);
  started[0].options.onStatus('rejected', 'AccessDenied');
  started[0].options.onStatus('connecting');
  assert.deepEqual(c.status(), {state: 'not-set-up', reason: null, tokenExpiresAt: null});
});

test('controller: a new token during check now cancels it and a late rejection is ignored', async () => {
  const {c, store, started} = controller();
  await c.init();
  const pending = c.checkNow();
  await new Promise(r => setImmediate(r));
  store.token = jwt({exp: 1900000000});
  await c.useToken(store.token);
  assert.deepEqual(await pending, {ok: false, reason: 'Cancelled.'});
  assert.equal(started[0].stopped, true);
  started[0].options.onStatus('rejected', 'AccessDenied');
  assert.equal(c.status().state, 'waiting-for-dota');
  assert.equal(c.status().tokenExpiresAt, new Date(1900000000 * 1000).toISOString());
});

test('controller: check now during a watch tick starts only one bot', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const {c, started} = controller({isDotaRunning: () => gate.then(() => true)});
  await c.init();
  const tick = c.check();
  const pending = c.checkNow();
  release();
  await tick;
  assert.deepEqual(await pending, {ok: true});
  assert.equal(started.length, 1);
});

test('controller: check now reports a bot that cannot start', async () => {
  const {c} = controller({startBotImpl: () => { throw new Error('boom'); }});
  await c.init();
  assert.deepEqual(await c.checkNow(), {ok: false, reason: 'Could not start the bot.'});
});

test('controller: check now names a missing steam-user', async () => {
  const {c} = controller({loadSteamUser: async () => { throw new Error('no module'); }});
  await c.init();
  assert.deepEqual(await c.checkNow(), {ok: false, reason: 'The helper is missing its steam-user dependency.'});
});
