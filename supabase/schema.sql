-- Optional cloud accounts & sync schema for Supabase.
-- Run this once in the Supabase SQL Editor, then set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.

create table if not exists public.user_sync (
  user_id uuid primary key references auth.users(id) on delete cascade,
  repertoires jsonb not null default '[]'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  settings jsonb,
  game_accounts jsonb,
  srs_cards jsonb not null default '{}'::jsonb,
  review_log jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_sync
  add column if not exists srs_cards jsonb not null default '{}'::jsonb;

alter table public.user_sync
  add column if not exists review_log jsonb not null default '{}'::jsonb;

alter table public.user_sync enable row level security;

drop policy if exists "Users can read their own sync row" on public.user_sync;
create policy "Users can read their own sync row"
  on public.user_sync for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own sync row" on public.user_sync;
create policy "Users can insert their own sync row"
  on public.user_sync for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own sync row" on public.user_sync;
create policy "Users can update their own sync row"
  on public.user_sync for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own sync row" on public.user_sync;
create policy "Users can delete their own sync row"
  on public.user_sync for delete
  using (auth.uid() = user_id);

-- Admin allowlist, broadcast modal announcements, and strictly anonymous aggregate stats.

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.admins enable row level security;

drop policy if exists "Admins can view own admin record" on public.admins;
create policy "Admins can view own admin record"
  on public.admins for select
  to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.is_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_admin() from anon, public;
grant execute on function public.is_admin() to authenticated;

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 1500),
  tone text not null default 'feature' check (tone in ('info', 'feature', 'warning')),
  cta_label text check (cta_label is null or char_length(cta_label) <= 48),
  cta_view text check (cta_view is null or cta_view in ('home', 'openings', 'repertoire', 'review', 'engine', 'games', 'about')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_announcements_active_created
  on public.announcements (active, created_at desc);

alter table public.announcements enable row level security;

drop policy if exists "Anyone can read active announcements" on public.announcements;
drop policy if exists "Public can read active announcements" on public.announcements;
create policy "Public can read active announcements"
  on public.announcements for select
  to anon, authenticated
  using (active = true);

drop policy if exists "Admins can read all announcements" on public.announcements;
create policy "Admins can read all announcements"
  on public.announcements for select
  to authenticated
  using (public.is_admin());

drop policy if exists "Admins can insert announcements" on public.announcements;
create policy "Admins can insert announcements"
  on public.announcements for insert
  to authenticated
  with check (public.is_admin());

drop policy if exists "Admins can update announcements" on public.announcements;
create policy "Admins can update announcements"
  on public.announcements for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "Admins can delete announcements" on public.announcements;
create policy "Admins can delete announcements"
  on public.announcements for delete
  to authenticated
  using (public.is_admin());

create table if not exists public.app_events (
  id bigint generated always as identity primary key,
  visitor_id text not null check (visitor_id ~ '^[0-9a-f-]{16,64}$'),
  event_type text not null check (event_type in ('visit', 'opening_practice', 'feature_used')),
  opening_id text check (opening_id is null or char_length(opening_id) <= 120),
  opening_name text check (opening_name is null or char_length(opening_name) <= 160),
  eco text check (eco is null or char_length(eco) <= 16),
  color text check (color is null or color in ('white', 'black')),
  mode text check (mode is null or char_length(mode) <= 32),
  feature text check (feature is null or char_length(feature) <= 40),
  created_at timestamptz not null default now()
);

create index if not exists idx_app_events_created_at
  on public.app_events (created_at desc);

create index if not exists idx_app_events_type_created
  on public.app_events (event_type, created_at desc);

create index if not exists idx_app_events_opening_practice
  on public.app_events (opening_id, eco)
  where event_type = 'opening_practice';

alter table public.app_events enable row level security;

drop policy if exists "Anyone can log anonymous app events" on public.app_events;
create policy "Anyone can log anonymous app events"
  on public.app_events for insert
  to anon, authenticated
  with check (
    char_length(visitor_id) between 16 and 64
    and event_type in ('visit', 'opening_practice', 'feature_used')
  );

drop policy if exists "Only admins can read app events" on public.app_events;
create policy "Only admins can read app events"
  on public.app_events for select
  to authenticated
  using (public.is_admin());

create or replace function public.get_admin_stats(days int default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  window_days int := greatest(1, least(coalesce(days, 30), 90));
  cutoff timestamptz := now() - make_interval(days => window_days);
  today_start timestamptz := date_trunc('day', now());
begin
  if not public.is_admin() then
    raise exception 'Forbidden';
  end if;

  return jsonb_build_object(
    'windowDays', window_days,
    'uniqueVisitorsTotal', (select count(distinct visitor_id) from public.app_events),
    'uniqueVisitorsToday', (select count(distinct visitor_id) from public.app_events where created_at >= today_start),
    'uniqueVisitors7d', (select count(distinct visitor_id) from public.app_events where created_at >= now() - interval '7 days'),
    'uniqueVisitors30d', (select count(distinct visitor_id) from public.app_events where created_at >= now() - interval '30 days'),
    'totalVisits', (select count(*) from public.app_events where event_type = 'visit' and created_at >= cutoff),
    'totalPracticeSessions', (select count(*) from public.app_events where event_type = 'opening_practice' and created_at >= cutoff),
    'totalGameReviews', (select count(*) from public.app_events where event_type = 'feature_used' and feature = 'game_review' and created_at >= cutoff),
    'totalCloudAccounts', (select count(*) from auth.users),
    'activeSyncedAccounts7d', (select count(*) from public.user_sync where updated_at >= now() - interval '7 days'),
    'totalSyncedRepertoires', (
      select coalesce(sum(case when jsonb_typeof(repertoires) = 'array' then jsonb_array_length(repertoires) else 0 end), 0)
      from public.user_sync
    ),
    'totalSyncedSrsCards', (
      select coalesce(sum(case when jsonb_typeof(srs_cards) = 'object' then (select count(*) from jsonb_object_keys(srs_cards)) else 0 end), 0)
      from public.user_sync
    ),
    'colorSplit', jsonb_build_object(
      'white', (select count(*) from public.app_events where event_type = 'opening_practice' and color = 'white' and created_at >= cutoff),
      'black', (select count(*) from public.app_events where event_type = 'opening_practice' and color = 'black' and created_at >= cutoff)
    ),
    'topOpenings', coalesce((
      select jsonb_agg(row_to_json(t))
      from (
        select
          coalesce(eco, '') as eco,
          coalesce(opening_name, opening_id, 'Custom line') as "openingName",
          coalesce(opening_id, '') as "openingId",
          count(*)::int as count,
          count(*) filter (where color = 'white')::int as "whiteCount",
          count(*) filter (where color = 'black')::int as "blackCount"
        from public.app_events
        where event_type = 'opening_practice'
          and created_at >= cutoff
          and opening_name is not null
        group by eco, opening_name, opening_id
        order by count(*) desc, max(created_at) desc
        limit 12
      ) t
    ), '[]'::jsonb),
    'featureCounts', coalesce((
      select jsonb_agg(row_to_json(f))
      from (
        select feature, count(*)::int as count
        from public.app_events
        where event_type = 'feature_used'
          and created_at >= cutoff
          and feature is not null
        group by feature
        order by count(*) desc
      ) f
    ), '[]'::jsonb),
    'dailyActivity', coalesce((
      select jsonb_agg(row_to_json(d) order by d.day asc)
      from (
        select
          to_char(gs::date, 'YYYY-MM-DD') as day,
          coalesce((
            select count(distinct e.visitor_id)::int
            from public.app_events e
            where e.created_at >= gs::date and e.created_at < (gs::date + interval '1 day')
          ), 0) as "uniqueVisitors",
          coalesce((
            select count(*)::int
            from public.app_events e
            where e.event_type = 'opening_practice'
              and e.created_at >= gs::date and e.created_at < (gs::date + interval '1 day')
          ), 0) as "practiceSessions"
        from generate_series(
          (now() - make_interval(days => greatest(1, least(window_days, 30)) - 1))::date,
          now()::date,
          interval '1 day'
        ) as gs
      ) d
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_admin_stats(int) from anon, public;
grant execute on function public.get_admin_stats(int) to authenticated;
