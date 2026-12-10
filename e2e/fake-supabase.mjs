// A fake Supabase for the end-to-end tests, backed by the real migrated schema (PGlite).
// It answers the requests the app's supabase-js client makes:
//   /auth/v1/token, /auth/v1/user, /auth/v1/logout   email + password sign-in for test users
//   /rest/v1/rpc/<fn>                                  real database functions, as the signed-in user
//   /rest/v1/player_profiles, /rest/v1/team_drafts    simple PostgREST-style reads and upserts
// and /api/delete-account through the real handler, with its admin client pointed at this database.
// Access tokens are "user:<uuid>"; every request runs as that user under the real grants and RLS.
import {randomUUID} from 'node:crypto';
import {createDb} from '../tests/db-harness.js';
import {createDeleteAccountHandler} from '../api/delete-account.js';

export const SUPABASE_HOST = 'e2e-test.supabase.co';
const IDENT = /^[a-z_]+$/;
const TABLES = new Set(['player_profiles', 'team_drafts']);

export async function createFakeSupabase() {
  const db = await createDb();
  const accounts = new Map(); // email -> {id, password}

  async function addAccount(email, password = 'test-password-123') {
    const id = await db.addUser(email);
    accounts.set(email, {id, password});
    return id;
  }
  const userFor = token => (token?.startsWith('user:') ? token.slice(5) : null);
  const session = (id, email) => ({
    access_token: 'user:' + id, refresh_token: 'refresh:' + id, token_type: 'bearer',
    expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {id, email, aud: 'authenticated', role: 'authenticated', app_metadata: {provider: 'email'}, user_metadata: {}},
  });
  const json = (status, body) => ({status, contentType: 'application/json', body: JSON.stringify(body)});

  async function exists(id) {
    return (await db.db.query('select 1 from auth.users where id = $1', [id])).rows.length > 0;
  }

  async function auth(path, request, url) {
    const body = request.postDataJSON?.() || {};
    if (path === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const id = String(body.refresh_token || '').replace(/^refresh:/, '');
        if (!(await exists(id))) return json(400, {error: 'invalid_grant', error_description: 'Invalid Refresh Token'});
        const email = [...accounts].find(([, a]) => a.id === id)?.[0];
        return json(200, session(id, email));
      }
      const account = accounts.get(body.email);
      if (!account || account.password !== body.password || !(await exists(account.id))) {
        return json(400, {error: 'invalid_grant', error_description: 'Invalid login credentials'});
      }
      return json(200, session(account.id, body.email));
    }
    const who = userFor(request.headers().authorization?.replace(/^Bearer /, ''));
    if (path === '/auth/v1/user') {
      if (!who || !(await exists(who))) return json(401, {message: 'User not found'});
      const email = [...accounts].find(([, a]) => a.id === who)?.[0];
      return json(200, session(who, email).user);
    }
    if (path === '/auth/v1/logout') return {status: 204, body: ''};
    return json(404, {message: 'Not faked: ' + path});
  }

  async function rest(path, request, url) {
    const who = userFor(request.headers().authorization?.replace(/^Bearer /, ''));
    const rpc = path.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (rpc) {
      try { return json(200, await db.call(who, rpc[1], request.postDataJSON?.() || {})); }
      catch (error) { return json(400, {code: error.code, message: error.message, details: null, hint: null}); }
    }
    const table = path.match(/^\/rest\/v1\/([a-z_]+)$/)?.[1];
    if (!TABLES.has(table)) return json(404, {message: 'Not faked: ' + path});
    const single = /vnd\.pgrst\.object/.test(request.headers().accept || '');
    try {
      let rows;
      if (request.method() === 'GET') {
        const where = [], params = [];
        for (const [key, value] of url.searchParams) {
          if (['select', 'order', 'limit'].includes(key)) continue;
          if (!IDENT.test(key) || !value.startsWith('eq.')) return json(400, {message: 'Unsupported filter ' + key});
          params.push(value.slice(3)); where.push(`${key}::text = $${params.length}`);
        }
        const [orderColumn, direction] = (url.searchParams.get('order') || '').split('.');
        const order = IDENT.test(orderColumn || '') ? ` order by ${orderColumn} ${direction === 'desc' ? 'desc' : 'asc'}` : '';
        const limit = Number(url.searchParams.get('limit')) > 0 ? ` limit ${Number(url.searchParams.get('limit'))}` : '';
        rows = await db.query(who, `select * from public.${table}${where.length ? ' where ' + where.join(' and ') : ''}${order}${limit}`, params);
      } else if (request.method() === 'POST' && table === 'player_profiles') {
        const input = [].concat(request.postDataJSON())[0];
        const columns = Object.keys(input).filter(key => IDENT.test(key));
        const values = columns.map(key => (input[key] !== null && typeof input[key] === 'object' && !Array.isArray(input[key]) ? JSON.stringify(input[key]) : input[key]));
        const updates = columns.filter(c => c !== 'user_id').map(c => `${c} = excluded.${c}`).join(', ');
        rows = await db.query(who, `insert into public.player_profiles (${columns.join(', ')}) values (${columns.map((_, i) => '$' + (i + 1)).join(', ')})
          on conflict (user_id) do update set ${updates} returning *`, values);
      } else return json(405, {message: 'Not faked'});
      if (!single) return json(200, rows);
      if (rows.length !== 1) return json(406, {code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: 'The result contains ' + rows.length + ' rows', hint: null});
      return json(200, rows[0]);
    } catch (error) {
      return json(400, {code: error.code, message: error.message, details: null, hint: null});
    }
  }

  // The real /api/delete-account handler; its "admin" client works on this database.
  const deleteHandler = createDeleteAccountHandler({
    env: {SUPABASE_URL: 'https://' + SUPABASE_HOST, SUPABASE_SERVICE_ROLE_KEY: 'e2e-service-role'},
    createClient: () => ({
      auth: {
        getUser: async token => (userFor(token) && (await exists(userFor(token))) ? {data: {user: {id: userFor(token)}}, error: null} : {data: {user: null}, error: {message: 'invalid'}}),
        admin: {deleteUser: async id => { try { await db.db.query('delete from auth.users where id = $1', [id]); return {error: null}; } catch (error) { return {error}; } }},
      },
      rpc: async (name, args) => { try { return {data: await db.call('service', name, args), error: null}; } catch (error) { return {data: null, error}; } },
    }),
  });
  async function deleteAccount(request) {
    let out = {status: 500, body: {}};
    const res = {setHeader() {}, status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; }};
    await deleteHandler({method: request.method(), headers: request.headers(), body: request.postDataJSON?.()}, res);
    return json(out.status, out.body);
  }

  /** Route handler for a Playwright context: Supabase calls and /api/delete-account. */
  async function handle(route) {
    const request = route.request(), url = new URL(request.url());
    const cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS'};
    if (request.method() === 'OPTIONS' && url.host === SUPABASE_HOST) return route.fulfill({status: 204, headers: cors, body: ''});
    let reply;
    if (url.host === SUPABASE_HOST && url.pathname.startsWith('/auth/')) reply = await auth(url.pathname, request, url);
    else if (url.host === SUPABASE_HOST && url.pathname.startsWith('/rest/')) reply = await rest(url.pathname, request, url);
    else if (url.pathname === '/api/delete-account') reply = await deleteAccount(request);
    else return route.fallback();
    return route.fulfill({...reply, headers: cors});
  }

  return {db, addAccount, handle, newEmail: () => `${randomUUID()}@e2e.test`, close: () => db.close()};
}
