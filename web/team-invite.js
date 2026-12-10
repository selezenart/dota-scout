// Team invite link controls for the team owner: copy the link, see when it expires, renew it.
// Shared by the Team page and the Setup dialog.
//   isCurrent(team): is this team still the one on screen for the same account?
//   onRenewed():     redraw the host view after a renew (the old link no longer works).
import {teamInviteCode} from './url-state.js';
import {store} from './store.js';
import {el,notice,button,field} from './dom.js';

export function inviteControls(section, team, {isCurrent = () => true, onRenewed = () => {}} = {}) {
  if (!team || !store.user || team.owner_user_id !== store.user.id) return;
  const expiry = Date.parse(team.invite_expires_at);
  if (teamInviteCode.test(team.invite_code)) {
    if (expiry <= Date.now()) section.append(el('p', 'This team invite link has expired.'));
    else {
      if (Number.isFinite(expiry)) section.append(el('p', 'Team invite link expires ' + new Date(expiry).toLocaleDateString() + '.'));
      button('Copy team invite link', async () => {
        if (expiry <= Date.now()) throw Error('This team invite link has expired.');
        if (store.user?.id !== team.owner_user_id || !isCurrent(team)) return;
        const url = new URL('/', location.origin); url.hash = new URLSearchParams({invite: team.invite_code}).toString();
        try { await navigator.clipboard.writeText(url.href); } catch {
          if (!section.isConnected) return;
          let manualLink = section.querySelector('[data-copy-invite]');
          if (!manualLink) { manualLink = field(section, 'Team invite link', url.href); manualLink.readOnly = true; manualLink.dataset.copyInvite = ''; }
          manualLink.focus(); manualLink.select(); notice('Copy the selected link and share it only with intended teammates.'); return;
        }
        if (section.isConnected) notice('Invite link copied for ' + team.name + '. Share only with intended teammates.');
      }, section);
    }
  }
  // Renewing issues a new code server-side, so the old link stops working.
  const account = store.user.id, current = expiry > Date.now() && teamInviteCode.test(team.invite_code);
  const renew = button('Renew link', async () => {
    if (renew.disabled || !isCurrent(team) || store.user?.id !== account) return;
    if (current && !confirm('Renew the invite link for ' + team.name + '? The current link stops working.')) return;
    renew.disabled = true; let fresh; try { fresh = await store.backend.renewTeamInvite(team.id, account); } finally { renew.disabled = false; }
    if (store.user?.id !== account) return;
    if (!teamInviteCode.test(fresh?.invite_code)) throw Error('Could not renew the team invite link. Reload the page and try again.');
    const renewed = t => t.id === team.id ? {...t, invite_code: fresh.invite_code, invite_expires_at: fresh.invite_expires_at} : t;
    store.teams = store.teams.map(renewed); if (store.team?.id === team.id) store.team = renewed(store.team);
    if (section.isConnected && isCurrent(team)) await onRenewed();
    if (store.user?.id === account) notice('New invite link ready. The old link no longer works.');
  }, section);
}
