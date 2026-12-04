-- DUOQUEST 0005: game engine RPCs — authoritative state machine, private
-- answers, atomic reveal, deterministic score ledger, idempotent submissions.

-- Internal: lock the round, verify reveal policy, transition once, score once.
create or replace function app_private.do_reveal(p_round_id uuid)
returns boolean language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  rnd public.game_rounds;
  sess public.game_sessions;
  content jsonb;
  settings jsonb;
  subs record;
  sub_list jsonb;
  n int;
  a jsonb; b jsonb;
  match boolean := false;
  clue_count int := 0;
  correct text;
  mode text;
  rtype text;
  allow_match boolean;
begin
  select * into rnd from public.game_rounds where id = p_round_id for update;
  if not found or rnd.status <> 'active' then
    return false;
  end if;
  select * into sess from public.game_sessions where id = rnd.session_id;
  select v.content into content from public.game_pack_versions v where v.id = sess.pack_version_id;
  settings := coalesce(content->'settings', '{}'::jsonb);
  mode := content->>'mode';
  rtype := rnd.payload_snapshot->>'type';
  allow_match := coalesce(settings->>'scoring','completion_plus_match') = 'completion_plus_match';

  select count(*), jsonb_agg(jsonb_build_object('player_id', player_id, 'payload', payload))
    into n, sub_list
  from public.round_submissions where round_id = p_round_id;

  if coalesce(settings->>'revealPolicy','both_submitted') = 'deadline' then
    if rnd.deadline_at is null or now() < rnd.deadline_at then
      return false;
    end if;
  else
    if n < 2 and (rnd.deadline_at is null or now() < rnd.deadline_at) then
      return false;
    end if;
  end if;

  update public.game_rounds set status = 'revealed', revealed_at = now() where id = p_round_id;

  -- Completion points for every accepted submission.
  insert into public.score_ledger(session_id, player_id, event_type, points_delta, source_event_id)
  select rnd.session_id, s.player_id, 'completion', 10, p_round_id
  from public.round_submissions s where s.round_id = p_round_id
  on conflict (source_event_id, player_id, event_type) do nothing;

  if mode = 'mystery_files' and rtype = 'theory' then
    correct := rnd.payload_snapshot->>'correctOptionId';
    insert into public.score_ledger(session_id, player_id, event_type, points_delta, source_event_id)
    select rnd.session_id, s.player_id, 'theory_correct', 25, p_round_id
    from public.round_submissions s
    where s.round_id = p_round_id and s.payload->>'choiceId' = correct
    on conflict (source_event_id, player_id, event_type) do nothing;

    select jsonb_array_length(app_private.unlocked_clues(rnd.session_id, content)) into clue_count;
    if clue_count > 0 then
      insert into public.score_ledger(session_id, player_id, event_type, points_delta, source_event_id)
      select rnd.session_id, s.player_id, 'evidence_bonus', 2 * clue_count, p_round_id
      from public.round_submissions s where s.round_id = p_round_id
      on conflict (source_event_id, player_id, event_type) do nothing;
    end if;
  elsif allow_match and n = 2 then
    a := sub_list->0->'payload';
    b := sub_list->1->'payload';
    match := app_private.payloads_match(a, b, rtype);
    if match then
      insert into public.score_ledger(session_id, player_id, event_type, points_delta, source_event_id)
      select rnd.session_id, s.player_id, 'match_bonus', 5, p_round_id
      from public.round_submissions s where s.round_id = p_round_id
      on conflict (source_event_id, player_id, event_type) do nothing;
    end if;
  end if;

  perform app_private.emit_event(sess.room_id, null, 'round.revealed',
    jsonb_build_object('round_id', p_round_id, 'round_index', rnd.round_index));
  return true;
end;
$$;

