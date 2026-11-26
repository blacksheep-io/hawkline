-- HAWKLINE Optional Cloud Persistence Schema (PostgreSQL / Supabase)
-- Run via Supabase SQL editor or `supabase db push`.
-- Never expose service_role credentials in client code; RLS protects all user rows.

create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade unique,
  callsign text not null check (char_length(callsign) between 2 and 16),
  level integer not null default 1 check (level >= 1),
  xp integer not null default 0 check (xp >= 0),
  credits integer not null default 0 check (credits >= 0),
  sp integer not null default 0 check (sp >= 0),
  first_win_date text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.player_stats (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  matches integer not null default 0,
  wins integer not null default 0,
  kills integer not null default 0,
  deaths integer not null default 0,
  dodges integer not null default 0,
  raid_clears integer not null default 0
);

create table if not exists public.aircraft_unlocks (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  aircraft_id text not null check (aircraft_id in ('falcon', 'viper', 'bulwark')),
  livery_index integer not null default 0 check (livery_index between 0 and 3),
  unlocked_at timestamptz not null default now(),
  unique (profile_id, aircraft_id)
);

create table if not exists public.aircraft_loadouts (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  selected_aircraft text not null default 'falcon',
  streak_slot_1 text not null default 'shield',
  streak_slot_2 text not null default 'drone'
);

create table if not exists public.achievements (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  achievement_key text not null,
  unlocked_at timestamptz not null default now(),
  unique (profile_id, achievement_key)
);

create table if not exists public.mission_records (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  date_key text not null,
  mission_type text not null,
  progress integer not null default 0,
  claimed boolean not null default false,
  unique (profile_id, date_key)
);

create table if not exists public.match_history (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  mode text not null,
  aircraft text not null,
  kills integer not null default 0,
  deaths integer not null default 0,
  won boolean not null default false,
  xp_earned integer not null default 0,
  credits_earned integer not null default 0,
  played_at timestamptz not null default now()
);

create table if not exists public.leaderboards (
  callsign text primary key,
  level integer not null default 1,
  kills integer not null default 0,
  wins integer not null default 0,
  raid_clears integer not null default 0,
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security across all tables
alter table public.profiles enable row level security;
alter table public.player_stats enable row level security;
alter table public.aircraft_unlocks enable row level security;
alter table public.aircraft_loadouts enable row level security;
alter table public.achievements enable row level security;
alter table public.mission_records enable row level security;
alter table public.match_history enable row level security;
alter table public.leaderboards enable row level security;

-- Owner-scoped policies for authenticated pilot records
create policy "Users can view own profile"
  on public.profiles for select using (auth.uid() = user_id);
create policy "Users can update own profile"
  on public.profiles for update using (auth.uid() = user_id);
create policy "Users can insert own profile"
  on public.profiles for insert with check (auth.uid() = user_id);

create policy "Users manage own stats"
  on public.player_stats for all
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = auth.uid()));

create policy "Users manage own aircraft unlocks"
  on public.aircraft_unlocks for all
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = auth.uid()));

create policy "Users manage own loadouts"
  on public.aircraft_loadouts for all
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = auth.uid()));

create policy "Users manage own achievements"
  on public.achievements for all
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = auth.uid()));

create policy "Users manage own mission records"
  on public.mission_records for all
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = auth.uid()));

create policy "Users view own match history"
  on public.match_history for all
  using (exists (select 1 from public.profiles p where p.id = profile_id and p.user_id = auth.uid()));

-- Public read access for leaderboards; authenticated upsert
create policy "Public leaderboard read"
  on public.leaderboards for select using (true);
create policy "Authenticated leaderboard upsert"
  on public.leaderboards for insert to authenticated with check (true);
