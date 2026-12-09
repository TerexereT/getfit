-- getFit · Fase 5: job diario getfit-exercise-sync vía pg_cron + pg_net.
-- Lee URL y token de Vault (exercise_sync_url / exercise_sync_token). Sin secretos en el repo.
-- Extensiones ya creadas en 20261209_exercise_catalog_sync; acá solo el job.
-- Idempotente: desprograma el job si ya existe y lo vuelve a crear.

do $$
begin
  if exists (select 1 from cron.job where jobname = 'getfit-exercise-sync') then
    perform cron.unschedule('getfit-exercise-sync');
  end if;
end $$;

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
