-- getFit · catálogo tras el fin de Pro en exerciseapi.dev.
-- Los términos obligan a refrescar cada copia del proveedor cada 30 días o borrarla.
-- Capas por fila (exercise_provider_matches.content_source):
--   api  = copia del proveedor, vence a los 29 días de synced_at_ms
--   base = free-exercise-db (dominio público), no vence
--   none = vencida y sin base: fila vacía y retirada, solo conserva el id
-- gf_catalog_apply y gf_catalog_detail son las de 20261209 con content_source y syncedAt.

-- ---------------------------------------------------------------------------
-- Esquema
-- ---------------------------------------------------------------------------

alter table public.exercise_provider_matches
  add column if not exists content_source text not null default 'api';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'exercise_provider_matches_content_source_chk'
  ) then
    alter table public.exercise_provider_matches
      add constraint exercise_provider_matches_content_source_chk
      check (content_source in ('api', 'base', 'none'));
  end if;
end $$;

-- La última pasada completa (pages > 0) refrescó todas las filas vivas, aunque apply
-- no anotara las que no cambiaron. Nunca retrocede una fecha.
with last_full as (
  select (floor(extract(epoch from coalesce(finished_at, started_at)) * 1000))::bigint as ms
  from public.exercise_sync_runs
  where status = 'ok' and pages > 0
  order by coalesce(finished_at, started_at) desc
  limit 1
)
update public.exercise_provider_matches m
set synced_at_ms = l.ms
from last_full l, public.exercises e
where e.id = m.exercise_id
  and e.source = 'provider'
  and e.slug = m.provider_exercise_id
  and e.deleted_at_ms is null
  and m.match_method = 'sync'
  and m.content_source = 'api'
  and coalesce(m.synced_at_ms, 0) < l.ms;

create table if not exists public.exercise_base (
  slug text primary key,
  item jsonb not null
);

create table if not exists public.exercise_catalog_pins (
  slug text primary key,
  reason text not null check (reason in ('used', 'sample', 'fill')),
  pinned_at timestamptz not null default now()
);

comment on table public.exercise_base is
  'Ítems de free-exercise-db con la forma de gf_catalog_apply. Reemplazan la copia vencida del proveedor.';
comment on table public.exercise_catalog_pins is
  'Ids que se siguen refrescando con la cuenta Free (máximo 200 distintos cada 30 días).';

alter table public.exercise_base enable row level security;
alter table public.exercise_catalog_pins enable row level security;
revoke all on table public.exercise_base from public, anon, authenticated;
revoke all on table public.exercise_catalog_pins from public, anon, authenticated;
grant select, insert, update, delete on table public.exercise_base to service_role;
grant select, insert, update, delete on table public.exercise_catalog_pins to service_role;

-- ---------------------------------------------------------------------------
-- gf_catalog_apply: anota content_source y refresca synced_at_ms aunque no cambie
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
  v_source text;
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
    v_source := case when v_item ->> 'contentSource' = 'base' then 'base' else 'api' end;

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
      -- Sin cambios también es un refresco: la copia vuelve a contar desde hoy.
      update public.exercise_provider_matches
      set synced_at_ms = (floor(extract(epoch from now()) * 1000))::bigint,
          content_source = v_source
      where exercise_id = v_eid
        and provider_id = v_provider;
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
      matched_at, match_method, content_hash, synced_at_ms, content_source
    )
    values (
      v_eid,
      v_provider,
      v_ext,
      v_title_en,
      now()::text,
      'sync',
      v_hash,
      (floor(extract(epoch from now()) * 1000))::bigint,
      v_source
    )
    on conflict (exercise_id, provider_id) do update
      set provider_exercise_id = excluded.provider_exercise_id,
          provider_name = excluded.provider_name,
          matched_at = excluded.matched_at,
          match_method = excluded.match_method,
          content_hash = excluded.content_hash,
          synced_at_ms = excluded.synced_at_ms,
          content_source = excluded.content_source;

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
  'Upsert de catálogo en filas source=provider con slug=id externo. contentSource=base marca contenido libre. Refresca synced_at_ms aunque el hash no cambie. Solo service_role.';

