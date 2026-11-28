-- getFit · account_profiles (opción A)
-- Incluye user_blobs IF NOT EXISTS (origen de lectura legado) + filas por (user_id, profile_id).
-- user_blobs.sql del repo se conserva; esta migración es el apply idempotente.

create table if not exists public.user_blobs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  updated_at_ms bigint not null,
  blob jsonb not null
);

alter table public.user_blobs enable row level security;

do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'user_blobs' and policyname = 'user_blobs_own'
  ) then
    create policy user_blobs_own
      on public.user_blobs
      for all
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;
end $$;

create table if not exists public.account_profiles (
  user_id uuid not null references auth.users (id) on delete cascade,
  profile_id text not null,
  display_name text not null default '',
  city text,
  sex text,
  theme text not null default 'lima',
  revision bigint not null default 0,
  updated_at_ms bigint not null default 0,
  deleted boolean not null default false,
  blob jsonb not null default '{}'::jsonb,
  legacy_blob_imported boolean not null default false,
  primary key (user_id, profile_id),
  constraint account_profiles_profile_id_ok check (profile_id ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  constraint account_profiles_revision_nonneg check (revision >= 0),
  constraint account_profiles_theme_ok check (theme in ('lima', 'rosa', 'azul', 'rojo'))
);

create index if not exists account_profiles_user_updated_idx
  on public.account_profiles (user_id, updated_at_ms desc);

alter table public.account_profiles enable row level security;

do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'account_profiles' and policyname = 'account_profiles_own'
  ) then
    create policy account_profiles_own
      on public.account_profiles
      for all
      to authenticated
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;
end $$;

comment on table public.account_profiles is
  'Sync aditivo por perfil. blob: SYNC_FIELDS (sin session/live). theme: lima|rosa|azul|rojo. user_blobs queda solo para recuperación legada.';

grant select, insert, update, delete on table public.user_blobs to authenticated;
grant select, insert, update, delete on table public.account_profiles to authenticated;
