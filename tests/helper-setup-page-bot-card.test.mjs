// tests/helper-setup-page-bot-card.test.mjs
// The Bot account panel carries the bot's name and sign-in state; the status list no longer repeats it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {renderChecklist} from '../helper/setup-page/src/checklist.js';
import {createBotActions, renderBotSummary} from '../helper/setup-page/src/bot-actions.js';
import {createSignInPanel} from '../helper/setup-page/src/sign-in-panel.js';
import {startSetupPage} from '../helper/setup-page/src/app.js';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const tick = () => new Promise(r => setTimeout(r, 0));
const doc = () => new JSDOM('<ul id="list"></ul><div id="slot"></div>').window.document;
const BOT = {state: 'waiting-for-dota', reason: null, tokenExpiresAt: '2027-06-27T00:00:00Z', accountName: '<b>bot</b>'};

test('status list has no Bot account row', () => {
  const d = doc();
  const list = d.getElementById('list');
  renderChecklist(list, {version: '0.2.0', consoleLog: {found: true}, dotaRunning: false, bot: BOT, autostart: {on: false}}, NOW);
  const labels = [...list.querySelectorAll('strong')].map(s => s.textContent);
  assert.ok(!labels.includes('Bot account'), labels.join(', '));
  assert.doesNotMatch(list.textContent, /Signed out, waiting for Dota/);
});

test('bot summary: account name as text, then when the sign-in runs out', () => {
  const d = doc();
  const slot = d.getElementById('slot');
  renderBotSummary(slot, BOT, NOW);
  assert.equal(slot.querySelector('.helper-bot-name').textContent, '<b>bot</b>');
  assert.equal(slot.querySelector('b'), null, 'account name is text, not HTML');
  assert.match(slot.textContent, /Sign-in valid until 27 Jun 2027\./);
  assert.doesNotMatch(slot.textContent, /Signed out/);
});

test('bot summary: problems are spelled out; nothing shown before sign-in', () => {
  const d = doc();
  const slot = d.getElementById('slot');
  renderBotSummary(slot, {...BOT, state: 'rejected', reason: 'Expired'}, NOW);
  assert.match(slot.textContent, /Sign-in expired or revoked/);
  renderBotSummary(slot, {...BOT, state: 'playing-elsewhere'}, NOW);
  assert.match(slot.textContent, /playing on another device/);
  renderBotSummary(slot, {...BOT, tokenExpiresAt: '2026-12-01T00:00:00Z'}, NOW);
  assert.match(slot.textContent, /Sign-in expires on 1 Dec 2026/);
  renderBotSummary(slot, {...BOT, state: 'ready'}, NOW);
  assert.match(slot.textContent, /Ready · Sign-in valid until 27 Jun 2027\./);
  renderBotSummary(slot, {...BOT, state: 'reconnecting'}, NOW);
  assert.match(slot.textContent, /Reconnecting…/);
  renderBotSummary(slot, {state: 'not-set-up', accountName: null}, NOW);
  assert.equal(slot.textContent, '');
});

test('sign-in panel: a finished sign-in says "Bot signed in." once', () => {
  const d = doc();
  const panel = createSignInPanel(d, {start: async () => {}, submitCode: async () => {}, cancel: async () => {}});
  panel.update({step: 'done'}, 'waiting-for-dota');
  assert.equal(panel.element.textContent.match(/Bot signed in\./g)?.length, 1, panel.element.textContent);
});

test('bot actions: the sign-out note goes away once a bot is signed in again', async () => {
  const d = doc();
  const actions = createBotActions(d, {checkNow: async () => ({ok: true}), signOut: async () => {}});
  actions.update({state: 'waiting-for-dota'});
  const button = text => [...actions.element.querySelectorAll('button')].find(b => b.textContent === text);
  button('Sign out bot').click();
  button('Yes, sign out').click();
  await tick();
  actions.update({state: 'not-set-up'});
  assert.match(actions.element.textContent, /Deauthorize/);
  actions.update({state: 'not-set-up'});
  assert.match(actions.element.textContent, /Deauthorize/, 'polls alone keep it');
  actions.update({state: 'waiting-for-dota'});
  assert.doesNotMatch(actions.element.textContent, /Deauthorize/);
});

test('bot actions: a failed check note goes away once a refused bot signs in again', async () => {
  const d = doc();
  const actions = createBotActions(d, {checkNow: async () => ({ok: false, reason: 'Expired'}), signOut: async () => {}});
  actions.update({state: 'rejected'});
  [...actions.element.querySelectorAll('button')].find(b => b.textContent === 'Check now').click();
  await tick();
  assert.match(actions.element.textContent, /Check failed: Expired/);
  actions.update({state: 'rejected'});
  assert.match(actions.element.textContent, /Check failed: Expired/);
  actions.update({state: 'waiting-for-dota'});
  assert.doesNotMatch(actions.element.textContent, /Check failed/);
});

test('page: the Bot account panel shows the name from the helper state', async () => {
  const html = await readFile(new URL('../helper/setup-page/index.html', import.meta.url), 'utf8');
  const d = new JSDOM(html).window.document;
  const state = {version: '0.2.0', update: null, consoleLog: {found: true}, dotaRunning: false, bot: BOT,
    signIn: {step: 'idle'}, boardSeenAt: null, autostart: {supported: true, on: false, untested: false, protectedFolder: null}};
  const page = startSetupPage(d, {state: async () => state, post: async () => ({})}, {now: () => NOW, setTimer: () => 1, clearTimer: () => {}});
  await tick(); await tick();
  const panel = d.querySelector('[aria-labelledby="bot-title"]');
  assert.equal(panel.querySelector('.helper-bot-name')?.textContent, '<b>bot</b>');
  page.stop();
});
