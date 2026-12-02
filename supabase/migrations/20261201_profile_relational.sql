-- getFit · Fases 1–3: catálogo + dominio relacional por perfil + backfill + profile_blob_v
-- Idempotente: IF NOT EXISTS / ON CONFLICT / guards de policies y triggers.
-- jsonb de dominio prohibido salvo sessions.extras y account_profiles.blob.
-- No inventa provider_exercise_id: matches solo si el blob ya trae exerciseRef.providers['exerciseapi.dev'].id.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.gf_jsonb_int(j jsonb, k text)
returns integer
language sql
immutable
as $$
  select case
    when j is null or not (j ? k) or jsonb_typeof(j -> k) = 'null' then null
    when jsonb_typeof(j -> k) = 'number' then trunc((j ->> k)::numeric)::integer
    else null
  end;
$$;

create or replace function public.gf_jsonb_bigint(j jsonb, k text)
returns bigint
language sql
immutable
as $$
  select case
    when j is null or not (j ? k) or jsonb_typeof(j -> k) = 'null' then null
    when jsonb_typeof(j -> k) in ('number', 'string') and (j ->> k) ~ '^-?[0-9]+$' then (j ->> k)::bigint
    else null
  end;
$$;

create or replace function public.gf_jsonb_text(j jsonb, k text)
returns text
language sql
immutable
as $$
  select case
    when j is null or not (j ? k) or jsonb_typeof(j -> k) = 'null' then null
    else nullif(j ->> k, '')
  end;
$$;

create or replace function public.gf_jsonb_bool(j jsonb, k text, fallback boolean)
returns boolean
language sql
immutable
as $$
  select case
    when j is null or not (j ? k) or jsonb_typeof(j -> k) = 'null' then fallback
    when jsonb_typeof(j -> k) = 'boolean' then (j ->> k)::boolean
    else fallback
  end;
$$;

-- ---------------------------------------------------------------------------
-- Fase 1 · Catálogo
-- ---------------------------------------------------------------------------

create table if not exists public.providers (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  constraint providers_slug_uidx unique (slug)
);

create table if not exists public.muscles (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name_en text not null,
  constraint muscles_slug_uidx unique (slug)
);

create table if not exists public.equipment (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name_en text not null,
  constraint equipment_slug_uidx unique (slug)
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name_en text not null,
  constraint categories_slug_uidx unique (slug)
);

create table if not exists public.venues (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  constraint venues_slug_uidx unique (slug)
);

create table if not exists public.exercises (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  source text not null check (source in ('provider', 'custom')),
  owner_user_id uuid references auth.users (id) on delete cascade,
  deleted_at_ms bigint,
  created_at_ms bigint not null default (floor(extract(epoch from now()) * 1000))::bigint,
  constraint exercises_custom_owner_chk check (
    (source = 'provider' and owner_user_id is null)
    or (source = 'custom' and owner_user_id is not null)
  )
);

create unique index if not exists exercises_provider_slug_uidx
  on public.exercises (slug)
  where source = 'provider' and deleted_at_ms is null;

create unique index if not exists exercises_custom_owner_slug_uidx
  on public.exercises (owner_user_id, slug)
  where source = 'custom' and deleted_at_ms is null;

create table if not exists public.exercise_translations (
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  locale text not null,
  title text not null,
  description text,
  primary key (exercise_id, locale)
);

create table if not exists public.exercise_muscles (
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  muscle_id uuid not null references public.muscles (id) on delete cascade,
  role text,
  primary key (exercise_id, muscle_id)
);

create table if not exists public.exercise_equipment (
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  equipment_id uuid not null references public.equipment (id) on delete cascade,
  primary key (exercise_id, equipment_id)
);

create table if not exists public.exercise_categories (
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  primary key (exercise_id, category_id)
);

create table if not exists public.exercise_attrs (
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  attr_key text not null,
  attr_value text not null,
  primary key (exercise_id, attr_key)
);

create table if not exists public.exercise_provider_matches (
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  provider_id uuid not null references public.providers (id) on delete cascade,
  provider_exercise_id text not null,
  provider_name text,
  matched_at text,
  match_method text,
  primary key (exercise_id, provider_id),
  constraint exercise_provider_matches_provider_ex_uidx unique (provider_id, provider_exercise_id)
);

create table if not exists public.exercise_aliases (
  alias text primary key,
  exercise_id uuid not null references public.exercises (id) on delete cascade
);

create table if not exists public.exercise_media (
  id uuid primary key default gen_random_uuid(),
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  owner_user_id uuid references auth.users (id) on delete cascade,
  kind text not null check (kind in ('video', 'image', 'gif', 'other')),
  url text not null,
  is_primary boolean not null default false,
  sort_index integer not null default 0,
  deleted_at_ms bigint
);

create table if not exists public.exercise_help_cache (
  exercise_id uuid primary key references public.exercises (id) on delete cascade,
  schema_name text,
  name text,
  overview text,
  how_to text[] not null default '{}',
  fetched_at text,
  provider_exercise_id text,
  video_url text
);

create or replace view public.exercise_card_v
  with (security_invoker = true)
as
select
  e.id as exercise_id,
  e.slug,
  e.source,
  t.locale,
  t.title,
  t.description,
  (
    exists (
      select 1 from public.exercise_media m
      where m.exercise_id = e.id
        and m.kind = 'video'
        and m.deleted_at_ms is null
    )
    or coalesce(nullif(h.video_url, ''), '') <> ''
  ) as has_video,
  exists (
    select 1 from public.exercise_media m
    where m.exercise_id = e.id
      and m.deleted_at_ms is null
      and (m.kind <> 'video' or m.is_primary is not true)
  ) as has_extra_media
from public.exercises e
join public.exercise_translations t on t.exercise_id = e.id
left join public.exercise_help_cache h on h.exercise_id = e.id
where e.deleted_at_ms is null;

comment on view public.exercise_card_v is
  'Card de catálogo: title/description por locale, has_video (media o help.video_url real), has_extra_media.';

-- ---------------------------------------------------------------------------
-- Fase 1 · Dominio por perfil
-- ---------------------------------------------------------------------------

create table if not exists public.routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  profile_id text not null,
  local_id text not null,
  name text not null,
  sort_index integer not null default 0,
  deleted_at_ms bigint,
  constraint routines_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade,
  constraint routines_local_id_uidx unique (user_id, profile_id, local_id)
);

create index if not exists routines_profile_idx
  on public.routines (user_id, profile_id);

create table if not exists public.routine_cardio (
  routine_id uuid primary key references public.routines (id) on delete cascade,
  warmup_sec integer not null,
  jog_sec integer not null,
  walk_sec integer not null,
  blocks integer not null,
  cooldown_sec integer
);

create table if not exists public.routine_strength (
  routine_id uuid primary key references public.routines (id) on delete cascade,
  use_plan boolean not null default true,
  legs_week smallint check (legs_week is null or legs_week in (1, 2))
);

create table if not exists public.routine_venues (
  routine_id uuid not null references public.routines (id) on delete cascade,
  venue_id uuid not null references public.venues (id) on delete restrict,
  sort_index integer not null default 0,
  primary key (routine_id, venue_id)
);

create table if not exists public.routine_exercises (
  id uuid primary key default gen_random_uuid(),
  routine_id uuid not null references public.routines (id) on delete cascade,
  exercise_id uuid references public.exercises (id) on delete set null,
  sort_index integer not null default 0,
  sets integer,
  reps_min integer,
  reps_max integer,
  rest_sec integer,
  side text,
  cue text,
  deleted_at_ms bigint
);

create index if not exists routine_exercises_routine_idx
  on public.routine_exercises (routine_id, sort_index);

create table if not exists public.weeks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  profile_id text not null,
  local_id text not null,
  name text not null,
  goal text not null default '',
  schedule_time text,
  sort_index integer not null default 0,
  deleted_at_ms bigint,
  constraint weeks_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade,
  constraint weeks_local_id_uidx unique (user_id, profile_id, local_id)
);

create index if not exists weeks_profile_idx
  on public.weeks (user_id, profile_id);

create table if not exists public.week_day_assignments (
  week_id uuid not null references public.weeks (id) on delete cascade,
  dow smallint not null check (dow between 0 and 6),
  routine_id uuid not null references public.routines (id) on delete cascade,
  primary key (week_id, dow)
);

create table if not exists public.profile_settings (
  user_id uuid not null,
  profile_id text not null,
  audio_mode text not null default 'ambient',
  volume numeric not null default 0.8,
  selected_routine_id uuid references public.routines (id) on delete set null,
  engine text not null default 'webaudio',
  schedule_time text,
  reminders_enabled boolean not null default false,
  active_level_id smallint not null default 1,
  legs_week smallint not null default 1,
  level_pinned boolean not null default false,
  history_grain text not null default 'week',
  active_week_id uuid references public.weeks (id) on delete set null,
  primary key (user_id, profile_id),
  constraint profile_settings_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade
);

comment on table public.profile_settings is
  'Settings canónicos. scheduleDays NO se persiste: se deriva de week_day_assignments de la semana activa.';

create table if not exists public.profile_routine_config (
  user_id uuid not null,
  profile_id text not null,
  name text not null default '',
  commute text,
  commute_modes text[] not null default '{}',
  cardio text,
  strength_venues text[] not null default '{}',
  order_key text,
  time_budget_min integer,
  intensity text,
  days_per_week integer,
  source text,
  primary key (user_id, profile_id),
  constraint profile_routine_config_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade
);

create table if not exists public.profile_spoter (
  user_id uuid not null,
  profile_id text not null,
  is_on boolean not null default false,
  bro_id text,
  bro_can_save boolean not null default false,
  primary key (user_id, profile_id),
  constraint profile_spoter_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade
);

