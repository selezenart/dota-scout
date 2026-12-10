-- Account deletion. The server (api/delete-account.js, service_role) calls this before it deletes
-- the auth user, because teams.owner_user_id has no ON DELETE action.
-- For every team the user owns:
--   * another member exists: the member who joined first (then lowest user id) becomes owner,
--     and the invite code is rotated, since the leaving owner knew it;
--   * nobody else: the team and its data are deleted.
-- Everything else is handled by the existing foreign keys when the auth user is deleted:
-- memberships, profile and Battle Cup signups are removed; drafter seats, suggestion authors,
-- sightings and scouted matches keep their rows with the user set to null.
-- Lock order matches the other team functions: invite, then team.
-- A handover may leave the successor owning more than the 10-team cap from 016: the cap
-- limits creating teams, and refusing here would block the account deletion.
create or replace function public.release_account_for_deletion(target_user uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare team uuid; successor uuid; transferred uuid[] := '{}'; deleted uuid[] := '{}';
begin
  if target_user is null then raise exception 'User required' using errcode = '22023'; end if;
  for team in select id from public.teams where owner_user_id = target_user order by created_at, id loop
    perform 1 from public.team_invites where team_id = team for update;
    perform 1 from public.teams where id = team for update;
    select user_id into successor from public.team_members
      where team_id = team and user_id <> target_user
      order by joined_at, user_id limit 1;
    if successor is null then
      delete from public.teams where id = team;
      deleted := deleted || team;
    else
      update public.teams set owner_user_id = successor where id = team;
      update public.team_invites
        set invite_code = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
        where team_id = team;
      transferred := transferred || team;
    end if;
  end loop;
  return jsonb_build_object('transferred', to_jsonb(transferred), 'deleted', to_jsonb(deleted));
end $$;

revoke all on function public.release_account_for_deletion(uuid) from public, anon, authenticated;
grant execute on function public.release_account_for_deletion(uuid) to service_role;
