-- 269 · The morning summary push (MS-5, NOTIFICACIONES-PUSH-PLAN.md §3, §4 and §5).
--
-- WHAT IT IS. At 7:00 a. m. at the business, every phone with «Avisos en este teléfono» on
-- gets «Mini abasto El Chino · Resumen de la mañana» / «Por cobrar: $340,00 y €55,00.
-- Vencidos: 2 clientes por $120,00 y 1 cliente por €30,00. 1 pedido por atender.» -- the
-- text of frame 5 of the push section in Figma. The owner chose those three figures on
-- 2026-12-13 («Las del frame»), not the five of the plan: with «críticos» and «malas pagas»
-- the lock screen cuts the end of the line.
--
-- THIS FILE ONLY READS. It is one function, `push_morning_targets()`, that gathers what the
-- server needs for every owner with a live device. Which owner gets it today (the hour, the
-- caps, the WhatsApp that takes the slot on Monday and Thursday) is decided in
-- lib/push/morning-summary.ts. The clock that calls it is NOT here: it carries the URL of
-- each environment, so it is its own script per environment (push-morning-clock-*.sql).
--
-- THE FIGURES ARE THE WHATSAPP'S. «Por cobrar» and «Vencidos» come from
-- `whatsapp_ledger_states` (205), the per-book judgement of `client_summary` that the Monday
-- and Thursday WhatsApp and the client chips already use, so the push cannot tell María 3
-- overdue while her Thursday message says 2. «Pedidos por atender» is `open_orders` of the
-- same messages (212): not registered and not discarded.
--
-- THROUGH A FUNCTION, NOT THE TABLES: production gives service_role no SELECT on owners,
-- clients or catalog_orders (qa/service-role-reads.mjs; migration 266, the same day's lesson).
--
-- Re-runnable: one new function, one signature.

begin;

create or replace function public.push_morning_targets()
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object(
    'owner_id', o.id,
    'business_name', o.business_name,
    'country', o.country,
    -- A paused account gets no summary (plan §6); its own Wednesday push is a later step.
    'paused', not public.owner_puede_escribir(o.id),
    -- The consent rule of every owner WhatsApp (119), the same one the weekly batch uses to
    -- decide who is written to. «Has the Monday and Thursday WhatsApp» means this.
    'whatsapp_active', (
      o.whatsapp is not null and btrim(o.whatsapp) <> ''
      and o.whatsapp_opt_in_at is not null
      and (o.whatsapp_opt_out_at is null or o.whatsapp_opt_in_at > o.whatsapp_opt_out_at)),
    -- «Días sin registrar» (plan §5.3): whole days since the last sale or movement the owner
    -- wrote, deleted ones aside. Null when there is none at all.
    'days_since_record', (
      select floor(extract(epoch from (now() - max(x.created_at))) / 86400)::int
        from (
          select max(s.created_at) as created_at from public.sales s
           where s.owner_id = o.id and s.deleted_at is null
          union all
          select max(m.created_at) from public.movements m
            join public.clients c on c.id = m.client_id
           where c.owner_id = o.id and m.deleted_at is null
        ) x),
    'ledgers', coalesce((
      select jsonb_object_agg(x.ledger, jsonb_build_object(
               'due', x.due,
               'overdue_count', x.overdue_count,
               'overdue_amount', x.overdue_amount))
        from (
          select ls.ledger,
                 round(sum(ls.balance), 2) as due,
                 count(*) filter (where ls.state = 'overdue') as overdue_count,
                 round(coalesce(sum(ls.balance) filter (where ls.state = 'overdue'), 0), 2) as overdue_amount
            from public.whatsapp_ledger_states(o.id) ls
           group by ls.ledger
        ) x
    ), '{}'::jsonb),
    'open_orders', (
      select count(*) from public.catalog_orders co
       where co.owner_id = o.id and co.status not in ('registered', 'discarded')),
    -- The last summary that reached at least one device: one per day per business.
    'last_summary_at', (
      select max(ps.sent_at) from public.push_sends ps
       where ps.owner_id = o.id and ps.kind = 'morning_summary' and ps.status = 'sent')
  )
  from public.owners o
  where exists (
    select 1 from public.push_subscriptions d
     where d.owner_id = o.id and d.disabled_at is null);
$fn$;

revoke execute on function public.push_morning_targets() from public, anon, authenticated;
grant execute on function public.push_morning_targets() to service_role;

insert into public.schema_migrations (key, description)
values (
  '269_push_morning_summary',
  'MS-5: función push_morning_targets() para el resumen de las 7 a. m. por push (por cobrar, vencidos y pedidos por atender, por moneda; días sin registrar; si tiene los WhatsApp activos). Solo para service_role. El reloj va aparte, un guion por entorno.'
)
on conflict (key) do nothing;

commit;
