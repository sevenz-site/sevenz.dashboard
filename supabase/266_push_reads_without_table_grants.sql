-- 266 · The push notices read owners and catalog orders through functions, not tables.
--
-- WHY. lib/push/notices.ts (MS-5, migration 264) read `owners`, `catalog_orders` and
-- `catalog_order_items` directly with the service key. Production revokes SELECT from
-- service_role on the customer tables; the dev branch does not (qa/service-role-reads.mjs,
-- and the /admin outage of 2026-09-05, «permission denied for table owners»). In production
-- that read returns nothing, so «Pedido nuevo» would never go out and «Un aviso no llegó»
-- would say «Tu negocio» and «apartado» in Colombia, with no error anywhere. Found by
-- `qa:service-role` in the v0.19.0 checklist, 2026-12-12, before reaching production.
--
-- THE FIX is the pattern of 039: SECURITY DEFINER functions, which need no table grant,
-- closed to everyone but service_role. The callers are server code with no owner session
-- (the public catalogue's order, the WhatsApp senders), so there is no auth.uid() to filter
-- by; that is why nobody but service_role may execute them.
--
-- Re-runnable: both functions are new here with a single signature, so `create or replace`
-- is safe on a second run.

begin;

-- What «Pedido nuevo» says: who ordered, whose business, and the total per currency at the
-- prices sealed in the order (never added across currencies).
create or replace function public.push_order_notice(p_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
           'owner_id', o.owner_id,
           'customer_name', o.customer_name,
           'business_name', ow.business_name,
           'country', ow.country,
           'item_count', (select count(*) from public.catalog_order_items i
                          where i.order_id = o.id and i.deleted_at is null),
           'totals', coalesce((select jsonb_agg(jsonb_build_object('currency', t.currency, 'total', t.total))
                               from (select i.currency, sum(i.quantity * i.unit_price) as total
                                     from public.catalog_order_items i
                                     where i.order_id = o.id and i.deleted_at is null and i.currency is not null
                                     group by i.currency) t), '[]'::jsonb)
         )
  from public.catalog_orders o
  join public.owners ow on ow.id = o.owner_id
  where o.id = p_order_id;
$$;

revoke execute on function public.push_order_notice(uuid) from public, anon, authenticated;
grant execute on function public.push_order_notice(uuid) to service_role;

-- The business name and country that every push title and layaway word needs.
create or replace function public.push_owner_business(p_owner_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('business_name', ow.business_name, 'country', ow.country)
  from public.owners ow
  where ow.id = p_owner_id;
$$;

revoke execute on function public.push_owner_business(uuid) from public, anon, authenticated;
grant execute on function public.push_owner_business(uuid) to service_role;

insert into public.schema_migrations (key, description)
values (
  '266_push_reads_without_table_grants',
  'MS-5: los avisos push leen el negocio y el pedido del catálogo por dos funciones SECURITY DEFINER (push_order_notice, push_owner_business) solo para service_role, porque producción le quita SELECT a service_role sobre owners y catalog_orders. Hallado por qa:service-role en el checklist de la v0.19.0.'
)
on conflict (key) do nothing;

commit;
