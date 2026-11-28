// tests/helper-setup-page-view.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {renderChecklist} from '../helper/setup-page/src/checklist.js';
import {createBotActions} from '../helper/setup-page/src/bot-actions.js';
import {createAutostartToggle} from '../helper/setup-page/src/autostart-toggle.js';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const doc = () => new JSDOM('<ul id="list"></ul><div id="slot"></div>').window.document;
const tick = () => new Promise(r => setTimeout(r, 0));
const STATE = {
  version: '0.3.0',
  update: {version: '0.4.0', url: 'https://github.com/selezenart/dota-scout/releases/tag/helper-v0.4.0'},
  consoleLog: {found: false, modifiedAt: null},
  dotaRunning: false,
  bot: {state: 'ready', reason: null, tokenExpiresAt: '2027-05-01T00:00:00Z', accountName: '<b>bot</b>'},
  boardSeenAt: new Date(NOW - 10000).toISOString(),
  autostart: {supported: true, on: false, untested: false, protectedFolder: null},
};

test('checklist: one item per check, state as text, links only to releases', () => {
  const d = doc();
  const list = d.getElementById('list');
  renderChecklist(list, STATE, NOW);
  const items = [...list.querySelectorAll('li.helper-check')];
  assert.deepEqual(items.map(li => li.querySelector('strong').textContent), ['Helper', 'Dota console log', 'Dota', 'Bot account', 'Board', 'Start with computer']);
  assert.match(items[0].textContent, /0\.3\.0/);
  assert.match(items[0].textContent, /Version 0\.4\.0 is available\./);
  assert.equal(items[0].querySelector('a').href, 'https://github.com/selezenart/dota-scout/releases/tag/helper-v0.4.0');
  assert.equal(items[0].querySelector('a').rel, 'noopener noreferrer');
  assert.equal(items[1].dataset.tone, 'bad');
  assert.match(items[1].textContent, /-condebug/);
  assert.match(items[3].textContent, /Ready \(<b>bot<\/b>\)/);
  assert.equal(items[3].querySelector('b'), null, 'account name is text, not HTML');
  assert.match(items[4].textContent, /Connected/);
  assert.match(items[5].textContent, /Off/);
  renderChecklist(list, {...STATE, update: {version: '9.9.9', url: 'https://evil.example/'}}, NOW);
  assert.equal(list.querySelector('a').href, 'https://github.com/selezenart/dota-scout/releases/');
  assert.equal(list.querySelectorAll('li').length, 6, 're-render replaces, not appends');
});

test('bot actions: check now result, disabled while running or not set up', async () => {
  const d = doc();
  let release;
  const actions = createBotActions(d, {checkNow: () => new Promise(r => { release = r; }), signOut: async () => {}});
  d.getElementById('slot').append(actions.element);
  actions.update({state: 'not-set-up'});
  const check = [...actions.element.querySelectorAll('button')].find(b => b.textContent === 'Check now');
  assert.equal(check.disabled, true);
  actions.update({state: 'waiting-for-dota'});
  assert.equal(check.disabled, false);
  check.click();
  assert.equal(check.disabled, true);
  release({ok: false, reason: 'AccessDenied'});
  await tick();
  assert.equal(check.disabled, false);
  assert.match(actions.element.querySelector('[role="status"]').textContent, /Check failed: AccessDenied/);
});

test('bot actions: sign out asks first, then shows the deauthorize step', async () => {
  const d = doc();
  let signedOut = 0;
  const actions = createBotActions(d, {checkNow: async () => ({ok: true}), signOut: async () => { signedOut++; }});
  d.getElementById('slot').append(actions.element);
  actions.update({state: 'ready'});
  const find = text => [...actions.element.querySelectorAll('button')].find(b => b.textContent === text && !b.hidden);
  find('Sign out bot').click();
  assert.match(actions.element.textContent, /Sign out the bot on this computer\?/);
  find('Cancel').click();
  assert.equal(signedOut, 0);
  find('Sign out bot').click();
  find('Yes, sign out').click();
  await tick();
  assert.equal(signedOut, 1);
  assert.match(actions.element.textContent, /Deauthorize all other devices/);
  actions.update({state: 'not-set-up'});
  assert.equal(find('Sign out bot'), undefined);
});

test('autostart toggle: needs a bot, shows the helper message and notes', async () => {
  const d = doc();
  const calls = [];
  const toggle = createAutostartToggle(d, {setAutostart: async on => { calls.push(on); return {ok: true, message: 'The helper now starts when you log in.'}; }});
  d.getElementById('slot').append(toggle.element);
  const box = toggle.element.querySelector('input[type="checkbox"]');
  assert.equal(toggle.element.querySelector('label').textContent.trim(), 'Start the helper when I log in');
  toggle.update({on: false, untested: false, protectedFolder: null}, 'not-set-up');
  assert.equal(box.disabled, true);
  assert.match(toggle.element.textContent, /Sign the bot in first\./);
  toggle.update({on: false, untested: true, protectedFolder: null}, 'ready');
  assert.equal(box.disabled, false);
  assert.match(toggle.element.textContent, /Linux support is untested\./);
  box.checked = true;
  box.dispatchEvent(new d.defaultView.Event('change'));
  await tick();
  assert.deepEqual(calls, [true]);
  assert.match(toggle.element.textContent, /The helper now starts when you log in\./);
  toggle.update({on: true, untested: false, protectedFolder: '/Users/a/Downloads'}, 'ready');
  assert.equal(box.checked, true);
  assert.match(toggle.element.textContent, /inside \/Users\/a\/Downloads/);
});

test('autostart toggle: a refused change puts the box back and shows why', async () => {
  const d = doc();
  const toggle = createAutostartToggle(d, {setAutostart: async () => ({ok: false, message: 'Sign the bot in first.'})});
  d.getElementById('slot').append(toggle.element);
  toggle.update({on: false, untested: false, protectedFolder: null}, 'ready');
  const box = toggle.element.querySelector('input[type="checkbox"]');
  box.checked = true;
  box.dispatchEvent(new d.defaultView.Event('change'));
  await tick();
  assert.equal(box.checked, false);
  assert.match(toggle.element.querySelector('[role="status"]').textContent, /Sign the bot in first\./);
});
