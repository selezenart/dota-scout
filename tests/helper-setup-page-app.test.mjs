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
  for (const id of ['setup-message', 'checklist', 'sign-in', 'bot-actions', 'autostart', 'turn-off']) assert.ok(doc.getElementById(id), id);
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

const withAutostart = on => ({...STATE, autostart: {...STATE.autostart, on}});
async function turnOffSetup({state = STATE, post} = {}) {
  const doc = await page();
  const timers = fakeTimers();
  const posts = [];
  const counter = {state: 0};
  const api = {
    state: () => { counter.state++; return api.stateImpl ? api.stateImpl() : Promise.resolve(state); },
    post: (name, body) => { posts.push([name, body]); return post ? post(name, body) : Promise.resolve({ok: true}); },
  };
  startSetupPage(doc, api, timers);
  await tick();
  return {doc, timers, posts, counter, api, button: () => { const b = doc.querySelector('#turn-off button'); assert.ok(b, 'Turn off helper button exists'); return b; }};
}

test('turn off: renders a Turn off helper button and a live-lineup hint', async () => {
  const {doc, button} = await turnOffSetup();
  assert.ok(doc.getElementById('turn-off-title'), 'turn-off-title');
  assert.equal(doc.getElementById('turn-off-title').textContent.trim(), 'Turn off');
  assert.equal(doc.getElementById('turn-off').closest('section').getAttribute('aria-labelledby'), 'turn-off-title');
  assert.equal(button().getAttribute('type'), 'button');
  assert.equal(button().textContent.trim(), 'Turn off helper');
  assert.match(doc.getElementById('turn-off').querySelector('p').textContent, /live lineup/i);
});

test('turn off: click posts stop once, no dialog, button disabled while pending', async () => {
  let release;
  const {doc, posts, button} = await turnOffSetup({post: () => new Promise(r => { release = r; })});
  let dialogs = 0;
  doc.defaultView.confirm = () => { dialogs++; return true; };
  button().click();
  await tick();
  assert.equal(posts.length, 1);
  assert.equal(posts[0][0], 'stop');
  assert.equal(button().disabled, true);
  assert.equal(dialogs, 0);
  release({ok: true});
  await tick();
});

test('turn off: success stops polling and says it starts at next login when autostart is on', async () => {
  const {doc, timers, counter, button} = await turnOffSetup({state: withAutostart(true)});
  const pending = timers.timers[0];
  button().click();
  await tick(); await tick();
  const before = counter.state;
  assert.equal(button().disabled, true);
  assert.equal(doc.getElementById('setup-message').textContent, 'Helper turned off. It starts again at your next login.');
  assert.equal(timers.timers.length, 0);
  pending();
  await tick();
  assert.equal(counter.state, before);
  assert.equal(timers.timers.length, 0);
});

test('turn off: success says to run the helper again when autostart is off', async () => {
  const {doc, button} = await turnOffSetup({state: withAutostart(false)});
  button().click();
  await tick(); await tick();
  assert.equal(button().disabled, true);
  assert.equal(doc.getElementById('setup-message').textContent, 'Helper turned off. Run the helper again to start it.');
});

test('turn off: an in-flight state request resolving later does not overwrite the message', async () => {
  const {doc, timers, api, button} = await turnOffSetup({state: withAutostart(true)});
  let release;
  api.stateImpl = () => new Promise(r => { release = r; });
  timers.timers.shift()();
  button().click();
  await tick(); await tick();
  const msg = 'Helper turned off. It starts again at your next login.';
  assert.equal(doc.getElementById('setup-message').textContent, msg);
  release(withAutostart(true));
  await tick(); await tick();
  assert.equal(doc.getElementById('setup-message').textContent, msg);
});

