-- ENVIRONMENT: run in DEV first (vzqppwrwnmlbrxizskdh). Production comes later,
-- with its own green light, and BEFORE the code that calls the new functions.
-- Re-runnable: every function it creates is dropped first by its full argument
-- list, and `admin_tx_rows` keeps its argument list, so one drop covers both
-- its old and its new shape.
--
-- ===========================================================================
-- 233: THE FOUR PITCH DECK FIGURES THAT /admin DID NOT HAVE
--
-- The owner's rule of 2026-12-03: every figure of the investment deck must be
-- the one /admin shows. Four were computed by a separate query
-- (analytics/pitch-deck-metrics.sql) and had no place in /admin:
--   1. businesses active in the last 30 days,
--   2. businesses with at least one record, out of all registered,
--   3. WhatsApp messages sent,
--   4. retention by cohort.
-- He chose on 2026-12-03 to build them here, so the deck reads them from the
-- same functions the panel draws.
--
-- ACTIVE MEANS ONE THING. A business is active when it recorded a contado sale,
-- a fiado or an abono -- exactly the rows of `admin_tx_rows`, which already
-- decides that for the Transacciones tab. The «Por negocio» table's
-- `last_activity` only looks at movements, so a shop that only sells for cash
-- looked asleep there (8 active in production instead of 12). Reading the same
-- rows as the Transacciones cards means «active» cannot drift from
-- «transaction».
--
-- WHY `admin_tx_rows` GAINS A COLUMN. Counting businesses needs the business of
-- each row, and the function did not return it. Writing a second «what is a
-- transaction» just for this would be the drift migration 176 was written to
-- end. The new `owner_id` goes LAST, and the two readers that already exist
-- (`admin_metrics_transactions`, `admin_metrics_transactions_trend`) select
-- their columns by name, so they return the same rows as before. A split abono
-- now groups by owner too; its lines always belong to one client, so the
-- grouping does not change. Checked in dev against a snapshot taken before.
--
-- THE OWNER'S DECISIONS OF 2026-12-03, all on /admin → Negocios:
--   - «Activos (30 días)»: the 30 days END ON «Hasta» (today when empty), each
--     business's days in its own zone. «Desde» does not move it.
--   - «Con al menos un registro»: of the businesses registered up to «Hasta»,
--     how many recorded something up to that day. «Desde» does not move it.
--   - WhatsApp messages: inside the date range like any other count.
--   - Cohorts: Desde/Hasta choose WHICH cohorts appear (whole months); the
--     activity of each cohort is counted up to today.
--
-- KNOWN EDGES, decided rather than hidden:
--   - A notebook photo import carries the notebook's date, not the upload's.
--     Such a row can predate the business's own registration: it counts as a
--     record, but never as activity in a negative cohort month.
--   - A return alone is not activity: it is not a contado, fiado or abono.
--     The old deck query counted any movement, returns included.
--   - The currency filter applies: «active in USD» means it moved dollars.
--     WhatsApp messages have no currency and ignore it.
--   - `whatsapp_sends.ok` means Kapso accepted the message, not that it was
--     delivered.
--   - A business whose account was deleted (`account_deleted_at`) still counts
--     as registered, as it did in the deck query.
--
-- EVERYTHING IS SECURITY DEFINER with execute for service_role only:
-- production revokes SELECT from service_role on the customer tables (the
-- /admin outage of 2026-09-05; see 039).

begin;

-- ── 1. admin_tx_rows, the same rows plus the business ─────────────────────
-- Body of 185 unchanged except for `owner_id`.

drop function if exists public.admin_tx_rows(text, text, uuid[], timestamptz, timestamptz);

create function public.admin_tx_rows(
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
    select s.id, s.created_at, d.country, d.id as owner_id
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
  )
  select kind, origin, currency, amount, occurred_at, country, owner_id
  from filas
  where p_currency is null or currency = p_currency;
$$;

-- ── 2. Active, with a record, WhatsApp sent: one row ──────────────────────

drop function if exists public.admin_metrics_adoption(text, text, uuid[], timestamptz, timestamptz);

