-- Older browser-submitted entries remain available to the administrator for review.
-- A trusted publisher sets verified_at only after validating a result.
begin;

alter table public.leaderboards add column if not exists verified_at timestamptz;
alter table public.leaderboards enable row level security;
drop policy if exists "Authenticated leaderboard upsert" on public.leaderboards;
drop policy if exists "Public leaderboard read" on public.leaderboards;
create policy "Read published standings" on public.leaderboards
  for select to anon, authenticated using (verified_at is not null);

revoke all privileges on table public.leaderboards from public, anon, authenticated;
grant select (callsign, level, kills, wins, verified_at) on public.leaderboards to anon, authenticated;

-- Row security does not govern TRUNCATE, REFERENCES or TRIGGER.
revoke all privileges on table public.profiles, public.player_stats, public.aircraft_unlocks,
  public.aircraft_loadouts, public.achievements, public.mission_records, public.match_history from public, anon;
revoke truncate, references, trigger on table public.profiles, public.player_stats, public.aircraft_unlocks,
  public.aircraft_loadouts, public.achievements, public.mission_records, public.match_history from authenticated;

commit;
