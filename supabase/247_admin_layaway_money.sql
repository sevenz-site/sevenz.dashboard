-- 247_admin_layaway_money.sql
--
-- /admin → Transacciones counts a layaway's money the way Reportes does.
--
-- WHAT WAS WRONG. `admin_tx_rows` (last defined in 233) read `sale_payments`
-- of every sale and knew nothing of `layaway_payments`. A layaway's money
-- therefore did not exist in /admin until the goods were handed over, and on
-- that day the whole amount showed up as a «contado» sale. Money kept from a
-- cancelled layaway never showed up at all. Found by `qa:admin-metricas`
-- (check 17) during the v0.18.0 checklist, 2026-12-09: Reportes said ventas
-- 36.05 / abonos 17.05 and /admin said ventas 39.10 / abonos 14.00 for the
-- same business with one $3.05 layaway delivered.
--
-- THE RULE IS THE OWNER'S, of 2026-12-08, written at the top of
-- `lib/reports/dinero-de-apartados.ts`: each layaway payment is an «abono» on
-- the day it came in; a refund on cancelling comes off «Abonos» on the day it
-- went back and is not a transaction of its own; the delivery sale's
-- `sale_payments` are skipped, because that money was already counted.
-- Owner's go-ahead to fix it here: «Sí, corrígelo», 2026-12-09.
--
-- WHAT CHANGES.
--   1. `admin_tx_rows`: the payments of a sale that delivers a layaway
--      (`sales.layaway_id is not null`) are left out, and two kinds of rows
--      come in -- origin `apartado` (one per layaway payment) and origin
--      `apartado_devuelto` (one per cancellation with a refund, NEGATIVE).
--   2. `admin_metrics_transactions` and `admin_metrics_transactions_trend`:
--      a refund row moves the amount and is not counted as a transaction,
--      which is what Reportes does.
--
-- A fiado left by a delivery is untouched: it is a `charge` in `movements`
-- with a `sale_id`, and still counts as a fiado «de venta».
--
-- KNOWN SIDE EFFECT. `admin_metrics_adoption` and `admin_metrics_cohorts`
-- read these rows to decide whether a business was active. A business whose
-- only activity is a layaway payment now counts as active on that day, and a
-- refund counts as activity too. Both are things the shopkeeper recorded.
--
-- Signatures are unchanged from 233 and 176, so `create or replace` replaces
-- and the file survives a re-run.

begin;

create or replace function public.admin_tx_rows(
  p_country  text default null,
  p_currency text default null,
  p_owners   uuid[] default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null
)
returns table (
  kind        text,
  origin      text,
  currency    text,
  amount      numeric,
  occurred_at timestamptz,
  country     text,
  owner_id    uuid
)
language sql
stable
security definer
set search_path = public
as $$
  with duenos as (
    select o.id, o.country
    from public.owners o
    where (p_country is null or o.country = p_country)
      and (p_owners  is null or cardinality(p_owners) = 0 or o.id = any(p_owners))
  ),
  ventas as (
    select s.id, s.created_at, d.country, d.id as owner_id, s.layaway_id
    from public.sales s
    join duenos d on d.id = s.owner_id
    where s.deleted_at is null
      and public.admin_en_ventana(s.created_at, d.country, p_from, p_to)
  ),
  pagos as (
    select sp.sale_id,
           case when sp.currency in ('USD', 'EUR') then sp.currency else 'COP' end as libro,
           sum(sp.amount) as amount
    from public.sale_payments sp
    join ventas v on v.id = sp.sale_id
    -- The sale that delivers a layaway: its money was counted payment by
    -- payment, below, on the day each one came in.
    where v.layaway_id is null
    group by 1, 2
  ),
  libros_fiados as (
    select distinct m.sale_id, coalesce(m.currency, 'COP') as libro
    from public.movements m
    join ventas v on v.id = m.sale_id
    where m.type = 'charge' and m.deleted_at is null
  ),
  pares as (
    select p.libro, p.amount, (f.sale_id is not null) as dejo_fiado, v.created_at, v.country, v.owner_id
    from pagos p
    join ventas v on v.id = p.sale_id
    left join libros_fiados f on f.sale_id = p.sale_id and f.libro = p.libro
    where p.amount > 0
  ),
  movs as (
    select m.type,
           m.amount,
           coalesce(m.currency, 'COP') as libro,
           case
             when m.sale_id is not null       then 'venta'
             when m.is_old_debt               then 'deuda_antigua'
             when m.source = 'photo_import'   then 'libreta'
             else 'manual'
           end as origen,
           coalesce(m.payment_group_id, m.id) as grupo,
           m.created_at,
           d.country,
           d.id as owner_id
    from public.movements m
    join public.clients c on c.id = m.client_id
    join duenos d on d.id = c.owner_id
    where m.deleted_at is null
      and public.admin_en_ventana(m.created_at, d.country, p_from, p_to)
  ),
  -- Layaways in the trash are out, as in Reportes. The window is applied to
  -- each payment and each refund, not to the layaway: money counts on the day
  -- it moved.
  apartados as (
    select l.id, d.country, d.id as owner_id
    from public.layaways l
    join duenos d on d.id = l.owner_id
    where l.deleted_at is null
  ),
  filas as (
    select (case when dejo_fiado then 'abono' else 'contado' end)::text as kind,
           (case when dejo_fiado then 'al_vender' else 'venta' end)::text as origin,
           libro as currency, amount, created_at as occurred_at, country, owner_id
    from pares
    union all
    -- A split payment is ONE transaction: its lines share a group, a book
    -- and a timestamp, so they collapse into one row here. Grouping by owner
    -- as well changes nothing: a group's lines belong to one client.
    select 'abono', 'abono', libro, sum(amount), min(created_at), min(country), owner_id
    from movs where type = 'payment'
    group by grupo, libro, owner_id
    union all
    select 'fiado', origen, libro, amount, created_at, country, owner_id
    from movs where type = 'charge'
    union all
    select 'abono', 'apartado', lp.currency, lp.amount, lp.created_at, a.country, a.owner_id
    from public.layaway_payments lp
    join apartados a on a.id = lp.layaway_id
    where public.admin_en_ventana(lp.created_at, a.country, p_from, p_to)
    union all
    -- NEGATIVE on purpose: it comes off «Abonos». The two functions below do
    -- not count it as a transaction.
    select 'abono', 'apartado_devuelto', lc.currency, -lc.refunded, lc.created_at, a.country, a.owner_id
    from public.layaway_cancellations lc
    join apartados a on a.id = lc.layaway_id
    where lc.refunded > 0
      and public.admin_en_ventana(lc.created_at, a.country, p_from, p_to)
  )
  select kind, origin, currency, amount, occurred_at, country, owner_id
  from filas
  where p_currency is null or currency = p_currency;
