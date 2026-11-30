-- One row per (user, activity) on a user's bucket list.
create table if not exists public.bucket_list_entries (
  user_id      uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  activity_id  text        not null,
  status       text        not null check (status in ('saved', 'completed')),
  saved_at     timestamptz not null default now(),
  completed_at timestamptz,
  primary key (user_id, activity_id)
);

alter table public.bucket_list_entries enable row level security;

grant select, insert, update, delete on public.bucket_list_entries to authenticated;

-- Users can only see and change their own rows.
create policy "Users read own entries"
  on public.bucket_list_entries for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users insert own entries"
  on public.bucket_list_entries for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users update own entries"
  on public.bucket_list_entries for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users delete own entries"
  on public.bucket_list_entries for delete to authenticated
  using ((select auth.uid()) = user_id);
