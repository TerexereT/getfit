-- getFit · jobs del catálogo en modo Free.
-- getfit-catalog-expire: SQL puro, vence las copias del proveedor de más de 29 días.
-- getfit-exercise-sync: invoca la función, que ahora refresca por id los fijados.
-- Aplicar después de cargar exercise_base (exercise-sync?action=load-base):
-- con la base vacía gf_catalog_expire lanza error y no toca nada.
-- Idempotente: desprograma cada job si ya existe y lo vuelve a crear.

do $$
begin
  if exists (select 1 from cron.job where jobname = 'getfit-exercise-sync') then
    perform cron.unschedule('getfit-exercise-sync');
  end if;
  if exists (select 1 from cron.job where jobname = 'getfit-catalog-expire') then
    perform cron.unschedule('getfit-catalog-expire');
  end if;
end $$;

select cron.schedule(
  'getfit-catalog-expire',
  '53 6 * * *',
  $cron$ select public.gf_catalog_expire(); $cron$
);

select cron.schedule(
  'getfit-exercise-sync',
  '23 7 * * *',
  $cron$
  select net.http_post(
    url := (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'exercise_sync_url'
      limit 1
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-token', (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'exercise_sync_token'
        limit 1
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $cron$
);
