-- DUOQUEST 0004: identity + room lifecycle RPCs (spec §8/§11).
-- Error codes: DQ001 ROOM_NOT_FOUND, DQ002 ROOM_FULL, DQ003 ROOM_EXPIRED,
-- DQ004 NOT_ROOM_MEMBER, DQ005 NOT_HOST, DQ008 INVALID_PAYLOAD, DQ009 RATE_LIMITED,
-- DQ012 NOT_AUTHENTICATED, DQ017 FORBIDDEN, DQ018 ROOM_CLOSED, DQ019 NOT_READY.

create or replace function public.ensure_profile(p_nickname text, p_avatar_key text default 'spark')
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  nick text := app_private.check_nickname(p_nickname);
  avatar text := coalesce(nullif(trim(p_avatar_key),''), 'spark');
begin
  if char_length(avatar) > 24 then avatar := 'spark'; end if;
  insert into public.profiles(id, nickname, avatar_key) values (uid, nick, avatar)
  on conflict (id) do update set nickname = excluded.nickname, avatar_key = excluded.avatar_key, updated_at = now();
  return jsonb_build_object('userId', uid, 'nickname', nick, 'avatarKey', avatar);
end;
$$;

create or replace function public.create_room(
  p_nickname text, p_avatar_key text default 'spark', p_title text default null,
  p_settings jsonb default '{}'::jsonb, p_pack_version_id uuid default null
) returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  nick text := app_private.check_nickname(p_nickname);
  avatar text := coalesce(nullif(trim(p_avatar_key),''), 'spark');
  room_id uuid;
  player_id uuid;
  code text;
  token text;
  settings jsonb;
  title text := nullif(trim(coalesce(p_title,'')), '');
begin
  if not app_private.flag_enabled('room_creation') then
    raise exception 'Room creation is temporarily disabled' using errcode = 'DQ017';
  end if;
  if not app_private.rate_limit('create_room', 12, interval '1 hour') then
    raise exception 'Too many rooms created. Try again later.' using errcode = 'DQ009';
  end if;
  if title is not null and (char_length(title) > 80 or title ~ '[<>]') then
    raise exception 'Invalid room title' using errcode = 'DQ008';
  end if;

  -- Store only explicitly provided keys; pack settings fill the rest at start.
  settings := '{}'::jsonb;
  if p_settings ? 'revealPolicy' then
    if p_settings->>'revealPolicy' not in ('both_submitted','deadline') then
      raise exception 'Invalid room settings' using errcode = 'DQ008';
    end if;
    settings := settings || jsonb_build_object('revealPolicy', p_settings->>'revealPolicy');
  end if;
  if p_settings ? 'scoring' then
    if p_settings->>'scoring' not in ('completion','completion_plus_match') then
      raise exception 'Invalid room settings' using errcode = 'DQ008';
    end if;
    settings := settings || jsonb_build_object('scoring', p_settings->>'scoring');
  end if;
  if p_settings ? 'allowEditBeforeLock' then
    settings := settings || jsonb_build_object('allowEditBeforeLock', (p_settings->>'allowEditBeforeLock')::boolean);
  end if;
  if p_settings ? 'roundTimerSeconds' and p_settings->>'roundTimerSeconds' is not null then
    if (p_settings->>'roundTimerSeconds')::int < 10 or (p_settings->>'roundTimerSeconds')::int > 600 then
      raise exception 'Timer must be 10-600 seconds' using errcode = 'DQ008';
    end if;
    settings := settings || jsonb_build_object('roundTimerSeconds', (p_settings->>'roundTimerSeconds')::int);
  end if;

  if p_pack_version_id is not null then
    perform 1 from public.game_pack_versions v
    join public.game_packs p on p.id = v.pack_id
    where v.id = p_pack_version_id and v.published_at is not null
      and (p.visibility in ('public','unlisted') or p.owner_user_id = uid);
    if not found then
      raise exception 'Pack not found or not published' using errcode = 'DQ014';
    end if;
  end if;

  insert into public.profiles(id, nickname, avatar_key) values (uid, nick, avatar)
  on conflict (id) do update set nickname = excluded.nickname, avatar_key = excluded.avatar_key, updated_at = now();

  code := app_private.gen_room_code();
  token := app_private.gen_invite_token();

  insert into public.rooms(code_hash, code_display, invite_token_hash, title, settings, selected_pack_version_id)
  values (app_private.hash_code(code), code, app_private.hash_token(token), title, settings, p_pack_version_id)
  returning id into room_id;

  insert into public.room_players(room_id, user_id, seat, nickname_snapshot, avatar_key)
  values (room_id, uid, 1, nick, avatar)
  returning id into player_id;

  update public.rooms set host_player_id = player_id where id = room_id;
  insert into app_private.room_invite_tokens(room_id, raw_token) values (room_id, token);

  perform app_private.emit_event(room_id, uid, 'room.created', jsonb_build_object('player_id', player_id));
  perform app_private.audit('room.create', 'room', room_id);

  return jsonb_build_object('roomId', room_id, 'playerId', player_id, 'code', code, 'inviteToken', token);
