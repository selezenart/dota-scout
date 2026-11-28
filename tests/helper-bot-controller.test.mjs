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
