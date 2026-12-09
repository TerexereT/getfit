-- getFit · Fase 2: catálogo propio (columnas, tablas, RLS y RPCs).
-- Idempotente: IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / guards de policies.
-- No aplica datos del proveedor y no siembra músculos: MUSCLE_GROUP_OF es la Fase 4.
-- Escritura del catálogo: solo service_role, vía security definer.
-- Overview vive en exercise_translations.description. El resto del texto largo, en exercise_content.

-- ---------------------------------------------------------------------------
-- Extensiones (pg_cron en pg_catalog, como la guía de Supabase Cron;
-- pg_net y pg_trgm en extensions. net.http_post queda para la migración del cron)
-- ---------------------------------------------------------------------------

create schema if not exists extensions;

create extension if not exists pg_trgm with schema extensions;
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- En Supabase este grant ya existe. Sin él, gf_catalog_search (security invoker)
-- no resuelve extensions.similarity aunque el search_path lo incluya.
grant usage on schema extensions to authenticated, service_role;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

-- ---------------------------------------------------------------------------
-- Columnas sobre el esquema de 20261201_profile_relational.sql
-- ---------------------------------------------------------------------------

alter table public.exercises
  add column if not exists search_text text;

comment on column public.exercises.search_text is
  'Texto ya normalizado para buscar (minúsculas, sin diacríticos). Nulo en custom: gf_catalog_search cae al título.';

alter table public.muscles
  add column if not exists group_slug text;

comment on column public.muscles.group_slug is
  'Grupo del filtro (chest, back, shoulders, arms, core, legs, glutes, calves, neck, other). Esta migración no lo inventa: apply solo lo persiste si el ítem trae groupSlug.';

alter table public.exercise_provider_matches
  add column if not exists content_hash text;

alter table public.exercise_provider_matches
  add column if not exists synced_at_ms bigint;

comment on column public.exercise_provider_matches.content_hash is
  'sha256 del contenido normalizado. apply no reescribe la fila si coincide.';

comment on column public.exercise_provider_matches.synced_at_ms is
  'Epoch ms de la última escritura de apply para este id de proveedor.';

alter table public.exercise_media
  add column if not exists provider_id uuid references public.providers (id) on delete set null;

alter table public.exercise_media
  add column if not exists aspect_ratio text;

alter table public.exercise_media
  add column if not exists duration_seconds numeric;

alter table public.exercise_media
  add column if not exists generated_at text;

comment on column public.exercise_media.provider_id is
  'Fila escrita por la sincronización. apply reemplaza solo las de este proveedor; las del usuario (owner_user_id) quedan.';

do $$
begin
  if not exists (
    select 1
    from pg_class idx
    join pg_namespace ns on ns.oid = idx.relnamespace
    where ns.nspname = 'public'
      and idx.relname = 'exercises_search_text_trgm_idx'
  ) then
    if exists (
      select 1
      from pg_opclass opc
      join pg_namespace n on n.oid = opc.opcnamespace
      where opc.opcname = 'gin_trgm_ops'
        and n.nspname = 'extensions'
    ) then
      execute $idx$
        create index exercises_search_text_trgm_idx
          on public.exercises using gin (search_text extensions.gin_trgm_ops)
      $idx$;
    elsif exists (
      select 1 from pg_opclass where opcname = 'gin_trgm_ops'
    ) then
      execute $idx$
        create index exercises_search_text_trgm_idx
          on public.exercises using gin (search_text gin_trgm_ops)
      $idx$;
    else
      raise exception 'pg_trgm (gin_trgm_ops) no está disponible';
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Tablas nuevas
-- ---------------------------------------------------------------------------

create table if not exists public.exercise_content (
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  locale text not null,
  instructions text[],
  tips text[],
  mistakes text[],
  safety text,
  variations text[],
  keywords text[],
  primary key (exercise_id, locale)
);

comment on table public.exercise_content is
  'Texto largo por locale. Nulo en un campo = gf_catalog_detail cae a en. El overview no va acá: está en exercise_translations.description.';

create table if not exists public.exercise_sync_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null,
  data_version text,
  pages integer not null default 0,
  inserted integer not null default 0,
  updated integer not null default 0,
  unchanged integer not null default 0,
  retired integer not null default 0,
  skipped integer not null default 0,
  api_requests integer not null default 0,
  error text,
  constraint exercise_sync_runs_status_chk check (
    status in ('running', 'ok', 'error', 'partial', 'skipped')
  )
);

