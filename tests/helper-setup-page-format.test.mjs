import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {readSetupToken, createApi} from '../helper/setup-page/src/api.js';
import {RELEASES_PAGE, releaseLink, formatDate, botSummary, logSummary, boardSummary, dotaSummary} from '../helper/setup-page/src/format.js';

const NOW = Date.parse('2026-11-28T12:00:00Z');

test('api: reads the token from the page and sends it, JSON for posts', async () => {
  const {window} = new JSDOM('<meta name="captains-setup-token" content="abc">');
  assert.equal(readSetupToken(window.document), 'abc');
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({url, init}); return {ok: true, status: 200, json: async () => ({fine: true})}; };
  const api = createApi({token: 'abc', fetchImpl});
  assert.deepEqual(await api.state(), {fine: true});
  assert.deepEqual(await api.post('autostart', {on: true}), {fine: true});
  assert.equal(calls[0].url, '/setup/state');
  assert.equal(calls[0].init.headers['X-Setup-Token'], 'abc');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[1].url, '/setup/autostart');
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[1].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[1].init.body, '{"on":true}');
});

test('api: errors carry the helper message and the status', async () => {
  const api = createApi({token: 't', fetchImpl: async () => ({ok: false, status: 400, json: async () => ({error: 'Enter the bot account password.'})})});
  await assert.rejects(api.post('sign-in', {}), err => err.message === 'Enter the bot account password.' && err.status === 400);
  const bare = createApi({token: 't', fetchImpl: async () => ({ok: false, status: 403, json: async () => { throw new Error('no json'); }})});
  await assert.rejects(bare.state(), err => err.message === 'The helper answered 403.' && err.status === 403);
});

test('format (review focus 5): release links only into this repo', () => {
  assert.equal(releaseLink(`${RELEASES_PAGE}tag/helper-v0.3.0`), `${RELEASES_PAGE}tag/helper-v0.3.0`);
  for (const bad of ['https://evil.example/', 'javascript:alert(1)', null, 42]) assert.equal(releaseLink(bad), RELEASES_PAGE);
});

test('format: dates', () => {
  assert.equal(formatDate('2026-11-28T23:30:00Z'), '28 Nov 2026');
  assert.equal(formatDate('nope'), null);
  assert.equal(formatDate(null), null);
});

test('format: bot states, rejected reasons and expiry', () => {
  assert.deepEqual(botSummary({state: 'ready', tokenExpiresAt: '2027-05-01T00:00:00Z'}, NOW), {tone: 'ok', text: 'Ready', detail: 'Sign-in valid until 1 May 2027.'});
  assert.deepEqual(botSummary({state: 'waiting-for-dota', tokenExpiresAt: '2026-12-05T00:00:00Z'}, NOW), {tone: 'warn', text: 'Signed out, waiting for Dota', detail: 'Sign-in expires on 5 Dec 2026. Sign in again before then.'});
  assert.deepEqual(botSummary({state: 'not-set-up'}, NOW), {tone: 'bad', text: 'Not set up', detail: 'Sign in the separate bot account below.'});
  assert.deepEqual(botSummary({state: 'rejected', reason: 'AccessDenied'}, NOW), {tone: 'bad', text: 'Sign-in expired or revoked', detail: 'Sign the bot in again below.'});
  assert.deepEqual(botSummary({state: 'rejected', reason: 'LoggedInElsewhere'}, NOW), {tone: 'bad', text: 'Signed in somewhere else', detail: 'The bot account was used on another device. Sign in again below.'});
  assert.deepEqual(botSummary({state: 'rejected', reason: 'ServiceUnavailable'}, NOW), {tone: 'bad', text: 'Steam refused the sign-in', detail: 'Steam said: ServiceUnavailable. Try Check now, or sign in again below.'});
  assert.equal(botSummary({state: 'reconnecting'}, NOW).tone, 'wait');
  assert.equal(botSummary({state: 'playing-elsewhere'}, NOW).text, 'Bot account is playing on another device');
  assert.deepEqual(botSummary({state: '<img src=x>'}, NOW), {tone: 'bad', text: 'Unknown', detail: null});
  assert.deepEqual(botSummary(null, NOW), {tone: 'bad', text: 'Unknown', detail: null});
});

test('format: console log, Dota and board', () => {
  assert.deepEqual(logSummary({found: true, modifiedAt: '2026-11-28T11:00:00Z'}), {tone: 'ok', text: 'Found', detail: null});
  assert.deepEqual(logSummary({found: false}), {tone: 'bad', text: 'Not found', detail: 'In Steam: Dota 2 → Properties → Launch options, add -condebug, then restart Dota.'});
  assert.deepEqual(dotaSummary(true), {tone: 'ok', text: 'Running', detail: null});
  assert.deepEqual(dotaSummary(false), {tone: 'wait', text: 'Not running', detail: 'The bot signs in when Dota starts.'});
  assert.deepEqual(dotaSummary(null), {tone: 'wait', text: 'Unknown', detail: null});
  assert.deepEqual(boardSummary(new Date(NOW - 30000).toISOString(), NOW), {tone: 'ok', text: 'Connected', detail: null});
  assert.deepEqual(boardSummary(new Date(NOW - 90000).toISOString(), NOW), {tone: 'wait', text: 'Not connected', detail: 'On the board, choose Setup → Enemy scouting → Detect live lineup.'});
  assert.equal(boardSummary(null, NOW).text, 'Not connected');
});