end;
$$;

create or replace function public.join_room(p_code_or_token text, p_nickname text, p_avatar_key text default 'spark')
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  nick text := app_private.check_nickname(p_nickname);
  avatar text := coalesce(nullif(trim(p_avatar_key),''), 'spark');
  input text := trim(coalesce(p_code_or_token,''));
  room public.rooms;
  player public.room_players;
  active_count int;
  free_seat int;
begin
  if not app_private.rate_limit('join_room', 40, interval '1 hour') then
    raise exception 'Too many join attempts. Try again later.' using errcode = 'DQ009';
  end if;
  if input = '' then
    raise exception 'Room not found' using errcode = 'DQ001';
  end if;

  select * into room from public.rooms
  where code_hash = app_private.hash_code(input) or invite_token_hash = app_private.hash_token(input)
  limit 1;
  if not found then
    raise exception 'Room not found' using errcode = 'DQ001';
  end if;

  -- Existing member: idempotent rejoin / reconnect resumes the same seat.
  select * into player from public.room_players where room_id = room.id and user_id = uid;
  if found and player.left_at is null then
    update public.room_players set last_seen_at = now(), presence_state = 'online', nickname_snapshot = nick, avatar_key = avatar
    where id = player.id;
    return jsonb_build_object('roomId', room.id, 'playerId', player.id);
  end if;

  if room.status in ('closed','expired','completed') then
    raise exception 'This room is no longer active' using errcode = 'DQ018';
  end if;
  if room.expires_at < now() then
    update public.rooms set status = 'expired' where id = room.id;
    perform app_private.emit_event(room.id, null, 'room.expired', '{}'::jsonb);
    raise exception 'This room has expired' using errcode = 'DQ003';
  end if;

  select count(*) into active_count from public.room_players where room_id = room.id and left_at is null;
  if active_count >= 2 then
    raise exception 'This room is full' using errcode = 'DQ002';
  end if;

  insert into public.profiles(id, nickname, avatar_key) values (uid, nick, avatar)
  on conflict (id) do update set nickname = excluded.nickname, avatar_key = excluded.avatar_key, updated_at = now();

  if found and player.left_at is not null then
    -- Returning player reclaims their old seat.
    update public.room_players
    set left_at = null, presence_state = 'online', ready = false, last_seen_at = now(),
        nickname_snapshot = nick, avatar_key = avatar, joined_at = now()
    where id = player.id
    returning * into player;
  else
    select s into free_seat from generate_series(1,2) s
    where not exists (select 1 from public.room_players rp where rp.room_id = room.id and rp.seat = s and rp.left_at is null)
    order by s limit 1;
    insert into public.room_players(room_id, user_id, seat, nickname_snapshot, avatar_key)
    values (room.id, uid, free_seat, nick, avatar)
    returning * into player;
  end if;

  if room.status = 'waiting' then
    update public.rooms set status = 'ready_check' where id = room.id;
  end if;
  if room.host_player_id is null then
    update public.rooms set host_player_id = player.id where id = room.id;
  end if;

  perform app_private.emit_event(room.id, uid, 'room.player_joined',
    jsonb_build_object('player_id', player.id, 'seat', player.seat, 'nickname', nick));
  return jsonb_build_object('roomId', room.id, 'playerId', player.id);
