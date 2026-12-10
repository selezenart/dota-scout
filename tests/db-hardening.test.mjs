// Migration 017: small database hardening from the 2026-12-09 review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from './db-harness.js';

const db = await createDb();
test.after(() => db.close());

test('hardening: assigning a malformed user id is a clear validation error, not a cast error', async () => {
  const owner = await db.addUser();
  const team = await db.call(owner, 'create_scout_team', { team_name: 'Hardening' });
  const draft = await db.call(owner, 'create_team_draft', { target_team: team.id });
  await assert.rejects(
    db.call(owner, 'mutate_team_draft', { draft_id: draft.id, expected_revision: draft.revision, operation: 'assign', payload: { userId: 'not-a-uuid' } }),
    error => error.code === '22023' && /active teammate/.test(error.message));
});

test('hardening: foreign keys to auth.users that are searched or cascaded have a leading index', async () => {
  const rows = await db.query('service', `
    select t.relname || '(' || a.attname || ')' as fk
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'auth.users'::regclass and n.nspname = 'public'
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])
    order by 1`);
  assert.deepEqual(rows.map(r => r.fk), []);
});

test('hardening: an outsider gets a membership error from Battle Cup writes', async () => {
  const team = await db.call(await db.addUser(), 'create_scout_team', { team_name: 'Cup' });
  const outsider = await db.addUser();
  const { rows: [{ next }] } = await db.db.query('select public.scout_next_battle_cup() as next');
  for (const [fn, args] of [['save_battle_cup', { target_slot: 1, chosen_positions: [1] }], ['cancel_battle_cup', {}]]) {
    await assert.rejects(db.call(outsider, fn, { target_team: team.id, event_time: new Date(next).toISOString(), ...args }),
      error => error.code === '42501', fn);
  }
});