revoke all on function public.gf_catalog_apply(jsonb) from public, anon, authenticated;
grant execute on function public.gf_catalog_apply(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- gf_catalog_detail: agrega syncedAt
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
    -- Fecha de la copia del proveedor; null si el contenido no vence (base o propio).
    'syncedAt', (
      select to_char(
        to_timestamp(m.synced_at_ms / 1000.0) at time zone 'utc',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      )
      from public.exercise_provider_matches m
      where m.exercise_id = v_eid
        and m.content_source = 'api'
        and m.synced_at_ms is not null
      limit 1
    ),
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
revoke all on function public.gf_catalog_detail(text, text) from public, anon;
grant execute on function public.gf_catalog_detail(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- gf_catalog_load_base
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_load_base(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int := 0;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    return jsonb_build_object('loaded', 0);
  end if;

  insert into public.exercise_base (slug, item)
  select distinct on (t.value ->> 'slug') t.value ->> 'slug', t.value
  from jsonb_array_elements(p_items) as t(value)
  where nullif(t.value ->> 'slug', '') is not null
    and t.value ->> 'contentSource' = 'base'
  on conflict (slug) do update set item = excluded.item;
  get diagnostics v_n = row_count;

  return jsonb_build_object('loaded', v_n);
end;
$$;

revoke all on function public.gf_catalog_load_base(jsonb) from public, anon, authenticated;
grant execute on function public.gf_catalog_load_base(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- gf_catalog_expire
-- A los 29 días: con base se reemplaza el contenido; sin base se borra.
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_expire()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_provider uuid;
  v_now_ms bigint := (floor(extract(epoch from now()) * 1000))::bigint;
  v_cutoff bigint := (floor(extract(epoch from now() - interval '29 days') * 1000))::bigint;
  r record;
  v_degraded int := 0;
  v_removed int := 0;
  v_help int := 0;
  v_expired text[] := '{}';
  v_cutoff_day text := to_char((now() - interval '29 days') at time zone 'utc', 'YYYY-MM-DD');
  v_tomorrow text := to_char((now() + interval '1 day') at time zone 'utc', 'YYYY-MM-DD');
begin
  if not exists (select 1 from public.exercise_base) then
    raise exception 'exercise_base vacía: no se vence nada (correr exercise-sync?action=load-base)';
  end if;

  select id into v_provider from public.providers where slug = 'exerciseapi.dev' limit 1;

  for r in
    select e.id, e.slug, b.item
    from public.exercise_provider_matches m
    join public.exercises e on e.id = m.exercise_id
    left join public.exercise_base b on b.slug = e.slug
    where m.provider_id = v_provider
      and e.source = 'provider'
      and e.slug = m.provider_exercise_id
      and (
        (m.content_source = 'api' and coalesce(m.synced_at_ms, 0) < v_cutoff)
        -- Vaciada cuando la base estaba a medio cargar: se recupera.
        or (m.content_source = 'none' and b.item is not null)
      )
  loop
    v_expired := v_expired || r.slug;

    if r.item is not null then
      perform public.gf_catalog_apply(jsonb_build_array(r.item));
      v_degraded := v_degraded + 1;
      continue;
    end if;

    -- La rutina sin nombre propio caía al título del catálogo: se lo queda antes de borrar.
    update public.routine_exercises re
    set name = coalesce(
      (select t.title from public.exercise_translations t where t.exercise_id = r.id and t.locale = 'es'),
      (select t.title from public.exercise_translations t where t.exercise_id = r.id and t.locale = 'en')
    )
    where re.exercise_id = r.id
      and nullif(re.name, '') is null;

    delete from public.exercise_translations where exercise_id = r.id;
    delete from public.exercise_content where exercise_id = r.id;
    delete from public.exercise_media where exercise_id = r.id and provider_id = v_provider;
    delete from public.exercise_muscles where exercise_id = r.id;
    delete from public.exercise_equipment where exercise_id = r.id;
    delete from public.exercise_categories where exercise_id = r.id;
    delete from public.exercise_attrs
    where exercise_id = r.id and attr_key in ('level', 'force', 'mechanic');

    update public.exercises
    set search_text = null,
        deleted_at_ms = coalesce(deleted_at_ms, v_now_ms)
    where id = r.id;

    update public.exercise_provider_matches
    set content_hash = null,
        content_source = 'none',
        provider_name = null
    where exercise_id = r.id and provider_id = v_provider;

    v_removed := v_removed + 1;
  end loop;

  -- fetched_at es texto que escribe el cliente: se compara como texto, porque un cast
  -- que falle revertiría todo el vencimiento. También cae la ayuda de lo recién vencido.
  delete from public.exercise_help_cache h
  where h.provider_exercise_id is not null
    and (
      h.provider_exercise_id = any(v_expired)
      or coalesce(h.fetched_at, '') !~ '^\d{4}-\d{2}-\d{2}'
      or left(h.fetched_at, 10) <= v_cutoff_day
      or left(h.fetched_at, 10) > v_tomorrow
    );
  get diagnostics v_help = row_count;

  return jsonb_build_object('degraded', v_degraded, 'removed', v_removed, 'helpDeleted', v_help);
end;
$$;

revoke all on function public.gf_catalog_expire() from public, anon, authenticated;
grant execute on function public.gf_catalog_expire() to service_role;

-- ---------------------------------------------------------------------------
-- Fijados
-- ---------------------------------------------------------------------------

create or replace function public.gf_catalog_pins_refresh()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_provider uuid;
  v_wanted text[];
  v_n int := 0;
begin
  select id into v_provider from public.providers where slug = 'exerciseapi.dev' limit 1;

  -- Lo usado sale de datos que escribe cada cuenta: mandan las cuentas más antiguas,
  -- para que un alta nueva no pueda quedarse con los cupos.
  select coalesce(array_agg(w.slug), '{}') into v_wanted
  from (
    select u.slug
    from (
      select m.provider_exercise_id as slug, r.user_id
      from public.routine_exercises re
      join public.routines r on r.id = re.routine_id
      join public.account_profiles ap
        on ap.user_id = r.user_id and ap.profile_id = r.profile_id and not ap.deleted
      join public.exercise_provider_matches m
        on m.exercise_id = re.exercise_id and m.provider_id = v_provider
      where re.deleted_at_ms is null and r.deleted_at_ms is null
      union all
      select j.value #>> '{}', ap.user_id
      from public.account_profiles ap
      cross join lateral jsonb_path_query(ap.blob, 'lax $.**."exerciseapi.dev".id') as j(value)
      where not ap.deleted
      union all
      select h.provider_exercise_id, null::uuid
      from public.exercise_help_cache h
      where h.provider_exercise_id is not null
    ) u
    left join auth.users a on a.id = u.user_id
    where exists (
      select 1
      from public.exercise_provider_matches m
      join public.exercises e on e.id = m.exercise_id
      where m.provider_id = v_provider
        and m.provider_exercise_id = u.slug
        and e.source = 'provider'
        and e.slug = u.slug
    )
    group by u.slug
    order by min(a.created_at) nulls last, u.slug
    limit greatest(0, 200 - (select count(*) from public.exercise_catalog_pins where reason = 'sample'))
  ) w;

  select count(*) into v_n
  from unnest(v_wanted) as s(slug)
  where not exists (select 1 from public.exercise_catalog_pins p where p.slug = s.slug);

  insert into public.exercise_catalog_pins (slug, reason)
  select s.slug, 'used' from unnest(v_wanted) as s(slug)
  on conflict (slug) do update set reason = 'used'
  where public.exercise_catalog_pins.reason = 'fill';

  -- Sobre el tope ceden primero los de relleno y luego los usados que ya no entran.
  delete from public.exercise_catalog_pins
  where slug in (
    select p.slug
    from public.exercise_catalog_pins p
    where p.reason <> 'sample' and not (p.slug = any(v_wanted))
    order by (p.reason = 'used'), p.pinned_at desc, p.slug
    limit greatest(0, (select count(*) from public.exercise_catalog_pins) - 200)
  );

  return jsonb_build_object('added', v_n);
end;
$$;

revoke all on function public.gf_catalog_pins_refresh() from public, anon, authenticated;
grant execute on function public.gf_catalog_pins_refresh() to service_role;

create or replace function public.gf_catalog_due(p_limit int default 60)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(q.slug order by q.ord), '{}'::text[])
  from (
    select p.slug,
      row_number() over (
        order by
          case when m.content_source = 'api' then 0 else 1 end,
          case when exists (
            select 1 from public.exercise_media md
            where md.exercise_id = e.id and md.kind = 'video'
          ) then 1 else 0 end,
          coalesce(m.synced_at_ms, 0),
          p.slug
      ) as ord
    from public.exercise_catalog_pins p
    join public.providers pr on pr.slug = 'exerciseapi.dev'
    join public.exercise_provider_matches m
      on m.provider_id = pr.id and m.provider_exercise_id = p.slug
    join public.exercises e
      on e.id = m.exercise_id and e.source = 'provider' and e.slug = p.slug
    where m.content_source <> 'api'
       or coalesce(m.synced_at_ms, 0) < (floor(extract(epoch from now() - interval '24 days') * 1000))::bigint
    order by ord
    limit least(greatest(coalesce(p_limit, 60), 0), 100)
  ) q;
$$;

revoke all on function public.gf_catalog_due(int) from public, anon, authenticated;
grant execute on function public.gf_catalog_due(int) to service_role;

-- ---------------------------------------------------------------------------
-- Siembra de fijados, mientras las filas todavía tienen video:
-- usados, los 15 con video de muestra en Free y relleno hasta 180
-- (primero los que no tienen base, que si no desaparecerían).
-- ---------------------------------------------------------------------------

select public.gf_catalog_pins_refresh();

insert into public.exercise_catalog_pins (slug, reason)
select s.slug, 'sample'
from unnest(array[
  'Barbell_Back_Squat', 'Bench_Press_-_Powerlifting', 'Barbell_Deadlift', 'Pushups', 'Plank',
  'Romanian_Deadlift', 'Pull-Up', 'Downward_Facing_Dog', 'Cobra_Pose', 'Glute_Bridge',
  'Bird_Dog', 'Mountain_Climbers', 'Jumping_Jacks', 'Dynamic_Leg_Swings_Front_to_Back', 'Roll-Up'
]) as s(slug)
where exists (
    select 1
    from public.exercise_provider_matches m
    join public.exercises e on e.id = m.exercise_id
    where m.provider_exercise_id = s.slug and e.source = 'provider' and e.slug = s.slug
  )
  and not exists (select 1 from public.exercise_catalog_pins p where p.slug = s.slug)
limit greatest(0, 200 - (select count(*) from public.exercise_catalog_pins));

insert into public.exercise_catalog_pins (slug, reason)
select e.slug, 'fill'
from public.exercises e
join public.exercise_provider_matches m
  on m.exercise_id = e.id and m.provider_exercise_id = e.slug
where e.source = 'provider'
  and e.deleted_at_ms is null
  and m.content_source = 'api'
  and exists (
    select 1 from public.exercise_media md where md.exercise_id = e.id and md.kind = 'video'
  )
  and not exists (select 1 from public.exercise_catalog_pins p where p.slug = e.slug)
order by
  exists (select 1 from public.exercise_content c where c.exercise_id = e.id and c.locale = 'es'),
  e.slug
limit greatest(0, 180 - (select count(*) from public.exercise_catalog_pins));

-- ---------------------------------------------------------------------------
-- Reemplazadas: purge_stale nunca llegaba a purgar y retire solo ocultaba.
-- ---------------------------------------------------------------------------

drop function if exists public.gf_catalog_purge_stale();
drop function if exists public.gf_catalog_retire(text[]);
