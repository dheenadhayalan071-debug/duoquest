-- DUOQUEST 0003: default-deny RLS + minimal grants + realtime publication.
-- Clients never write authoritative state directly; all mutations go through
-- SECURITY DEFINER RPCs. Secret-bearing tables (game_rounds, round_submissions)
-- have NO select policies: reads happen only via authorized RPC projections.

alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.game_packs enable row level security;
alter table public.game_pack_versions enable row level security;
alter table public.game_sessions enable row level security;
alter table public.game_rounds enable row level security;
alter table public.round_submissions enable row level security;
alter table public.score_ledger enable row level security;
alter table public.room_events enable row level security;
alter table public.reports enable row level security;
alter table public.audit_logs enable row level security;
alter table public.analytics_events enable row level security;

-- Strip Supabase's default broad grants, then re-grant the minimum.
revoke all on all tables in schema public from anon, authenticated;

-- RLS policies evaluate as the calling role and need the membership helper.
grant usage on schema app_private to authenticated;
grant execute on function app_private.is_member(uuid) to authenticated;

grant select, insert, update on public.profiles to authenticated;
grant select on public.rooms to authenticated;
grant select on public.room_players to authenticated;
grant select on public.game_packs to authenticated;
grant select on public.game_pack_versions to authenticated;
grant select on public.game_sessions to authenticated;
grant select on public.score_ledger to authenticated;
grant select on public.room_events to authenticated;
grant select, insert on public.reports to authenticated;

-- profiles: own row only
create policy profiles_select_own on public.profiles
  for select to authenticated using (id = auth.uid());
create policy profiles_insert_own on public.profiles
  for insert to authenticated with check (id = auth.uid());
create policy profiles_update_own on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- rooms: members only (metadata; codes/tokens are stored hashed)
create policy rooms_select_member on public.rooms
  for select to authenticated using (app_private.is_member(id));

-- room_players: peers see the two seat summaries
create policy room_players_select_member on public.room_players
  for select to authenticated using (app_private.is_member(room_id));

-- game_packs: owner sees everything; others see published public/unlisted metadata
create policy game_packs_select on public.game_packs
  for select to authenticated using (
    owner_user_id = auth.uid()
    or (status = 'published' and visibility in ('public','unlisted'))
  );

-- game_pack_versions: owner only (content may contain mystery solutions).
-- Playable content reaches other players exclusively through RPC projections.
create policy game_pack_versions_select_owner on public.game_pack_versions
  for select to authenticated using (
    exists (select 1 from public.game_packs p where p.id = pack_id and p.owner_user_id = auth.uid())
  );

-- sessions: room members
create policy game_sessions_select_member on public.game_sessions
  for select to authenticated using (app_private.is_member(room_id));

-- score ledger: room members (transparency; writes are RPC-only)
create policy score_ledger_select_member on public.score_ledger
  for select to authenticated using (
    exists (select 1 from public.game_sessions s where s.id = session_id and app_private.is_member(s.room_id))
  );

-- room events: members only; also gates Realtime postgres_changes delivery
create policy room_events_select_member on public.room_events
  for select to authenticated using (app_private.is_member(room_id));

-- reports: create and read your own
create policy reports_insert_own on public.reports
  for insert to authenticated with check (reporter_id = auth.uid());
create policy reports_select_own on public.reports
  for select to authenticated using (reporter_id = auth.uid());

-- game_rounds, round_submissions, audit_logs, analytics_events: no client policies.

-- Realtime: broadcast minimal room events via postgres_changes (RLS-gated).
alter publication supabase_realtime add table public.room_events;
