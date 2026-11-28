import test from 'node:test';
import assert from 'node:assert/strict';
import {BOT_STATES, tokenExpiry} from '../helper/bot-status.mjs';
import {startBot} from '../helper/gc/bot.mjs';
import {createDotaWatch} from '../helper/gc/dota-watch.mjs';
import {MSG} from '../helper/gc/protobuf.mjs';
import {FakeSteamUser, jwt} from './helper-fakes.js';

test('bot status: the states the page can show', () => {
  for (const state of ['not-set-up', 'waiting-for-dota', 'ready', 'rejected']) assert.ok(BOT_STATES.includes(state));
});

test('bot status (review focus 3): token expiry from the JWT, null for garbage', () => {
  assert.equal(tokenExpiry(jwt({exp: 1800000000})).toISOString(), new Date(1800000000 * 1000).toISOString());
  for (const bad of ['', '   ', 'abc', 'a.b.c', jwt({sub: '1'}), null, undefined]) assert.equal(tokenExpiry(bad), null);
});

test('bot: reports signing in, connecting, ready, elsewhere, reconnecting and rejected', () => {
  const states = [];
  const bot = startBot({SteamUser: FakeSteamUser, refreshToken: 't', tokenFile: '/dev/null', log: () => {}, onStatus: (s, d) => states.push(d ? `${s}:${d}` : s)});
  const user = FakeSteamUser.last;
  user.emit('loggedOn');
  user.emit('receivedFromGC', 570, MSG.CLIENT_WELCOME, Buffer.alloc(0));
  user.emit('playingState', true);
  user.emit('playingState', false);
  user.emit('disconnected');
  user.emit('error', {eresult: 15});
  bot.stop();
  assert.deepEqual(states, ['signing-in', 'connecting', 'ready', 'playing-elsewhere', 'ready', 'reconnecting', 'rejected:AccessDenied']);
});

test('dota watch: tells its owner when it signs the bot out', async () => {
  let running = true, clock = 0, stops = 0;
  const watch = createDotaWatch({isDotaRunning: async () => running, startBot: () => ({stop() {}, lookupLobby: async () => null}), now: () => clock, onStop: () => stops++});
  await watch.check();
  running = false; clock = 130000;
  await watch.check();
  assert.equal(stops, 1);
});
