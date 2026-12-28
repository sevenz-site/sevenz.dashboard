-- 305 · The clock of the 8:00 sales greeting -- DEV branch ONLY (vzqppwrwnmlbrxizskdh).
--
-- RUN THIS ONLY IN THE DEV BRANCH (vzqppwrwnmlbrxizskdh). It calls https://dev.sevenz.site; the other environment has its own file
-- (305_sales_greeting_clock_dev.sql / _production.sql), and the two share one ledger key so the
-- checklist's parity check still matches. Run 305_sales_greeting.sql first.
--
-- WHEN: every 20 minutes from 12:00 to 13:40 UTC, which is 8:00-9:40 in Venezuela and 7:00-8:40 in
-- Colombia. The endpoint sends only between 8:00 and 8:59 at each business and never twice a day
-- to the same number, so the calls outside that hour and the repeats inside it send nothing; they
-- are there so one failed call does not cost the morning.
--
-- THE SECRET is the push crons' own, read from Vault at each call ('push_cron_secret', the same
-- value as PUSH_CRON_SECRET in Vercel), never written here. Migration 269 already required it in
-- this environment; if it is missing, this file stops before scheduling anything.
--
-- Re-runnable: unschedules the job by name before scheduling it again.

begin;

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'push_cron_secret') then
    raise exception 'Falta el secreto push_cron_secret en Vault. Créalo antes de correr este archivo.';
  end if;
end
$$;

select cron.unschedule(jobid) from cron.job where jobname = 'sales-greeting';

select cron.schedule(
  'sales-greeting',
  '*/20 12-13 * * *',
  $cron$
    select net.http_get(
      url := 'https://dev.sevenz.site/api/cron/sales-greeting',
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret')
      ),
      timeout_milliseconds := 60000
    );
  $cron$
);

insert into public.schema_migrations (key, description)
values (
  '305_sales_greeting_clock',
  'MS-58: reloj del saludo de las 8:00 (pg_cron + pg_net, cada 20 min de 12:00 a 13:40 UTC). Llama a la URL de su propio entorno con el secreto push_cron_secret de Vault. Un archivo por entorno, misma clave.'
)
on conflict (key) do nothing;

commit;
