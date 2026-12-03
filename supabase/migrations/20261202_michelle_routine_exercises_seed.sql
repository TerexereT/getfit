-- getFit: sembrar routine_exercises + plan en cuenta Michelle (sin plan local)
-- Idempotente; origen = perfil michelle de armando130694.

insert into public.routine_exercises (
  routine_id, exercise_id, local_exercise_id, name, sort_index,
  sets, reps_min, reps_max, rest_sec, side, cue, group_key, deleted_at_ms
)
select
  dst.id,
  src_re.exercise_id,
  src_re.local_exercise_id,
  src_re.name,
  src_re.sort_index,
  src_re.sets,
  src_re.reps_min,
  src_re.reps_max,
  src_re.rest_sec,
  src_re.side,
  src_re.cue,
  src_re.group_key,
  null
from auth.users src_u
join public.routines src_r
  on src_r.user_id = src_u.id and src_r.profile_id = 'michelle' and src_r.deleted_at_ms is null
join public.routine_exercises src_re
  on src_re.routine_id = src_r.id and src_re.deleted_at_ms is null
join auth.users dst_u on dst_u.email = 'mcuccillom@gmail.com'
join public.routines dst
  on dst.user_id = dst_u.id and dst.profile_id = 'miche'
 and dst.local_id = src_r.local_id and dst.deleted_at_ms is null
where src_u.email = 'armando130694@gmail.com'
  and src_r.local_id in ('f-s1', 'f-s2')
  and not exists (
    select 1 from public.routine_exercises re
    where re.routine_id = dst.id and re.deleted_at_ms is null
  );

update public.routine_strength rs
set use_plan = false
from public.routines r
join auth.users u on u.id = r.user_id
where rs.routine_id = r.id
  and u.email = 'mcuccillom@gmail.com'
  and r.profile_id = 'miche'
  and r.local_id in ('f-s1', 'f-s2')
  and exists (
    select 1 from public.routine_exercises re
    where re.routine_id = r.id and re.deleted_at_ms is null
  );

insert into public.plan_exercises (
  user_id, profile_id, list_key, local_exercise_id, exercise_id, name,
  sort_index, sets, reps_min, reps_max, rest_sec, side, cue, deleted_at_ms
)
select
  dst_u.id, 'miche', pe.list_key, pe.local_exercise_id, pe.exercise_id, pe.name,
  pe.sort_index, pe.sets, pe.reps_min, pe.reps_max, pe.rest_sec, pe.side, pe.cue, null
from auth.users src_u
join public.plan_exercises pe
  on pe.user_id = src_u.id and pe.profile_id = 'michelle' and pe.deleted_at_ms is null
join auth.users dst_u on dst_u.email = 'mcuccillom@gmail.com'
where src_u.email = 'armando130694@gmail.com'
  and not exists (
    select 1 from public.plan_exercises x
    where x.user_id = dst_u.id and x.profile_id = 'miche'
      and x.list_key = pe.list_key and x.local_exercise_id = pe.local_exercise_id
      and x.deleted_at_ms is null
  );
