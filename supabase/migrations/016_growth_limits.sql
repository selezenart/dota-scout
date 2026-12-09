-- Growth limits: one account cannot fill the database with teams, memberships, drafts or
-- team-image suggestions. Limits raise SQLSTATE 54000 (program_limit_exceeded).
--   * a user owns at most 10 teams and belongs to at most 20
--   * a team has at most 15 members and keeps at most 100 drafts
--     (archived drafts are cleared first, then completed ones, oldest first; active ones never are)
--   * a team keeps its newest 30 image suggestions, plus the image it currently uses
-- Same signatures as before, so existing grants stay in place.
-- A per-user advisory lock serializes one user's own create/join calls, so two parallel
-- requests cannot both pass a count check. Lock order elsewhere is unchanged
-- (invite -> teams -> drafts); the draft cap locks the team row before touching drafts.

create or replace function public.create_scout_team(team_name text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.teams; token text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('scout-user:' || auth.uid()::text, 0));
  if (select count(*) from public.teams where owner_user_id = auth.uid()) >= 10 then
    raise exception 'You can own at most 10 teams. Delete one you no longer use.' using errcode='54000';
  end if;
  if (select count(*) from public.team_members where user_id = auth.uid()) >= 20 then
    raise exception 'You can be in at most 20 teams. Leave one first.' using errcode='54000';
  end if;
  insert into public.teams(name,owner_user_id) values(trim(team_name),auth.uid()) returning * into t;
  insert into public.team_members(team_id,user_id) values(t.id,auth.uid());
  insert into public.team_invites(team_id) values(t.id) returning invite_code into token;
  return to_jsonb(t) || jsonb_build_object('invite_code',token);
end $$;

create or replace function public.join_scout_team(invite_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare target uuid; t public.teams;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if invite_token is null or invite_token !~ '^[a-f0-9]{64}$' then raise exception 'Invalid or expired invite' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('scout-user:' || auth.uid()::text, 0));
  -- The invite row lock serializes joins to one team, so the member count below is stable.
  select team_id into target from public.team_invites where invite_code=invite_token and revoked_at is null and expires_at>now() for update;
  if target is null then raise exception 'Invalid or expired invite' using errcode='22023'; end if;
  if not exists (select 1 from public.team_members where team_id=target and user_id=auth.uid()) then
    if (select count(*) from public.team_members where user_id = auth.uid()) >= 20 then
      raise exception 'You can be in at most 20 teams. Leave one first.' using errcode='54000';
    end if;
    if (select count(*) from public.team_members where team_id = target) >= 15 then
      raise exception 'This team is full (15 members). Ask the captain to remove someone.' using errcode='54000';
    end if;
    insert into public.team_members(team_id,user_id) values(target,auth.uid()) on conflict do nothing;
  end if;
  select * into t from public.teams where id=target;
  return to_jsonb(t);
end $$;

create or replace function public.create_team_draft(target_team uuid, initial_state jsonb default '{"actions":[],"firstPick":true,"enemyIds":[]}')
returns public.team_drafts language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.team_drafts; existing integer;
begin
  if not public.scout_is_member(target_team) then raise exception 'Team membership required' using errcode='42501'; end if;
  perform public.scout_validate_draft(initial_state);
  perform 1 from public.teams where id = target_team for update;
  select count(*) into existing from public.team_drafts where team_id = target_team;
  if existing >= 100 then
    delete from public.team_drafts where id in (
      select id from public.team_drafts
      where team_id = target_team and status in ('completed','archived')
      order by (status = 'archived') desc, updated_at asc, created_at asc
      limit existing - 99);
    if (select count(*) from public.team_drafts where team_id = target_team) >= 100 then
      raise exception 'A team keeps at most 100 drafts. Finish or archive old drafts first.' using errcode='54000';
    end if;
  end if;
  insert into public.team_drafts(team_id,drafter_user_id,state,status) values(target_team,auth.uid(),initial_state,case when jsonb_array_length(initial_state->'actions')=24 then 'completed' else 'active' end) returning * into d;
  return d;
end $$;

create or replace function public.suggest_team_identity(target_team uuid, suggestion text, mime text, encoded_image text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare suggestion_id uuid;
begin
  if auth.uid() is null or not public.scout_is_member(target_team) then
    raise exception 'Team membership required' using errcode = '42501';
  end if;
  if length(encoded_image) > 699052 then raise exception 'Image must be 512 KB or smaller'; end if;
  insert into public.team_identity_suggestions(team_id, proposed_name, image_mime, image_bytes)
  values(target_team, nullif(trim(suggestion),''), mime, decode(encoded_image,'base64'))
  returning id into suggestion_id;
  -- Keep the newest 30 suggestions, plus whichever image the team uses now.
  delete from public.team_identity_suggestions s
  where s.team_id = target_team
    and s.id is distinct from (select identity_image_id from public.teams where id = target_team)
    and s.id in (
      select id from public.team_identity_suggestions
      where team_id = target_team
      order by created_at desc, id desc
      offset 30);
  return suggestion_id;
end $$;

-- Speeds up the per-user membership count and auth user deletion.
create index if not exists team_members_user_idx on public.team_members(user_id);