create or replace function public.start_game(p_room_id uuid, p_pack_version_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  player public.room_players := app_private.my_player(p_room_id);
  room public.rooms;
  version_id uuid;
  content jsonb;
  mode text;
  sess_id uuid;
  round_id uuid;
  timer int;
  ready_count int;
  active_count int;
begin
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  select * into room from public.rooms where id = p_room_id for update;
  if room.host_player_id is distinct from player.id then
    raise exception 'Only the host can start the game' using errcode = 'DQ005';
  end if;
  if room.status not in ('waiting','ready_check','completed') then
    raise exception 'Room is not ready to start' using errcode = 'DQ019';
  end if;
  if room.expires_at < now() then
    raise exception 'This room has expired' using errcode = 'DQ003';
  end if;

  select count(*) into active_count from public.room_players where room_id = p_room_id and left_at is null;
  select count(*) into ready_count from public.room_players where room_id = p_room_id and left_at is null and ready;
  if active_count <> 2 or ready_count <> 2 then
    raise exception 'Both players must be present and ready' using errcode = 'DQ019';
  end if;

  version_id := coalesce(p_pack_version_id, room.selected_pack_version_id);
  if version_id is null then
    raise exception 'Choose a game pack first' using errcode = 'DQ014';
  end if;
  select v.content into content from public.game_pack_versions v
  join public.game_packs p on p.id = v.pack_id
  where v.id = version_id and v.published_at is not null
    and (p.visibility in ('public','unlisted') or p.owner_user_id = uid);
  if not found then
    raise exception 'Pack not found or not published' using errcode = 'DQ014';
  end if;
  mode := content->>'mode';
  if not app_private.flag_enabled('mode_' || mode) then
    raise exception 'This game mode is temporarily disabled' using errcode = 'DQ017';
  end if;

  -- Host room settings override only the keys they explicitly set.
  content := jsonb_set(content, '{settings}',
    coalesce(content->'settings','{}'::jsonb) || coalesce(room.settings,'{}'::jsonb), true);

  insert into public.game_sessions(room_id, pack_version_id) values (p_room_id, version_id)
  returning id into sess_id;

  timer := nullif(content->'settings'->>'roundTimerSeconds','')::int;
  insert into public.game_rounds(session_id, round_index, payload_snapshot, deadline_at)
  values (sess_id, 0, content->'rounds'->0,
    case when timer is not null then now() + (timer || ' seconds')::interval else null end)
  returning id into round_id;

  update public.rooms set status = 'in_game', selected_pack_version_id = version_id where id = p_room_id;
  perform app_private.emit_event(p_room_id, uid, 'game.started',
    jsonb_build_object('session_id', sess_id, 'round_id', round_id));
  return jsonb_build_object('sessionId', sess_id);
end;
$$;

create or replace function public.submit_round(p_round_id uuid, p_payload jsonb, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  rnd public.game_rounds;
  sess public.game_sessions;
  room public.rooms;
  player public.room_players;
  content jsonb;
  existing public.round_submissions;
  opponent_submitted boolean;
  revealed boolean := false;
  allow_edit boolean;
begin
  select * into rnd from public.game_rounds where id = p_round_id;
  if not found then
    raise exception 'Round not found' using errcode = 'DQ006';
  end if;
  select * into sess from public.game_sessions where id = rnd.session_id;
  select * into room from public.rooms where id = sess.room_id;
  player := app_private.my_player(room.id);
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  if p_idempotency_key is null then
    raise exception 'Missing idempotency key' using errcode = 'DQ008';
  end if;

  -- Idempotent retry: same key returns the original accepted submission,
  -- even if the round has since revealed (safe client retries).
  select * into existing from public.round_submissions
  where player_id = player.id and idempotency_key = p_idempotency_key;
  if found then
    select exists(select 1 from public.round_submissions where round_id = p_round_id and player_id <> player.id)
      into opponent_submitted;
    return jsonb_build_object('submissionStatus','accepted','ownSubmission',existing.payload,
      'opponentSubmitted',opponent_submitted,'revealed',rnd.status='revealed');
  end if;

  if sess.status <> 'active' or room.status <> 'in_game' then
    raise exception 'The game is not active' using errcode = 'DQ016';
  end if;
  if rnd.status <> 'active' then
    raise exception 'This round is no longer accepting answers' using errcode = 'DQ006';
  end if;
  if rnd.deadline_at is not null and now() > rnd.deadline_at + interval '5 seconds' then
    raise exception 'This round is no longer accepting answers' using errcode = 'DQ006';
  end if;

  perform app_private.validate_payload(p_payload, rnd.payload_snapshot);

  select v.content into content from public.game_pack_versions v where v.id = sess.pack_version_id;
  allow_edit := coalesce((content->'settings'->>'allowEditBeforeLock')::boolean, false);

  select * into existing from public.round_submissions where round_id = p_round_id and player_id = player.id;
  if found then
    if allow_edit then
      update public.round_submissions
      set payload = p_payload, idempotency_key = p_idempotency_key, accepted_at = now()
      where id = existing.id;
    else
      raise exception 'Already submitted' using errcode = 'DQ007';
    end if;
  else
    insert into public.round_submissions(round_id, player_id, payload, idempotency_key)
    values (p_round_id, player.id, p_payload, p_idempotency_key);
  end if;

  perform app_private.emit_event(room.id, uid, 'round.submitted',
    jsonb_build_object('round_id', p_round_id, 'player_id', player.id));

  revealed := app_private.do_reveal(p_round_id);

  select exists(select 1 from public.round_submissions where round_id = p_round_id and player_id <> player.id)
    into opponent_submitted;
  return jsonb_build_object('submissionStatus','accepted','ownSubmission',p_payload,
    'opponentSubmitted',opponent_submitted,'revealed',revealed);
end;
$$;

create or replace function public.reveal_round(p_round_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  rnd public.game_rounds;
  sess public.game_sessions;
  player public.room_players;
  ok boolean;
begin
  select * into rnd from public.game_rounds where id = p_round_id;
  if not found then
    raise exception 'Round not found' using errcode = 'DQ006';
  end if;
  select * into sess from public.game_sessions where id = rnd.session_id;
  player := app_private.my_player(sess.room_id);
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  if rnd.status = 'revealed' then
    return jsonb_build_object('revealed', true);
  end if;
  if rnd.status <> 'active' then
    raise exception 'This round is no longer active' using errcode = 'DQ006';
  end if;
  ok := app_private.do_reveal(p_round_id);
  if not ok then
    raise exception 'Reveal conditions are not met yet' using errcode = 'DQ019';
  end if;
  return jsonb_build_object('revealed', true);
end;
$$;

create or replace function public.advance_round(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  sess public.game_sessions;
  room public.rooms;
  player public.room_players;
  content jsonb;
  rnd public.game_rounds;
  total int;
  next_index int;
  timer int;
  new_round_id uuid;
begin
  select * into sess from public.game_sessions where id = p_session_id for update;
  if not found then
    raise exception 'Session not found' using errcode = 'DQ016';
  end if;
  select * into room from public.rooms where id = sess.room_id;
  player := app_private.my_player(room.id);
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  if room.host_player_id is distinct from player.id then
    raise exception 'Only the host can advance rounds' using errcode = 'DQ005';
  end if;
  if sess.status <> 'active' then
    raise exception 'The game is not active' using errcode = 'DQ016';
  end if;
  select * into rnd from public.game_rounds where session_id = p_session_id and round_index = sess.current_round_index;
  if rnd.status = 'active' then
    raise exception 'Reveal the current round first' using errcode = 'DQ019';
  end if;
  select v.content into content from public.game_pack_versions v where v.id = sess.pack_version_id;
  total := jsonb_array_length(content->'rounds');
  next_index := sess.current_round_index + 1;

  if next_index >= total then
    update public.game_sessions set status = 'completed', completed_at = now() where id = p_session_id;
    update public.rooms set status = 'completed' where id = room.id;
    perform app_private.emit_event(room.id, uid, 'game.completed', jsonb_build_object('session_id', p_session_id));
    return jsonb_build_object('completed', true, 'roundIndex', sess.current_round_index);
  end if;

  timer := nullif(content->'settings'->>'roundTimerSeconds','')::int;
  insert into public.game_rounds(session_id, round_index, payload_snapshot, deadline_at)
  values (p_session_id, next_index, content->'rounds'->next_index,
    case when timer is not null then now() + (timer || ' seconds')::interval else null end)
  returning id into new_round_id;
  update public.game_sessions set current_round_index = next_index where id = p_session_id;
  perform app_private.emit_event(room.id, uid, 'round.advanced',
    jsonb_build_object('session_id', p_session_id, 'round_index', next_index, 'round_id', new_round_id));
  return jsonb_build_object('completed', false, 'roundIndex', next_index);
end;
$$;

create or replace function public.pause_game(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  sess public.game_sessions;
  player public.room_players;
  room public.rooms;
begin
  select * into sess from public.game_sessions where id = p_session_id;
  if not found then raise exception 'Session not found' using errcode = 'DQ016'; end if;
  player := app_private.my_player(sess.room_id);
  if player.id is null then raise exception 'Not a room member' using errcode = 'DQ004'; end if;
  select * into room from public.rooms where id = sess.room_id;
  if room.host_player_id is distinct from player.id then raise exception 'Host only' using errcode = 'DQ005'; end if;
  if sess.status <> 'active' then raise exception 'The game is not active' using errcode = 'DQ016'; end if;
  update public.game_sessions set status = 'paused', paused_at = now() where id = p_session_id;
  update public.rooms set status = 'paused' where id = sess.room_id;
  perform app_private.emit_event(sess.room_id, uid, 'game.paused', jsonb_build_object('session_id', p_session_id));
  return jsonb_build_object('paused', true);
end;
$$;

create or replace function public.resume_game(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  sess public.game_sessions;
  player public.room_players;
  room public.rooms;
begin
  select * into sess from public.game_sessions where id = p_session_id;
  if not found then raise exception 'Session not found' using errcode = 'DQ016'; end if;
  player := app_private.my_player(sess.room_id);
  if player.id is null then raise exception 'Not a room member' using errcode = 'DQ004'; end if;
  select * into room from public.rooms where id = sess.room_id;
  if room.host_player_id is distinct from player.id then raise exception 'Host only' using errcode = 'DQ005'; end if;
  if sess.status <> 'paused' then raise exception 'The game is not paused' using errcode = 'DQ016'; end if;
  -- Shift the active deadline by the pause duration (server time only).
  update public.game_rounds
  set deadline_at = deadline_at + (now() - sess.paused_at)
  where session_id = p_session_id and round_index = sess.current_round_index
    and status = 'active' and deadline_at is not null and sess.paused_at is not null;
  update public.game_sessions set status = 'active', paused_at = null where id = p_session_id;
  update public.rooms set status = 'in_game' where id = sess.room_id;
  perform app_private.emit_event(sess.room_id, uid, 'game.resumed', jsonb_build_object('session_id', p_session_id));
  return jsonb_build_object('resumed', true);
end;
$$;

-- Authorized room projection. Opponent payloads are redacted until reveal;
-- mystery secrets (correctOptionId, solution, locked clues) never leak early.
create or replace function public.get_room_state(p_room_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  room public.rooms;
  player public.room_players;
  sess public.game_sessions;
  rnd public.game_rounds;
  content jsonb;
  pack_title text;
  pack_mode text;
  players jsonb;
  scores jsonb := '[]'::jsonb;
  own_sub jsonb := null;
  opponent_submitted boolean := false;
  revealed_subs jsonb := null;
  clues jsonb := null;
  theory jsonb := null;
  round_view jsonb := null;
  session_view jsonb := null;
  total int := 0;
begin
  select * into room from public.rooms where id = p_room_id;
  if not found then
    raise exception 'Room not found' using errcode = 'DQ001';
  end if;
  player := app_private.my_player(p_room_id);
  if player.id is null then
    raise exception 'Not a room member' using errcode = 'DQ004';
  end if;
  if room.expires_at < now() and room.status in ('waiting','ready_check','in_game','paused') then
    update public.rooms set status = 'expired' where id = p_room_id;
    room.status := 'expired';
    perform app_private.emit_event(p_room_id, null, 'room.expired', '{}'::jsonb);
  end if;

  select jsonb_agg(jsonb_build_object(
    'id', rp.id, 'seat', rp.seat, 'nickname', rp.nickname_snapshot, 'avatarKey', rp.avatar_key,
    'presence', rp.presence_state, 'ready', rp.ready,
    'isHost', rp.id = room.host_player_id, 'isYou', rp.user_id = uid,
    'lastSeenAt', rp.last_seen_at, 'leftAt', rp.left_at
  ) order by rp.seat) into players
  from public.room_players rp where rp.room_id = p_room_id;

  select * into sess from public.game_sessions where room_id = p_room_id order by started_at desc limit 1;
  if found then
    select v.content, p.title, p.mode into content, pack_title, pack_mode
    from public.game_pack_versions v join public.game_packs p on p.id = v.pack_id
    where v.id = sess.pack_version_id;
    total := jsonb_array_length(content->'rounds');
    session_view := jsonb_build_object(
      'id', sess.id, 'status', sess.status, 'currentRoundIndex', sess.current_round_index,
      'packTitle', pack_title, 'mode', pack_mode, 'totalRounds', total, 'startedAt', sess.started_at);

    select * into rnd from public.game_rounds
    where session_id = sess.id and round_index = sess.current_round_index;
    if found then
      round_view := jsonb_build_object(
        'id', rnd.id, 'roundIndex', rnd.round_index, 'totalRounds', total,
        'status', rnd.status, 'deadlineAt', rnd.deadline_at,
        'payload', rnd.payload_snapshot - 'correctOptionId');

      select jsonb_build_object('payload', payload, 'acceptedAt', accepted_at) into own_sub
      from public.round_submissions where round_id = rnd.id and player_id = player.id;

      select exists(select 1 from public.round_submissions where round_id = rnd.id and player_id <> player.id)
        into opponent_submitted;

      if rnd.status = 'revealed' then
        select jsonb_agg(jsonb_build_object('playerId', player_id, 'payload', payload)) into revealed_subs
        from public.round_submissions where round_id = rnd.id;
        if rnd.payload_snapshot->>'type' = 'theory' then
          theory := jsonb_build_object(
            'correctOptionId', rnd.payload_snapshot->>'correctOptionId',
            'solution', coalesce(content->>'solution',''));
        end if;
      end if;
    end if;

    if pack_mode = 'mystery_files' then
      clues := app_private.unlocked_clues(sess.id, content);
    end if;
    -- case brief is public; solution stays server-side until theory reveal

    select coalesce(jsonb_agg(jsonb_build_object('playerId', player_id, 'total', pts)), '[]'::jsonb)
      into scores
    from (
      select player_id, sum(points_delta)::int as pts
      from public.score_ledger where session_id = sess.id group by player_id
    ) t;
  end if;

  return jsonb_build_object(
    'room', jsonb_build_object('id', room.id, 'code', room.code_display, 'title', room.title,
      'status', room.status, 'settings', room.settings, 'expiresAt', room.expires_at,
      'hostPlayerId', room.host_player_id,
      'selectedPack', (
        select jsonb_build_object('versionId', v.id, 'title', p.title, 'mode', p.mode, 'roundCount', p.round_count)
        from public.game_pack_versions v join public.game_packs p on p.id = v.pack_id
        where v.id = room.selected_pack_version_id)),
    'players', coalesce(players, '[]'::jsonb),
    'you', jsonb_build_object('playerId', player.id, 'userId', uid, 'seat', player.seat),
    'session', session_view,
    'round', round_view,
    'ownSubmission', own_sub,
    'opponentSubmitted', opponent_submitted,
    'revealedSubmissions', revealed_subs,
    'unlockedClues', clues,
    'caseBrief', case when pack_mode = 'mystery_files' then content->'case' else null end,
    'theoryResult', theory,
    'scores', scores,
    'sequence', room.event_seq,
    'serverTime', now()
  );
end;
$$;

create or replace function public.get_session_recap(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  sess public.game_sessions;
  content jsonb;
  pack_title text;
  pack_mode text;
  pack_id uuid;
  player public.room_players;
  rounds jsonb;
  players jsonb;
  scores jsonb;
  theory jsonb := null;
  match_count int := 0;
  completed int := 0;
begin
  select * into sess from public.game_sessions where id = p_session_id;
  if not found then raise exception 'Session not found' using errcode = 'DQ016'; end if;
  player := app_private.my_player(sess.room_id);
  if player.id is null then raise exception 'Not a room member' using errcode = 'DQ004'; end if;
  select v.content, p.title, p.mode, p.id into content, pack_title, pack_mode, pack_id
  from public.game_pack_versions v join public.game_packs p on p.id = v.pack_id
  where v.id = sess.pack_version_id;

  select jsonb_agg(jsonb_build_object(
    'id', rp.id, 'nickname', rp.nickname_snapshot, 'avatarKey', rp.avatar_key, 'seat', rp.seat) order by rp.seat)
    into players from public.room_players rp where rp.room_id = sess.room_id;

  select coalesce(jsonb_agg(jsonb_build_object('playerId', player_id, 'total', pts)), '[]'::jsonb)
    into scores
  from (select player_id, sum(points_delta)::int pts from public.score_ledger
        where session_id = p_session_id group by player_id) t;

  select jsonb_agg(jsonb_build_object(
    'roundIndex', r.round_index, 'status', r.status,
    'prompt', r.payload_snapshot->>'prompt', 'type', r.payload_snapshot->>'type',
    'options', r.payload_snapshot->'options',
    'explanation', r.payload_snapshot->>'explanation',
    'matched', case when r.status = 'revealed' and (
        select count(*) from public.round_submissions s where s.round_id = r.id) = 2
      then app_private.payloads_match(
        (select payload from public.round_submissions s where s.round_id = r.id order by player_id limit 1),
        (select payload from public.round_submissions s where s.round_id = r.id order by player_id desc limit 1),
        r.payload_snapshot->>'type')
      else false end,
    'submissions', coalesce((
      select jsonb_agg(jsonb_build_object('playerId', s.player_id, 'payload', s.payload))
      from public.round_submissions s where s.round_id = r.id and r.status = 'revealed'), '[]'::jsonb)
  ) order by r.round_index) into rounds
  from public.game_rounds r where r.session_id = p_session_id;

  select count(*) into match_count from public.game_rounds r
  where r.session_id = p_session_id and r.status = 'revealed'
    and (select count(*) from public.round_submissions s where s.round_id = r.id) = 2
    and app_private.payloads_match(
      (select payload from public.round_submissions s where s.round_id = r.id order by player_id limit 1),
      (select payload from public.round_submissions s where s.round_id = r.id order by player_id desc limit 1),
      r.payload_snapshot->>'type');
  select count(*) into completed from public.game_rounds where session_id = p_session_id and status = 'revealed';

  if pack_mode = 'mystery_files' then
    select jsonb_build_object('correctOptionId', r.payload_snapshot->>'correctOptionId',
      'solution', coalesce(content->>'solution','')) into theory
    from public.game_rounds r
    where r.session_id = p_session_id and r.payload_snapshot->>'type' = 'theory' and r.status = 'revealed'
    limit 1;
  end if;

  return jsonb_build_object(
    'sessionId', sess.id, 'roomId', sess.room_id, 'packId', pack_id, 'packTitle', pack_title, 'mode', pack_mode,
    'status', sess.status, 'players', players, 'scores', coalesce(scores,'[]'::jsonb),
    'rounds', coalesce(rounds,'[]'::jsonb), 'matchCount', match_count,
    'completedRounds', completed, 'totalRounds', jsonb_array_length(content->'rounds'),
    'startedAt', sess.started_at, 'completedAt', sess.completed_at, 'theoryResult', theory);
end;
$$;

revoke all on function public.start_game(uuid, uuid) from public, anon;
revoke all on function public.submit_round(uuid, jsonb, uuid) from public, anon;
revoke all on function public.reveal_round(uuid) from public, anon;
revoke all on function public.advance_round(uuid) from public, anon;
revoke all on function public.pause_game(uuid) from public, anon;
revoke all on function public.resume_game(uuid) from public, anon;
revoke all on function public.get_room_state(uuid) from public, anon;
revoke all on function public.get_session_recap(uuid) from public, anon;
grant execute on function public.start_game(uuid, uuid) to authenticated;
grant execute on function public.submit_round(uuid, jsonb, uuid) to authenticated;
grant execute on function public.reveal_round(uuid) to authenticated;
grant execute on function public.advance_round(uuid) to authenticated;
grant execute on function public.pause_game(uuid) to authenticated;
grant execute on function public.resume_game(uuid) to authenticated;
grant execute on function public.get_room_state(uuid) to authenticated;
grant execute on function public.get_session_recap(uuid) to authenticated;
