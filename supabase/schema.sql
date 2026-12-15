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
