-- Run in a temporary migrated PostgreSQL/Supabase database as its owner.
begin;
insert into public.leaderboards(callsign, verified_at)
values ('QA-HIDDEN-742', null), ('QA-PUBLIC-742', now())
on conflict (callsign) do update set verified_at = excluded.verified_at;

do $$
declare
  role_name text;
  privilege_name text;
begin
  foreach role_name in array array['anon', 'authenticated'] loop
    foreach privilege_name in array array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege(role_name, 'public.leaderboards', privilege_name) then
        raise exception '% has unexpected leaderboard privilege %', role_name, privilege_name;
      end if;
    end loop;
    if not has_column_privilege(role_name, 'public.leaderboards', 'callsign', 'SELECT')
      or has_column_privilege(role_name, 'public.leaderboards', 'raid_clears', 'SELECT') then
      raise exception 'Incorrect standings read scope for %', role_name;
    end if;
  end loop;
end $$;

set local role anon;
do $$
begin
  if exists (select callsign from public.leaderboards where callsign = 'QA-HIDDEN-742')
    or not exists (select callsign from public.leaderboards where callsign = 'QA-PUBLIC-742') then
    raise exception 'Unverified or missing published fixture in public standings';
  end if;
end $$;
rollback;