comment on table public.exercise_sync_runs is
  'Corridas de exercise-sync. Sin policies: solo service_role (RLS activada). status running abre la fila; ok/error/partial/skipped la cierran. La fila ok de la pasada tiene que existir antes de gf_catalog_purge_stale.';

-- ---------------------------------------------------------------------------
-- RLS + grants
-- exercise_content: lectura authenticated si el ejercicio es visible.
-- exercise_sync_runs: sin policies. anon/authenticated no tienen grant.
-- ---------------------------------------------------------------------------

alter table public.exercise_content enable row level security;
alter table public.exercise_sync_runs enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'exercise_content'
      and policyname = 'exercise_content_select'
  ) then
    create policy exercise_content_select on public.exercise_content
      for select to authenticated
      using (public.gf_exercise_visible(exercise_id));
  end if;
end $$;

revoke all on table public.exercise_content from public, anon, authenticated;
grant select on table public.exercise_content to authenticated;
grant select, insert, update, delete on table public.exercise_content to service_role;

revoke all on table public.exercise_sync_runs from public, anon, authenticated;
grant select, insert, update, delete on table public.exercise_sync_runs to service_role;

-- ---------------------------------------------------------------------------
-- Helper interno. Lo usan los definer; no se expone al cliente.
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_text_array(p_value jsonb)
returns text[]
language sql
immutable
security invoker
set search_path = public
as $$
  select coalesce(
    (
      select array_agg(t.elem #>> '{}' order by t.ord)
      from jsonb_array_elements(p_value) with ordinality as t(elem, ord)
      where jsonb_typeof(t.elem) = 'string'
    ),
    '{}'::text[]
  )
  where jsonb_typeof(p_value) = 'array';
$$;

comment on function public.gf_catalog_text_array(jsonb) is
  'Array de strings de un jsonb. NULL si el valor no es array. No es parte del contrato público.';

revoke all on function public.gf_catalog_text_array(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- gf_catalog_search
-- security invoker: RLS de exercises / traducciones / músculos aplica sola.
-- p_limit acotado a 50. all o null no filtran. other = fuera de la lista principal.
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_search(
  p_q text,
  p_category text,
  p_level text,
  p_muscle_group text,
  p_equipment text,
  p_limit int default 20,
  p_offset int default 0,
  p_locale text default 'es'
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, extensions
as $$
declare
  v_q text := btrim(coalesce(p_q, ''));
  v_locale text := coalesce(nullif(btrim(p_locale), ''), 'es');
  v_limit int := least(greatest(coalesce(p_limit, 20), 0), 50);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_category text := nullif(lower(btrim(coalesce(p_category, ''))), '');
  v_level text := nullif(lower(btrim(coalesce(p_level, ''))), '');
  v_muscle text := nullif(lower(btrim(coalesce(p_muscle_group, ''))), '');
  v_equipment text := nullif(lower(btrim(coalesce(p_equipment, ''))), '');
  v_data jsonb;
  v_total int;
begin
  if v_category = 'all' then
    v_category := null;
  end if;
  if v_level = 'all' then
    v_level := null;
  end if;
  if v_muscle = 'all' then
    v_muscle := null;
  end if;
  if v_equipment = 'all' then
    v_equipment := null;
  end if;

  with matched as (
    select
      e.id,
      e.slug,
      e.source,
      e.search_text,
      coalesce(tl.title, te.title, e.slug) as name,
      te.title as name_en,
      coalesce(tl.description, te.description) as description,
      (
        select c.slug
        from public.exercise_categories ec
        join public.categories c on c.id = ec.category_id
        where ec.exercise_id = e.id
        order by c.slug
        limit 1
      ) as category,
      (
        select a.attr_value
        from public.exercise_attrs a
        where a.exercise_id = e.id
          and a.attr_key = 'level'
        limit 1
      ) as level,
      (
        select eq.slug
        from public.exercise_equipment ee
        join public.equipment eq on eq.id = ee.equipment_id
        where ee.exercise_id = e.id
        order by eq.slug
        limit 1
      ) as equipment,
      (
        exists (
          select 1
          from public.exercise_media md
          where md.exercise_id = e.id
            and md.kind = 'video'
            and md.deleted_at_ms is null
        )
        or exists (
          select 1
          from public.exercise_help_cache h
          where h.exercise_id = e.id
            and coalesce(nullif(h.video_url, ''), '') <> ''
        )
      ) as has_video
    from public.exercises e
    left join public.exercise_translations tl
      on tl.exercise_id = e.id
     and tl.locale = v_locale
    left join public.exercise_translations te
      on te.exercise_id = e.id
     and te.locale = 'en'
    where e.deleted_at_ms is null
      and (
        v_q = ''
        or e.search_text ilike '%' || v_q || '%'
        or (
          e.search_text is null
          and coalesce(tl.title, te.title, '') ilike '%' || v_q || '%'
        )
      )
      and (
        v_category is null
        or exists (
          select 1
          from public.exercise_categories ec
          join public.categories c on c.id = ec.category_id
          where ec.exercise_id = e.id
            and lower(c.slug) = v_category
        )
      )
      and (
        v_level is null
        or exists (
          select 1
          from public.exercise_attrs a
          where a.exercise_id = e.id
            and a.attr_key = 'level'
            and lower(a.attr_value) = v_level
        )
      )
      and (
        v_muscle is null
        or exists (
          select 1
          from public.exercise_muscles em
          join public.muscles mu on mu.id = em.muscle_id
          where em.exercise_id = e.id
            and lower(mu.group_slug) = v_muscle
        )
      )
      and (
        v_equipment is null
        or (
          v_equipment = 'other'
          and not exists (
            select 1
            from public.exercise_equipment ee
            join public.equipment eq on eq.id = ee.equipment_id
            where ee.exercise_id = e.id
              and lower(eq.slug) in (
                'body only', 'dumbbell', 'barbell', 'kettlebell',
                'cable', 'machine', 'resistance band'
              )
          )
        )
        or (
          v_equipment <> 'other'
          and exists (
            select 1
            from public.exercise_equipment ee
            join public.equipment eq on eq.id = ee.equipment_id
            where ee.exercise_id = e.id
              and lower(eq.slug) = v_equipment
          )
        )
      )
  ),
  ranked as (
    select
      m.*,
      case
        when v_q = '' then 0::real
        else similarity(coalesce(m.search_text, lower(m.name)), v_q)
      end as sim,
      -- Catálogo sync (search_text) delante de semillas sin facetas (pushup vs Pushups).
      case when m.search_text is not null then 0 else 1 end as catalog_rank,
      case
        when v_q = '' then 0
        when lower(m.name) like '%' || v_q || '%'
          or lower(coalesce(m.name_en, '')) like '%' || v_q || '%'
        then 0
        else 1
      end as title_hit
    from matched m
  )
  select
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', page.slug,
          'exerciseId', page.id,
          'name', page.name,
          'nameEn', page.name_en,
          'description', page.description,
          'category', page.category,
          'level', page.level,
          'equipment', page.equipment,
          'hasVideo', page.has_video,
          'source', page.source
        )
        order by page.catalog_rank asc, page.title_hit asc, length(page.name) asc, page.sim desc, page.name asc, page.slug asc
      )
      from (
        select *
        from ranked
        order by catalog_rank asc, title_hit asc, length(name) asc, sim desc, name asc, slug asc
        limit v_limit
        offset v_offset
      ) page
    ), '[]'::jsonb),
    (select count(*)::int from ranked)
  into v_data, v_total;

  return jsonb_build_object('data', v_data, 'total', coalesce(v_total, 0));