create table if not exists public.profile_skipped_slots (
  user_id uuid not null,
  profile_id text not null,
  slot_id text not null,
  sort_index integer not null default 0,
  primary key (user_id, profile_id, slot_id),
  constraint profile_skipped_slots_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade
);

create table if not exists public.plan_meta (
  user_id uuid not null,
  profile_id text not null,
  version integer not null default 1,
  primary key (user_id, profile_id),
  constraint plan_meta_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade
);

create table if not exists public.plan_levels (
  user_id uuid not null,
  profile_id text not null,
  level_id integer not null,
  jog_sec integer,
  walk_sec integer,
  blocks integer,
  warmup_sec integer,
  max_jog_sec integer,
  sort_index integer not null default 0,
  primary key (user_id, profile_id, level_id),
  constraint plan_levels_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade
);

create table if not exists public.plan_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  profile_id text not null,
  exercise_id uuid not null references public.exercises (id) on delete restrict,
  list_key text not null check (list_key in ('upper', 'semana1', 'semana2')),
  local_exercise_id text not null,
  name text not null,
  sort_index integer not null default 0,
  sets integer,
  reps_min integer,
  reps_max integer,
  rest_sec integer,
  side text,
  cue text,
  has_exercise_ref boolean not null default false,
  ref_local_name text,
  canonical_name text,
  deleted_at_ms bigint,
  constraint plan_exercises_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade,
  constraint plan_exercises_list_local_uidx unique (user_id, profile_id, list_key, local_exercise_id)
);

create index if not exists plan_exercises_profile_list_idx
  on public.plan_exercises (user_id, profile_id, list_key, sort_index);

create table if not exists public.plan_exercise_variants (
  plan_exercise_id uuid not null references public.plan_exercises (id) on delete cascade,
  variant_key text not null,
  sort_index integer not null default 0,
  primary key (plan_exercise_id, variant_key)
);

create table if not exists public.profile_gaps (
  user_id uuid not null,
  profile_id text not null,
  local_id text not null,
  after_kind text,
  label text,
  cta text,
  mode text,
  seconds integer,
  in_items boolean not null default false,
  dismissed boolean not null default false,
  sort_index integer not null default 0,
  primary key (user_id, profile_id, local_id),
  constraint profile_gaps_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade
);

create table if not exists public.calendar_soft_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  profile_id text not null,
  local_id text not null,
  at_iso text not null,
  deleted_at_ms bigint,
  constraint calendar_soft_days_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade,
  constraint calendar_soft_days_local_uidx unique (user_id, profile_id, local_id)
);

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  profile_id text not null,
  local_id text not null,
  saved_at_ms bigint not null,
  started_at_ms bigint,
  ended_at_ms bigint,
  planned_for text,
  plan_version integer,
  level_id integer,
  legs_week smallint,
  feel text,
  discomfort boolean not null default false,
  discomfort_note text,
  recovery_note text,
  status text,
  strength_started_at_ms bigint,
  cover_style text,
  cover_data_url text,
  extras jsonb,
  deleted_at_ms bigint,
  constraint sessions_profile_fk
    foreign key (user_id, profile_id)
    references public.account_profiles (user_id, profile_id)
    on delete cascade,
  constraint sessions_local_id_uidx unique (user_id, profile_id, local_id)
);

create index if not exists sessions_profile_saved_idx
  on public.sessions (user_id, profile_id, saved_at_ms);

create table if not exists public.session_cardio (
  session_id uuid primary key references public.sessions (id) on delete cascade,
  mode text,
  actual_jog_ms bigint,
  arrived_at_ms bigint,
  jog_estimated boolean
);

create table if not exists public.session_strength_sets (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  exercise_local_id text not null,
  exercise_variant text,
  exercise_omitted boolean not null default false,
  exercise_sort integer not null default 0,
  set_index integer,
  reps integer,
  set_variant text,
  side text,
  eccentrics_sec integer,
  omitted boolean not null default false,
  started_at_ms bigint,
  ended_at_ms bigint,
  rest_started_at_ms bigint,
  rest_ended_at_ms bigint,
  sort_index integer not null default 0
);

create index if not exists session_strength_sets_session_idx
  on public.session_strength_sets (session_id, exercise_sort, sort_index);

create table if not exists public.session_gaps_run (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  local_id text,
  after_kind text,
  label text,
  mode text,
  cta text,
  started_at_ms bigint,
  ended_at_ms bigint,
  seconds integer,
  sort_index integer not null default 0
);

create table if not exists public.session_spoter_marks (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  who text,
  kind text,
  sec integer,
  sort_index integer not null default 0
);

-- Rutina debe tener cardio y/o strength (deferred: insert routine + hijos en la misma TX).
create or replace function public.gf_assert_routine_has_part(p_routine_id uuid)
returns void
language plpgsql
as $$
declare
  del bigint;
  has_c boolean;
  has_s boolean;
begin
  select deleted_at_ms into del from public.routines where id = p_routine_id;
  if not found or del is not null then
    return;
  end if;
  select exists(select 1 from public.routine_cardio where routine_id = p_routine_id) into has_c;
  select exists(select 1 from public.routine_strength where routine_id = p_routine_id) into has_s;
  if not has_c and not has_s then
    raise exception 'routine % must have cardio and/or strength', p_routine_id;
  end if;
end;
$$;

create or replace function public.gf_trg_routine_has_part()
returns trigger
language plpgsql
as $$
begin
  perform public.gf_assert_routine_has_part(coalesce(new.id, old.id));
  return coalesce(new, old);
end;
$$;

create or replace function public.gf_trg_routine_part_child()
returns trigger
language plpgsql
as $$
begin
  perform public.gf_assert_routine_has_part(coalesce(new.routine_id, old.routine_id));
  return coalesce(new, old);
end;
$$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'routines_require_part') then
    execute $trg$
      create constraint trigger routines_require_part
        after insert or update on public.routines
        deferrable initially deferred
        for each row
        execute function public.gf_trg_routine_has_part()
    $trg$;
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'routine_cardio_require_part') then
    execute $trg$
      create constraint trigger routine_cardio_require_part
        after insert or delete on public.routine_cardio
        deferrable initially deferred
        for each row
        execute function public.gf_trg_routine_part_child()
    $trg$;
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'routine_strength_require_part') then
    execute $trg$
      create constraint trigger routine_strength_require_part
        after insert or delete on public.routine_strength
        deferrable initially deferred
        for each row
        execute function public.gf_trg_routine_part_child()
    $trg$;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- RLS + grants
-- ---------------------------------------------------------------------------

