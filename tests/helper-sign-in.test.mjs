import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {FakeSteamUser, jwt} from './helper-fakes.js';
import {createSignIn, saveBotLogin, readBotAccount} from '../helper/sign-in.mjs';
import {FILES} from '../helper/paths.mjs';

const tick = () => new Promise(r => setImmediate(r));

function harness(options = {}) {
  const saved = [], signedIn = [], logs = [];
  const signIn = createSignIn({
    loadSteamUser: async () => FakeSteamUser,
    save: async (token, accountName) => { saved.push({token, accountName}); },
    onSignedIn: token => signedIn.push(token),
    log: m => logs.push(String(m)),
    ...options,
  });
  return {signIn, saved, signedIn, logs};
}

test('sign-in: email code flow saves only the token and account name', async () => {
  const {signIn, saved, signedIn, logs} = harness();
  assert.deepEqual(await signIn.start({accountName: 'my_bot', password: 'hunter2-secret'}), {step: 'signing-in'});
  const user = FakeSteamUser.last;
  assert.deepEqual(user.loggedOnWith, {accountName: 'my_bot', password: 'hunter2-secret'});
  let code;
  user.emit('steamGuard', 'gm***.com', c => { code = c; }, false);
  assert.deepEqual(signIn.state(), {step: 'code', kind: 'email', domain: 'gm***.com', wrongCode: false});
  signIn.submitCode('ab12c');
  assert.equal(code, 'AB12C');
  const token = jwt({exp: 1800000000});
  user.emit('refreshToken', token);
  await tick();
  assert.deepEqual(saved, [{token, accountName: 'my_bot'}]);
  assert.deepEqual(signedIn, [token]);
  assert.deepEqual(signIn.state(), {step: 'done', accountName: 'my_bot'});
  assert.equal(user.loggedOff, true);
  assert.ok(!JSON.stringify([signIn.state(), logs]).includes('hunter2-secret'));
});

test('sign-in: app code, wrong code and Steam errors are reported', async () => {
  const {signIn} = harness();
  await signIn.start({accountName: 'bot', password: 'pw'});
  FakeSteamUser.last.emit('steamGuard', null, () => {}, true);
  assert.deepEqual(signIn.state(), {step: 'code', kind: 'app', domain: null, wrongCode: true});
  FakeSteamUser.last.emit('error', {eresult: 5});
  assert.deepEqual(signIn.state(), {step: 'failed', reason: 'InvalidPassword'});
});

test('sign-in: bad input is refused before contacting Steam', async () => {
  const {signIn} = harness();
  FakeSteamUser.last = null;
  await assert.rejects(signIn.start({accountName: 'a b', password: 'pw'}), /account name/i);
  await assert.rejects(signIn.start({accountName: 'bot', password: ''}), /password/i);
  await assert.rejects(signIn.start({accountName: 'bot', password: 'x'.repeat(300)}), /password/i);
  assert.equal(FakeSteamUser.last, null);
  assert.throws(() => signIn.submitCode('12345'), /No Steam Guard code is expected/);
});

test('sign-in: a malformed Steam Guard code is refused', async () => {
  const {signIn} = harness();
  await signIn.start({accountName: 'bot', password: 'pw'});
  FakeSteamUser.last.emit('steamGuard', 'x.com', () => {}, false);
  assert.throws(() => signIn.submitCode('12'), /5 letters or digits/);
  assert.equal(signIn.state().step, 'code');
});

test('sign-in (review focus 2): a second attempt cancels the first; only the newest can save', async () => {
  const {signIn, saved} = harness();
  await signIn.start({accountName: 'bot', password: 'one'});
  const first = FakeSteamUser.last;
  await signIn.start({accountName: 'bot', password: 'two'});
  const second = FakeSteamUser.last;
  assert.equal(first.loggedOff, true);
  first.emit('refreshToken', 'stale');
  second.emit('refreshToken', 'fresh');
  await tick();
  assert.deepEqual(saved.map(s => s.token), ['fresh']);
});

test('sign-in (race a): two overlapping start() calls leave one live session, and only the newest saves', async () => {
  const created = [];
  class Tracked extends FakeSteamUser { constructor() { super(); created.push(this); } }
  const {signIn, saved} = harness({loadSteamUser: async () => { await tick(); return Tracked; }});
  const first = signIn.start({accountName: 'bot', password: 'one'});
  const second = signIn.start({accountName: 'bot', password: 'two'});
  await Promise.all([first, second]);
  assert.equal(created.filter(u => !u.loggedOff).length, 1);
  assert.deepEqual(created.at(-1).loggedOnWith, {accountName: 'bot', password: 'two'});
  for (const u of created) u.emit('refreshToken', u === created.at(-1) ? 'fresh' : 'stale');
  await tick();
  assert.deepEqual(saved.map(s => s.token), ['fresh']);
});

test('sign-in (race b): cancel() while the token is being saved keeps the state idle', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const {signIn, signedIn} = harness({save: async () => { await gate; }});
  await signIn.start({accountName: 'bot', password: 'pw'});
  FakeSteamUser.last.emit('refreshToken', 'tok');
  signIn.cancel();
  release();
  await tick();
  assert.deepEqual(signIn.state(), {step: 'idle'});
  assert.deepEqual(signedIn, []);
});

test('sign-in (race c): a new start() while the token is being saved owns the state', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const {signIn, signedIn} = harness({save: async () => { await gate; }});
  await signIn.start({accountName: 'bot', password: 'one'});
  FakeSteamUser.last.emit('refreshToken', 'old');
  await signIn.start({accountName: 'bot', password: 'two'});
  release();
  await tick();
  assert.deepEqual(signIn.state(), {step: 'signing-in'});
  assert.deepEqual(signedIn, []);
});

test('sign-in: gives up after the timeout', async () => {
  const {signIn} = harness({timeoutMs: 20});
  await signIn.start({accountName: 'bot', password: 'pw'});
  await new Promise(r => setTimeout(r, 40));
  assert.deepEqual(signIn.state(), {step: 'failed', reason: 'Timed out. Try again.'});
  assert.equal(FakeSteamUser.last.loggedOff, true);
});

test('sign-in: token and account files are private', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'helper-signin-'));
  await saveBotLogin({dir, token: 'tok', accountName: 'bot_1'});
  assert.equal(await readFile(join(dir, FILES.token), 'utf8'), 'tok');
  assert.equal(await readBotAccount(dir), 'bot_1');
  assert.equal(await readBotAccount(join(dir, 'missing')), null);
  if (process.platform !== 'win32') for (const f of [FILES.token, FILES.account]) assert.equal((await stat(join(dir, f))).mode & 0o777, 0o600);
});
