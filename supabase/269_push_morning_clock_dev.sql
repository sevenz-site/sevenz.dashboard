-- 269 · The clock of the morning summary push -- DEV branch ONLY (vzqppwrwnmlbrxizskdh).
--
-- RUN THIS ONLY IN DEV branch (vzqppwrwnmlbrxizskdh). It calls https://dev.sevenz.site; the other
-- environment has its own file (269_push_morning_clock_dev.sql / _production.sql), and the
-- two share one ledger key so the checklist's parity check still matches.
--
-- WHY IN SUPABASE AND NOT VERCEL: Vercel Hobby runs a cron once a day «at any time within the
-- hour», and the summary has to be at 7:00 (NOTIFICACIONES-PUSH-PLAN.md §2). pg_cron is not
-- cloned to the dev branch, so each environment gets its clock by hand: this file.
--
-- WHEN: every 20 minutes from 11:00 to 13:40 UTC, which is 7:00-9:40 in Venezuela and
-- 6:00-8:40 in Colombia. The endpoint sends only between 7:00 and 8:59 at each business and
-- never twice a day, so the calls outside that window and the repeats inside it do nothing;
-- they are there so one failed call does not cost the morning.
--
-- THE SECRET is read from Vault at each call, never written here: pg_net keeps the request,
-- header included, in its queue table for a while, so it is a secret of its own
-- (PUSH_CRON_SECRET), which can only trigger this summary. It has to be in Vault first, under
-- the name 'push_cron_secret', with the same value as PUSH_CRON_SECRET in Vercel. If it is not,
-- this file stops with an error before scheduling anything.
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

select cron.unschedule(jobid) from cron.job where jobname = 'push-morning-summary';

select cron.schedule(
  'push-morning-summary',
  '*/20 11-13 * * *',
  $cron$
    select net.http_get(
      url := 'https://dev.sevenz.site/api/cron/push-morning',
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
  '269_push_morning_clock',
  'MS-5: reloj del resumen de la mañana (pg_cron + pg_net, cada 20 min de 11:00 a 13:40 UTC). Llama a la URL de su propio entorno con el secreto push_cron_secret de Vault. Un archivo por entorno, misma clave.'
)
on conflict (key) do nothing;

commit;
