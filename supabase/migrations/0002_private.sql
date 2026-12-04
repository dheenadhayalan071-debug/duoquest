-- DUOQUEST 0002: private schema — secrets, rate limits, admin, flags, helpers.
-- Nothing in app_private is exposed to anon/authenticated roles.

create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

create table app_private.secrets (
  name text primary key,
  value text not null
);
insert into app_private.secrets(name, value) values
  ('code_pepper', encode(gen_random_bytes(32), 'hex')),
  ('invite_pepper', encode(gen_random_bytes(32), 'hex'));

create table app_private.room_invite_tokens (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  raw_token text not null
);

create table app_private.rate_limits (
  user_id uuid not null,
  action text not null,
  window_start timestamptz not null default now(),
  count integer not null default 0,
  primary key (user_id, action)
);

create table app_private.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);

create table app_private.feature_flags (
  key text primary key,
  enabled boolean not null default true,
  description text
);
insert into app_private.feature_flags(key, enabled, description) values
  ('room_creation', true, 'Allow creating new rooms'),
  ('content_publishing', true, 'Allow publishing custom packs'),
  ('mode_choice_battle', true, 'Enable Choice Battle'),
  ('mode_mystery_files', true, 'Enable Mystery Files'),
  ('mode_future_simulator', true, 'Enable Future Simulator');

-- ---------- helpers ----------

create or replace function app_private.hash_code(p_code text)
returns text language sql stable security definer set search_path = public, app_private, pg_temp as $$
  select encode(digest(upper(trim(p_code)) || (select value from app_private.secrets where name='code_pepper'), 'sha256'), 'hex');
$$;

create or replace function app_private.hash_token(p_token text)
returns text language sql stable security definer set search_path = public, app_private, pg_temp as $$
  select encode(digest(trim(p_token) || (select value from app_private.secrets where name='invite_pepper'), 'sha256'), 'hex');
$$;

create or replace function app_private.gen_room_code()
returns text language plpgsql volatile security definer set search_path = public, app_private, pg_temp as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result text;
  bytes bytea;
  i int;
