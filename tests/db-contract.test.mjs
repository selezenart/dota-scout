// Contract test: the real web/backend.js (with the real Supabase client) talks to the real
// migrated schema. fetch is stubbed to act like PostgREST: /rest/v1/rpc/<fn> runs public.<fn>
// with the JSON body as named arguments, as the signed-in user. A renamed function or argument
// on either side fails here instead of in production.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createBackend } from '../web/backend.js';
import { createDb } from './db-harness.js';

const db = await createDb();
test.after(() => db.close());

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Every RPC name web/backend.js can send, including both sides of `a ? 'x' : 'y'`. */
function rpcNamesInBackend() {
  const src = readFileSync(new URL('../web/backend.js', import.meta.url), 'utf8');
  const names = new Set();
  for (const m of src.matchAll(/\b(?:rpc|accountRpc)\(\s*([^,)]*?)\s*[,)]/g)) {
    const quoted = [...m[1].matchAll(/'([a-z_]+)'/g)].map(q => q[1]);
    // The two wrappers forward their `name` parameter; every other call must spell the name out,
    // otherwise this test could not know which function it reaches.
    if (!quoted.length && m[1] !== 'name') throw new Error(`RPC name is not a string literal: ${m[0]}`);
    quoted.forEach(n => names.add(n));
  }
  return names;
}

function stubSupabase(t) {
  const usersByEmail = new Map();
  const called = new Set();
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(input);
    const token = new Headers(options.headers).get('Authorization')?.replace(/^Bearer /, '');
    const who = token?.startsWith('user:') ? token.slice(5) : null;
    if (url.pathname === '/auth/v1/token') {
      const { email } = JSON.parse(options.body);
      const id = usersByEmail.get(email);
      return json({ access_token: `user:${id}`, refresh_token: `refresh:${id}`, token_type: 'bearer',
        expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id, email, aud: 'authenticated' } });
    }
    if (url.pathname === '/auth/v1/user') return who ? json({ id: who, aud: 'authenticated' }) : json({ message: 'no user' }, 401);
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (!rpc) return json({ message: `unexpected request ${url.pathname}` }, 404);
    called.add(rpc[1]);
    try {
      return json(await db.call(who, rpc[1], options.body ? JSON.parse(options.body) : {}));
    } catch (error) {
      return json({ code: error.code, message: error.message, details: null, hint: null }, 400);
    }
  });
  return {
    called,
    async signedIn() {
      const email = `${randomUUID()}@test.local`;
      const id = await db.addUser(email);
      usersByEmail.set(email, id);
      const backend = createBackend({ supabaseUrl: 'https://project.supabase.test', supabaseAnonKey: 'fixture-publishable-key' });
      await backend.signIn(email, 'fixture-password');
      return { id, backend };
    },
  };
}

test('db contract: every RPC that web/backend.js sends exists with matching argument names', async t => {
  const supabase = stubSupabase(t);
  const owner = await supabase.signedIn();
  const mate = await supabase.signedIn();
  const { backend: ob } = owner;
  const { backend: mb } = mate;

  // Teams and invites
  const team = await ob.createTeam('  Contract Five  ');
  assert.equal(team.name, 'Contract Five');
  assert.ok(await mb.previewTeamInvitation(team.invite_code));
  await mb.joinTeam(team.invite_code, mate.id);
  assert.deepEqual((await mb.listTeams()).map(x => x.id), [team.id]);
  assert.equal((await ob.loadRoster(team.id)).length, 2);

  // Drafts
  let draft = await ob.createDraft(team.id);
  draft = await ob.mutateDraft(draft.id, draft.revision, 'append', { heroId: 1, mode: 'ourBan' });
  assert.equal(draft.state.actions.length, 1);
  // Database errors reach the app as Supabase error objects carrying the SQL errcode.
  await assert.rejects(mb.mutateDraft(draft.id, draft.revision, 'claim'),
    error => error.code === '42501' && /already drafter/.test(error.message));

  // Battle Cup (team and open)
  const { rows: [{ next }] } = await db.db.query('select public.scout_next_battle_cup() as next');
  const eventAt = new Date(next).toISOString();
  await mb.listBattleCup(team.id);
  await mb.saveBattleCup(team.id, eventAt, 1, [1, 2], mate.id);
  await mb.cancelBattleCup(team.id, eventAt, mate.id);
  await mb.listBattleCup('');
  await mb.saveBattleCup('', eventAt, 1, [3], mate.id);
  await mb.cancelBattleCup('', eventAt, mate.id);

  // Team identity
  await mb.suggestTeamIdentity(team.id, 'Dire Wolves', 'image/png', PNG_1PX, mate.id);
  const [suggestion] = await ob.listTeamIdentity(team.id);
  assert.ok(suggestion?.id, 'suggestion listed with an id');
  assert.ok(await ob.getTeamIdentityImage(suggestion.id));
  await ob.setTeamIdentity(team.id, 'Dire Wolves', suggestion.id, owner.id);

  // Enemy scouting
  await mb.saveEnemyMatch(team.id, 7000000001, { radiantWin: true }, 'dire', ['123']);
  await mb.setEnemyMatchSide(team.id, 7000000001, 'radiant');
  assert.equal((await mb.listEnemyMatches(team.id)).length, 1);
  await ob.recordEnemySightings(team.id, 'match:7000000001', [{ accountId: '123', heroId: 1 }]);
  assert.equal((await mb.listEnemySightings(team.id)).length, 1);

  // Membership changes
  await ob.renewTeamInvite(team.id, owner.id);
  const third = await supabase.signedIn();
  const [{ invite_code: fresh }] = await db.query(owner.id, 'select invite_code from public.team_invites where team_id = $1', [team.id]);
  await third.backend.joinTeam(fresh);
  await ob.removeTeamMember(team.id, third.id, owner.id);
  await mb.leaveTeam(team.id, mate.id);
  assert.deepEqual(await mb.listTeams(), []);
  await ob.deleteTeam(team.id, owner.id);
  assert.deepEqual(await ob.listTeams(), []);

  const expected = rpcNamesInBackend();
  assert.ok(expected.size >= 25, `found only ${expected.size} RPC names in web/backend.js`);
  const missing = [...expected].filter(name => !supabase.called.has(name)).sort();
  assert.deepEqual(missing, [], 'every RPC in web/backend.js is exercised against the real schema');
});

test('db contract: server-side RPC names used by api/ exist with matching arguments', () => {
  const src = readFileSync(new URL('../api/steam.js', import.meta.url), 'utf8');
  const calls = [...src.matchAll(/\.rpc\(\s*'([a-z_]+)'\s*,\s*\{\s*([a-z_]+)\s*:/g)];
  assert.ok(calls.length > 0);
  for (const [, name, arg] of calls) {
    assert.ok(db.signatures.has(name), `${name} missing from migrations`);
    assert.ok(db.signatures.get(name).args.has(arg), `${name} has no argument ${arg}`);
  }
});
