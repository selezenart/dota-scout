// Runs the real migrations in an in-process Postgres and calls the RPCs as different users.
// Covers the AGENTS.md database checks: drafter claims, follower denial, stale revisions,
// outsider isolation, invite rotation, and that only the intended grants exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, draftAction } from './db-harness.js';

const db = await createDb();
test.after(() => db.close());

const code = error => error.code;
const rejectsWith = (promise, errcode, message) =>
  assert.rejects(promise, error => code(error) === errcode && (!message || message.test(error.message)));

async function teamWith(memberCount = 1) {
  const owner = await db.addUser();
  const team = await db.call(owner, 'create_scout_team', { team_name: 'Radiant Five' });
  const members = [];
  for (let i = 0; i < memberCount; i++) {
    const member = await db.addUser();
    await db.call(member, 'join_scout_team', { invite_token: team.invite_code });
    members.push(member);
  }
  return { owner, team, members };
}

test('db: only the intended functions are callable by anon, and helpers stay private', async () => {
  const rows = await db.query('service', `
    select p.proname as name,
           has_function_privilege('anon', p.oid, 'execute') as anon,
           has_function_privilege('authenticated', p.oid, 'execute') as authed
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1`);
  assert.deepEqual(rows.filter(r => r.anon).map(r => r.name), ['get_team_identity_image', 'preview_scout_team_invite']);
  assert.deepEqual(rows.filter(r => !r.authed).map(r => r.name),
    ['consume_steam_auth_nonce', 'release_account_for_deletion', 'scout_next_battle_cup', 'scout_validate_draft']);
});

test('db: every public table has RLS on and clients cannot write tables directly', async () => {
  const tables = await db.query('service', `
    select c.relname as name, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' order by 1`);
  assert.ok(tables.length >= 12);
  assert.deepEqual(tables.filter(t => !t.rls).map(t => t.name), []);
  const writable = await db.query('service', `
    select c.relname || ':' || ro || ':' || pr as grant
    from pg_class c join pg_namespace n on n.oid = c.relnamespace,
         unnest(array['insert','update','delete']) pr, unnest(array['anon','authenticated']) ro
    where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege(ro, c.oid, pr) order by 1`);
  // Only a user's own profile row is written directly (guarded by profile_insert/profile_update policies).
  assert.deepEqual(writable.map(r => r.grant),
    ['player_profiles:authenticated:insert', 'player_profiles:authenticated:update']);
  const user = await db.addUser();
  await rejectsWith(db.query(user, `insert into public.teams(name, owner_user_id) values ('x', $1)`, [user]), '42501');
});

test('db: anonymous callers cannot create or join teams', async () => {
  const { team } = await teamWith();
  await rejectsWith(db.call(null, 'create_scout_team', { team_name: 'Anon' }), '42501');
  await rejectsWith(db.call(null, 'join_scout_team', { invite_token: team.invite_code }), '42501');
});

test('db: an outsider cannot see or touch another team', async () => {
  const { owner, team, members: [member] } = await teamWith(1);
  const draft = await db.call(owner, 'create_team_draft', { target_team: team.id });
  const outsider = await db.addUser();

  for (const table of ['teams', 'team_members', 'team_invites', 'team_drafts']) {
    assert.deepEqual(await db.query(outsider, `select * from public.${table}`), [], `${table} leaked`);
  }
  assert.deepEqual(await db.call(outsider, 'list_my_teams'), []);
  await assert.rejects(db.call(outsider, 'load_team_roster', { target_team: team.id }));
  await rejectsWith(db.call(outsider, 'mutate_team_draft',
    { draft_id: draft.id, expected_revision: draft.revision, operation: 'claim' }), '42501', /Draft unavailable/);
  await assert.rejects(db.call(outsider, 'create_team_draft', { target_team: team.id }));
  await db.call(member, 'save_enemy_match',
    { target_team: team.id, target_match: 7000000001, match_summary: { radiantWin: true }, side: 'dire', context_ids: ['123'] });
  await db.call(owner, 'record_enemy_sightings',
    { target_team: team.id, game_key: 'match:7000000001', entries: [{ accountId: '123', heroId: 1 }], entry_source: 'manual' });
  assert.equal((await db.call(member, 'list_enemy_matches', { target_team: team.id })).length, 1);
  assert.equal((await db.call(member, 'list_enemy_sightings', { target_team: team.id })).length, 1);
  // Team-scoped lists answer an outsider with nothing rather than an error.
  assert.deepEqual(await db.call(outsider, 'list_enemy_matches', { target_team: team.id }), []);
  assert.deepEqual(await db.call(outsider, 'list_enemy_sightings', { target_team: team.id }), []);
  assert.deepEqual(await db.call(outsider, 'list_team_identity', { target_team: team.id }), []);
  await rejectsWith(db.call(outsider, 'save_enemy_match',
    { target_team: team.id, target_match: 7000000002, match_summary: {}, side: null, context_ids: [] }), '42501');
  await assert.rejects(db.call(outsider, 'get_battle_cup', { target_team: team.id }));

  // Members see their own team, but only the owner sees the invite code.
  assert.equal((await db.query(member, 'select * from public.teams')).length, 1);
  assert.equal((await db.call(member, 'load_team_roster', { target_team: team.id })).length, 2);
  assert.deepEqual(await db.query(member, 'select * from public.team_invites'), []);
  assert.equal((await db.query(owner, 'select * from public.team_invites')).length, 1);
});

