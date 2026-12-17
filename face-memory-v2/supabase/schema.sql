-- Run this once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  descriptors jsonb not null default '[]',   -- list of 128-number face descriptors
  facts jsonb not null default '[]',         -- list of remembered sentences
  visits int not null default 1,
  last_seen timestamptz default now(),
  created_at timestamptz default now()
);

alter table public.people enable row level security;

-- Each logged-in account can only see and change its OWN rows
create policy "Owner full access" on public.people
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