create or replace function public.gf_exercise_visible(p_exercise_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1 from public.exercises e
    where e.id = p_exercise_id
      and e.deleted_at_ms is null
      and (e.source = 'provider' or e.owner_user_id = auth.uid())
  );
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'providers', 'muscles', 'equipment', 'categories', 'venues',
    'exercises', 'exercise_translations', 'exercise_muscles', 'exercise_equipment',
    'exercise_categories', 'exercise_attrs', 'exercise_provider_matches',
    'exercise_aliases', 'exercise_media', 'exercise_help_cache',
    'routines', 'routine_cardio', 'routine_strength', 'routine_venues', 'routine_exercises',
    'weeks', 'week_day_assignments',
    'profile_settings', 'profile_routine_config', 'profile_spoter', 'profile_skipped_slots',
    'plan_meta', 'plan_levels', 'plan_exercises', 'plan_exercise_variants',
    'profile_gaps', 'calendar_soft_days',
    'sessions', 'session_cardio', 'session_strength_sets', 'session_gaps_run', 'session_spoter_marks'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'providers' and policyname = 'providers_select_auth') then
    create policy providers_select_auth on public.providers for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'muscles' and policyname = 'muscles_select_auth') then
    create policy muscles_select_auth on public.muscles for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'equipment' and policyname = 'equipment_select_auth') then
    create policy equipment_select_auth on public.equipment for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'categories' and policyname = 'categories_select_auth') then
    create policy categories_select_auth on public.categories for select to authenticated using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'venues' and policyname = 'venues_select_auth') then
    create policy venues_select_auth on public.venues for select to authenticated using (true);
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercises' and policyname = 'exercises_select_visible') then
    create policy exercises_select_visible on public.exercises for select to authenticated
      using (deleted_at_ms is null and (source = 'provider' or owner_user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercises' and policyname = 'exercises_insert_custom') then
    create policy exercises_insert_custom on public.exercises for insert to authenticated
      with check (source = 'custom' and owner_user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercises' and policyname = 'exercises_update_custom') then
    create policy exercises_update_custom on public.exercises for update to authenticated
      using (source = 'custom' and owner_user_id = auth.uid())
      with check (source = 'custom' and owner_user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercises' and policyname = 'exercises_delete_custom') then
    create policy exercises_delete_custom on public.exercises for delete to authenticated
      using (source = 'custom' and owner_user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_translations' and policyname = 'exercise_translations_select') then
    create policy exercise_translations_select on public.exercise_translations for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_translations' and policyname = 'exercise_translations_write_custom') then
    create policy exercise_translations_write_custom on public.exercise_translations for all to authenticated
      using (exists (select 1 from public.exercises e where e.id = exercise_id and e.source = 'custom' and e.owner_user_id = auth.uid()))
      with check (exists (select 1 from public.exercises e where e.id = exercise_id and e.source = 'custom' and e.owner_user_id = auth.uid()));
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_muscles' and policyname = 'exercise_muscles_select') then
    create policy exercise_muscles_select on public.exercise_muscles for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_equipment' and policyname = 'exercise_equipment_select') then
    create policy exercise_equipment_select on public.exercise_equipment for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_categories' and policyname = 'exercise_categories_select') then
    create policy exercise_categories_select on public.exercise_categories for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_attrs' and policyname = 'exercise_attrs_select') then
    create policy exercise_attrs_select on public.exercise_attrs for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_provider_matches' and policyname = 'exercise_provider_matches_select') then
    create policy exercise_provider_matches_select on public.exercise_provider_matches for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_aliases' and policyname = 'exercise_aliases_select') then
    create policy exercise_aliases_select on public.exercise_aliases for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_help_cache' and policyname = 'exercise_help_cache_select') then
    create policy exercise_help_cache_select on public.exercise_help_cache for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;

  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_media' and policyname = 'exercise_media_select_owner') then
    create policy exercise_media_select_owner on public.exercise_media for select to authenticated
      using (owner_user_id = auth.uid() or (owner_user_id is null and public.gf_exercise_visible(exercise_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'exercise_media' and policyname = 'exercise_media_write_owner') then
    create policy exercise_media_write_owner on public.exercise_media for all to authenticated
      using (owner_user_id = auth.uid())
      with check (owner_user_id = auth.uid());
  end if;
end $$;

do $$
declare
  t text;
  pol text;
begin
  foreach t in array array[
    'routines', 'weeks', 'profile_settings', 'profile_routine_config', 'profile_spoter',
    'profile_skipped_slots', 'plan_meta', 'plan_levels', 'plan_exercises', 'profile_gaps',
    'calendar_soft_days', 'sessions'
  ]
  loop
    pol := t || '_own';
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = pol) then
      execute format(
        'create policy %I on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)',
        pol, t
      );
    end if;
  end loop;
end $$;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'routine_cardio' and policyname = 'routine_cardio_own') then
    create policy routine_cardio_own on public.routine_cardio for all to authenticated
      using (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = auth.uid()))
      with check (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'routine_strength' and policyname = 'routine_strength_own') then
    create policy routine_strength_own on public.routine_strength for all to authenticated
      using (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = auth.uid()))
      with check (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'routine_venues' and policyname = 'routine_venues_own') then
    create policy routine_venues_own on public.routine_venues for all to authenticated
      using (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = auth.uid()))
      with check (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'routine_exercises' and policyname = 'routine_exercises_own') then
    create policy routine_exercises_own on public.routine_exercises for all to authenticated
      using (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = auth.uid()))
      with check (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'week_day_assignments' and policyname = 'week_day_assignments_own') then
    create policy week_day_assignments_own on public.week_day_assignments for all to authenticated
      using (exists (select 1 from public.weeks w where w.id = week_id and w.user_id = auth.uid()))
      with check (exists (select 1 from public.weeks w where w.id = week_id and w.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_exercise_variants' and policyname = 'plan_exercise_variants_own') then
    create policy plan_exercise_variants_own on public.plan_exercise_variants for all to authenticated
      using (exists (select 1 from public.plan_exercises p where p.id = plan_exercise_id and p.user_id = auth.uid()))
      with check (exists (select 1 from public.plan_exercises p where p.id = plan_exercise_id and p.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'session_cardio' and policyname = 'session_cardio_own') then
    create policy session_cardio_own on public.session_cardio for all to authenticated
      using (exists (select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()))
      with check (exists (select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'session_strength_sets' and policyname = 'session_strength_sets_own') then
    create policy session_strength_sets_own on public.session_strength_sets for all to authenticated
      using (exists (select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()))
      with check (exists (select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'session_gaps_run' and policyname = 'session_gaps_run_own') then
    create policy session_gaps_run_own on public.session_gaps_run for all to authenticated
      using (exists (select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()))
      with check (exists (select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'session_spoter_marks' and policyname = 'session_spoter_marks_own') then
    create policy session_spoter_marks_own on public.session_spoter_marks for all to authenticated
      using (exists (select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()))
      with check (exists (select 1 from public.sessions s where s.id = session_id and s.user_id = auth.uid()));
  end if;
end $$;

grant select, insert, update, delete on table
  public.providers, public.muscles, public.equipment, public.categories, public.venues,
  public.exercises, public.exercise_translations, public.exercise_muscles, public.exercise_equipment,
  public.exercise_categories, public.exercise_attrs, public.exercise_provider_matches,
  public.exercise_aliases, public.exercise_media, public.exercise_help_cache,
  public.routines, public.routine_cardio, public.routine_strength, public.routine_venues, public.routine_exercises,
  public.weeks, public.week_day_assignments,
  public.profile_settings, public.profile_routine_config, public.profile_spoter, public.profile_skipped_slots,
  public.plan_meta, public.plan_levels, public.plan_exercises, public.plan_exercise_variants,
  public.profile_gaps, public.calendar_soft_days,
  public.sessions, public.session_cardio, public.session_strength_sets, public.session_gaps_run, public.session_spoter_marks
to authenticated;

grant select on table public.exercise_card_v to authenticated;

-- ---------------------------------------------------------------------------
-- Fase 3 · profile_blob_v (SYNC_FIELDS; scheduleDays derivado)
-- ---------------------------------------------------------------------------

create or replace function public.gf_plan_item_json(p public.plan_exercises)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  item jsonb;
  variants jsonb;
  match_row public.exercise_provider_matches;
  provider_slug text;
  help public.exercise_help_cache;
  help_json jsonb;
begin
  select coalesce(jsonb_agg(v.variant_key order by v.sort_index), '[]'::jsonb)
    into variants
  from public.plan_exercise_variants v
  where v.plan_exercise_id = p.id;

  item := jsonb_build_object(
    'id', p.local_exercise_id,
    'name', p.name,
    'sets', p.sets,
    'repsMin', p.reps_min,
    'repsMax', p.reps_max,
    'restSec', p.rest_sec,
    'side', to_jsonb(p.side)
  );
  if variants <> '[]'::jsonb then
    item := item || jsonb_build_object('variants', variants);
  end if;
  if p.cue is not null then
    item := item || jsonb_build_object('cue', p.cue);
  end if;

  if p.has_exercise_ref then
    select m.* into match_row
    from public.exercise_provider_matches m
    join public.providers pr on pr.id = m.provider_id
    where m.exercise_id = p.exercise_id
    order by pr.slug
    limit 1;

    select pr.slug into provider_slug
    from public.providers pr
    join public.exercise_provider_matches m on m.provider_id = pr.id
    where m.exercise_id = p.exercise_id
    order by pr.slug
    limit 1;

    item := item || jsonb_build_object(
      'exerciseRef', jsonb_build_object(
        'schema', 'getfit.exerciseRef.v1',
        'localId', p.local_exercise_id,
        'localName', coalesce(p.ref_local_name, p.name),
        'canonicalName', coalesce(p.canonical_name, match_row.provider_name, p.name),
        'providers', case
          when match_row.provider_exercise_id is not null and provider_slug is not null then
            jsonb_build_object(
              provider_slug, jsonb_strip_nulls(jsonb_build_object(
                'id', match_row.provider_exercise_id,
                'name', match_row.provider_name,
                'matchedAt', match_row.matched_at,
                'matchMethod', match_row.match_method
              ))
            )
          else '{}'::jsonb
        end
      )
    );
  end if;

  select h.* into help from public.exercise_help_cache h where h.exercise_id = p.exercise_id;
  if found and help.name is not null then
    help_json := jsonb_build_object(
      'schema', coalesce(help.schema_name, 'getfit.helpSummary.v1'),
      'name', help.name,
      'overview', coalesce(help.overview, ''),
      'howTo', to_jsonb(coalesce(help.how_to, '{}')),
      'fetchedAt', help.fetched_at
    );
    if help.provider_exercise_id is not null then
      help_json := help_json || jsonb_build_object('providerId', help.provider_exercise_id);
    end if;
    if help.video_url is not null and help.video_url <> '' then
      help_json := help_json || jsonb_build_object('videoUrl', help.video_url);
    end if;
    item := item || jsonb_build_object('helpSummary', help_json);
  end if;

  return item;
end;
$$;

create or replace function public.profile_blob_v(p_user_id uuid, p_profile_id text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  routines_json jsonb;
  settings_json jsonb;
  plan_json jsonb;
  calendar_json jsonb;
  history_json jsonb;
  config_json jsonb;
  gaps_json jsonb;
  spoter_json jsonb;
  active_week public.weeks;
  selected_local text;
  derived_days jsonb;
  weeks_json jsonb;
  skipped jsonb;
  st public.profile_settings;
  cfg public.profile_routine_config;
  spo public.profile_spoter;
  pm public.plan_meta;
  levels_json jsonb;
  upper_json jsonb;
  s1_json jsonb;
  s2_json jsonb;
  items_json jsonb;
  dismissed_json jsonb;
begin
  select coalesce(jsonb_agg(q.obj order by q.sort_index), '[]'::jsonb)
  into routines_json
  from (
    select
      r.sort_index,
      (
        jsonb_build_object(
          'id', r.local_id,
          'name', r.name,
          'cardio', case
            when c.routine_id is null then 'null'::jsonb
            else jsonb_build_object(
              'warmupSec', c.warmup_sec,
              'jogSec', c.jog_sec,
              'walkSec', c.walk_sec,
              'blocks', c.blocks,
              'cooldownSec', to_jsonb(c.cooldown_sec)
            )
          end,
          'strength', case
            when s.routine_id is null then 'null'::jsonb
            else jsonb_strip_nulls(jsonb_build_object(
              'venues', coalesce((
                select jsonb_agg(v.slug order by rv.sort_index)
                from public.routine_venues rv
                join public.venues v on v.id = rv.venue_id
                where rv.routine_id = r.id
              ), '[]'::jsonb),
              'usePlan', s.use_plan,
              'legsWeek', s.legs_week
            ))
          end
        )
        || case
          when c.routine_id is null then '{}'::jsonb
          else jsonb_build_object(
            'warmupSec', c.warmup_sec,
            'jogSec', c.jog_sec,
            'walkSec', c.walk_sec,
            'blocks', c.blocks,
            'cooldownSec', to_jsonb(c.cooldown_sec)
          )
        end
      ) as obj
    from public.routines r
    left join public.routine_cardio c on c.routine_id = r.id
    left join public.routine_strength s on s.routine_id = r.id
    where r.user_id = p_user_id
      and r.profile_id = p_profile_id
      and r.deleted_at_ms is null
  ) q;

  select * into st
  from public.profile_settings
  where user_id = p_user_id and profile_id = p_profile_id;

  select w.* into active_week
  from public.weeks w
  where w.user_id = p_user_id
    and w.profile_id = p_profile_id
    and w.deleted_at_ms is null
  order by
    case when st.active_week_id is not null and w.id = st.active_week_id then 0 else 1 end,
    w.sort_index
  limit 1;

  select r.local_id into selected_local
  from public.routines r
  where r.id = st.selected_routine_id;

  select coalesce(jsonb_agg(a.dow order by a.dow), '[]'::jsonb)
  into derived_days
  from public.week_day_assignments a
  where active_week.id is not null and a.week_id = active_week.id;

  select coalesce(jsonb_agg(wobj.obj order by wobj.sort_index), '[]'::jsonb)
  into weeks_json
  from (
    select
      w.sort_index,
      jsonb_build_object(
        'id', w.local_id,
        'name', w.name,
        'goal', coalesce(w.goal, ''),
        'scheduleTime', w.schedule_time,
        'assignments', coalesce((
          select jsonb_object_agg(a.dow::text, r.local_id)
          from public.week_day_assignments a
          join public.routines r on r.id = a.routine_id
          where a.week_id = w.id
        ), '{}'::jsonb)
      ) as obj
    from public.weeks w
    where w.user_id = p_user_id
      and w.profile_id = p_profile_id
      and w.deleted_at_ms is null
  ) wobj;

  select coalesce(jsonb_agg(sk.slot_id order by sk.sort_index, sk.slot_id), '[]'::jsonb)
  into skipped
  from public.profile_skipped_slots sk
  where sk.user_id = p_user_id and sk.profile_id = p_profile_id;

  settings_json := jsonb_build_object(
    'audioMode', coalesce(st.audio_mode, 'ambient'),
    'volume', coalesce(st.volume, 0.8),
    'selectedRoutineId', selected_local,
    'engine', coalesce(st.engine, 'webaudio'),
    'scheduleDays', derived_days,
    'scheduleTime', coalesce(active_week.schedule_time, st.schedule_time),
    'remindersEnabled', coalesce(st.reminders_enabled, false),
    'activeLevelId', coalesce(st.active_level_id, 1),
    'legsWeek', coalesce(st.legs_week, 1),
    'levelPinned', coalesce(st.level_pinned, false),
    'historyGrain', coalesce(st.history_grain, 'week'),
    'skippedSlots', skipped,
    'weeks', weeks_json,
    'activeWeekId', active_week.local_id
  );

  select * into pm from public.plan_meta where user_id = p_user_id and profile_id = p_profile_id;
  if found then
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', l.level_id,
      'jogSec', l.jog_sec,
      'walkSec', l.walk_sec,
      'blocks', l.blocks,
      'warmupSec', l.warmup_sec,
      'maxJogSec', l.max_jog_sec
    )) order by l.sort_index, l.level_id), '[]'::jsonb)
    into levels_json
    from public.plan_levels l
    where l.user_id = p_user_id and l.profile_id = p_profile_id;

    select coalesce(jsonb_agg(public.gf_plan_item_json(p) order by p.sort_index), '[]'::jsonb)
    into upper_json
    from public.plan_exercises p
    where p.user_id = p_user_id and p.profile_id = p_profile_id
      and p.list_key = 'upper' and p.deleted_at_ms is null;

    select coalesce(jsonb_agg(public.gf_plan_item_json(p) order by p.sort_index), '[]'::jsonb)
    into s1_json
    from public.plan_exercises p
    where p.user_id = p_user_id and p.profile_id = p_profile_id
      and p.list_key = 'semana1' and p.deleted_at_ms is null;

    select coalesce(jsonb_agg(public.gf_plan_item_json(p) order by p.sort_index), '[]'::jsonb)
    into s2_json
    from public.plan_exercises p
    where p.user_id = p_user_id and p.profile_id = p_profile_id
      and p.list_key = 'semana2' and p.deleted_at_ms is null;

    plan_json := jsonb_build_object(
      'version', pm.version,
      'levels', levels_json,
      'strength', jsonb_build_object(
        'upper', upper_json,
        'lower', jsonb_build_object('semana1' , s1_json, 'semana2', s2_json)
      )
    );
  else
    plan_json := null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.local_id,
    'atIso', d.at_iso,
    'kind', 'soft'
  ) order by d.at_iso, d.local_id), '[]'::jsonb)
  into calendar_json
  from public.calendar_soft_days d
  where d.user_id = p_user_id
    and d.profile_id = p_profile_id
    and d.deleted_at_ms is null;

  select coalesce(jsonb_agg(s.extras order by s.saved_at_ms, s.local_id), '[]'::jsonb)
  into history_json
  from public.sessions s
  where s.user_id = p_user_id
    and s.profile_id = p_profile_id
    and s.deleted_at_ms is null
    and s.extras is not null;

  select * into cfg
  from public.profile_routine_config
  where user_id = p_user_id and profile_id = p_profile_id;
  if found then
    config_json := jsonb_build_object(
      'name', coalesce(cfg.name, ''),
      'commute', cfg.commute,
      'commuteModes', to_jsonb(coalesce(cfg.commute_modes, '{}')),
      'cardio', cfg.cardio,
      'strengthVenues', to_jsonb(coalesce(cfg.strength_venues, '{}')),
      'order', cfg.order_key,
      'timeBudgetMin', cfg.time_budget_min,
      'intensity', cfg.intensity,
      'daysPerWeek', cfg.days_per_week,
      'source', cfg.source
    );
  else
    config_json := null;
  end if;

  if exists (
    select 1 from public.profile_gaps g
    where g.user_id = p_user_id and g.profile_id = p_profile_id
  ) then
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', g.local_id,
      'after', g.after_kind,
      'label', g.label,
      'cta', g.cta,
      'mode', g.mode,
      'seconds', g.seconds
    )) order by g.sort_index, g.local_id), '[]'::jsonb)
    into items_json
    from public.profile_gaps g
    where g.user_id = p_user_id and g.profile_id = p_profile_id and g.in_items;

    select coalesce(jsonb_agg(g.local_id order by g.sort_index, g.local_id), '[]'::jsonb)
    into dismissed_json
    from public.profile_gaps g
    where g.user_id = p_user_id and g.profile_id = p_profile_id and g.dismissed;

    gaps_json := jsonb_build_object(
      'items', coalesce(items_json, '[]'::jsonb),
      'dismissed', coalesce(dismissed_json, '[]'::jsonb)
    );
  else
    gaps_json := null;
  end if;

  select * into spo
  from public.profile_spoter
  where user_id = p_user_id and profile_id = p_profile_id;
  if found then
    spoter_json := jsonb_build_object(
      'on', spo.is_on,
      'broId', to_jsonb(spo.bro_id),
      'broCanSave', spo.bro_can_save
    );
  else
    spoter_json := null;
  end if;

  return jsonb_build_object(
    'routines', coalesce(routines_json, '[]'::jsonb),
    'settings', settings_json,
    'plan', plan_json,
    'calendar', calendar_json,
    'history', coalesce(history_json, '[]'::jsonb),
    'routineConfig', config_json,
    'gaps', gaps_json,
    'spoter', spoter_json
  );