test('db: invite preview works for anon, bad and unknown codes are rejected', async () => {
  const { team } = await teamWith();
  const preview = await db.call(null, 'preview_scout_team_invite', { invite_token: team.invite_code });
  assert.ok(preview, 'preview returns the team');
  const user = await db.addUser();
  await rejectsWith(db.call(user, 'join_scout_team', { invite_token: 'not-hex' }), '22023');
  await rejectsWith(db.call(user, 'join_scout_team', { invite_token: 'f'.repeat(64) }), '22023');
});

test('db: one drafter at a time, followers are read-only, owner can reassign', async () => {
  const { owner, team, members: [alice, bob] } = await teamWith(2);
  let draft = await db.call(owner, 'create_team_draft', { target_team: team.id });
  const mutate = (who, operation, payload = {}) =>
    db.call(who, 'mutate_team_draft', { draft_id: draft.id, expected_revision: draft.revision, operation, payload });
  assert.equal(draft.drafter_user_id, owner, 'the creator starts as drafter');
  await rejectsWith(mutate(alice, 'claim'), '42501', /already drafter/);
  draft = await mutate(owner, 'release');

  draft = await mutate(alice, 'claim');
  assert.equal(draft.drafter_user_id, alice);
  await rejectsWith(mutate(bob, 'claim'), '42501', /already drafter/);
  await rejectsWith(mutate(owner, 'append', draftAction(0, 1)), '42501', /current drafter/);
  await rejectsWith(mutate(bob, 'append', draftAction(0, 1)), '42501', /current drafter/);

  draft = await mutate(alice, 'append', draftAction(0, 1));
  assert.equal(draft.state.actions.length, 1);
  await rejectsWith(mutate(bob, 'undo'), '42501', /current drafter/);
  await rejectsWith(mutate(bob, 'release'), '42501', /drafter or owner/);
  await rejectsWith(mutate(alice, 'assign', { userId: bob }), '42501', /team owner/);

  draft = await mutate(owner, 'assign', { userId: bob });
  assert.equal(draft.drafter_user_id, bob);
  draft = await mutate(bob, 'append', draftAction(1, 2));
  assert.deepEqual(draft.state.actions.map(a => a.heroId), [1, 2]);
  draft = await mutate(owner, 'release');
  assert.equal(draft.drafter_user_id, null);
});

