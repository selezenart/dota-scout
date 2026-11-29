// tests/helper-setup-page-app.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {startSetupPage} from '../helper/setup-page/src/app.js';

const tick = () => new Promise(r => setTimeout(r, 0));
const HTML_URL = new URL('../helper/setup-page/index.html', import.meta.url);
const STATE = {
  version: '0.3.0', update: null, consoleLog: {found: true}, dotaRunning: false,
  bot: {state: 'not-set-up', reason: null, tokenExpiresAt: null, accountName: null},
  signIn: {step: 'idle'}, boardSeenAt: null,
  autostart: {supported: true, on: false, untested: false, protectedFolder: null},
};
const page = async () => new JSDOM(await readFile(HTML_URL, 'utf8')).window.document;
function fakeTimers() {
  const timers = [];
  return {timers, setTimer: fn => { timers.push(fn); return timers.length; }, clearTimer: () => { timers.length = 0; }};
}

test('page html: token marker, landmarks, no inline script or style', async () => {
  const html = await readFile(HTML_URL, 'utf8');
  assert.match(html, /<meta name="captains-setup-token" content="%%CAPTAINS_SETUP_TOKEN%%">/);
  assert.ok(!/<script(?![^>]*\bsrc=)/i.test(html), 'no inline scripts');
  assert.ok(!/style=/i.test(html), 'no inline styles');
  const doc = await page();
  for (const id of ['setup-message', 'checklist', 'sign-in', 'bot-actions', 'autostart']) assert.ok(doc.getElementById(id), id);
  assert.equal(doc.getElementById('setup-message').getAttribute('role'), 'status');
});

test('app: renders state, then polls on the timer', async () => {
  const doc = await page();
  let calls = 0;
  const timers = fakeTimers();
  startSetupPage(doc, {state: async () => { calls++; return STATE; }, post: async () => ({})}, timers);
  await tick();
  assert.equal(calls, 1);
  assert.match(doc.getElementById('checklist').textContent, /Dota console log: Found/);
  assert.ok(doc.querySelector('#sign-in input[type="password"]'));
  timers.timers.shift()();
  await tick();
  assert.equal(calls, 2);
});

test('app (review focus 2): a slow state request is never doubled', async () => {
  const doc = await page();
  let calls = 0, release;
  const app = startSetupPage(doc, {state: () => { calls++; return new Promise(r => { release = r; }); }, post: async () => ({})}, fakeTimers());
  void app.refresh();
  void app.refresh();
  assert.equal(calls, 1);
  release(STATE);
  await tick();
});

test('app: actions go to the helper and refresh once', async () => {
  const doc = await page();
  const posts = [];
  let calls = 0;
  const api = {state: async () => { calls++; return STATE; }, post: async (name, body) => { posts.push([name, body]); return {signIn: {step: 'signing-in'}}; }};
  startSetupPage(doc, api, fakeTimers());
  await tick();
  doc.querySelector('#sign-in input[autocomplete="username"]').value = 'my_bot';
  doc.querySelector('#sign-in input[type="password"]').value = 'pw';
  doc.querySelector('#sign-in form').dispatchEvent(new doc.defaultView.Event('submit', {cancelable: true}));
  await tick(); await tick();
  assert.deepEqual(posts, [['sign-in', {accountName: 'my_bot', password: 'pw'}]]);
  assert.equal(calls, 2);
});

test('app (review focus 1): an old page after a helper restart asks for a reload and stops polling', async () => {
  const doc = await page();
  const timers = fakeTimers();
  startSetupPage(doc, {state: async () => { throw Object.assign(new Error('Not allowed'), {status: 403}); }, post: async () => ({})}, timers);
  await tick();
  assert.equal(doc.getElementById('setup-message').textContent, 'The helper restarted. Reload this page.');
  assert.equal(timers.timers.length, 0);
});

test('app: an unreachable helper is reported and polling continues', async () => {
  const doc = await page();
  const timers = fakeTimers();
  startSetupPage(doc, {state: async () => { throw new TypeError('Failed to fetch'); }, post: async () => ({})}, timers);
  await tick();
  assert.equal(doc.getElementById('setup-message').textContent, 'Cannot reach the helper. Is it still running?');
  assert.equal(timers.timers.length, 1);
});

test('app: a display error is reported, polling carries on and the next tick renders', async () => {
  const doc = await page();
  const timers = fakeTimers();
  let nowCalls = 0;
  const now = () => { if (nowCalls++ === 0) throw new Error('render boom'); return Date.now(); };
  const app = startSetupPage(doc, {state: async () => STATE, post: async () => ({})}, {...timers, now});
  await tick();
  assert.equal(doc.getElementById('setup-message').textContent, 'Something went wrong showing the status. It will retry.');
  assert.equal(timers.timers.length, 1);
  await app.refresh();
  timers.timers.shift()();
  await tick();
  assert.equal(doc.getElementById('setup-message').textContent, '');
  assert.match(doc.getElementById('checklist').textContent, /Dota console log: Found/);
});

test('app: an action finishing during a poll gets one more state request after it', async () => {
  const doc = await page();
  const timers = fakeTimers();
  let calls = 0, release;
  const api = {
    state: () => { calls++; return calls === 2 ? new Promise(r => { release = r; }) : Promise.resolve(STATE); },
    post: async () => ({signIn: {step: 'signing-in'}}),
  };
  startSetupPage(doc, api, timers);
  await tick();
  timers.timers.shift()();
  assert.equal(calls, 2);
  doc.querySelector('#sign-in input[autocomplete="username"]').value = 'my_bot';
  doc.querySelector('#sign-in input[type="password"]').value = 'pw';
  doc.querySelector('#sign-in form').dispatchEvent(new doc.defaultView.Event('submit', {cancelable: true}));
  await tick(); await tick();
  assert.equal(calls, 2);
  release(STATE);
  await tick(); await tick();
  assert.equal(calls, 3);
});
