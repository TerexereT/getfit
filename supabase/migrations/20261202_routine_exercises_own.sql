-- getFit: rutinas dueñas de exercises[] — columnas, vista blob, backfill

alter table public.routine_exercises
  add column if not exists local_exercise_id text,
  add column if not exists group_key text,
  add column if not exists name text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'routine_exercises_group_key_check'
  ) then
    alter table public.routine_exercises
      add constraint routine_exercises_group_key_check
      check (group_key is null or group_key in ('upper', 'lower'));
  end if;
end $$;

create unique index if not exists routine_exercises_routine_local_uidx
  on public.routine_exercises (routine_id, local_exercise_id)
  where local_exercise_id is not null and deleted_at_ms is null;

create or replace function public.gf_routine_exercise_json(re public.routine_exercises)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', coalesce(nullif(re.local_exercise_id, ''), re.id::text),
    'name', coalesce(
      nullif(re.name, ''),
      (
        select t.title
        from public.exercise_translations t
        where t.exercise_id = re.exercise_id and t.locale = 'es'
        limit 1
      ),
      coalesce(nullif(re.local_exercise_id, ''), 'Ejercicio')
    ),
    'sets', re.sets,
    'repsMin', re.reps_min,
    'repsMax', re.reps_max,
    'restSec', re.rest_sec,
    'side', re.side,
    'cue', nullif(re.cue, ''),
    'group', coalesce(re.group_key, 'upper'),
    'catalogExerciseId', re.exercise_id
  ));
$$;

grant execute on function public.gf_routine_exercise_json(public.routine_exercises) to authenticated;

-- Solo el bloque strength cambia respecto a 20261201; el resto se reescribe completo.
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
              'legsWeek', s.legs_week,
              'exercises', case
                when coalesce(s.use_plan, true) = false then coalesce((
                  select jsonb_agg(public.gf_routine_exercise_json(re) order by re.sort_index)
                  from public.routine_exercises re
                  where re.routine_id = r.id and re.deleted_at_ms is null
                ), '[]'::jsonb)
                else null
              end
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

-- Backfill: clonar plan_exercises → routine_exercises para rutinas con strength y sin lista
insert into public.routine_exercises (
  routine_id, exercise_id, local_exercise_id, name, sort_index,
  sets, reps_min, reps_max, rest_sec, side, cue, group_key, deleted_at_ms
)
select
  r.id,
  pe.exercise_id,
  pe.local_exercise_id || '-' || r.local_id,
  pe.name,
  pe.sort_index + case when pe.list_key = 'upper' then 0 else 100 end,
  pe.sets,
  pe.reps_min,
  pe.reps_max,
  pe.rest_sec,
  pe.side,
  pe.cue,
  case when pe.list_key = 'upper' then 'upper' else 'lower' end,
  null
from public.routines r
join public.routine_strength rs on rs.routine_id = r.id
join public.plan_exercises pe
  on pe.user_id = r.user_id and pe.profile_id = r.profile_id and pe.deleted_at_ms is null
where r.deleted_at_ms is null
  and not exists (
    select 1 from public.routine_exercises re
    where re.routine_id = r.id and re.deleted_at_ms is null
  )
  and (
    pe.list_key = 'upper'
    or (coalesce(rs.legs_week, 1) = 1 and pe.list_key = 'semana1')
    or (rs.legs_week = 2 and pe.list_key = 'semana2')
  );

update public.routine_strength rs
set use_plan = false
where exists (
  select 1 from public.routine_exercises re
  where re.routine_id = rs.routine_id and re.deleted_at_ms is null
);

-- Espejo blob: materializar exercises en account_profiles para perfiles con fuerza
update public.account_profiles ap
set
  blob = jsonb_set(
    coalesce(ap.blob, '{}'::jsonb),
    '{routines}',
    coalesce((
      select jsonb_agg(
        case
          when (r -> 'strength') is null or (r -> 'strength') = 'null'::jsonb then r
          else jsonb_set(
            r,
            '{strength}',
            jsonb_strip_nulls(
              coalesce(r -> 'strength', '{}'::jsonb)
              || jsonb_build_object(
                'usePlan', false,
                'exercises', coalesce((
                  select jsonb_agg(public.gf_routine_exercise_json(re) order by re.sort_index)
                  from public.routines rr
                  join public.routine_exercises re on re.routine_id = rr.id and re.deleted_at_ms is null
                  where rr.user_id = ap.user_id
                    and rr.profile_id = ap.profile_id
                    and rr.local_id = r ->> 'id'
                    and rr.deleted_at_ms is null
                ), '[]'::jsonb)
              )
            )
          )
        end
        order by ord
      )
      from jsonb_array_elements(coalesce(ap.blob -> 'routines', '[]'::jsonb)) with ordinality as t(r, ord)
    ), coalesce(ap.blob -> 'routines', '[]'::jsonb))
  ),
  revision = revision + 1,
  updated_at_ms = (extract(epoch from now()) * 1000)::bigint
where ap.deleted = false
  and exists (
    select 1 from public.routines rr
    join public.routine_exercises re on re.routine_id = rr.id and re.deleted_at_ms is null
    where rr.user_id = ap.user_id and rr.profile_id = ap.profile_id and rr.deleted_at_ms is null
  );