test('turn off: an in-flight state request rejecting later does not overwrite the message', async () => {
  const {doc, timers, api, button} = await turnOffSetup({state: withAutostart(false)});
  let fail;
  api.stateImpl = () => new Promise((_, rej) => { fail = rej; });
  timers.timers.shift()();
  button().click();
  await tick(); await tick();
  const msg = 'Helper turned off. Run the helper again to start it.';
  assert.equal(doc.getElementById('setup-message').textContent, msg);
  fail(new TypeError('Failed to fetch'));
  await tick(); await tick();
  assert.equal(doc.getElementById('setup-message').textContent, msg);
});

test('turn off: failure reports the reason, re-enables the button and keeps polling', async () => {
  const {doc, timers, counter, button} = await turnOffSetup({post: () => Promise.reject(new Error('boom'))});
  button().click();
  await tick(); await tick();
  assert.equal(doc.getElementById('setup-message').textContent, "Couldn't turn off the helper: boom");
  assert.equal(button().disabled, false);
  const before = counter.state;
  assert.ok(timers.timers.length >= 1);
  timers.timers.shift()();
  await tick();
  assert.ok(counter.state > before);
});

const NEUTRAL_OFF = 'Helper turned off. It starts again at your next login if Start with computer is on.';
async function followUpSetup({state = withAutostart(false), failFirstState = false} = {}) {
  const doc = await page();
  const timers = fakeTimers();
  const counter = {state: 0};
  const pendingPosts = {};
  const api = {
    state: () => { counter.state++; return failFirstState && counter.state === 1 ? Promise.reject(new Error('flaky')) : Promise.resolve(state); },
    post: name => name === 'stop' ? Promise.resolve({ok: true}) : new Promise(r => { pendingPosts[name] = r; }),
  };
  startSetupPage(doc, api, timers);
  await tick();
  const toggle = () => {
    const box = doc.querySelector('#autostart input[type="checkbox"]');
    box.checked = !box.checked;
    box.dispatchEvent(new doc.defaultView.Event('change', {bubbles: true}));
  };
  const turnOff = async () => { doc.querySelector('#turn-off button').click(); await tick(); await tick(); };
  return {doc, timers, counter, pendingPosts, toggle, turnOff};
}
const msgOf = doc => doc.getElementById('setup-message').textContent;

test('turn off: neutral message when the first state read failed (autostart unknown)', async () => {
  const {doc, turnOff} = await followUpSetup({failFirstState: true});
  await turnOff();
  assert.equal(msgOf(doc), NEUTRAL_OFF);
});

test('turn off: neutral message when autostart was just toggled and no fresh state arrived', async () => {
  const {doc, toggle, turnOff, pendingPosts} = await followUpSetup();
  toggle();
  await tick();
  assert.ok(pendingPosts.autostart, 'autostart post is pending');
  await turnOff();
  assert.equal(msgOf(doc), NEUTRAL_OFF);
});

test('turn off: success makes every panel inert and focuses the status message', async () => {
  const {doc, turnOff} = await followUpSetup();
  await turnOff();
  const panels = [...doc.querySelectorAll('main .panel')];
  assert.equal(panels.length, 4);
  for (const p of panels) assert.ok(p.inert === true || p.hasAttribute('inert'), 'panel is inert');
  const msg = doc.getElementById('setup-message');
  assert.equal(msg.getAttribute('tabindex'), '-1');
  assert.equal(doc.activeElement, msg);
});

test('turn off: success scrolls the message into view once', async () => {
  const {doc, turnOff} = await followUpSetup();
  let scrolls = 0;
  doc.getElementById('setup-message').scrollIntoView = () => { scrolls++; };
  await turnOff();
  assert.equal(scrolls, 1);
});

test('turn off: an action finishing after stop succeeded neither polls nor changes the message', async () => {
  const {doc, toggle, turnOff, pendingPosts, counter, timers} = await followUpSetup({state: withAutostart(true)});
  toggle();
  await tick();
  await turnOff();
  const message = msgOf(doc);
  assert.match(message, /^Helper turned off\./);
  const before = counter.state;
  pendingPosts.autostart({ok: true, message: 'done'});
  await tick(); await tick();
  assert.equal(counter.state, before);
  assert.equal(msgOf(doc), message);
  assert.equal(timers.timers.length, 0);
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
