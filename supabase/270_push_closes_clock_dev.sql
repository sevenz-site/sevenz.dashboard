-- 270 · The clock of the close notices -- DEV branch ONLY (vzqppwrwnmlbrxizskdh).
--
-- RUN THIS ONLY IN DEV branch (vzqppwrwnmlbrxizskdh). It calls https://dev.sevenz.site; the other environment
-- has its own file (270_push_closes_clock_dev.sql / _production.sql), and the two share one
-- ledger key so the checklist's parity check still matches.
--
-- The day, week and month closes and «Hoy no registraste ventas» (MS-5, plan §3). Each goes in
-- a two-hour window at the business: day 17:00, Friday's week 17:30, the month's last day
-- 19:00. Every 20 minutes from 21:00 to 01:40 UTC covers them in Venezuela (UTC-4) and Colombia
-- (UTC-5); the endpoint sends only inside each window and never twice a day per business, so
-- the other calls do nothing. Nothing goes out after 21:00 at the business (plan §5.5).
--
-- Same secret as the morning summary's clock (269), read from Vault at each call: 'push_cron_secret'.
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

select cron.unschedule(jobid) from cron.job where jobname = 'push-closes';

select cron.schedule(
  'push-closes',
  '*/20 0,1,21-23 * * *',
  $cron$
    select net.http_get(
      url := 'https://dev.sevenz.site/api/cron/push-closes',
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
  '270_push_closes_clock',
  'MS-5: reloj de los avisos de cierre (día 5 p. m., semana viernes 5:30 p. m., mes último día 7 p. m., y «Hoy no registraste ventas»). Cada 20 min de 21:00 a 01:40 UTC. Un archivo por entorno, misma clave.'
)
on conflict (key) do nothing;

commit;
