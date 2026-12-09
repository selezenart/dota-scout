// Real Postgres (PGlite, in-process WASM) with the Supabase pieces our migrations rely on:
// the anon/authenticated/service_role roles, Supabase's default grants, auth.users and auth.uid().
// Every migration in supabase/migrations is applied in order, so tests run against the final schema.
// Not modelled: hosted `postgres` is not a superuser, the `extensions` schema, and the `authenticator`
// role switch. Migrations touching extensions or object ownership still need the live check in AGENTS.md.
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);

// Mirrors what a fresh Supabase project has before our migrations run.
const SUPABASE_SHIM = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text unique, raw_user_meta_data jsonb not null default '{}'::jsonb, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

export const migrationFiles = () => readdirSync(MIGRATIONS).filter(f => /^\d+_.*\.sql$/.test(f)).sort();

/** Error shaped like the PostgREST error body Supabase returns ({code, message}). */
export class DbError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export async function createDb() {
  const db = new PGlite();
  await db.exec(SUPABASE_SHIM);
  for (const file of migrationFiles()) {
    try { await db.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8')); }
    catch (error) { throw new Error(`${file}: ${error.message}`); }
  }
  const signatures = await loadSignatures(db);

  /** Adds an auth user and returns its id. */
  async function addUser(email = `${randomUUID()}@test.local`) {
    const id = randomUUID();
    await db.query('insert into auth.users(id, email) values ($1, $2)', [id, email]);
    return id;
  }

  /**
   * Runs `work(tx)` as a request from `who`: a user id (role authenticated), null (anon) or 'service'.
   * Like PostgREST, each request is one transaction with role and JWT claims set locally.
   */
  async function as(who, work) {
    return db.transaction(async tx => {
      const role = who === 'service' ? 'service_role' : who ? 'authenticated' : 'anon';
      const claims = who && who !== 'service' ? { sub: who, role } : { role };
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      await tx.exec(`set local role ${role}`);
      return work(tx);
    });
  }

  /** Plain SQL as `who`; returns rows. */
  async function query(who, sql, params = []) {
    try { return (await as(who, tx => tx.query(sql, params))).rows; }
    catch (error) { throw toDbError(error); }
  }

  /**
   * Calls public.<fn>(...) with named arguments, the way PostgREST does for /rest/v1/rpc/<fn>.
   * Unknown function or argument names fail with PGRST202, as on the hosted API.
   */
  async function call(who, fn, args = {}) {
    const sig = signatures.get(fn);
    if (!sig) throw new DbError('PGRST202', `Could not find the function public.${fn}`);
    const names = Object.keys(args);
    const unknown = names.filter(n => !sig.args.has(n));
    const missing = [...sig.args].filter(([n, a]) => !a.optional && !names.includes(n)).map(([n]) => n);
    if (unknown.length || missing.length) {
      throw new DbError('PGRST202', `public.${fn}: unknown [${unknown}] missing [${missing}]`);
    }
    const params = names.map(n => encode(args[n], sig.args.get(n).type));
    const list = names.map((n, i) => `${n} => $${i + 1}::${sig.args.get(n).type}`).join(', ');
    const sql = `select to_jsonb(r) as j from public.${fn}(${list}) r`;
    let rows;
    try { rows = (await as(who, tx => tx.query(sql, params))).rows; }
    catch (error) { throw toDbError(error); }
    // `r` is the row for composite returns and the plain value for scalar ones, so j is already the result.
    const values = rows.map(({ j }) => j ?? null);
    if (sig.returnsSet) return values;
    if (sig.composite && values[0] && Object.values(values[0]).every(v => v === null)) return null;
    return values[0] ?? null;
  }

  return { db, addUser, as, query, call, signatures, close: () => db.close() };
}

async function loadSignatures(db) {
  const { rows } = await db.query(`
    select p.proname as name, p.proretset as set, t.typtype = 'c' as composite, p.pronargdefaults as defaults,
           coalesce(p.proargnames, '{}') as argnames,
           array(select format_type(x, null) from unnest(p.proargtypes) x) as argtypes
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype
    where n.nspname = 'public'`);
  const map = new Map();
  for (const r of rows) {
    const args = new Map();
    r.argtypes.forEach((type, i) => {
      args.set(r.argnames[i], { type, optional: i >= r.argtypes.length - r.defaults });
    });
    map.set(r.name, { args, returnsSet: r.set, composite: r.composite });
  }
  return map;
}

function encode(value, type) {
  if (value === null || value === undefined) return null;
  if (type === 'jsonb' || type === 'json') return JSON.stringify(value);
  return value;
}

function toDbError(error) {
  return error instanceof DbError ? error : new DbError(error.code || 'XX000', error.message);
}

/** A valid draft action for turn `index` (0-based) when we have first pick. */
export function draftAction(index, heroId) {
  const sequence = ['AB','AB','BB','BB','AB','BB','BB','AP','BP','AB','AB','BB','BP','AP','AP','BP','BP','AP','AB','BB','AB','BB','AP','BP'];
  const step = sequence[index];
  return { heroId, mode: (step[0] === 'A' ? 'our' : 'enemy') + (step[1] === 'P' ? 'Pick' : 'Ban') };
}
