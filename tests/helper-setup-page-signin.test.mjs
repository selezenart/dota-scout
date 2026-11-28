import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createSignInPanel} from '../helper/setup-page/src/sign-in-panel.js';

const tick = () => new Promise(r => setTimeout(r, 0));
function setup(overrides = {}) {
  const {window} = new JSDOM('<div id="slot"></div>');
  const doc = window.document;
  const calls = [];
  const panel = createSignInPanel(doc, {
    start: async body => { calls.push(['start', body]); return {step: 'signing-in'}; },
    submitCode: async code => { calls.push(['code', code]); return {step: 'signing-in'}; },
    cancel: async () => { calls.push(['cancel']); return {step: 'idle'}; },
    ...overrides,
  });
  doc.getElementById('slot').append(panel.element);
  const submit = form => form.dispatchEvent(new window.Event('submit', {cancelable: true}));
  return {doc, panel, calls, submit};
}

test('sign-in panel: account form sends name and password, then clears the password', async () => {
  const {doc, panel, calls, submit} = setup();
  panel.update({step: 'idle'}, 'not-set-up');
  const name = doc.querySelector('input[autocomplete="username"]');
  const password = doc.querySelector('input[type="password"]');
  assert.ok(name.labels[0].textContent.includes('Bot account name'));
  assert.match(panel.element.textContent, /never your main one/);
  name.value = 'my_bot';
  password.value = 'hunter2';
  submit(doc.querySelector('form'));
  assert.equal(password.value, '');
  await tick();
  assert.deepEqual(calls, [['start', {accountName: 'my_bot', password: 'hunter2'}]]);
  assert.ok(!panel.element.innerHTML.includes('hunter2'));
});

test('sign-in panel (review focus 3): email and app codes; a wrong code keeps the code step', async () => {
  const {doc, panel, calls, submit} = setup();
  panel.update({step: 'code', kind: 'email', domain: 'gm***.com', wrongCode: false}, 'not-set-up');
  const code = doc.querySelector('input[autocomplete="one-time-code"]');
  assert.match(code.labels[0].textContent, /Code from your email \(gm\*\*\*\.com\)/);
  code.value = 'ab12c';
  submit(doc.querySelector('form'));
  await tick();
  assert.deepEqual(calls, [['code', 'ab12c']]);
  panel.update({step: 'code', kind: 'email', domain: 'gm***.com', wrongCode: true}, 'not-set-up');
  assert.match(panel.element.textContent, /That code was wrong\. Wait 30 seconds before the next one\./);
  assert.equal(doc.querySelector('input[autocomplete="one-time-code"]').value, '');
  assert.equal(doc.querySelector('input[type="password"]'), null);
  panel.update({step: 'code', kind: 'app', domain: null, wrongCode: false}, 'not-set-up');
  assert.match(panel.element.textContent, /Code from the Steam app/);
  assert.match(panel.element.textContent, /Or approve the sign-in in the Steam app\./);
});

test('sign-in panel (review focus 2): polls with the same step keep typed text', () => {
  const {doc, panel} = setup();
  panel.update({step: 'idle'}, 'not-set-up');
  doc.querySelector('input[autocomplete="username"]').value = 'half_typed';
  panel.update({step: 'idle'}, 'not-set-up');
  assert.equal(doc.querySelector('input[autocomplete="username"]').value, 'half_typed');
  panel.update({step: 'code', kind: 'email', domain: 'x', wrongCode: false}, 'not-set-up');
  doc.querySelector('input[autocomplete="one-time-code"]').value = 'AB';
  panel.update({step: 'code', kind: 'email', domain: 'x', wrongCode: false}, 'not-set-up');
  assert.equal(doc.querySelector('input[autocomplete="one-time-code"]').value, 'AB');
});

test('sign-in panel: progress, cancel, done and failed', async () => {
  const {doc, panel, calls} = setup();
  panel.update({step: 'signing-in'}, 'not-set-up');
  assert.match(panel.element.textContent, /Signing in…/);
  [...doc.querySelectorAll('button')].find(b => b.textContent === 'Cancel').click();
  await tick();
  assert.deepEqual(calls, [['cancel']]);
  panel.update({step: 'done', accountName: 'my_bot'}, 'waiting-for-dota');
  assert.match(panel.element.textContent, /Bot signed in\./);
  panel.update({step: 'failed', reason: 'InvalidPassword'}, 'not-set-up');
  assert.match(panel.element.textContent, /Sign-in failed: InvalidPassword/);
  assert.ok(doc.querySelector('input[type="password"]'));
});

test('sign-in panel: a working bot shows only "Use a different bot account"', () => {
  const {doc, panel} = setup();
  panel.update({step: 'idle'}, 'ready');
  assert.equal(doc.querySelector('input[type="password"]'), null);
  [...doc.querySelectorAll('button')].find(b => b.textContent === 'Use a different bot account').click();
  assert.ok(doc.querySelector('input[type="password"]'));
});

test('sign-in panel: an error from the helper is shown', async () => {
  const {doc, panel, submit} = setup({start: async () => { throw new Error('Enter the bot account password.'); }});
  panel.update({step: 'idle'}, 'not-set-up');
  doc.querySelector('input[autocomplete="username"]').value = 'bot';
  submit(doc.querySelector('form'));
  await tick();
  assert.match(panel.element.querySelector(':scope > [role="status"]').textContent, /Enter the bot account password\./);
});
