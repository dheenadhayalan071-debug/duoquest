-- DUOQUEST 0001: extensions, enums, core tables, indexes, triggers.
-- Reference baseline from spec §8, extended with ready/sequence/title columns
-- required by the room lifecycle and realtime protocol.

create extension if not exists pgcrypto;

create type public.room_status as enum
  ('waiting','ready_check','in_game','paused','completed','closed','expired');
create type public.session_status as enum
  ('active','paused','completed','abandoned');
create type public.round_status as enum
  ('active','revealed','skipped','expired');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 24),
  avatar_key text not null default 'spark',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  code_display text not null,
  invite_token_hash text unique,
  host_player_id uuid,
  title text check (title is null or char_length(title) <= 80),
  status public.room_status not null default 'waiting',
  settings jsonb not null default '{}'::jsonb,
  selected_pack_version_id uuid,
  event_seq bigint not null default 0,
  expires_at timestamptz not null default now() + interval '6 hours',
  created_at timestamptz not null default now()
);

create table public.room_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seat smallint not null check (seat in (1,2)),
  nickname_snapshot text not null check (char_length(nickname_snapshot) between 2 and 24),
  avatar_key text not null default 'spark',
  presence_state text not null default 'online'
    check (presence_state in ('online','away','disconnected','left')),
  ready boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  left_at timestamptz,
  unique(room_id, user_id),
  unique(room_id, seat)
);

alter table public.rooms
  add constraint rooms_host_player_fk
  foreign key (host_player_id) references public.room_players(id)
  on delete set null deferrable initially deferred;

create table public.game_packs (
  id uuid primary key default gen_random_uuid(),
  -- NULL owner = curated system pack (architecture decision ADR-004)
  owner_user_id uuid references auth.users(id) on delete set null,
  title text not null check (char_length(title) between 3 and 80),
  description text check (description is null or char_length(description) <= 300),
  mode text not null check (mode in ('choice_battle','mystery_files','future_simulator')),
  visibility text not null default 'private'
    check (visibility in ('private','unlisted','public')),
  status text not null default 'draft'
    check (status in ('draft','published','archived')),
  round_count integer not null default 0 check (round_count >= 0),
  current_version_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.game_pack_versions (
  id uuid primary key default gen_random_uuid(),
  pack_id uuid not null references public.game_packs(id) on delete cascade,
  version integer not null check (version > 0),
  schema_version integer not null default 1,
  content jsonb not null,
  checksum text not null default '',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique(pack_id, version)
);

alter table public.game_packs
  add constraint game_packs_current_version_fk
  foreign key (current_version_id) references public.game_pack_versions(id);

alter table public.rooms
  add constraint rooms_selected_pack_fk
  foreign key (selected_pack_version_id) references public.game_pack_versions(id);

create table public.game_sessions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  pack_version_id uuid not null references public.game_pack_versions(id),
  status public.session_status not null default 'active',
  current_round_index integer not null default 0 check (current_round_index >= 0),
  started_at timestamptz not null default now(),
  paused_at timestamptz,
  completed_at timestamptz
);

create table public.game_rounds (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.game_sessions(id) on delete cascade,
  round_index integer not null check (round_index >= 0),
  status public.round_status not null default 'active',
  payload_snapshot jsonb not null,
  deadline_at timestamptz,
  revealed_at timestamptz,
  unique(session_id, round_index)
);

create table public.round_submissions (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.game_rounds(id) on delete cascade,
  player_id uuid not null references public.room_players(id) on delete cascade,
  payload jsonb not null,
  idempotency_key uuid not null,
  submitted_at timestamptz not null default now(),
  accepted_at timestamptz not null default now(),
  unique(round_id, player_id),
  unique(player_id, idempotency_key)
);

create table public.score_ledger (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.game_sessions(id) on delete cascade,
  player_id uuid not null references public.room_players(id) on delete cascade,
  event_type text not null,
  points_delta integer not null,
  source_event_id uuid not null,
  created_at timestamptz not null default now(),
  -- one ledger entry per (round, player, event kind); ADR-005
  unique(source_event_id, player_id, event_type)
);

create table public.room_events (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  sequence bigint not null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(room_id, sequence)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users(id) on delete set null,
  target_type text not null check (target_type in ('player','pack','room','content')),
  target_id uuid not null,
  reason text not null check (char_length(reason) between 3 and 120),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')),
  resolution_note text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text,
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.analytics_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  props jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index room_players_user_idx on public.room_players(user_id);
create index room_players_room_idx on public.room_players(room_id);
create index sessions_room_idx on public.game_sessions(room_id, started_at desc);
create index rounds_session_idx on public.game_rounds(session_id, round_index);
create index submissions_round_idx on public.round_submissions(round_id);
create index room_events_room_idx on public.room_events(room_id, created_at desc);
create index score_ledger_session_idx on public.score_ledger(session_id);
create index game_packs_owner_idx on public.game_packs(owner_user_id);
create index reports_status_idx on public.reports(status, created_at desc);
create index analytics_name_idx on public.analytics_events(name, created_at desc);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger game_packs_updated before update on public.game_packs
  for each row execute function public.set_updated_at();
