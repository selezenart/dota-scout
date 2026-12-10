// /api/delete-account: deletes the signed-in user's account after handing their teams over.
import test from 'node:test';
import assert from 'node:assert/strict';

const mod = await import('../api/delete-account.js').catch(() => ({}));
const ENV = {SUPABASE_URL: 'https://project.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'fake-service-role-key-for-tests-only'};
const TOKEN = 'user-access-token-123';
const USER = '11111111-2222-4333-8444-555555555555';

const fakeRes = () => ({statusCode: 200, headers: {}, body: undefined,
  status(c) { this.statusCode = c; return this; }, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, json(b) { this.body = b; return this; }});

function fakeSupabase({user = {id: USER}, release = {transferred: ['t1'], deleted: ['t2']}, releaseError = null, deleteErrors = []} = {}) {
  const calls = [];
  const createClient = (url, key, opts) => {
    calls.push(['client', url, key, opts?.auth?.persistSession]);
    return {
      auth: {
        getUser: async token => { calls.push(['getUser', token]); return token === TOKEN && user ? {data: {user}, error: null} : {data: {user: null}, error: {message: 'invalid'}}; },
        admin: {deleteUser: async id => { calls.push(['deleteUser', id]); return {error: deleteErrors.shift() || null}; }},
      },
      rpc: async (name, args) => { calls.push(['rpc', name, args]); return {data: release, error: releaseError}; },
    };
  };
  return {calls, createClient};
}

const run = async ({method = 'POST', auth = 'Bearer ' + TOKEN, body = {confirm: true}, env = ENV, ...fake} = {}) => {
  const supa = fakeSupabase(fake);
  const res = fakeRes();
  await mod.createDeleteAccountHandler({env, createClient: supa.createClient})({method, headers: auth ? {authorization: auth} : {}, body}, res);
  return {res, calls: supa.calls};
};

test('delete account: hands teams over, then deletes the signed-in user, never echoing the token', async () => {
  const {res, calls} = await run();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {deleted: true, teamsTransferred: 1, teamsDeleted: 1});
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(calls.filter(c => c[0] !== 'client'), [
    ['getUser', TOKEN],
    ['rpc', 'release_account_for_deletion', {target_user: USER}],
    ['deleteUser', USER],
  ]);
  assert.deepEqual(calls[0], ['client', ENV.SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, false]);
  assert.ok(!JSON.stringify(res.body).includes(TOKEN));
});

test('delete account: refuses without POST, a valid session or an explicit confirmation', async () => {
  assert.equal((await run({method: 'GET'})).res.statusCode, 405);
  for (const auth of [null, 'Bearer ', 'Basic abc', 'Bearer wrong-token']) {
    const {res, calls} = await run({auth});
    assert.equal(res.statusCode, 401, String(auth));
    assert.ok(!calls.some(c => c[0] === 'rpc' || c[0] === 'deleteUser'));
  }
  for (const body of [{}, {confirm: 'yes'}, null, 'confirm']) {
    const {res, calls} = await run({body});
    assert.equal(res.statusCode, 400);
    assert.ok(!calls.some(c => c[0] === 'rpc' || c[0] === 'deleteUser'));
  }
});

test('delete account: is unavailable without server configuration', async () => {
  const {res, calls} = await run({env: {SUPABASE_URL: ENV.SUPABASE_URL}});
  assert.equal(res.statusCode, 503);
  assert.equal(calls.length, 0);
});

test('delete account: a failed handover never deletes the user', async () => {
  const {res, calls} = await run({releaseError: {message: 'db down'}});
  assert.equal(res.statusCode, 500);
  assert.ok(!calls.some(c => c[0] === 'deleteUser'));
  assert.doesNotMatch(JSON.stringify(res.body), /db down/);
});

test('delete account: if a team appeared meanwhile, hands over again and retries once', async () => {
  const fk = {message: 'violates foreign key constraint'};
  const ok = await run({deleteErrors: [fk]});
  assert.equal(ok.res.statusCode, 200);
  assert.equal(ok.calls.filter(c => c[0] === 'rpc').length, 2);
  assert.equal(ok.calls.filter(c => c[0] === 'deleteUser').length, 2);
  const bad = await run({deleteErrors: [fk, fk]});
  assert.equal(bad.res.statusCode, 500);
});
