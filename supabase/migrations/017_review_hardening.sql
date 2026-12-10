-- Small database hardening from the 2026-12-09 review. Function signatures are unchanged,
-- so existing grants stay; each body is the previous one with only the noted change.
--   * save/cancel_battle_cup: check membership before locking the team row, so a removed
--     member who still knows the team id cannot hold the team's lock.
--   * record_enemy_sightings: lock the team row before replacing a game's rows, so two
--     members saving the same game at once no longer collide on insert.
--   * mutate_team_draft 'assign': a malformed userId is a 22023 validation error instead
--     of a raw uuid cast error.
--   * Indexes on foreign keys to auth.users that lacked a leading index (used when an
--     auth user is deleted and by per-user lookups).
-- Note: 016 also said it added team_members(user_id); 001 already had
-- team_members_user_idx(user_id, team_id), so that statement was a no-op. Nothing to change.

create or replace function public.save_battle_cup(target_team uuid,event_time timestamptz,target_slot integer,chosen_positions integer[])
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if auth.uid() is null or not public.scout_is_member(target_team) then raise exception 'Team membership required' using errcode='42501'; end if;
  -- A team row lock serializes reservations, moves, and cancellations. Taken after the
  -- membership check, so an ex-member cannot hold the team's lock.
  perform 1 from public.teams where id=target_team for update;
  if event_time is distinct from public.scout_next_battle_cup() then raise exception 'This event has started. Refresh the next Battle Cup.' using errcode='22023'; end if;
  if target_slot is null or target_slot not between 1 and 6 or chosen_positions is null
    or cardinality(chosen_positions) not between 1 and 2
    or array_ndims(chosen_positions)<>1
    or not chosen_positions <@ array[1,2,3,4,5]
    or array_position(chosen_positions,null) is not null
    or (cardinality(chosen_positions)=2 and chosen_positions[1]=chosen_positions[2]) then
    raise exception 'Choose a slot and one or two distinct positions' using errcode='22023';
  end if;
  if exists(select 1 from public.battle_cup_signups where team_id=target_team and event_at=event_time and slot=target_slot and user_id<>auth.uid()) then
    raise exception 'This slot was just taken. Choose another available slot.' using errcode='23505';
  end if;
  delete from public.battle_cup_signups where team_id=target_team and event_at=event_time and user_id=auth.uid();
  insert into public.battle_cup_signups(team_id,event_at,slot,user_id,positions) values(target_team,event_time,target_slot,auth.uid(),chosen_positions);
  return public.get_battle_cup(target_team);
end $$;

create or replace function public.cancel_battle_cup(target_team uuid,event_time timestamptz)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if auth.uid() is null or not public.scout_is_member(target_team) then raise exception 'Team membership required' using errcode='42501'; end if;
  perform 1 from public.teams where id=target_team for update;
  if event_time is distinct from public.scout_next_battle_cup() then raise exception 'This event has started. Refresh the next Battle Cup.' using errcode='22023'; end if;
  delete from public.battle_cup_signups where team_id=target_team and event_at=event_time and user_id=auth.uid();
  return public.get_battle_cup(target_team);
end $$;

create or replace function public.record_enemy_sightings(target_team uuid, game_key text, entries jsonb, entry_source text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare entry jsonb; account text; hero text;
begin
  if auth.uid() is null or not public.scout_is_member(target_team) then
    raise exception 'Team membership required' using errcode = '42501';
  end if;
  if coalesce(entry_source, 'manual') not in ('manual','helper') then raise exception 'Invalid source' using errcode = '22023'; end if;
  if game_key is null or game_key !~ '^(draft:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}|match:[1-9][0-9]{0,10})$' then
    raise exception 'Invalid game key' using errcode = '22023';
  end if;
  -- A draft key must name one of this team's drafts, and only its current drafter
  -- (or the team owner) records who played what for it.
  if game_key like 'draft:%' then
    if not exists (select 1 from public.team_drafts d where d.id = substring(game_key from 7 for 36)::uuid and d.team_id = target_team) then
      raise exception 'Unknown draft for this team' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.team_drafts d join public.teams t on t.id = d.team_id
      where d.id = substring(game_key from 7 for 36)::uuid
        and (d.drafter_user_id = auth.uid() or t.owner_user_id = auth.uid())) then
      raise exception 'Only the current drafter can record this draft' using errcode = '42501';
    end if;
  end if;
  if entries is null or jsonb_typeof(entries) <> 'array' or jsonb_array_length(entries) > 5 then
    raise exception 'Invalid sightings' using errcode = '22023';
  end if;
  for entry in select value from jsonb_array_elements(entries) loop
    account := entry->>'accountId'; hero := entry->>'heroId';
    if jsonb_typeof(entry) <> 'object' or account is null or account !~ '^[1-9][0-9]{0,9}$' or account::numeric > 4294967295
      or hero is null or hero !~ '^[1-9][0-9]{0,3}$' or hero::integer > 1000
      or (entry ? 'enemyWon' and jsonb_typeof(entry->'enemyWon') not in ('boolean','null')) then
      raise exception 'Invalid sighting' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct value->>'accountId') from jsonb_array_elements(entries)) <> jsonb_array_length(entries) then
    raise exception 'Each enemy account can be assigned once' using errcode = '22023';
  end if;
  -- Lock the team so two members saving the same game cannot both pass the delete
  -- and then collide on insert.
  perform 1 from public.teams where id = target_team for update;
  delete from public.scout_enemy_sightings where team_id = target_team and source_key = game_key;
  insert into public.scout_enemy_sightings(team_id, source_key, account_id, hero_id, source, enemy_won)
  select target_team, game_key, (value->>'accountId')::bigint, (value->>'heroId')::integer, coalesce(entry_source, 'manual'),
    case when jsonb_typeof(value->'enemyWon') = 'boolean' then (value->>'enemyWon')::boolean end
  from jsonb_array_elements(entries);
  -- Keep each team's list bounded by whole games (at most 400 games, 2000 rows).
  delete from public.scout_enemy_sightings s
  where s.team_id = target_team and s.source_key in (
    select source_key from public.scout_enemy_sightings where team_id = target_team
    group by source_key order by max(seen_at) desc, source_key offset 400);
