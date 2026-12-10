// Account deletion (migration 018): before the auth user is deleted, the server hands every team
// the user owns to its longest-standing member (new invite code), or deletes the team when no one
// else is in it. Only the server (service_role) may call it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from './db-harness.js';

const db = await createDb();
test.after(() => db.close());

const release = who => db.call('service', 'release_account_for_deletion', { target_user: who });
const deleteAuthUser = id => db.db.query('delete from auth.users where id = $1', [id]);
const teamRow = async id => (await db.query('service', 'select owner_user_id from public.teams where id = $1', [id]))[0];
const inviteCode = async id => (await db.query('service', 'select invite_code from public.team_invites where team_id = $1', [id]))[0]?.invite_code;

test('account deletion: an owned team goes to the member who joined first, with a new invite code', async () => {
  const owner = await db.addUser(), first = await db.addUser(), second = await db.addUser();
  const team = await db.call(owner, 'create_scout_team', { team_name: 'Handover' });
  await db.call(first, 'join_scout_team', { invite_token: team.invite_code });
  await db.call(second, 'join_scout_team', { invite_token: team.invite_code });
  const draft = await db.call(owner, 'create_team_draft', { target_team: team.id });

  const result = await release(owner);
  assert.deepEqual(result, { transferred: [team.id], deleted: [] });
  assert.equal((await teamRow(team.id)).owner_user_id, first);
  assert.notEqual(await inviteCode(team.id), team.invite_code, 'the leaving owner knew the old code');

  await deleteAuthUser(owner);
  assert.equal((await db.call(first, 'load_team_roster', { target_team: team.id })).length, 2);
  const [row] = await db.query(first, 'select drafter_user_id from public.team_drafts where id = $1', [draft.id]);
  assert.equal(row.drafter_user_id, null, 'the draft stays, its seat is freed');
  await db.call(first, 'renew_scout_team_invite', { target_team: team.id }); // new owner has owner rights
});

test('account deletion: a team with nobody else in it is deleted', async () => {
  const owner = await db.addUser();
  const team = await db.call(owner, 'create_scout_team', { team_name: 'Solo' });
  assert.deepEqual(await release(owner), { transferred: [], deleted: [team.id] });
  assert.equal(await teamRow(team.id), undefined);
  await deleteAuthUser(owner);
});

test('account deletion: a plain member keeps nothing behind and the team is untouched', async () => {
  const owner = await db.addUser(), member = await db.addUser();
  const team = await db.call(owner, 'create_scout_team', { team_name: 'Stay' });
  await db.call(member, 'join_scout_team', { invite_token: team.invite_code });
  assert.deepEqual(await release(member), { transferred: [], deleted: [] });
  await deleteAuthUser(member);
  assert.equal((await teamRow(team.id)).owner_user_id, owner);
  assert.equal((await db.call(owner, 'load_team_roster', { target_team: team.id })).length, 1);
});

test('account deletion: only the server may hand over teams', async () => {
  const owner = await db.addUser();
  await db.call(owner, 'create_scout_team', { team_name: 'Mine' });
  for (const who of [owner, null]) {
    await assert.rejects(db.call(who, 'release_account_for_deletion', { target_user: owner }), error => error.code === '42501');
  }
});