end;
$$;

comment on function public.gf_catalog_search(text, text, text, text, text, int, int, text) is
  'Buscador del catálogo. id = slug externo. name en p_locale con caída a en. equipment other = fuera de la lista principal de la Fase 6.';

revoke all on function public.gf_catalog_search(text, text, text, text, text, int, int, text) from public, anon;
grant execute on function public.gf_catalog_search(text, text, text, text, text, int, int, text) to authenticated;

-- ---------------------------------------------------------------------------
-- gf_catalog_detail
-- p_id: slug y, si no hay fila, provider_exercise_id. null si no existe.
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_detail(
  p_id text,
  p_locale text default 'es'
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_id text := nullif(btrim(coalesce(p_id, '')), '');
  v_locale text := coalesce(nullif(btrim(p_locale), ''), 'es');
  v_eid uuid;
  v_slug text;
  v_data jsonb;
begin
  if v_id is null then
    return null;
  end if;

  select e.id, e.slug
    into v_eid, v_slug
  from public.exercises e
  where e.deleted_at_ms is null
    and e.slug = v_id
    and (e.source = 'provider' or e.owner_user_id = auth.uid())
  order by case when e.source = 'provider' then 0 else 1 end
  limit 1;

  if v_eid is null then
    select e.id, e.slug
      into v_eid, v_slug
    from public.exercise_provider_matches m
    join public.exercises e on e.id = m.exercise_id
    where m.provider_exercise_id = v_id
      and e.deleted_at_ms is null
      and (e.source = 'provider' or e.owner_user_id = auth.uid())
    limit 1;
  end if;

  if v_eid is null then
    return null;
  end if;

  select jsonb_build_object(
    'id', v_slug,
    'name', coalesce(tl.title, te.title, v_slug),
    'nameEn', te.title,
    'category', (
      select c.slug
      from public.exercise_categories ec
      join public.categories c on c.id = ec.category_id
      where ec.exercise_id = v_eid
      order by c.slug
      limit 1
    ),
    'level', (
      select a.attr_value
      from public.exercise_attrs a
      where a.exercise_id = v_eid and a.attr_key = 'level'
      limit 1
    ),
    'equipment', (
      select eq.slug
      from public.exercise_equipment ee
      join public.equipment eq on eq.id = ee.equipment_id
      where ee.exercise_id = v_eid
      order by eq.slug
      limit 1
    ),
    'force', (
      select a.attr_value
      from public.exercise_attrs a
      where a.exercise_id = v_eid and a.attr_key = 'force'
      limit 1
    ),
    'mechanic', (
      select a.attr_value
      from public.exercise_attrs a
      where a.exercise_id = v_eid and a.attr_key = 'mechanic'
      limit 1
    ),
    'primaryMuscles', coalesce((
      select jsonb_agg(mu.name_en order by mu.name_en)
      from public.exercise_muscles em
      join public.muscles mu on mu.id = em.muscle_id
      where em.exercise_id = v_eid
        and em.role = 'primary'
    ), '[]'::jsonb),
    'secondaryMuscles', coalesce((
      select jsonb_agg(mu.name_en order by mu.name_en)
      from public.exercise_muscles em
      join public.muscles mu on mu.id = em.muscle_id
      where em.exercise_id = v_eid
        and em.role = 'secondary'
    ), '[]'::jsonb),
    'overview', coalesce(tl.description, te.description),
    'instructions', to_jsonb(coalesce(cl.instructions, ce.instructions, '{}'::text[])),
    'exerciseTips', to_jsonb(coalesce(cl.tips, ce.tips, '{}'::text[])),
    'commonMistakes', to_jsonb(coalesce(cl.mistakes, ce.mistakes, '{}'::text[])),
    'safetyInfo', coalesce(cl.safety, ce.safety),
    'variations', to_jsonb(coalesce(cl.variations, ce.variations, '{}'::text[])),
    'keywords', to_jsonb(coalesce(cl.keywords, ce.keywords, '{}'::text[])),
    'images', coalesce((
      select jsonb_agg(md.url order by md.sort_index, md.id)
      from public.exercise_media md
      where md.exercise_id = v_eid
        and md.kind = 'image'
        and md.deleted_at_ms is null
    ), '[]'::jsonb),
    'videos', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'url', md.url,
          'aspectRatio', md.aspect_ratio,
          'durationSeconds', md.duration_seconds,
          'generatedAt', md.generated_at
        )
        order by md.sort_index, md.id
      )
      from public.exercise_media md
      where md.exercise_id = v_eid
        and md.kind = 'video'
        and md.deleted_at_ms is null
    ), '[]'::jsonb)
  )
  into v_data
  from (select 1) seed
  left join public.exercise_translations tl
    on tl.exercise_id = v_eid and tl.locale = v_locale
  left join public.exercise_translations te
    on te.exercise_id = v_eid and te.locale = 'en'
  left join public.exercise_content cl
    on cl.exercise_id = v_eid and cl.locale = v_locale
  left join public.exercise_content ce
    on ce.exercise_id = v_eid and ce.locale = 'en';

  return jsonb_build_object('data', v_data);