end $$;

create or replace function public.mutate_team_draft(draft_id uuid, expected_revision integer, operation text, payload jsonb default '{}')
returns public.team_drafts language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.team_drafts; owner boolean; target_user uuid; next_state jsonb; key text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into d from public.team_drafts where id=draft_id for update;
  if not found or not public.scout_is_member(d.team_id) then raise exception 'Draft unavailable' using errcode='42501'; end if;
  if expected_revision is null or d.revision<>expected_revision then raise exception 'Draft revision conflict; reload current draft' using errcode='PT409'; end if;
  if payload is null or jsonb_typeof(payload)<>'object' then raise exception 'Invalid operation payload' using errcode='22023'; end if;
  owner:=public.scout_is_owner(d.team_id); next_state:=d.state;
  case operation
  when 'claim' then
    if d.drafter_user_id is not null then raise exception 'Another teammate is already drafter' using errcode='42501'; end if;
    d.drafter_user_id:=auth.uid();
  when 'release' then
    if not owner and d.drafter_user_id is distinct from auth.uid() then raise exception 'Only the drafter or owner may release control' using errcode='42501'; end if;
    d.drafter_user_id:=null;
  when 'assign' then
    if not owner then raise exception 'Only team owner may assign control' using errcode='42501'; end if;
    if (payload->>'userId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Target must be an active teammate' using errcode='22023'; end if;
    target_user:=(payload->>'userId')::uuid;
    if target_user is null or not exists(select 1 from public.team_members where team_id=d.team_id and user_id=target_user) then raise exception 'Target must be an active teammate' using errcode='22023'; end if;
    d.drafter_user_id:=target_user;
  when 'append','undo','reset','set_state' then
    if d.drafter_user_id is distinct from auth.uid() then raise exception 'Only the current drafter may change this draft' using errcode='42501'; end if;
    case operation
    when 'append' then next_state:=jsonb_set(next_state,'{actions}',(next_state->'actions') || jsonb_build_array(payload));
    when 'undo' then
      if jsonb_array_length(next_state->'actions')=0 then raise exception 'Draft is already empty' using errcode='22023'; end if;
      next_state:=jsonb_set(next_state,'{actions}',(next_state->'actions') - (jsonb_array_length(next_state->'actions')-1));
    when 'reset' then next_state:=next_state || '{"actions":[],"assignments":{}}'::jsonb;
    when 'set_state' then
      for key in select jsonb_object_keys(payload) loop
        if key not in ('firstPick','enemyIds','roster','assignments','modelVersion','source') then raise exception 'State field cannot be patched' using errcode='22023'; end if;
      end loop;
      if payload ? 'firstPick' and payload->'firstPick' is distinct from next_state->'firstPick' and jsonb_array_length(next_state->'actions')>0 then raise exception 'Reset draft before changing first pick' using errcode='22023'; end if;
      next_state:=next_state || payload;
    end case;
  else raise exception 'Unknown draft operation' using errcode='22023';
  end case;
  perform public.scout_validate_draft(next_state);
  update public.team_drafts set state=next_state,drafter_user_id=d.drafter_user_id,revision=d.revision+1,updated_at=now(),status=case when jsonb_array_length(next_state->'actions')=24 then 'completed' else 'active' end where id=d.id returning * into d;
  return d;
end $$;

create index if not exists teams_owner_user_idx on public.teams(owner_user_id);
create index if not exists team_drafts_drafter_user_idx on public.team_drafts(drafter_user_id);
create index if not exists battle_cup_signups_user_idx on public.battle_cup_signups(user_id);
create index if not exists open_battle_cup_signups_user_idx on public.open_battle_cup_signups(user_id);
create index if not exists team_identity_suggestions_author_idx on public.team_identity_suggestions(author_id);
create index if not exists scout_enemy_matches_added_by_idx on public.scout_enemy_matches(added_by);
create index if not exists scout_enemy_sightings_recorded_by_idx on public.scout_enemy_sightings(recorded_by);