end;
$$;

comment on function public.profile_blob_v(uuid, text) is
  'Rearma SYNC_FIELDS desde tablas canónicas. scheduleDays derivado de assignments de la semana activa.';

grant execute on function public.profile_blob_v(uuid, text) to authenticated;
grant execute on function public.gf_plan_item_json(public.plan_exercises) to authenticated;
grant execute on function public.gf_exercise_visible(uuid) to authenticated;
grant execute on function public.gf_assert_routine_has_part(uuid) to authenticated;
grant execute on function public.gf_trg_routine_has_part() to authenticated;
grant execute on function public.gf_trg_routine_part_child() to authenticated;
-- Helpers JSON internos: no exponer a authenticated. NO revocar gf_plan_item_json /
-- gf_assert_routine_has_part: los usa profile_blob_v y el trigger (SECURITY INVOKER).
revoke all on function public.gf_jsonb_int(jsonb, text) from public, authenticated;
revoke all on function public.gf_jsonb_bigint(jsonb, text) from public, authenticated;
revoke all on function public.gf_jsonb_text(jsonb, text) from public, authenticated;
revoke all on function public.gf_jsonb_bool(jsonb, text, boolean) from public, authenticated;

-- ---------------------------------------------------------------------------
-- Seed catálogo (slugs Armando + SEED_ALIASES; sin provider ids inventados)
-- ---------------------------------------------------------------------------

create or replace function public.gf_ensure_provider_exercise(
  p_slug text,
  p_title_es text,
  p_description_es text
)
returns uuid
language plpgsql
as $$
declare
  eid uuid;
