// Deletes the signed-in user's account. The request carries the user's own access token
// (Authorization: Bearer …) and {"confirm": true}; a cookie alone never deletes anything.
// Teams the user owns go to their longest-standing member first (or are deleted when nobody
// else is in them), via public.release_account_for_deletion, because teams.owner_user_id
// blocks deleting an owner. Then the auth user is deleted with the Supabase admin API, and the
// database's foreign keys remove or unlink the rest.
import {createClient as supabaseClient} from '@supabase/supabase-js';

const bearer = header => {
  const match = /^Bearer (\S+)$/.exec(String(header || ''));
  return match ? match[1] : '';
};
const confirmed = body => {
  try { return (typeof body === 'string' ? JSON.parse(body) : body)?.confirm === true; } catch { return false; }
};

export function createDeleteAccountHandler({createClient = supabaseClient, env = process.env} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({error: 'Account deletion is not configured'});
    if (req.method !== 'POST') return res.status(405).json({error: 'Use POST'});
    const token = bearer(req.headers?.authorization);
    if (!token) return res.status(401).json({error: 'Sign in again to delete your account'});
    if (!confirmed(req.body)) return res.status(400).json({error: 'Confirm account deletion'});

    const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {auth: {persistSession: false, autoRefreshToken: false}});
    const {data: userData, error: userError} = await admin.auth.getUser(token);
    const userId = userData?.user?.id;
    if (userError || !userId) return res.status(401).json({error: 'Sign in again to delete your account'});

    const release = async () => {
      const {data, error} = await admin.rpc('release_account_for_deletion', {target_user: userId});
      if (error) throw new Error('release failed');
      return data || {transferred: [], deleted: []};
    };
    try {
      let released = await release();
      let {error} = await admin.auth.admin.deleteUser(userId);
      // A team created between the handover and the delete blocks it: hand over again, retry once.
      if (error) {
        const again = await release();
        released = {transferred: [...released.transferred, ...again.transferred], deleted: [...released.deleted, ...again.deleted]};
        ({error} = await admin.auth.admin.deleteUser(userId));
      }
      if (error) throw new Error('delete failed');
      return res.status(200).json({deleted: true, teamsTransferred: released.transferred.length, teamsDeleted: released.deleted.length});
    } catch {
      return res.status(500).json({error: 'Your account could not be deleted. Try again.'});
    }
  };
}

export default createDeleteAccountHandler();