create function public.admin_metrics_adoption(
  p_country  text default null,
  p_currency text default null,
  p_owners   uuid[] default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null
)
returns table (
  registered    bigint,
  with_activity bigint,
  active_30d    bigint,
  whatsapp_sent bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with duenos as (
    -- Registered up to «Hasta» (every business when it is empty). `hasta` is
    -- the last day of the 30-day window, in the business's own calendar.
    select o.id,
           coalesce((p_to at time zone 'UTC')::date,
                    (now() at time zone public.admin_zona(o.country))::date) as hasta
    from public.owners o
    where (p_country is null or o.country = p_country)
      and (p_owners  is null or cardinality(p_owners) = 0 or o.id = any(p_owners))
      and public.admin_en_ventana(o.created_at, o.country, null, p_to)
  ),
  actividad as (
    -- The last day each business recorded something, up to «Hasta».
    select t.owner_id,
           max((t.occurred_at at time zone public.admin_zona(t.country))::date) as ultimo_dia
    from public.admin_tx_rows(p_country, p_currency, p_owners, null, p_to) t
    group by t.owner_id
  )
  select
    (select count(*) from duenos)::bigint,
    (select count(*) from duenos d join actividad a on a.owner_id = d.id)::bigint,
    (select count(*) from duenos d join actividad a on a.owner_id = d.id
      where a.ultimo_dia >= d.hasta - 29)::bigint,
    (select count(*)
       from public.whatsapp_sends w
       join public.owners o on o.id = w.owner_id
      where w.ok
        and (p_country is null or o.country = p_country)
        and (p_owners  is null or cardinality(p_owners) = 0 or o.id = any(p_owners))
        and public.admin_en_ventana(w.sent_at, o.country, p_from, p_to))::bigint;
$$;

-- ── 3. Retention by cohort ─────────────────────────────────────────────────
-- One row per (cohort, month since registration), from month 0 to the month
-- in course, so a cohort with nobody active that month gets an explicit 0 and
-- a month that has not happened yet gets no row at all. `en_curso` marks the
-- month that is still running: its figure can only go up.

drop function if exists public.admin_metrics_cohorts(text, text, uuid[], timestamptz, timestamptz);

create function public.admin_metrics_cohorts(
  p_country  text default null,
  p_currency text default null,
  p_owners   uuid[] default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null
)
returns table (
  cohort      date,
  cohort_size bigint,
  month_n     int,
  active      bigint,
  en_curso    boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with duenos as (
    select o.id,
           date_trunc('month', o.created_at at time zone public.admin_zona(o.country))::date as cohorte,
           date_trunc('month', now() at time zone public.admin_zona(o.country))::date as mes_actual
    from public.owners o
    where (p_country is null or o.country = p_country)
      and (p_owners  is null or cardinality(p_owners) = 0 or o.id = any(p_owners))
  ),
  -- Desde/Hasta pick whole cohorts: a range starting on the 15th still shows
  -- that month's cohort complete, never half of it.
  elegidos as (
    select * from duenos
    where (p_from is null or cohorte >= date_trunc('month', (p_from at time zone 'UTC')::date)::date)
      and (p_to   is null or cohorte <= date_trunc('month', (p_to   at time zone 'UTC')::date)::date)
  ),
  cohortes as (
    select cohorte, count(*) as tamano, max(mes_actual) as mes_actual
    from elegidos
    group by cohorte
  ),
  meses as (
    select c.cohorte, c.tamano, g.n,
           g.n = ((extract(year from c.mes_actual) - extract(year from c.cohorte)) * 12
                 + extract(month from c.mes_actual) - extract(month from c.cohorte))::int as en_curso
    from cohortes c
    cross join lateral generate_series(
      0,
      ((extract(year from c.mes_actual) - extract(year from c.cohorte)) * 12
       + extract(month from c.mes_actual) - extract(month from c.cohorte))::int
    ) as g(n)
  ),
  -- Activity is counted up to today whatever the range says: the range chose
  -- the cohorts, not how long to follow them.
  actividad as (
    select distinct e.cohorte, e.id,
           ((extract(year from m) - extract(year from e.cohorte)) * 12
            + extract(month from m) - extract(month from e.cohorte))::int as n
    from public.admin_tx_rows(p_country, p_currency, p_owners, null, null) t
    join elegidos e on e.id = t.owner_id
    cross join lateral (
      select date_trunc('month', t.occurred_at at time zone public.admin_zona(t.country))::date as m
    ) mm
  )
  select m.cohorte, m.tamano::bigint, m.n, count(a.id)::bigint, m.en_curso
  from meses m
  left join actividad a on a.cohorte = m.cohorte and a.n = m.n
  group by m.cohorte, m.tamano, m.n, m.en_curso
  order by m.cohorte, m.n;
$$;

-- ── 4. Execute for service_role only ──────────────────────────────────────

revoke execute on function public.admin_tx_rows(text, text, uuid[], timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_metrics_adoption(text, text, uuid[], timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_metrics_cohorts(text, text, uuid[], timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_tx_rows(text, text, uuid[], timestamptz, timestamptz) to service_role;
grant execute on function public.admin_metrics_adoption(text, text, uuid[], timestamptz, timestamptz) to service_role;
grant execute on function public.admin_metrics_cohorts(text, text, uuid[], timestamptz, timestamptz) to service_role;

insert into public.schema_migrations (key, description)
values (
  '233_admin_metricas_del_deck',
  'Las cuatro cifras del pitch deck que /admin no tenía, en /admin → Negocios (decisión del dueño el 2026-12-03): negocios activos en 30 días, negocios con al menos un registro, mensajes de WhatsApp enviados y retención por cohortes. Activo = una venta de contado, un fiado o un abono, las mismas filas que la pestaña Transacciones. admin_tx_rows devuelve además el negocio de cada fila; admin_metrics_transactions devuelve exactamente lo mismo que antes.'
)
on conflict (key) do nothing;

commit;