begin
  select id into eid
  from public.exercises
  where source = 'provider' and slug = p_slug and deleted_at_ms is null
  limit 1;
  if eid is null then
    insert into public.exercises (slug, source, owner_user_id)
    values (p_slug, 'provider', null)
    returning id into eid;
  end if;
  insert into public.exercise_translations (exercise_id, locale, title, description)
  values (eid, 'es', p_title_es, p_description_es)
  on conflict (exercise_id, locale) do update
    set title = excluded.title,
        description = excluded.description;
  return eid;
end;
$$;

create or replace function public.gf_ensure_custom_exercise(
  p_owner uuid,
  p_slug text,
  p_title text
)
returns uuid
language plpgsql
as $$
declare
  eid uuid;
begin
  select id into eid
  from public.exercises
  where source = 'custom'
    and owner_user_id = p_owner
    and slug = p_slug
    and deleted_at_ms is null
  limit 1;
  if eid is not null then
    return eid;
  end if;
  insert into public.exercises (slug, source, owner_user_id)
  values (p_slug, 'custom', p_owner)
  returning id into eid;
  insert into public.exercise_translations (exercise_id, locale, title, description)
  values (eid, 'es', coalesce(nullif(p_title, ''), p_slug), null)
  on conflict (exercise_id, locale) do nothing;
  return eid;
end;
$$;

create or replace function public.gf_resolve_exercise(
  p_user_id uuid,
  p_slug text,
  p_title text
)
returns uuid
language plpgsql
as $$
declare
  eid uuid;
begin
  select id into eid
  from public.exercises
  where deleted_at_ms is null
    and slug = p_slug
    and (
      source = 'provider'
      or (source = 'custom' and owner_user_id = p_user_id)
    )
  order by case when source = 'provider' then 0 else 1 end
  limit 1;
  if eid is not null then
    return eid;
  end if;
  return public.gf_ensure_custom_exercise(p_user_id, p_slug, p_title);
end;
$$;

insert into public.providers (slug, name)
values ('exerciseapi.dev', 'Exercise API')
on conflict (slug) do update set name = excluded.name;

insert into public.venues (slug, name) values
  ('bars', 'Barras'),
  ('gym', 'Gym'),
  ('bodyweight', 'Peso corporal')
on conflict (slug) do update set name = excluded.name;

do $$
declare
  e_pull uuid;
  e_dips uuid;
  e_push uuid;
  e_row uuid;
  e_box uuid;
  e_lunge uuid;
  e_glute uuid;
  e_calf uuid;
begin
  e_pull := public.gf_ensure_provider_exercise('assisted-pullup', 'Dominada asistida', '3×3–5 con apoyo estable de pies');
  e_dips := public.gf_ensure_provider_exercise('dips', 'Fondos en paralelas', '2×3; no bajar más allá del rango cómodo');
  e_push := public.gf_ensure_provider_exercise('pushup', 'Flexiones', '2×6; quedarse en 5 si la sexta se fuerza');
  e_row := public.gf_ensure_provider_exercise('australian-row', 'Remo australiano', '2×6–10; rodillas flexionadas o más vertical al inicio');
  e_box := public.gf_ensure_provider_exercise('box-squat', 'Sentadilla a banco', '1×8; sentarse y levantarse con control');
  e_lunge := public.gf_ensure_provider_exercise('reverse-lunge', 'Zancada hacia atrás con apoyo', '1×5 por lado; no sumar L y R');
  e_glute := public.gf_ensure_provider_exercise('glute-bridge', 'Puente de glúteos', '1×10');
  e_calf := public.gf_ensure_provider_exercise('calf-raise', 'Elevación de talones', '1×10 ambos pies');

  -- SEED_ALIASES (src/exerciseMatch.js). Clave → ejercicio del canonical EN.
  insert into public.exercise_aliases (alias, exercise_id) values
    ('assisted-pullup', e_pull),
    ('assisted pull-up', e_pull),
    ('dominada asistida', e_pull),
    ('dominadas asistidas', e_pull),
    ('dips', e_dips),
    ('dip', e_dips),
    ('fondos en paralelas', e_dips),
    ('fondos', e_dips),
    ('pushup', e_push),
    ('push-up', e_push),
    ('flexiones', e_push),
    ('flexion', e_push),
    ('australian-row', e_row),
    ('inverted row', e_row),
    ('remo australiano', e_row),
    ('box-squat', e_box),
    ('box squat', e_box),
    ('sentadilla a banco', e_box),
    ('reverse-lunge', e_lunge),
    ('reverse lunge', e_lunge),
    ('zancada hacia atras con apoyo', e_lunge),
    ('zancada hacia atrás con apoyo', e_lunge),
    ('glute-bridge', e_glute),
    ('glute bridge', e_glute),
    ('puente de gluteos', e_glute),
    ('puente de glúteos', e_glute),
    ('calf-raise', e_calf),
    ('calf raise', e_calf),
    ('elevacion de talones', e_calf),
    ('elevación de talones', e_calf)
  on conflict (alias) do update set exercise_id = excluded.exercise_id;
end $$;

-- ---------------------------------------------------------------------------
-- Fase 2 · Backfill desde account_profiles.blob (solo deleted is not true)
-- ---------------------------------------------------------------------------

create or replace function public.gf_backfill_account_profile(
  p_user_id uuid,
  p_profile_id text,
  p_blob jsonb
)
returns void
language plpgsql
set search_path = public
as $$
declare
  r jsonb;
  r_ord integer;
  rid uuid;
  cardio_j jsonb;
  strength_j jsonb;
  venue_slug text;
  venue_ord integer;
  vid uuid;
  w jsonb;
  w_ord integer;
  wid uuid;
  asg_key text;
  asg_val text;
  asg_dow integer;
  asg_rid uuid;
  st jsonb;
  sel_rid uuid;
  act_wid uuid;
  slot text;
  slot_ord integer;
  cfg jsonb;
  spo jsonb;
  plan_j jsonb;
  level_j jsonb;
  level_ord integer;
  v_list_key text;
  items jsonb;
  ex jsonb;
  ex_ord integer;
  eid uuid;
  peid uuid;
  var_t text;
  var_ord integer;
  prov uuid;
  prov_entry jsonb;
  hs jsonb;
  how text[];
  gap_root jsonb;
  gap_item jsonb;
  gap_ord integer;
  gap_id text;
  cal jsonb;
  sess jsonb;
  sess_ord integer;
  sid uuid;
  cardio_s jsonb;
  str_item jsonb;
  str_ord integer;
  set_j jsonb;
  set_ord integer;
  gap_run jsonb;
  mark jsonb;
  cover jsonb;
