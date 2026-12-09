// Growth limits (migration 016): one account cannot fill the database with teams, memberships,
// drafts or team-image suggestions. Limits raise SQLSTATE 54000 (program_limit_exceeded).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from './db-harness.js';

const db = await createDb();
test.after(() => db.close());

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const limitHit = (promise, message) =>
  assert.rejects(promise, error => error.code === '54000' && message.test(error.message));
const newTeam = async (owner, name = 'Team') => db.call(owner, 'create_scout_team', { team_name: name });
const count = async (sql, params) => (await db.query('service', sql, params))[0].n;

test('limits: a user owns at most 10 teams; deleting one frees a slot', async () => {
  const owner = await db.addUser();
  const teams = [];
  for (let i = 0; i < 10; i++) teams.push(await newTeam(owner, `T${i}`));
  await limitHit(newTeam(owner, 'Eleventh'), /at most 10 teams/);
  await db.call(owner, 'delete_scout_team', { target_team: teams[0].id });
  assert.ok(await newTeam(owner, 'Replacement'));
});

test('limits: a user belongs to at most 20 teams; rejoining a team they are in still works', async () => {
  const player = await db.addUser();
  const invites = [];
  for (let i = 0; i < 21; i++) invites.push((await newTeam(await db.addUser(), `Host${i}`)).invite_code);
  for (let i = 0; i < 20; i++) await db.call(player, 'join_scout_team', { invite_token: invites[i] });
  await limitHit(db.call(player, 'join_scout_team', { invite_token: invites[20] }), /at most 20 teams/);
  assert.ok(await db.call(player, 'join_scout_team', { invite_token: invites[0] }), 'rejoin is not a new membership');
});

test('limits: a team has at most 15 members', async () => {
  const team = await newTeam(await db.addUser());
  for (let i = 0; i < 14; i++) await db.call(await db.addUser(), 'join_scout_team', { invite_token: team.invite_code });
  await limitHit(db.call(await db.addUser(), 'join_scout_team', { invite_token: team.invite_code }), /team is full \(15 members\)/);
});

test('limits: a team keeps at most 100 drafts, finished ones are cleared first', async () => {
  const owner = await db.addUser();
  const team = await newTeam(owner);
  const drafts = [];
  for (let i = 0; i < 100; i++) drafts.push(await db.call(owner, 'create_team_draft', { target_team: team.id }));
  await limitHit(db.call(owner, 'create_team_draft', { target_team: team.id }), /at most 100 drafts/);

  // Oldest is completed, a newer one archived: the archived one goes first, history is kept longer.
  await db.db.query(`update public.team_drafts set status = 'completed' where id = $1`, [drafts[0].id]);
  await db.db.query(`update public.team_drafts set status = 'archived' where id = $1`, [drafts[3].id]);
  const fresh = await db.call(owner, 'create_team_draft', { target_team: team.id });
  assert.ok(fresh.id);
  assert.equal(await count('select count(*)::int as n from public.team_drafts where team_id = $1', [team.id]), 100);
  assert.equal(await count('select count(*)::int as n from public.team_drafts where id = $1', [drafts[3].id]), 0, 'archived cleared first');
  assert.equal(await count('select count(*)::int as n from public.team_drafts where id = $1', [drafts[0].id]), 1, 'completed kept while archived remain');
  await db.call(owner, 'create_team_draft', { target_team: team.id });
  assert.equal(await count('select count(*)::int as n from public.team_drafts where id = $1', [drafts[0].id]), 0, 'then the oldest completed');
  assert.equal(await count('select count(*)::int as n from public.team_drafts where id = $1', [drafts[5].id]), 1, 'active drafts are kept');
});

test('limits: a team keeps its newest 30 image suggestions, never the image in use', async () => {
  const owner = await db.addUser();
  const team = await newTeam(owner);
  const suggest = name => db.call(owner, 'suggest_team_identity',
    { target_team: team.id, suggestion: name, mime: 'image/png', encoded_image: PNG_1PX });
  const first = await suggest('First');
  await db.call(owner, 'set_scout_team_identity', { target_team: team.id, new_name: 'First', image_id: first });
  const second = await suggest('Second');
  for (let i = 0; i < 35; i++) await suggest(`S${i}`);

  assert.equal(await count('select count(*)::int as n from public.team_identity_suggestions where team_id = $1', [team.id]), 31,
    'newest 30 plus the image in use');
  assert.equal(await count('select count(*)::int as n from public.team_identity_suggestions where id = $1', [first]), 1, 'image in use is kept');
  assert.equal(await count('select count(*)::int as n from public.team_identity_suggestions where id = $1', [second]), 0, 'old unused suggestion is pruned');
  const [{ identity_image_id }] = await db.query('service', 'select identity_image_id from public.teams where id = $1', [team.id]);
  assert.equal(identity_image_id, first);
});