begin
  loop
    bytes := gen_random_bytes(6);
    result := '';
    for i in 0..5 loop
      result := result || substr(alphabet, (get_byte(bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.rooms where code_hash = app_private.hash_code(result));
  end loop;
  return result;
end;
$$;

create or replace function app_private.gen_invite_token()
returns text language sql volatile security definer set search_path = public, app_private, pg_temp as $$
  select translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_x');
$$;

create or replace function app_private.require_auth()
returns uuid language plpgsql stable as $$
declare
  uid uuid := auth.uid();
begin
    if uid is null then
      raise exception 'Not authenticated' using errcode = 'DQ012';
    end if;
    return uid;
  end;
$$;

create or replace function app_private.is_member(p_room_id uuid)
returns boolean language sql stable security definer set search_path = public, app_private, pg_temp as $$
  select exists (
    select 1 from public.room_players
    where room_id = p_room_id and user_id = auth.uid() and left_at is null
  );
$$;

create or replace function app_private.my_player(p_room_id uuid)
returns public.room_players language sql stable security definer set search_path = public, app_private, pg_temp as $$
  select * from public.room_players
  where room_id = p_room_id and user_id = auth.uid() and left_at is null
  limit 1;
$$;

create or replace function app_private.rate_limit(p_action text, p_max int, p_window interval)
returns boolean language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := auth.uid();
  rec app_private.rate_limits;
begin
  if uid is null then return false; end if;
  select * into rec from app_private.rate_limits where user_id = uid and action = p_action for update;
  if not found then
    insert into app_private.rate_limits(user_id, action, window_start, count)
    values (uid, p_action, now(), 1);
    return true;
  end if;
  if rec.window_start < now() - p_window then
    update app_private.rate_limits set window_start = now(), count = 1
    where user_id = uid and action = p_action;
    return true;
  end if;
  if rec.count >= p_max then return false; end if;
  update app_private.rate_limits set count = count + 1
  where user_id = uid and action = p_action;
  return true;
end;
$$;

create or replace function app_private.flag_enabled(p_key text)
returns boolean language sql stable security definer set search_path = public, app_private, pg_temp as $$
  select coalesce((select enabled from app_private.feature_flags where key = p_key), true);
$$;

create or replace function app_private.emit_event(
  p_room_id uuid, p_actor uuid, p_type text, p_payload jsonb default '{}'::jsonb
) returns bigint language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  seq bigint;
begin
  update public.rooms set event_seq = event_seq + 1
  where id = p_room_id returning event_seq into seq;
  insert into public.room_events(room_id, actor_id, sequence, event_type, payload)
  values (p_room_id, p_actor, seq, p_type, p_payload);
  return seq;
end;
$$;

create or replace function app_private.audit(p_action text, p_target_type text, p_target_id uuid, p_meta jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public, app_private, pg_temp as $$
  insert into public.audit_logs(actor_id, action, target_type, target_id, metadata)
  values (auth.uid(), p_action, p_target_type, p_target_id, p_meta);
$$;

create or replace function app_private.check_nickname(p_nickname text)
returns text language plpgsql stable as $$
declare
  cleaned text := trim(p_nickname);
  blocked text[] := array['fuck','shit','bitch','asshole','bastard','cunt','whore','slut','nigger','nigga','faggot','retard','rapist','pedophile','kys','nazi'];
  term text;
begin
  if char_length(cleaned) < 2 or char_length(cleaned) > 24 then
    raise exception 'Nickname must be 2-24 characters' using errcode = 'DQ008';
  end if;
  if cleaned ~ '[<>]' or cleaned ~ '[\x00-\x08\x0B\x0C\x0E-\x1F]' then
    raise exception 'Nickname contains invalid characters' using errcode = 'DQ008';
  end if;
  foreach term in array blocked loop
    if lower(cleaned) like '%' || term || '%' then
      raise exception 'That nickname is not allowed' using errcode = 'DQ008';
    end if;
  end loop;
  return cleaned;
end;
$$;

-- Deterministic match heuristic — mirrors packages/game-schema/src/scoring.ts
create or replace function app_private.payloads_match(a jsonb, b jsonb, round_type text)
returns boolean language sql immutable as $$
  select case
    when a ? 'choiceId' and b ? 'choiceId' and round_type in ('binary_choice','single_choice','investigation','theory')
      then a->>'choiceId' = b->>'choiceId'
    when a ? 'ranking' and b ? 'ranking'
      then a->'ranking' = b->'ranking'
    when a ? 'value' and b ? 'value'
      then abs((a->>'value')::int - (b->>'value')::int) <= 10
    else false
  end;
$$;

-- Validate a submission payload against a round snapshot. Raises DQ008.
create or replace function app_private.validate_payload(p_payload jsonb, p_round jsonb)
returns void language plpgsql immutable as $$
declare
  rtype text := p_round->>'type';
  opt_ids text[];
  choice text;
  ranking jsonb;
  val numeric;
  txt text;
  alloc jsonb;
  total numeric := 0;
  budget numeric;
  k text;
  smin numeric;
  smax numeric;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid payload' using errcode = 'DQ008';
  end if;
  select array_agg(o->>'id') into opt_ids from jsonb_array_elements(coalesce(p_round->'options','[]'::jsonb)) o;

  if rtype in ('binary_choice','single_choice','investigation','theory') then
    choice := p_payload->>'choiceId';
    if choice is null or not (choice = any(opt_ids)) then
      raise exception 'Pick one of the available options' using errcode = 'DQ008';
    end if;
  elsif rtype = 'ranked_choice' then
    ranking := p_payload->'ranking';
    if ranking is null or jsonb_typeof(ranking) <> 'array' then
      raise exception 'Rank all options' using errcode = 'DQ008';
    end if;
    if (select count(distinct e) from jsonb_array_elements_text(ranking) e) <> array_length(opt_ids,1)
       or (select count(*) from jsonb_array_elements_text(ranking) e where not (e = any(opt_ids))) > 0
       or jsonb_array_length(ranking) <> array_length(opt_ids,1) then
      raise exception 'Rank each option exactly once' using errcode = 'DQ008';
    end if;
  elsif rtype = 'slider' then
    val := (p_payload->>'value')::numeric;
    smin := coalesce((p_round->>'sliderMin')::numeric, 0);
    smax := coalesce((p_round->>'sliderMax')::numeric, 100);
    if val is null or val < smin or val > smax or val <> floor(val) then
      raise exception 'Choose a value in range' using errcode = 'DQ008';
    end if;
  elsif rtype = 'short_text' then
    txt := p_payload->>'text';
    if txt is null or char_length(trim(txt)) < 1 or char_length(txt) > 200 or txt ~ '[<>]' then
      raise exception 'Write a short, plain-text answer (max 200 chars)' using errcode = 'DQ008';
    end if;
  elsif rtype = 'budget_allocation' then
    alloc := p_payload->'allocations';
    budget := coalesce((p_round->>'budget')::numeric, 0);
    if alloc is null or jsonb_typeof(alloc) <> 'object' then
      raise exception 'Allocate your budget' using errcode = 'DQ008';
    end if;
    for k in select key from jsonb_object_keys(alloc) key loop
      if not (k = any(opt_ids)) then
        raise exception 'Unknown allocation option' using errcode = 'DQ008';
      end if;
      total := total + (alloc->>k)::numeric;
    end loop;
    if total > budget or total <= 0 then
      raise exception 'Allocation must be between 1 and the budget' using errcode = 'DQ008';
    end if;
  else
    raise exception 'Unsupported round type' using errcode = 'DQ008';
  end if;
end;
$$;

-- Structural pack validation (full Zod validation also runs client-side).
create or replace function app_private.validate_content(p_content jsonb)
returns void language plpgsql immutable as $$
declare
  mode text;
  rounds jsonb;
  r jsonb;
  i int := 0;
  allowed text[];
  theory_count int := 0;
begin
  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception 'Invalid content' using errcode = 'DQ015';
  end if;
  if length(p_content::text) > 65536 then
    raise exception 'Pack too large (max 64 KB)' using errcode = 'DQ015';
  end if;
  if (p_content->>'schemaVersion')::int is distinct from 1 then
    raise exception 'Unsupported schemaVersion' using errcode = 'DQ015';
  end if;
  mode := p_content->>'mode';
  if mode not in ('choice_battle','mystery_files','future_simulator') then
    raise exception 'Unknown mode' using errcode = 'DQ015';
  end if;
  if char_length(coalesce(p_content->>'title','')) < 3 or char_length(p_content->>'title') > 80 then
    raise exception 'Title must be 3-80 characters' using errcode = 'DQ015';
  end if;
  if p_content->>'title' ~ '[<>]' then
    raise exception 'HTML is not allowed' using errcode = 'DQ015';
  end if;
  rounds := p_content->'rounds';
  if rounds is null or jsonb_typeof(rounds) <> 'array' or jsonb_array_length(rounds) < 1 or jsonb_array_length(rounds) > 30 then
    raise exception 'Packs need 1-30 rounds' using errcode = 'DQ015';
  end if;
  allowed := case mode
    when 'choice_battle' then array['binary_choice','single_choice','ranked_choice','slider','short_text']
    when 'mystery_files' then array['investigation','theory']
    else array['single_choice','budget_allocation']
  end;
  for r in select * from jsonb_array_elements(rounds) loop
    i := i + 1;
    if not ((r->>'type') = any(allowed)) then
      raise exception 'Round % has a type invalid for %', i, mode using errcode = 'DQ015';
    end if;
    if char_length(coalesce(r->>'prompt','')) < 1 or char_length(r->>'prompt') > 280 or r->>'prompt' ~ '[<>]' then
      raise exception 'Round % prompt must be 1-280 plain-text characters', i using errcode = 'DQ015';
    end if;
    if (r->>'type') = 'theory' then
      theory_count := theory_count + 1;
      if r->>'correctOptionId' is null then
        raise exception 'Theory round needs correctOptionId' using errcode = 'DQ015';
      end if;
    end if;
  end loop;
  if mode = 'mystery_files' then
    if theory_count <> 1 then
      raise exception 'Mystery packs need exactly one theory round' using errcode = 'DQ015';
    end if;
    if p_content->'case' is null or coalesce(p_content->>'solution','') = '' then
      raise exception 'Mystery packs need a case and a solution' using errcode = 'DQ015';
    end if;
  end if;
end;
$$;

-- Clues unlocked by accepted choices across a session (mystery mode).
create or replace function app_private.unlocked_clues(p_session_id uuid, p_content jsonb)
returns jsonb language sql stable security definer set search_path = public, app_private, pg_temp as $$
  with chosen as (
    select distinct s.payload->>'choiceId' as choice_id
    from public.round_submissions s
    join public.game_rounds r on r.id = s.round_id
    where r.session_id = p_session_id
  )
  select coalesce(jsonb_agg(c), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_content->'clues','[]'::jsonb)) c
  where jsonb_array_length(coalesce(c->'requires','[]'::jsonb)) = 0
     or exists (
       select 1 from jsonb_array_elements_text(c->'requires') req
       join chosen on chosen.choice_id = req
     );
$$;

revoke all on all tables in schema app_private from public, anon, authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
