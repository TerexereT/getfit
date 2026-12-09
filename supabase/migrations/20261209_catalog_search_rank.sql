-- Preferir filas de catálogo sync (search_text) sobre semillas sin facetas
-- (p. ej. Pushups delante de pushup al buscar «flexion»).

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
  'Buscador del catálogo. Prioriza filas con search_text (sync) sobre semillas. id = slug externo.';

revoke all on function public.gf_catalog_search(text, text, text, text, text, int, int, text) from public, anon;
grant execute on function public.gf_catalog_search(text, text, text, text, text, int, int, text) to authenticated;