$$;

create or replace function public.admin_metrics_transactions(
  p_country  text default null,
  p_currency text default null,
  p_owners   uuid[] default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null
)
returns table (
  kind     text,
  origin   text,
  currency text,
  tx_count bigint,
  amount   numeric
)
language sql
security definer
set search_path = public
as $$
  select kind, origin, currency,
         (count(*) filter (where origin <> 'apartado_devuelto'))::bigint,
         round(sum(amount), 2)
  from public.admin_tx_rows(p_country, p_currency, p_owners, p_from, p_to)
  group by 1, 2, 3
  order by 1, 2, 3;
$$;

create or replace function public.admin_metrics_transactions_trend(
  p_bucket   text default 'week',
  p_country  text default null,
  p_currency text default null,
  p_owners   uuid[] default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null
)
returns table (
  bucket   timestamptz,
  contado  bigint,
  fiado    bigint,
  abono    bigint
)
language sql
security definer
set search_path = public
as $$
  select date_trunc(
           case when p_bucket in ('day', 'week', 'month') then p_bucket else 'week' end,
           occurred_at at time zone public.admin_zona(country)
         ) at time zone 'UTC' as bucket,
         count(*) filter (where kind = 'contado') as contado,
         count(*) filter (where kind = 'fiado')   as fiado,
         count(*) filter (where kind = 'abono' and origin <> 'apartado_devuelto') as abono
  from public.admin_tx_rows(p_country, p_currency, p_owners, p_from, p_to)
  group by 1
  order by 1;
$$;

revoke execute on function public.admin_tx_rows(text, text, uuid[], timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_metrics_transactions(text, text, uuid[], timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_metrics_transactions_trend(text, text, text, uuid[], timestamptz, timestamptz) from public, anon, authenticated;

grant execute on function public.admin_tx_rows(text, text, uuid[], timestamptz, timestamptz) to service_role;
grant execute on function public.admin_metrics_transactions(text, text, uuid[], timestamptz, timestamptz) to service_role;
grant execute on function public.admin_metrics_transactions_trend(text, text, text, uuid[], timestamptz, timestamptz) to service_role;

insert into public.schema_migrations (key, description)
values (
  '247_admin_layaway_money',
  '/admin → Transacciones cuenta el dinero de un apartado igual que Reportes (regla del dueño del 2026-12-08): cada abono a un apartado es un abono el día que entró, lo devuelto al cancelar resta de Abonos sin contar como transacción, y los pagos de la venta que entrega un apartado no se vuelven a contar. Decisión del dueño el 2026-12-09, tras el checklist de la v0.18.0.'
)
on conflict (key) do nothing;

commit;