end;
$$;

comment on function public.gf_catalog_detail(text, text) is
  'Ficha del catálogo. Cada campo de p_locale cae a en. null si el id no resuelve o está retirado.';

revoke all on function public.gf_catalog_detail(text, text) from public, anon;
grant execute on function public.gf_catalog_detail(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- gf_catalog_apply
-- Upsert por provider_exercise_id (exerciseapi.dev). Escribe solo si cambió
-- content_hash. Devuelve { inserted, updated, unchanged }.
-- Ítem: providerExerciseId, slug, titleEn, titleEs, overview, instructionsEn,
-- instructionsEs, tips, mistakes, safety, variations, keywords, category, level,
-- force, mechanic, equipment, primaryMuscles, secondaryMuscles, images[],
-- videos[{url, aspectRatio, durationSeconds, generatedAt}], searchText, contentHash.
-- Un músculo string no toca group_slug. Un objeto {name|slug, groupSlug} sí.
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_apply(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_provider uuid;
  v_items jsonb;
  v_item jsonb;
  v_ext text;
  v_slug text;
  v_hash text;
  v_eid uuid;
  v_old_hash text;
  v_deleted bigint;
  v_is_new boolean;
  v_title_en text;
  v_title_es text;
  v_overview text;
  v_search text;
  v_category text;
  v_level text;
  v_force text;
  v_mechanic text;
  v_equipment text;
  v_facet_id uuid;
  v_muscle jsonb;
  v_muscle_name text;
  v_muscle_slug text;
  v_group text;
  v_role text;
  v_mid uuid;
  v_ins int := 0;
  v_upd int := 0;
  v_unch int := 0;
begin
  select id into v_provider
  from public.providers
  where slug = 'exerciseapi.dev'
  limit 1;

  if v_provider is null then
    insert into public.providers (slug, name)
    values ('exerciseapi.dev', 'Exercise API')
    on conflict (slug) do update set name = excluded.name
    returning id into v_provider;
  end if;

  if jsonb_typeof(p_items) = 'array' then
    v_items := p_items;
  elsif jsonb_typeof(p_items) = 'object' then
    v_items := jsonb_build_array(p_items);
  else
    v_items := '[]'::jsonb;
  end if;

  for v_item in
    select value from jsonb_array_elements(v_items)
  loop
    v_ext := nullif(btrim(v_item ->> 'providerExerciseId'), '');
    if v_ext is null then
      continue;
    end if;
    v_slug := coalesce(nullif(btrim(v_item ->> 'slug'), ''), v_ext);
    v_hash := nullif(btrim(v_item ->> 'contentHash'), '');

    -- Solo reescribe filas de catálogo sync: source=provider y slug = id externo.
    -- Un match heredado del backfill sobre semilla (pushup) o custom no se adopta:
    -- se crea otra fila provider con slug = Pushups y el match se mueve al final.
    v_eid := null;
    v_old_hash := null;
    v_deleted := null;
    select m.exercise_id, m.content_hash, e.deleted_at_ms
      into v_eid, v_old_hash, v_deleted
    from public.exercise_provider_matches m
    join public.exercises e on e.id = m.exercise_id
    where m.provider_id = v_provider
      and m.provider_exercise_id = v_ext
      and e.source = 'provider'
      and e.slug = v_slug;

    if v_eid is not null
       and v_hash is not null
       and v_old_hash is not distinct from v_hash then
      if v_deleted is null then
        v_unch := v_unch + 1;
        continue;
      end if;
      update public.exercises
      set deleted_at_ms = null
      where id = v_eid
        and source = 'provider'
        and slug = v_slug;
      v_upd := v_upd + 1;
      continue;
    end if;

    v_is_new := v_eid is null;
    if v_is_new then
      select e.id
        into v_eid
      from public.exercises e
      where e.source = 'provider'
        and e.slug = v_slug
      order by e.deleted_at_ms nulls first
      limit 1;
      v_is_new := v_eid is null;
    end if;

    v_title_en := coalesce(nullif(btrim(v_item ->> 'titleEn'), ''), v_slug);
    v_title_es := nullif(btrim(v_item ->> 'titleEs'), '');
    v_overview := nullif(btrim(v_item ->> 'overview'), '');
    v_search := nullif(btrim(v_item ->> 'searchText'), '');
    v_category := nullif(lower(btrim(v_item ->> 'category')), '');
    v_level := nullif(lower(btrim(v_item ->> 'level')), '');
    v_force := nullif(lower(btrim(v_item ->> 'force')), '');
    v_mechanic := nullif(lower(btrim(v_item ->> 'mechanic')), '');
    v_equipment := nullif(lower(regexp_replace(btrim(coalesce(v_item ->> 'equipment', '')), '\s+', ' ', 'g')), '');

    if v_is_new then
      insert into public.exercises (slug, source, owner_user_id, search_text, deleted_at_ms)
      values (v_slug, 'provider', null, v_search, null)
      returning id into v_eid;
    else
      update public.exercises
      set source = 'provider',
          owner_user_id = null,
          slug = v_slug,
          search_text = v_search,
          deleted_at_ms = null
      where id = v_eid
        and source = 'provider'
        and slug = v_slug;
      if not found then
        -- Defensa: nunca pisar semilla/custom si el id dejó de ser de catálogo.
        insert into public.exercises (slug, source, owner_user_id, search_text, deleted_at_ms)
        values (v_slug, 'provider', null, v_search, null)
        returning id into v_eid;
        v_is_new := true;
      end if;
    end if;

    insert into public.exercise_translations (exercise_id, locale, title, description)
    values (v_eid, 'en', v_title_en, v_overview)
    on conflict (exercise_id, locale) do update
      set title = excluded.title,
          description = excluded.description;

    insert into public.exercise_translations (exercise_id, locale, title, description)
    values (v_eid, 'es', coalesce(v_title_es, v_title_en), v_overview)
    on conflict (exercise_id, locale) do update
      set title = coalesce(v_title_es, public.exercise_translations.title),
          description = excluded.description;

    insert into public.exercise_content (
      exercise_id, locale, instructions, tips, mistakes, safety, variations, keywords
    )
    values (
      v_eid,
      'en',
      coalesce(public.gf_catalog_text_array(v_item -> 'instructionsEn'), '{}'::text[]),
      coalesce(public.gf_catalog_text_array(v_item -> 'tips'), '{}'::text[]),
      coalesce(public.gf_catalog_text_array(v_item -> 'mistakes'), '{}'::text[]),
      nullif(btrim(v_item ->> 'safety'), ''),
      coalesce(public.gf_catalog_text_array(v_item -> 'variations'), '{}'::text[]),
      coalesce(public.gf_catalog_text_array(v_item -> 'keywords'), '{}'::text[])
    )
    on conflict (exercise_id, locale) do update
      set instructions = excluded.instructions,
          tips = excluded.tips,
          mistakes = excluded.mistakes,
          safety = excluded.safety,
          variations = excluded.variations,
          keywords = excluded.keywords;

    if jsonb_typeof(v_item -> 'instructionsEs') = 'array' then
      insert into public.exercise_content (exercise_id, locale, instructions)
      values (
        v_eid,
        'es',
        coalesce(public.gf_catalog_text_array(v_item -> 'instructionsEs'), '{}'::text[])
      )
      on conflict (exercise_id, locale) do update
        set instructions = excluded.instructions;
    end if;

    delete from public.exercise_muscles where exercise_id = v_eid;
    delete from public.exercise_equipment where exercise_id = v_eid;
    delete from public.exercise_categories where exercise_id = v_eid;

    foreach v_role in array array['primary', 'secondary']
    loop
      if v_role = 'primary' then
        if jsonb_typeof(v_item -> 'primaryMuscles') is distinct from 'array' then
          continue;
        end if;
      elsif jsonb_typeof(v_item -> 'secondaryMuscles') is distinct from 'array' then
        continue;
      end if;

      for v_muscle in
        select value
        from jsonb_array_elements(
          case
            when v_role = 'primary' then v_item -> 'primaryMuscles'
            else v_item -> 'secondaryMuscles'
          end
        )
      loop
        v_group := null;
        if jsonb_typeof(v_muscle) = 'string' then
          v_muscle_name := nullif(btrim(v_muscle #>> '{}'), '');
        elsif jsonb_typeof(v_muscle) = 'object' then
          v_muscle_name := nullif(btrim(coalesce(v_muscle ->> 'name', v_muscle ->> 'slug')), '');
          v_group := nullif(lower(btrim(coalesce(v_muscle ->> 'groupSlug', v_muscle ->> 'group_slug'))), '');
        else
          v_muscle_name := null;
        end if;
        if v_muscle_name is null then
          continue;
        end if;
        v_muscle_slug := lower(regexp_replace(v_muscle_name, '\s+', ' ', 'g'));

        insert into public.muscles (slug, name_en, group_slug)
        values (v_muscle_slug, v_muscle_name, v_group)
        on conflict (slug) do update
          set name_en = excluded.name_en,
              group_slug = coalesce(excluded.group_slug, public.muscles.group_slug)
        returning id into v_mid;

        insert into public.exercise_muscles (exercise_id, muscle_id, role)
        values (v_eid, v_mid, v_role)
        on conflict (exercise_id, muscle_id) do nothing;
      end loop;
    end loop;

    if v_equipment is not null then
      insert into public.equipment (slug, name_en)
      values (v_equipment, v_equipment)
      on conflict (slug) do update set name_en = excluded.name_en
      returning id into v_facet_id;
      insert into public.exercise_equipment (exercise_id, equipment_id)
      values (v_eid, v_facet_id)
      on conflict (exercise_id, equipment_id) do nothing;
    end if;

    if v_category is not null then
      insert into public.categories (slug, name_en)
      values (v_category, v_category)
      on conflict (slug) do update set name_en = excluded.name_en
      returning id into v_facet_id;
      insert into public.exercise_categories (exercise_id, category_id)
      values (v_eid, v_facet_id)
      on conflict (exercise_id, category_id) do nothing;
    end if;

    delete from public.exercise_attrs
    where exercise_id = v_eid
      and attr_key in ('level', 'force', 'mechanic');

    if v_level is not null then
      insert into public.exercise_attrs (exercise_id, attr_key, attr_value)
      values (v_eid, 'level', v_level);
    end if;
    if v_force is not null then
      insert into public.exercise_attrs (exercise_id, attr_key, attr_value)
      values (v_eid, 'force', v_force);
    end if;
    if v_mechanic is not null then
      insert into public.exercise_attrs (exercise_id, attr_key, attr_value)
      values (v_eid, 'mechanic', v_mechanic);
    end if;

    delete from public.exercise_media
    where exercise_id = v_eid
      and provider_id = v_provider;

    if jsonb_typeof(v_item -> 'images') = 'array' then
      insert into public.exercise_media (
        exercise_id, owner_user_id, provider_id, kind, url, is_primary, sort_index
      )
      select
        v_eid,
        null,
        v_provider,
        'image',
        img.url,
        row_number() over (order by img.ord) = 1,
        (row_number() over (order by img.ord) - 1)::int
      from (
        select btrim(t.elem #>> '{}') as url, t.ord
        from jsonb_array_elements(v_item -> 'images') with ordinality as t(elem, ord)
        where jsonb_typeof(t.elem) = 'string'
          and btrim(t.elem #>> '{}') ~ '^https://'
      ) img;
    end if;

    if jsonb_typeof(v_item -> 'videos') = 'array' then
      insert into public.exercise_media (
        exercise_id, owner_user_id, provider_id, kind, url, is_primary, sort_index,
        aspect_ratio, duration_seconds, generated_at
      )
      select
        v_eid,
        null,
        v_provider,
        'video',
        vid.url,
        row_number() over (order by vid.ord) = 1,
        (row_number() over (order by vid.ord) - 1)::int,
        vid.aspect_ratio,
        vid.duration_seconds,
        vid.generated_at
      from (
        select
          nullif(btrim(t.elem ->> 'url'), '') as url,
          nullif(btrim(t.elem ->> 'aspectRatio'), '') as aspect_ratio,
          case
            when jsonb_typeof(t.elem -> 'durationSeconds') = 'number'
              then (t.elem ->> 'durationSeconds')::numeric
            else null
          end as duration_seconds,
          nullif(t.elem ->> 'generatedAt', '') as generated_at,
          t.ord
        from jsonb_array_elements(v_item -> 'videos') with ordinality as t(elem, ord)
        where jsonb_typeof(t.elem) = 'object'
      ) vid
      where vid.url ~ '^https://';
    end if;

    delete from public.exercise_provider_matches
    where provider_id = v_provider
      and provider_exercise_id = v_ext
      and exercise_id <> v_eid;

    insert into public.exercise_provider_matches (
      exercise_id, provider_id, provider_exercise_id, provider_name,
      matched_at, match_method, content_hash, synced_at_ms
    )
    values (
      v_eid,
      v_provider,
      v_ext,
      v_title_en,
      now()::text,
      'sync',
      v_hash,
      (floor(extract(epoch from now()) * 1000))::bigint
    )
    on conflict (exercise_id, provider_id) do update
      set provider_exercise_id = excluded.provider_exercise_id,
          provider_name = excluded.provider_name,
          matched_at = excluded.matched_at,
          match_method = excluded.match_method,
          content_hash = excluded.content_hash,
          synced_at_ms = excluded.synced_at_ms;

    if v_is_new then
      v_ins := v_ins + 1;
    else
      v_upd := v_upd + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'inserted', v_ins,
    'updated', v_upd,
    'unchanged', v_unch
  );
end;
$$;

comment on function public.gf_catalog_apply(jsonb) is
  'Upsert del catálogo exerciseapi.dev en filas source=provider con slug=id externo. No pisa semillas ni custom con match heredado. Solo service_role. No reescribe si content_hash no cambió.';

revoke all on function public.gf_catalog_apply(jsonb) from public, anon, authenticated;
grant execute on function public.gf_catalog_apply(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- gf_catalog_retire
-- p_keep_ids null: no hace nada (no es lo mismo que un array vacío).
-- Array vacío: retira todo lo sincronizado de exerciseapi.dev.
-- Solo retira filas de catálogo sync (source=provider y slug = provider_exercise_id).
-- Semillas (pushup, …) y custom no se tocan aunque tengan match heredado del backfill.
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_retire(p_keep_ids text[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_provider uuid;
  v_n int := 0;
begin
  if p_keep_ids is null then
    return jsonb_build_object('retired', 0);
  end if;

  select id into v_provider
  from public.providers
  where slug = 'exerciseapi.dev'
  limit 1;

  if v_provider is null then
    return jsonb_build_object('retired', 0);
  end if;

  with doomed as (
    update public.exercises e
    set deleted_at_ms = (floor(extract(epoch from now()) * 1000))::bigint
    from public.exercise_provider_matches m
    where m.exercise_id = e.id
      and m.provider_id = v_provider
      and e.source = 'provider'
      and e.slug = m.provider_exercise_id
      and e.deleted_at_ms is null
      and not (m.provider_exercise_id = any (p_keep_ids))
    returning e.id
  )
  select count(*)::int into v_n from doomed;

  return jsonb_build_object('retired', coalesce(v_n, 0));
end;
$$;

comment on function public.gf_catalog_retire(text[]) is
  'Soft-delete solo de filas de catálogo sync (slug = id externo) ausentes de p_keep_ids. Semillas y custom intactos. Solo service_role.';

revoke all on function public.gf_catalog_retire(text[]) from public, anon, authenticated;
grant execute on function public.gf_catalog_retire(text[]) to service_role;

-- ---------------------------------------------------------------------------
-- gf_catalog_purge_stale
-- Si la última corrida ok tiene más de 30 días, retira el contenido sincronizado.
-- La pasada que acaba de refrescar tiene que haber insertado su fila ok antes.
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_purge_stale()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last timestamptz;
  v_ret jsonb;
begin
  select coalesce(finished_at, started_at)
    into v_last
  from public.exercise_sync_runs
  where status = 'ok'
  order by coalesce(finished_at, started_at) desc
  limit 1;

  if v_last is null or v_last >= now() - interval '30 days' then
    return jsonb_build_object('retired', 0, 'purged', false);
  end if;

  v_ret := public.gf_catalog_retire('{}'::text[]);
  return v_ret || jsonb_build_object('purged', true);
end;
$$;

comment on function public.gf_catalog_purge_stale() is
  'Si la última corrida ok tiene más de 30 días, retira solo filas de catálogo sync (slug = id externo). Semillas y custom siguen. Solo service_role.';

revoke all on function public.gf_catalog_purge_stale() from public, anon, authenticated;
grant execute on function public.gf_catalog_purge_stale() to service_role;
