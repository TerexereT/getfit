-- Pegar en el SQL Editor del proyecto. Esta fase no lo ejecuta.

create table if not exists public.user_blobs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  updated_at_ms bigint not null,
  blob jsonb not null
);

alter table public.user_blobs enable row level security;

create policy user_blobs_own
  on public.user_blobs
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
