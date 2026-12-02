-- getFit · fix QA Fases 1–3: grants INVOKER + invariante routine parts en DELETE de hijos.
-- Nit matches inventados: descartado — blob Armando ya trae provider ids reales para los 8
-- slugs seed; el backfill solo inserta si exerciseRef.providers['exerciseapi.dev'].id no vacío.

create or replace function public.gf_trg_routine_part_child()
returns trigger
language plpgsql
as $$
begin
  perform public.gf_assert_routine_has_part(coalesce(new.routine_id, old.routine_id));
  return coalesce(new, old);
end;
$$;

grant execute on function public.gf_plan_item_json(public.plan_exercises) to authenticated;
grant execute on function public.gf_assert_routine_has_part(uuid) to authenticated;
grant execute on function public.gf_trg_routine_has_part() to authenticated;
grant execute on function public.gf_trg_routine_part_child() to authenticated;

do $$
begin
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