// PGlite has one connection, so these two requests run one after the other. This proves the
// revision check and the single winner; the `for update` lock under truly parallel connections
// is still covered by the live two-session check in AGENTS.md.
test('db: two claims on the same revision — the second is a revision conflict', async () => {
  const { owner, team, members: [alice, bob] } = await teamWith(2);
  const created = await db.call(owner, 'create_team_draft', { target_team: team.id });
  const draft = await db.call(owner, 'mutate_team_draft',
    { draft_id: created.id, expected_revision: created.revision, operation: 'release' });
  const claim = who => db.call(who, 'mutate_team_draft',
    { draft_id: draft.id, expected_revision: draft.revision, operation: 'claim' });
  const results = await Promise.allSettled([claim(alice), claim(bob)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const lost = results.find(r => r.status === 'rejected');
  assert.equal(lost.reason.code, 'PT409');
  const [row] = await db.query(owner, 'select drafter_user_id, revision from public.team_drafts where id = $1', [draft.id]);
  assert.equal(row.revision, draft.revision + 1);
  assert.ok([alice, bob].includes(row.drafter_user_id));
});

test('db: stale revisions and invalid draft states are rejected without changing the draft', async () => {
  const { owner, team } = await teamWith();
  let draft = await db.call(owner, 'create_team_draft', { target_team: team.id });
  const at = (revision, operation, payload = {}) =>
    db.call(owner, 'mutate_team_draft', { draft_id: draft.id, expected_revision: revision, operation, payload });
  assert.equal(draft.drafter_user_id, owner);
  await rejectsWith(at(draft.revision - 1, 'append', draftAction(0, 1)), 'PT409');
  await rejectsWith(at(draft.revision, 'append', { heroId: 1, mode: 'ourPick' }), '22023', /current draft turn/);
  draft = await at(draft.revision, 'append', draftAction(0, 1));
  await rejectsWith(at(draft.revision, 'append', draftAction(1, 1)), '22023', /Duplicate/);
  await rejectsWith(at(draft.revision, 'set_state', { actions: [] }), '22023', /cannot be patched/);
  await rejectsWith(at(draft.revision, 'teleport'), '22023', /Unknown draft operation/);
  const [row] = await db.query(owner, 'select revision, state from public.team_drafts where id = $1', [draft.id]);
  assert.equal(row.revision, draft.revision);
  assert.deepEqual(row.state.actions, [draftAction(0, 1)]);
});

test('db: profiles — own row is writable, teammates can read it, outsiders cannot', async () => {
  const { owner, members: [alice] } = await teamWith(1);
  const outsider = await db.addUser();
  // Same statement shape as backend.saveProfile: upsert on user_id.
  const upsert = (who, userId, name) => db.query(who, `
    insert into public.player_profiles(user_id, display_name) values ($1, $2)
    on conflict (user_id) do update set display_name = excluded.display_name, updated_at = now()
    returning user_id, display_name`, [userId, name]);
  assert.deepEqual(await upsert(alice, alice, 'Alice'), [{ user_id: alice, display_name: 'Alice' }]);
  assert.deepEqual(await upsert(alice, alice, 'Alice 2'), [{ user_id: alice, display_name: 'Alice 2' }]);
  await rejectsWith(upsert(alice, owner, 'Not Alice'), '42501');
  assert.deepEqual(await db.query(alice, `update public.player_profiles set display_name = 'x' where user_id = $1 returning 1`, [owner]), []);
  await rejectsWith(upsert(null, alice, 'anon'), '42501');

  assert.equal((await db.query(owner, 'select display_name from public.player_profiles where user_id = $1', [alice]))[0]?.display_name, 'Alice 2');
  assert.deepEqual(await db.query(outsider, 'select * from public.player_profiles where user_id = $1', [alice]), []);
});

test('db: removing a member rotates the invite and cuts their access', async () => {
  const { owner, team, members: [alice, bob] } = await teamWith(2);
  const draft = await db.call(owner, 'create_team_draft', { target_team: team.id });
  await rejectsWith(db.call(alice, 'remove_scout_team_member', { target_team: team.id, target_user: bob }), '42501');

  await db.call(owner, 'remove_scout_team_member', { target_team: team.id, target_user: bob });
  assert.deepEqual(await db.query(bob, 'select * from public.teams'), []);
  assert.deepEqual(await db.query(bob, 'select * from public.team_drafts'), []);
  await rejectsWith(db.call(bob, 'mutate_team_draft',
    { draft_id: draft.id, expected_revision: draft.revision, operation: 'claim' }), '42501');
  await rejectsWith(db.call(bob, 'join_scout_team', { invite_token: team.invite_code }), '22023', /Invalid or expired/);

  const [{ invite_code: fresh }] = await db.query(owner, 'select invite_code from public.team_invites where team_id = $1', [team.id]);
  assert.notEqual(fresh, team.invite_code);
  assert.equal((await db.call(alice, 'load_team_roster', { target_team: team.id })).length, 2);
});

test('db: only the owner renews the invite; the old code stops working', async () => {
  const { owner, team, members: [alice] } = await teamWith(1);
  await rejectsWith(db.call(alice, 'renew_scout_team_invite', { target_team: team.id }), '42501');
  await db.call(owner, 'renew_scout_team_invite', { target_team: team.id });
  const late = await db.addUser();
  await rejectsWith(db.call(late, 'join_scout_team', { invite_token: team.invite_code }), '22023');
});

test('db: leaving drops access; only the owner deletes the team and its data', async () => {
  const { owner, team, members: [alice, bob] } = await teamWith(2);
  await db.call(owner, 'create_team_draft', { target_team: team.id });
  await db.call(alice, 'leave_scout_team', { target_team: team.id });
  assert.deepEqual(await db.call(alice, 'list_my_teams'), []);
  await assert.rejects(db.call(alice, 'load_team_roster', { target_team: team.id }));

  await rejectsWith(db.call(bob, 'delete_scout_team', { target_team: team.id }), '42501');
  await db.call(owner, 'delete_scout_team', { target_team: team.id });
  for (const table of ['teams', 'team_members', 'team_invites', 'team_drafts']) {
    const [{ n }] = await db.query('service', `select count(*)::int as n from public.${table} where ${table === 'teams' ? 'id' : 'team_id'} = $1`, [team.id]);
    assert.equal(n, 0, `${table} left behind`);
  }
});
