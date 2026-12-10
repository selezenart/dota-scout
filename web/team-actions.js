// Creating and joining a team, used by the Team page. Both return the team, refreshed from the
// server, or null when the signed-in account changed while the request was running (then the
// caller does nothing).
import {codeFromInvitation} from './url-state.js';
import {store} from './store.js';

export async function createTeam(name) {
  const gen = store.generation;
  const result = await store.backend.createTeam(name);
  if (gen !== store.generation) return null;
  const teams = await store.backend.listTeams();
  if (gen !== store.generation) return null;
  store.teams = teams;
  return teams.find(team => team.id === result.id) || result;
}

export async function joinTeam(linkOrCode) {
  const gen = store.generation, account = store.user?.id;
  const joined = await store.backend.joinTeam(codeFromInvitation(linkOrCode), account);
  if (gen !== store.generation) return null;
  const teams = await store.backend.listTeams();
  if (gen !== store.generation) return null;
  store.teams = teams;
  const team = teams.find(item => item.id === joined?.id);
  if (!team) throw Error('Team joined. Reload the page to see it.');
  return team;
}
