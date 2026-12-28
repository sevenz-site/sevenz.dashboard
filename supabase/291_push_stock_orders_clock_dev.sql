-- 291 · The clocks of the stock notices and the 3 p.m. open-orders reminder (MS-5,
-- NOTIFICACIONES-PUSH-PLAN.md §12). ONE FILE PER ENVIRONMENT, same ledger key: this one calls
-- https://dev.sevenz.site. Run AFTER 291_push_stock_orders_weekly.sql, in the same environment.
--
-- STOCK, EVERY MINUTE, AND ONLY WHEN SOMETHING WAITS. The job asks the queue first and calls
-- the app only if a row is pending, so a quiet minute costs a query and no Vercel invocation.
-- That minute is what «al momento» means (owner, 2026-12-22).
--
-- ORDERS, EVERY 20 MINUTES FROM 19:00 TO 20:40 UTC: 3 p.m. in Venezuela is 19:00 UTC and in
-- Colombia 20:00 UTC (neither changes its clock). The app sends at the business's own 3 p.m.
-- and once a day, so the extra calls inside the window send nothing.
--
-- Re-runnable: unschedules both jobs by name before scheduling them again.

begin;

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'push_cron_secret') then
    raise exception 'Falta el secreto push_cron_secret en Vault. Créalo antes de correr este archivo.';
  end if;
  if to_regclass('public.push_stock_events') is null then
    raise exception 'Corre primero 291_push_stock_orders_weekly.sql en este mismo entorno.';
  end if;
end
$$;

select cron.unschedule(jobid) from cron.job where jobname in ('push-stock', 'push-open-orders');

select cron.schedule(
  'push-stock',
  '* * * * *',
  $cron$
    select net.http_get(
      url := 'https://dev.sevenz.site/api/cron/push-stock',
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret')
      ),
      timeout_milliseconds := 60000
    )
    where exists (
      select 1 from public.push_stock_events e
       where e.sent_at is null
         and e.created_at > now() - interval '1 day'
         and (e.claimed_at is null or e.claimed_at < now() - interval '10 minutes'));
  $cron$
);

select cron.schedule(
  'push-open-orders',
  '*/20 19,20 * * *',
  $cron$
    select net.http_get(
      url := 'https://dev.sevenz.site/api/cron/push-orders',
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
  '291_push_stock_orders_clock',
  'MS-5: reloj de los avisos push de inventario (cada minuto, solo si hay avisos esperando) y del recordatorio de pedidos por atender (3 p. m. del negocio, cada 20 min de 19:00 a 20:40 UTC). Un archivo por entorno, misma clave.'
)
on conflict (key) do nothing;

commit;
