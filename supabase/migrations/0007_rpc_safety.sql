-- DUOQUEST 0007: safety, moderation, analytics, admin ops, data deletion.

create or replace function public.report_target(
  p_target_type text, p_target_id uuid, p_reason text, p_details text default null
) returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  report_id uuid;
begin
  if not app_private.rate_limit('report', 10, interval '1 hour') then
    raise exception 'Too many reports. Try again later.' using errcode = 'DQ009';
  end if;
  if p_target_type not in ('player','pack','room','content') then
    raise exception 'Invalid report target' using errcode = 'DQ008';
  end if;
  if char_length(trim(coalesce(p_reason,''))) < 3 or char_length(p_reason) > 120 then
    raise exception 'Reason must be 3-120 characters' using errcode = 'DQ008';
  end if;
  if p_details is not null and (char_length(p_details) > 1000 or p_details ~ '[<>]') then
    raise exception 'Invalid report details' using errcode = 'DQ008';
  end if;
  insert into public.reports(reporter_id, target_type, target_id, reason, details)
  values (uid, p_target_type, p_target_id, trim(p_reason), nullif(trim(coalesce(p_details,'')),''))
  returning id into report_id;
  perform app_private.audit('report.create', p_target_type, p_target_id);
  return jsonb_build_object('reportId', report_id);
end;
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public, app_private, pg_temp as $$
  select exists(select 1 from app_private.admin_users where user_id = auth.uid());
$$;

create or replace function public.admin_list_reports(p_status text default 'open')
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
begin
  if not public.is_admin() then raise exception 'Admin only' using errcode = 'DQ017'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'reporterId', r.reporter_id, 'targetType', r.target_type, 'targetId', r.target_id,
      'reason', r.reason, 'details', r.details, 'status', r.status, 'createdAt', r.created_at
    ) order by r.created_at desc), '[]'::jsonb)
    from public.reports r where p_status = 'all' or r.status = p_status
  );
end;
$$;

create or replace function public.admin_resolve_report(p_report_id uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
begin
  if not public.is_admin() then raise exception 'Admin only' using errcode = 'DQ017'; end if;
  if p_status not in ('open','reviewing','resolved','dismissed') then
    raise exception 'Invalid status' using errcode = 'DQ008';
  end if;
  update public.reports set status = p_status, resolution_note = p_note,
    resolved_at = case when p_status in ('resolved','dismissed') then now() else null end
  where id = p_report_id;
  perform app_private.audit('report.resolve', 'report', p_report_id, jsonb_build_object('status', p_status));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.admin_set_flag(p_key text, p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
begin
  if not public.is_admin() then raise exception 'Admin only' using errcode = 'DQ017'; end if;
  insert into app_private.feature_flags(key, enabled) values (p_key, p_enabled)
  on conflict (key) do update set enabled = excluded.enabled;
  perform app_private.audit('flag.set', 'flag', null, jsonb_build_object('key', p_key, 'enabled', p_enabled));
  return jsonb_build_object('key', p_key, 'enabled', p_enabled);
end;
$$;

create or replace function public.admin_stats()
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
begin
  if not public.is_admin() then raise exception 'Admin only' using errcode = 'DQ017'; end if;
  return jsonb_build_object(
    'rooms', (select count(*) from public.rooms),
    'activeRooms', (select count(*) from public.rooms where status in ('waiting','ready_check','in_game','paused')),
    'sessions', (select count(*) from public.game_sessions),
    'completedSessions', (select count(*) from public.game_sessions where status = 'completed'),
    'packs', (select count(*) from public.game_packs),
    'openReports', (select count(*) from public.reports where status = 'open'),
    'flags', (select coalesce(jsonb_object_agg(key, enabled), '{}'::jsonb) from app_private.feature_flags)
  );
end;
$$;

-- Essential analytics only. Private answer content is stripped server-side.
create or replace function public.track_event(p_name text, p_props jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
  allowed text[] := array[
    'landing_viewed','room_create_started','room_created','invite_copied','room_join_started',
    'room_joined','room_join_failed','lobby_ready','game_started','round_viewed','answer_submitted',
    'round_revealed','game_completed','rematch_started','pack_created','pack_previewed','pack_published',
    'pack_shared','content_reported','realtime_disconnected','realtime_reconnected',
    'state_resync_completed','client_error'];
  clean jsonb;
begin
  if not (p_name = any(allowed)) then
    return jsonb_build_object('ok', false);
  end if;
  if not app_private.rate_limit('analytics', 400, interval '1 hour') then
    return jsonb_build_object('ok', false);
  end if;
  clean := coalesce(p_props, '{}'::jsonb) - 'payload' - 'answer' - 'text' - 'choiceId' - 'ranking' - 'allocations';
  if length(clean::text) > 2048 then clean := '{}'::jsonb; end if;
  insert into public.analytics_events(user_id, name, props) values (uid, p_name, clean);
  return jsonb_build_object('ok', true);
end;
$$;

-- Guest data deletion: anonymize seats, remove owned content where safe,
-- delete the auth identity. Sessions keep immutable pack versions (retention).
create or replace function public.delete_my_data()
returns jsonb language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  uid uuid := app_private.require_auth();
begin
  update public.room_players
  set nickname_snapshot = 'Deleted', presence_state = 'left', left_at = coalesce(left_at, now()), ready = false
  where user_id = uid;
  update public.game_packs set status = 'archived', owner_user_id = null
  where owner_user_id = uid and exists (
    select 1 from public.game_sessions s
    join public.game_pack_versions v on v.id = s.pack_version_id
    where v.pack_id = game_packs.id);
  delete from public.game_packs where owner_user_id = uid;
  delete from public.reports where reporter_id = uid;
  delete from public.analytics_events where user_id = uid;
  delete from public.profiles where id = uid;
  delete from auth.users where id = uid;
  return jsonb_build_object('deleted', true);
end;
$$;

-- Lazy expiry sweep (schedule via pg_cron when available).
create or replace function public.expire_idle_rooms()
returns integer language plpgsql security definer set search_path = public, app_private, pg_temp as $$
declare
  n integer;
begin
  with expired as (
    update public.rooms set status = 'expired'
    where expires_at < now() and status in ('waiting','ready_check','in_game','paused')
    returning id
  )
  select count(*) into n from expired;
  return n;
end;
$$;

revoke all on function public.report_target(text, uuid, text, text) from public, anon;
revoke all on function public.is_admin() from public, anon;
revoke all on function public.admin_list_reports(text) from public, anon;
revoke all on function public.admin_resolve_report(uuid, text, text) from public, anon;
revoke all on function public.admin_set_flag(text, boolean) from public, anon;
revoke all on function public.admin_stats() from public, anon;
revoke all on function public.track_event(text, jsonb) from public, anon;
revoke all on function public.delete_my_data() from public, anon;
revoke all on function public.expire_idle_rooms() from public, anon;
grant execute on function public.report_target(text, uuid, text, text) to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.admin_list_reports(text) to authenticated;
grant execute on function public.admin_resolve_report(uuid, text, text) to authenticated;
grant execute on function public.admin_set_flag(text, boolean) to authenticated;
grant execute on function public.admin_stats() to authenticated;
grant execute on function public.track_event(text, jsonb) to authenticated;
grant execute on function public.delete_my_data() to authenticated;
grant execute on function public.expire_idle_rooms() to authenticated;