begin
  if p_blob is null or jsonb_typeof(p_blob) <> 'object' then
    return;
  end if;

  -- routines
  if jsonb_typeof(p_blob -> 'routines') = 'array' then
    for r, r_ord in
      select value, ordinality::integer
      from jsonb_array_elements(p_blob -> 'routines') with ordinality
    loop
      if gf_jsonb_text(r, 'id') is null then
        continue;
      end if;
      insert into public.routines (user_id, profile_id, local_id, name, sort_index, deleted_at_ms)
      values (
        p_user_id,
        p_profile_id,
        r ->> 'id',
        coalesce(nullif(r ->> 'name', ''), r ->> 'id'),
        r_ord - 1,
        null
      )
      on conflict (user_id, profile_id, local_id) do update
        set name = excluded.name,
            sort_index = excluded.sort_index,
            deleted_at_ms = null
      returning id into rid;

      if r ? 'cardio' then
        if jsonb_typeof(r -> 'cardio') = 'object' then
          cardio_j := r -> 'cardio';
        else
          cardio_j := null;
        end if;
      elsif r ? 'jogSec' then
        cardio_j := r;
      else
        cardio_j := null;
      end if;

      if cardio_j is not null
         and public.gf_jsonb_int(cardio_j, 'jogSec') is not null
         and public.gf_jsonb_int(cardio_j, 'walkSec') is not null
         and public.gf_jsonb_int(cardio_j, 'blocks') is not null then
        insert into public.routine_cardio (routine_id, warmup_sec, jog_sec, walk_sec, blocks, cooldown_sec)
        values (
          rid,
          coalesce(public.gf_jsonb_int(cardio_j, 'warmupSec'), 0),
          public.gf_jsonb_int(cardio_j, 'jogSec'),
          public.gf_jsonb_int(cardio_j, 'walkSec'),
          public.gf_jsonb_int(cardio_j, 'blocks'),
          public.gf_jsonb_int(cardio_j, 'cooldownSec')
        )
        on conflict (routine_id) do update
          set warmup_sec = excluded.warmup_sec,
              jog_sec = excluded.jog_sec,
              walk_sec = excluded.walk_sec,
              blocks = excluded.blocks,
              cooldown_sec = excluded.cooldown_sec;
      else
        delete from public.routine_cardio where routine_id = rid;
      end if;

      if jsonb_typeof(r -> 'strength') = 'object' then
        strength_j := r -> 'strength';
        insert into public.routine_strength (routine_id, use_plan, legs_week)
        values (
          rid,
          coalesce(public.gf_jsonb_bool(strength_j, 'usePlan', true), true),
          case public.gf_jsonb_int(strength_j, 'legsWeek')
            when 1 then 1
            when 2 then 2
            else null
          end
        )
        on conflict (routine_id) do update
          set use_plan = excluded.use_plan,
              legs_week = excluded.legs_week;

        delete from public.routine_venues where routine_id = rid;
        if jsonb_typeof(strength_j -> 'venues') = 'array' then
          for venue_slug, venue_ord in
            select value #>> '{}', ordinality::integer
            from jsonb_array_elements(strength_j -> 'venues') with ordinality
          loop
            select id into vid from public.venues where slug = venue_slug;
            if vid is null then
              continue;
            end if;
            insert into public.routine_venues (routine_id, venue_id, sort_index)
            values (rid, vid, venue_ord - 1)
            on conflict (routine_id, venue_id) do update set sort_index = excluded.sort_index;
          end loop;
        end if;
      else
        delete from public.routine_venues where routine_id = rid;
        delete from public.routine_strength where routine_id = rid;
      end if;
    end loop;
  end if;

  -- weeks + assignments
  st := p_blob -> 'settings';
  if jsonb_typeof(st -> 'weeks') = 'array' then
    for w, w_ord in
      select value, ordinality::integer
      from jsonb_array_elements(st -> 'weeks') with ordinality
    loop
      if gf_jsonb_text(w, 'id') is null then
        continue;
      end if;
      insert into public.weeks (user_id, profile_id, local_id, name, goal, schedule_time, sort_index, deleted_at_ms)
      values (
        p_user_id,
        p_profile_id,
        w ->> 'id',
        coalesce(nullif(w ->> 'name', ''), w ->> 'id'),
        coalesce(w ->> 'goal', ''),
        nullif(w ->> 'scheduleTime', ''),
        w_ord - 1,
        null
      )
      on conflict (user_id, profile_id, local_id) do update
        set name = excluded.name,
            goal = excluded.goal,
            schedule_time = excluded.schedule_time,
            sort_index = excluded.sort_index,
            deleted_at_ms = null
      returning id into wid;

      delete from public.week_day_assignments where week_id = wid;
      if jsonb_typeof(w -> 'assignments') = 'object' then
        for asg_key, asg_val in
          select key, value #>> '{}'
          from jsonb_each(w -> 'assignments')
        loop
          begin
            asg_dow := asg_key::integer;
          exception when others then
            continue;
          end;
          if asg_dow < 0 or asg_dow > 6 or asg_val is null or asg_val = '' then
            continue;
          end if;
          select id into asg_rid
          from public.routines
          where user_id = p_user_id and profile_id = p_profile_id and local_id = asg_val and deleted_at_ms is null;
          if asg_rid is null then
            continue;
          end if;
          insert into public.week_day_assignments (week_id, dow, routine_id)
          values (wid, asg_dow, asg_rid)
          on conflict (week_id, dow) do update set routine_id = excluded.routine_id;
        end loop;
      end if;
    end loop;
  end if;

  -- profile_settings (sin schedule_days canónico)
  if jsonb_typeof(st) = 'object' then
    select id into sel_rid
    from public.routines
    where user_id = p_user_id and profile_id = p_profile_id
      and local_id = st ->> 'selectedRoutineId' and deleted_at_ms is null;
    select id into act_wid
    from public.weeks
    where user_id = p_user_id and profile_id = p_profile_id
      and local_id = st ->> 'activeWeekId' and deleted_at_ms is null;

    insert into public.profile_settings (
      user_id, profile_id, audio_mode, volume, selected_routine_id, engine,
      schedule_time, reminders_enabled, active_level_id, legs_week, level_pinned,
      history_grain, active_week_id
    )
    values (
      p_user_id,
      p_profile_id,
      case when st ->> 'audioMode' = 'transient' then 'transient' else 'ambient' end,
      least(1, greatest(0, coalesce(nullif(st ->> 'volume', '')::numeric, 0.8))),
      sel_rid,
      case when st ->> 'engine' = 'media' then 'media' else 'webaudio' end,
      nullif(st ->> 'scheduleTime', ''),
      public.gf_jsonb_bool(st, 'remindersEnabled', false),
      case public.gf_jsonb_int(st, 'activeLevelId') when 2 then 2 when 3 then 3 else 1 end,
      case public.gf_jsonb_int(st, 'legsWeek') when 2 then 2 else 1 end,
      public.gf_jsonb_bool(st, 'levelPinned', false),
      case when st ->> 'historyGrain' in ('day', 'week', 'month', 'year')
        then st ->> 'historyGrain' else 'week' end,
      act_wid
    )
    on conflict (user_id, profile_id) do update
      set audio_mode = excluded.audio_mode,
          volume = excluded.volume,
          selected_routine_id = excluded.selected_routine_id,
          engine = excluded.engine,
          schedule_time = excluded.schedule_time,
          reminders_enabled = excluded.reminders_enabled,
          active_level_id = excluded.active_level_id,
          legs_week = excluded.legs_week,
          level_pinned = excluded.level_pinned,
          history_grain = excluded.history_grain,
          active_week_id = excluded.active_week_id;

    delete from public.profile_skipped_slots
    where user_id = p_user_id and profile_id = p_profile_id;
    if jsonb_typeof(st -> 'skippedSlots') = 'array' then
      for slot, slot_ord in
        select value #>> '{}', ordinality::integer
        from jsonb_array_elements(st -> 'skippedSlots') with ordinality
      loop
        if slot is null or slot = '' then
          continue;
        end if;
        insert into public.profile_skipped_slots (user_id, profile_id, slot_id, sort_index)
        values (p_user_id, p_profile_id, slot, slot_ord - 1)
        on conflict (user_id, profile_id, slot_id) do update set sort_index = excluded.sort_index;
      end loop;
    end if;
  end if;

  -- routineConfig
  cfg := p_blob -> 'routineConfig';
  if jsonb_typeof(cfg) = 'object' then
    insert into public.profile_routine_config (
      user_id, profile_id, name, commute, commute_modes, cardio, strength_venues,
      order_key, time_budget_min, intensity, days_per_week, source
    )
    values (
      p_user_id,
      p_profile_id,
      coalesce(cfg ->> 'name', ''),
      nullif(cfg ->> 'commute', ''),
      coalesce((
        select array_agg(x #>> '{}' order by ord)
        from jsonb_array_elements(coalesce(cfg -> 'commuteModes', '[]'::jsonb)) with ordinality as t(x, ord)
      ), '{}'),
      nullif(cfg ->> 'cardio', ''),
      coalesce((
        select array_agg(x #>> '{}' order by ord)
        from jsonb_array_elements(coalesce(cfg -> 'strengthVenues', '[]'::jsonb)) with ordinality as t(x, ord)
      ), '{}'),
      nullif(cfg ->> 'order', ''),
      public.gf_jsonb_int(cfg, 'timeBudgetMin'),
      nullif(cfg ->> 'intensity', ''),
      public.gf_jsonb_int(cfg, 'daysPerWeek'),
      nullif(cfg ->> 'source', '')
    )
    on conflict (user_id, profile_id) do update
      set name = excluded.name,
          commute = excluded.commute,
          commute_modes = excluded.commute_modes,
          cardio = excluded.cardio,
          strength_venues = excluded.strength_venues,
          order_key = excluded.order_key,
          time_budget_min = excluded.time_budget_min,
          intensity = excluded.intensity,
          days_per_week = excluded.days_per_week,
          source = excluded.source;
  end if;

  -- spoter
  spo := p_blob -> 'spoter';
  if jsonb_typeof(spo) = 'object' then
    insert into public.profile_spoter (user_id, profile_id, is_on, bro_id, bro_can_save)
    values (
      p_user_id,
      p_profile_id,
      public.gf_jsonb_bool(spo, 'on', false),
      nullif(spo ->> 'broId', ''),
      public.gf_jsonb_bool(spo, 'broCanSave', false)
    )
    on conflict (user_id, profile_id) do update
      set is_on = excluded.is_on,
          bro_id = excluded.bro_id,
          bro_can_save = excluded.bro_can_save;
  end if;

  -- plan → plan_meta / plan_levels / plan_exercises + variants
  -- levels = cardio jog; ejercicios en strength.upper / strength.lower.semana1|2
  plan_j := p_blob -> 'plan';
  if jsonb_typeof(plan_j) = 'object' then
    insert into public.plan_meta (user_id, profile_id, version)
    values (p_user_id, p_profile_id, coalesce(public.gf_jsonb_int(plan_j, 'version'), 1))
    on conflict (user_id, profile_id) do update set version = excluded.version;

    delete from public.plan_levels where user_id = p_user_id and profile_id = p_profile_id;
    if jsonb_typeof(plan_j -> 'levels') = 'array' then
      for level_j, level_ord in
        select value, ordinality::integer
        from jsonb_array_elements(plan_j -> 'levels') with ordinality
      loop
        insert into public.plan_levels (
          user_id, profile_id, level_id, jog_sec, walk_sec, blocks, warmup_sec, max_jog_sec, sort_index
        )
        values (
          p_user_id,
          p_profile_id,
          coalesce(public.gf_jsonb_int(level_j, 'id'), level_ord),
          public.gf_jsonb_int(level_j, 'jogSec'),
          public.gf_jsonb_int(level_j, 'walkSec'),
          public.gf_jsonb_int(level_j, 'blocks'),
          public.gf_jsonb_int(level_j, 'warmupSec'),
          public.gf_jsonb_int(level_j, 'maxJogSec'),
          level_ord - 1
        )
        on conflict (user_id, profile_id, level_id) do update
          set jog_sec = excluded.jog_sec,
              walk_sec = excluded.walk_sec,
              blocks = excluded.blocks,
              warmup_sec = excluded.warmup_sec,
              max_jog_sec = excluded.max_jog_sec,
              sort_index = excluded.sort_index;
      end loop;
    end if;

    select id into prov from public.providers where slug = 'exerciseapi.dev' limit 1;

    foreach v_list_key in array array['upper', 'semana1', 'semana2']
    loop
      if v_list_key = 'upper' then
        items := plan_j #> '{strength,upper}';
      elsif v_list_key = 'semana1' then
        items := plan_j #> '{strength,lower,semana1}';
      else
        items := plan_j #> '{strength,lower,semana2}';
      end if;
      if jsonb_typeof(items) <> 'array' then
        continue;
      end if;
      for ex, ex_ord in
        select value, ordinality::integer
        from jsonb_array_elements(items) with ordinality
      loop
        if gf_jsonb_text(ex, 'id') is null then
          continue;
        end if;
        eid := public.gf_resolve_exercise(p_user_id, ex ->> 'id', ex ->> 'name');

        insert into public.plan_exercises (
          user_id, profile_id, exercise_id, list_key, local_exercise_id, name, sort_index,
          sets, reps_min, reps_max, rest_sec, side, cue,
          has_exercise_ref, ref_local_name, canonical_name, deleted_at_ms
        )
        values (
          p_user_id,
          p_profile_id,
          eid,
          v_list_key,
          ex ->> 'id',
          coalesce(nullif(ex ->> 'name', ''), ex ->> 'id'),
          ex_ord - 1,
          public.gf_jsonb_int(ex, 'sets'),
          public.gf_jsonb_int(ex, 'repsMin'),
          public.gf_jsonb_int(ex, 'repsMax'),
          public.gf_jsonb_int(ex, 'restSec'),
          case when jsonb_typeof(ex -> 'side') = 'null' then null else nullif(ex ->> 'side', '') end,
          nullif(ex ->> 'cue', ''),
          coalesce(jsonb_typeof(ex -> 'exerciseRef') = 'object', false),
          nullif(ex #>> '{exerciseRef,localName}', ''),
          nullif(ex #>> '{exerciseRef,canonicalName}', ''),
          null
        )
        on conflict (user_id, profile_id, list_key, local_exercise_id) do update
          set exercise_id = excluded.exercise_id,
              name = excluded.name,
              sort_index = excluded.sort_index,
              sets = excluded.sets,
              reps_min = excluded.reps_min,
              reps_max = excluded.reps_max,
              rest_sec = excluded.rest_sec,
              side = excluded.side,
              cue = excluded.cue,
              has_exercise_ref = excluded.has_exercise_ref,
              ref_local_name = excluded.ref_local_name,
              canonical_name = excluded.canonical_name,
              deleted_at_ms = null
        returning id into peid;

        delete from public.plan_exercise_variants where plan_exercise_id = peid;
        if jsonb_typeof(ex -> 'variants') = 'array' then
          for var_t, var_ord in
            select value #>> '{}', ordinality::integer
            from jsonb_array_elements(ex -> 'variants') with ordinality
          loop
            if var_t is null or var_t = '' then
              continue;
            end if;
            insert into public.plan_exercise_variants (plan_exercise_id, variant_key, sort_index)
            values (peid, var_t, var_ord - 1)
            on conflict (plan_exercise_id, variant_key) do update set sort_index = excluded.sort_index;
          end loop;
        end if;

        -- match solo con id real en blob (no inventar)
        prov_entry := ex #> '{exerciseRef,providers,exerciseapi.dev}';
        if prov is not null
           and jsonb_typeof(prov_entry) = 'object'
           and nullif(prov_entry ->> 'id', '') is not null then
          insert into public.exercise_provider_matches (
            exercise_id, provider_id, provider_exercise_id, provider_name, matched_at, match_method
          )
          values (
            eid,
            prov,
            prov_entry ->> 'id',
            nullif(prov_entry ->> 'name', ''),
            nullif(prov_entry ->> 'matchedAt', ''),
            nullif(prov_entry ->> 'matchMethod', '')
          )
          on conflict (exercise_id, provider_id) do update
            set provider_exercise_id = excluded.provider_exercise_id,
                provider_name = excluded.provider_name,
                matched_at = excluded.matched_at,
                match_method = excluded.match_method;
        end if;

        hs := ex -> 'helpSummary';
        if jsonb_typeof(hs) = 'object' and nullif(hs ->> 'name', '') is not null then
          how := coalesce((
            select array_agg(x #>> '{}' order by ord)
            from jsonb_array_elements(coalesce(hs -> 'howTo', '[]'::jsonb)) with ordinality as t(x, ord)
            where jsonb_typeof(x) = 'string'
          ), '{}');
          insert into public.exercise_help_cache (
            exercise_id, schema_name, name, overview, how_to, fetched_at, provider_exercise_id, video_url
          )
          values (
            eid,
            coalesce(nullif(hs ->> 'schema', ''), 'getfit.helpSummary.v1'),
            hs ->> 'name',
            coalesce(hs ->> 'overview', ''),
            how,
            nullif(hs ->> 'fetchedAt', ''),
            nullif(hs ->> 'providerId', ''),
            nullif(hs ->> 'videoUrl', '')
          )
          on conflict (exercise_id) do update
            set schema_name = excluded.schema_name,
                name = excluded.name,
                overview = excluded.overview,
                how_to = excluded.how_to,
                fetched_at = excluded.fetched_at,
                provider_exercise_id = excluded.provider_exercise_id,
                video_url = coalesce(excluded.video_url, public.exercise_help_cache.video_url);
        end if;
      end loop;
    end loop;
  end if;

  -- gaps { items, dismissed }
  gap_root := p_blob -> 'gaps';
  if jsonb_typeof(gap_root) = 'object' then
    if jsonb_typeof(gap_root -> 'items') = 'array' then
      for gap_item, gap_ord in
        select value, ordinality::integer
        from jsonb_array_elements(gap_root -> 'items') with ordinality
      loop
        gap_id := gap_item ->> 'id';
        if gap_id is null or gap_id = '' then
          continue;
        end if;
        insert into public.profile_gaps (
          user_id, profile_id, local_id, after_kind, label, cta, mode, seconds, in_items, dismissed, sort_index
        )
        values (
          p_user_id, p_profile_id, gap_id,
          nullif(gap_item ->> 'after', ''),
          nullif(gap_item ->> 'label', ''),
          nullif(gap_item ->> 'cta', ''),
          nullif(gap_item ->> 'mode', ''),
          public.gf_jsonb_int(gap_item, 'seconds'),
          true,
          false,
          gap_ord - 1
        )
        on conflict (user_id, profile_id, local_id) do update
          set after_kind = excluded.after_kind,
              label = excluded.label,
              cta = excluded.cta,
              mode = excluded.mode,
              seconds = excluded.seconds,
              in_items = true,
              sort_index = excluded.sort_index;
      end loop;
    end if;
    if jsonb_typeof(gap_root -> 'dismissed') = 'array' then
      for gap_id, gap_ord in
        select value #>> '{}', ordinality::integer
        from jsonb_array_elements(gap_root -> 'dismissed') with ordinality
      loop
        if gap_id is null or gap_id = '' then
          continue;
        end if;
        insert into public.profile_gaps (
          user_id, profile_id, local_id, in_items, dismissed, sort_index
        )
        values (p_user_id, p_profile_id, gap_id, false, true, gap_ord - 1)
        on conflict (user_id, profile_id, local_id) do update
          set dismissed = true;
      end loop;
    end if;
  end if;

  -- calendar soft days
  if jsonb_typeof(p_blob -> 'calendar') = 'array' then
    for cal, r_ord in
      select value, ordinality::integer
      from jsonb_array_elements(p_blob -> 'calendar') with ordinality
    loop
      if (cal ->> 'id') is null or (cal ->> 'atIso') is null then
        continue;
      end if;
      insert into public.calendar_soft_days (user_id, profile_id, local_id, at_iso, deleted_at_ms)
      values (p_user_id, p_profile_id, cal ->> 'id', cal ->> 'atIso', null)
      on conflict (user_id, profile_id, local_id) do update
        set at_iso = excluded.at_iso,
            deleted_at_ms = null;
    end loop;
  end if;

  -- history → sessions + hijas; extras = objeto original (roundtrip SYNC_FIELDS)
  if jsonb_typeof(p_blob -> 'history') = 'array' then
    for sess, sess_ord in
      select value, ordinality::integer
      from jsonb_array_elements(p_blob -> 'history') with ordinality
    loop
      if gf_jsonb_text(sess, 'id') is null then
        continue;
      end if;
      cover := sess -> 'cover';
      insert into public.sessions (
        user_id, profile_id, local_id, saved_at_ms, started_at_ms, ended_at_ms, planned_for,
        plan_version, level_id, legs_week, feel, discomfort, discomfort_note, recovery_note,
        status, strength_started_at_ms, cover_style, cover_data_url, extras, deleted_at_ms
      )
      values (
        p_user_id,
        p_profile_id,
        sess ->> 'id',
        coalesce(public.gf_jsonb_bigint(sess, 'savedAt'), 0),
        public.gf_jsonb_bigint(sess, 'startedAt'),
        public.gf_jsonb_bigint(sess, 'endedAt'),
        nullif(sess ->> 'plannedFor', ''),
        public.gf_jsonb_int(sess, 'planVersion'),
        coalesce(public.gf_jsonb_int(sess, 'levelId'), public.gf_jsonb_int(sess, 'level')),
        public.gf_jsonb_int(sess, 'legsWeek'),
        nullif(sess ->> 'feel', ''),
        public.gf_jsonb_bool(sess, 'discomfort', false),
        nullif(sess ->> 'discomfortNote', ''),
        nullif(sess ->> 'recoveryNote', ''),
        nullif(sess ->> 'status', ''),
        public.gf_jsonb_bigint(sess, 'strengthStartedAt'),
        case when jsonb_typeof(cover) = 'object' then cover ->> 'style' else null end,
        case when jsonb_typeof(cover) = 'object' then nullif(cover ->> 'dataUrl', '') else null end,
        sess,
        null
      )
      on conflict (user_id, profile_id, local_id) do update
        set saved_at_ms = excluded.saved_at_ms,
            started_at_ms = excluded.started_at_ms,
            ended_at_ms = excluded.ended_at_ms,
            planned_for = excluded.planned_for,
            plan_version = excluded.plan_version,
            level_id = excluded.level_id,
            legs_week = excluded.legs_week,
            feel = excluded.feel,
            discomfort = excluded.discomfort,
            discomfort_note = excluded.discomfort_note,
            recovery_note = excluded.recovery_note,
            status = excluded.status,
            strength_started_at_ms = excluded.strength_started_at_ms,
            cover_style = excluded.cover_style,
            cover_data_url = excluded.cover_data_url,
            extras = excluded.extras,
            deleted_at_ms = null
      returning id into sid;

      cardio_s := sess -> 'cardio';
      if jsonb_typeof(cardio_s) = 'object' then
        insert into public.session_cardio (session_id, mode, actual_jog_ms, arrived_at_ms, jog_estimated)
        values (
          sid,
          nullif(cardio_s ->> 'mode', ''),
          public.gf_jsonb_bigint(cardio_s, 'actualJogMs'),
          public.gf_jsonb_bigint(cardio_s, 'arrivedAt'),
          public.gf_jsonb_bool(cardio_s, 'jogEstimated', false)
        )
        on conflict (session_id) do update
          set mode = excluded.mode,
              actual_jog_ms = excluded.actual_jog_ms,
              arrived_at_ms = excluded.arrived_at_ms,
              jog_estimated = excluded.jog_estimated;
      else
        delete from public.session_cardio where session_id = sid;
      end if;

      delete from public.session_strength_sets where session_id = sid;
      if jsonb_typeof(sess -> 'strength') = 'array' then
        for str_item, str_ord in
          select value, ordinality::integer
          from jsonb_array_elements(sess -> 'strength') with ordinality
        loop
          if jsonb_typeof(str_item -> 'sets') = 'array' and jsonb_array_length(str_item -> 'sets') > 0 then
            for set_j, set_ord in
              select value, ordinality::integer
              from jsonb_array_elements(str_item -> 'sets') with ordinality
            loop
              insert into public.session_strength_sets (
                session_id, exercise_local_id, exercise_variant, exercise_omitted, exercise_sort,
                set_index, reps, set_variant, side, eccentrics_sec, omitted,
                started_at_ms, ended_at_ms, rest_started_at_ms, rest_ended_at_ms, sort_index
              )
              values (
                sid,
                coalesce(str_item ->> 'exerciseId', ''),
                nullif(str_item ->> 'variant', ''),
                public.gf_jsonb_bool(str_item, 'omitted', false),
                str_ord - 1,
                public.gf_jsonb_int(set_j, 'setIndex'),
                public.gf_jsonb_int(set_j, 'reps'),
                nullif(set_j ->> 'variant', ''),
                nullif(set_j ->> 'side', ''),
                public.gf_jsonb_int(set_j, 'eccentricsSec'),
                public.gf_jsonb_bool(set_j, 'omitted', false),
                public.gf_jsonb_bigint(set_j, 'startedAt'),
                public.gf_jsonb_bigint(set_j, 'endedAt'),
                public.gf_jsonb_bigint(set_j -> 'rest', 'startedAt'),
                public.gf_jsonb_bigint(set_j -> 'rest', 'endedAt'),
                set_ord - 1
              );
            end loop;
          else
            insert into public.session_strength_sets (
              session_id, exercise_local_id, exercise_variant, exercise_omitted, exercise_sort, omitted, sort_index
            )
            values (
              sid,
              coalesce(str_item ->> 'exerciseId', ''),
              nullif(str_item ->> 'variant', ''),
              true,
              str_ord - 1,
              true,
              0
            );
          end if;
        end loop;
      end if;

      delete from public.session_gaps_run where session_id = sid;
      if jsonb_typeof(sess -> 'gapsRun') = 'array' then
        for gap_run, gap_ord in
          select value, ordinality::integer
          from jsonb_array_elements(sess -> 'gapsRun') with ordinality
        loop
          insert into public.session_gaps_run (
            session_id, local_id, after_kind, label, mode, cta, started_at_ms, ended_at_ms, seconds, sort_index
          )
          values (
            sid,
            nullif(gap_run ->> 'id', ''),
            nullif(gap_run ->> 'after', ''),
            nullif(gap_run ->> 'label', ''),
            nullif(gap_run ->> 'mode', ''),
            nullif(gap_run ->> 'cta', ''),
            public.gf_jsonb_bigint(gap_run, 'startedAt'),
            public.gf_jsonb_bigint(gap_run, 'endedAt'),
            public.gf_jsonb_int(gap_run, 'seconds'),
            gap_ord - 1
          );
        end loop;
      end if;

      delete from public.session_spoter_marks where session_id = sid;
      if jsonb_typeof(sess -> 'spoterMarks') = 'array' then
        for mark, gap_ord in
          select value, ordinality::integer
          from jsonb_array_elements(sess -> 'spoterMarks') with ordinality
        loop
          insert into public.session_spoter_marks (session_id, who, kind, sec, sort_index)
          values (
            sid,
            nullif(mark ->> 'who', ''),
            nullif(mark ->> 'kind', ''),
            public.gf_jsonb_int(mark, 'sec'),
            gap_ord - 1
          );
        end loop;
      end if;
    end loop;
  end if;
end;
$$;

revoke all on function public.gf_backfill_account_profile(uuid, text, jsonb) from public, authenticated;
revoke all on function public.gf_ensure_provider_exercise(text, text, text) from public, authenticated;
revoke all on function public.gf_ensure_custom_exercise(uuid, text, text) from public, authenticated;
revoke all on function public.gf_resolve_exercise(uuid, text, text) from public, authenticated;

do $$
declare
  rec record;
begin
  for rec in
    select user_id, profile_id, blob
    from public.account_profiles
    where deleted is not true
  loop
    perform public.gf_backfill_account_profile(rec.user_id, rec.profile_id, rec.blob);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Fase 3 · comentario blob legacy + asserts Armando
-- ---------------------------------------------------------------------------

comment on table public.account_profiles is
  'Sync aditivo por perfil. blob = espejo legacy (SYNC_FIELDS, sin session/live) hasta cutover; tablas canónicas son la fuente. theme: lima|rosa|azul|rojo. user_blobs solo recuperación legada.';

comment on column public.account_profiles.blob is
  'Espejo legacy de SYNC_FIELDS hasta cutover. No vaciar; dual-write/cutover es plan aparte.';

do $$
declare
  v_uid uuid;
  v_pid text := 'armando';
  v_n int;
  v_blob jsonb;
  v_a1 text;
  v_a4 text;
  v_week jsonb;
begin
  select u.id into v_uid
  from auth.users u
  where lower(u.email) = 'armando130694@gmail.com'
  limit 1;

  if v_uid is null then
    select ap.user_id into v_uid
    from public.account_profiles ap
    where ap.profile_id = 'armando'
      and ap.deleted is not true
    limit 1;
  end if;

  if v_uid is null or not exists (
    select 1 from public.account_profiles
    where user_id = v_uid and profile_id = v_pid and deleted is not true
  ) then
    raise notice 'gf asserts: perfil Armando no encontrado; se omite chequeo diferencial';
  else
    select count(*) into v_n
    from public.routines
    where user_id = v_uid and profile_id = v_pid and deleted_at_ms is null;
    if v_n <> 6 then
      raise exception 'gf assert: Armando routines count=% expected 6', v_n;
    end if;

    select r.local_id into v_a1
    from public.weeks w
    join public.week_day_assignments a on a.week_id = w.id and a.dow = 1
    join public.routines r on r.id = a.routine_id
    where w.user_id = v_uid and w.profile_id = v_pid and w.local_id = 'w-armando' and w.deleted_at_ms is null;
    select r.local_id into v_a4
    from public.weeks w
    join public.week_day_assignments a on a.week_id = w.id and a.dow = 4
    join public.routines r on r.id = a.routine_id
    where w.user_id = v_uid and w.profile_id = v_pid and w.local_id = 'w-armando' and w.deleted_at_ms is null;
    if v_a1 is distinct from 'j-s1' or v_a4 is distinct from 'j-s1' then
      raise exception 'gf assert: w-armando dow 1/4 → %, % expected j-s1/j-s1', v_a1, v_a4;
    end if;

    v_blob := public.profile_blob_v(v_uid, v_pid);
    if jsonb_array_length(v_blob -> 'routines') <> 6 then
      raise exception 'gf assert: profile_blob_v routines length=% expected 6', jsonb_array_length(v_blob -> 'routines');
    end if;
    if v_blob #>> '{settings,activeWeekId}' is distinct from 'w-armando' then
      raise exception 'gf assert: activeWeekId=% expected w-armando', v_blob #>> '{settings,activeWeekId}';
    end if;

    select w from jsonb_array_elements(v_blob #> '{settings,weeks}') w
    into v_week
    where w ->> 'id' = 'w-armando'
    limit 1;
    if v_week is null then
      raise exception 'gf assert: profile_blob_v sin week w-armando';
    end if;
    if v_week #>> '{assignments,1}' is distinct from 'j-s1'
       or v_week #>> '{assignments,4}' is distinct from 'j-s1' then
      raise exception 'gf assert: blob assignments Lun/Jue → %, %', v_week #>> '{assignments,1}', v_week #>> '{assignments,4}';
    end if;
  end if;

  select count(*) into v_n
  from public.exercises
  where source = 'provider' and deleted_at_ms is null;
  if v_n < 8 then
    raise exception 'gf assert: provider exercises count=% expected >= 8', v_n;
  end if;

  -- Caso error 2 (matches inventados): no assert de conteo 0 — el blob Armando ya trae
  -- provider ids reales para los 8 slugs; el backfill solo inserta si el id no está vacío.
end $$;