end;
$$;

create or replace function public.set_player_ready(p_room_id uuid, p_ready boolean)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
  room public.rooms;
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  select * into room from public.rooms where id = p_room_id;
  if room.status not in ('waiting','ready_check') then
    raise exception 'Ready check is closed for this room' using errcode = 'DQ019';
  end if;
  update public.room_players set ready = p_ready, last_seen_at = now() where id = player.id;
  perform app_private.emit_event(p_room_id, uid, 'room.player_ready',
    jsonb_build_object('player_id', player.id, 'ready', p_ready));
  return jsonb_build_object('ready', p_ready);
end;
$$;

create or replace function public.heartbeat(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  update public.room_players set last_seen_at = now(), presence_state = 'online' where id = player.id;
  update public.rooms set expires_at = now() + interval '6 hours'
  where id = p_room_id and status in ('waiting','ready_check','in_game','paused');
  return jsonb_build_object('serverTime', now());
end;
$$;

create or replace function public.leave_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
  room public.rooms;
  other public.room_players;
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  select * into room from public.rooms where id = p_room_id;
  update public.room_players set left_at = now(), presence_state = 'left', ready = false where id = player.id;
  perform app_private.emit_event(p_room_id, uid, 'room.player_left', jsonb_build_object('player_id', player.id));

  if room.status in ('in_game','paused') then
    update public.game_sessions set status = 'abandoned', completed_at = now()
    where room_id = p_room_id and status in ('active','paused');
    update public.rooms set status = 'closed' where id = p_room_id;
    perform app_private.emit_event(p_room_id, uid, 'room.closed', jsonb_build_object('reason','player_left'));
  else
    select * into other from public.room_players
    where room_id = p_room_id and left_at is null and id <> player.id limit 1;
    if found and room.host_player_id = player.id then
      update public.rooms set host_player_id = other.id where id = p_room_id;
      perform app_private.emit_event(p_room_id, uid, 'room.host_changed', jsonb_build_object('host_player_id', other.id));
    elsif not found then
      update public.rooms set status = 'closed' where id = p_room_id;
      perform app_private.emit_event(p_room_id, uid, 'room.closed', jsonb_build_object('reason','empty'));
    end if;
  end if;
  return jsonb_build_object('left', true);
end;
$$;

create or replace function public.close_room(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
  room public.rooms;
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  select * into room from public.rooms where id = p_room_id;
  if room.host_player_id is distinct from player.id then
    raise exception 'Only the host can close the room' using errcode = 'DQ005';
  end if;
  update public.game_sessions set status = 'abandoned', completed_at = now()
  where room_id = p_room_id and status in ('active','paused');
  update public.rooms set status = 'closed' where id = p_room_id;
  perform app_private.emit_event(p_room_id, uid, 'room.closed', jsonb_build_object('reason','host_closed'));
  perform app_private.audit('room.close', 'room', p_room_id);
  return jsonb_build_object('closed', true);
end;
$$;

create or replace function public.claim_host(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
  room public.rooms;
  host public.room_players;
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  select * into room from public.rooms where id = p_room_id;
  if room.host_player_id = player.id then
    return jsonb_build_object('hostPlayerId', player.id);
  end if;
  select * into host from public.room_players where id = room.host_player_id;
  if host.id is not null and host.left_at is null and host.last_seen_at > now() - interval '90 seconds' then
    raise exception 'The host is still connected' using errcode = 'DQ017';
  end if;
  update public.rooms set host_player_id = player.id where id = p_room_id;
  perform app_private.emit_event(p_room_id, uid, 'room.host_changed', jsonb_build_object('host_player_id', player.id));
  return jsonb_build_object('hostPlayerId', player.id);
end;
$$;

create or replace function public.revoke_invite(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
  room public.rooms;
  token text;
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  select * into room from public.rooms where id = p_room_id;
  if room.host_player_id is distinct from player.id then
    raise exception 'Only the host can manage invitations' using errcode = 'DQ005';
  end if;
  token := app_private.gen_invite_token();
  update public.rooms set invite_token_hash = app_private.hash_token(token) where id = p_room_id;
  insert into app_private.room_invite_tokens(room_id, raw_token) values (p_room_id, token)
  on conflict (room_id) do update set raw_token = excluded.raw_token;
  perform app_private.emit_event(p_room_id, uid, 'room.invite_rotated', '{}'::jsonb);
  return jsonb_build_object('inviteToken', token);
end;
$$;

create or replace function public.set_room_pack(p_room_id uuid, p_pack_version_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
  room public.rooms;
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  select * into room from public.rooms where id = p_room_id;
  if room.host_player_id is distinct from player.id then
    raise exception 'Only the host can choose the pack' using errcode = 'DQ005';
  end if;
  if room.status not in ('waiting','ready_check','completed') then
    raise exception 'The game already started' using errcode = 'DQ019';
  end if;
  perform 1 from public.game_pack_versions v
  join public.game_packs p on p.id = v.pack_id
  where v.id = p_pack_version_id and v.published_at is not null
    and (p.visibility in ('public','unlisted') or p.owner_user_id = uid);
  if not found then
    raise exception 'Pack not found or not published' using errcode = 'DQ014';
  end if;
  update public.rooms set selected_pack_version_id = p_pack_version_id where id = p_room_id;
  perform app_private.emit_event(p_room_id, uid, 'room.pack_changed', jsonb_build_object('pack_version_id', p_pack_version_id));
  return jsonb_build_object('packVersionId', p_pack_version_id);
end;
$$;

create or replace function public.get_invite_link(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
  room public.rooms;
  token text;
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  select * into room from public.rooms where id = p_room_id;
  if room.host_player_id is distinct from player.id then
    raise exception 'Only the host can view the invitation link' using errcode = 'DQ005';
  end if;
  select raw_token into token from app_private.room_invite_tokens where room_id = p_room_id;
  return jsonb_build_object('inviteToken', token);
end;
$$;

revoke all on function public.ensure_profile(text, text) from public, anon;
revoke all on function public.create_room(text, text, text, jsonb, uuid) from public, anon;
revoke all on function public.join_room(text, text, text) from public, anon;
revoke all on function public.set_player_ready(uuid, boolean) from public, anon;
revoke all on function public.heartbeat(uuid) from public, anon;
revoke all on function public.leave_room(uuid) from public, anon;
revoke all on function public.close_room(uuid) from public, anon;
revoke all on function public.claim_host(uuid) from public, anon;
revoke all on function public.revoke_invite(uuid) from public, anon;
revoke all on function public.get_invite_link(uuid) from public, anon;
revoke all on function public.set_room_pack(uuid, uuid) from public, anon;
grant execute on function public.ensure_profile(text, text) to authenticated;
grant execute on function public.create_room(text, text, text, jsonb, uuid) to authenticated;
grant execute on function public.join_room(text, text, text) to authenticated;
grant execute on function public.set_player_ready(uuid, boolean) to authenticated;
grant execute on function public.heartbeat(uuid) to authenticated;
grant execute on function public.leave_room(uuid) to authenticated;
grant execute on function public.close_room(uuid) to authenticated;
grant execute on function public.claim_host(uuid) to authenticated;
grant execute on function public.revoke_invite(uuid) to authenticated;
grant execute on function public.get_invite_link(uuid) to authenticated;
grant execute on function public.set_room_pack(uuid, uuid) to authenticated;
