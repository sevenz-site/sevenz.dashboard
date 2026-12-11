-- ===========================================================================
-- 251 · STORED MARGINS RE-READ WITH DOLLAR AND EURO AS THE SAME NUMBER
--
-- Owner's decision of 2026-12-10, «Opción B, escribe la migración».
--
-- WHY. Since commit e92907a (2026-12-10) the app reads dollar and euro as the
-- same number: owners type 30 in both fields because «30 USD es para venta de
-- contado y 30 EUR es para crédito». `marginFromPrice` stopped converting
-- between those two, but `margin_retail_pct` / `margin_wholesale_pct` of every
-- product saved before that day were written WITH the conversion. A product
-- with its cost in dollars and its price in euros therefore said 30 % on its
-- page and 15,6 % in Reportes and in the editor, for the same shirt:
--
--     cost $10, price €11,56 (the old app's «30 %» converted at the rate)
--     stored: 30          flat reading: (11,56 - 10) / 10 = 15,6
--
-- Measured in production the same day (read-only): 370 products have their
-- cost and their retail base in different currencies of the pair, and in 175
-- of them the stored margin is more than one point away from the flat one.
--
-- WHAT IT TOUCHES. Only the stored percentage. Prices, costs, sales, frozen
-- `sale_lines.unit_cost` and Reportes' real profit are untouched: the margin is
-- derived data, and this re-derives it the way the app's next save would.
--
-- WHICH PRICE IT IS READ FROM: the same one `precioDelMargen`
-- (lib/products/margin-price.ts) picks when a product is reopened, so the
-- figure written here is exactly what re-saving the product would store:
--
--   1. the price in the COST's currency, if it was typed (the base, or a
--      hand-typed override of an enabled currency). Then cost and price share
--      a currency, the conversion never applied, and the row is LEFT ALONE.
--   2. otherwise the BASE price. Only when the base is the other half of the
--      dollar/euro pair is the margin rewritten. A bolívar or peso base still
--      converts in the app, so it is left alone too.
--
-- A tier with no price (not sold that way) keeps its null margin.
--
-- OUT OF RANGE: the column is numeric(6,2). A flat margin above 9999,99 % (a
-- cost of cents against a price of hundreds) cannot be stored; those rows keep
-- their old figure and are counted in the last query, column `fuera_de_rango`.
--
-- RE-RUNNABLE: the targets are recomputed from scratch every time and the
-- update skips rows already at their value, so a second run changes nothing.
-- RLS does not apply in the SQL editor, so a paused account's products are
-- corrected too, which is intended: the figure is not something the owner wrote.
-- ===========================================================================

begin;

drop table if exists pg_temp.margins_251;

create temp table margins_251 as
with tiers as (
  select p.id, 'retail'::text as tier, p.cost, p.cost_currency,
         p.price_retail as base_price, p.base_currency_retail as base_currency,
         p.margin_retail_pct as stored
  from public.products p
  union all
  select p.id, 'wholesale', p.cost, p.cost_currency,
         p.price_wholesale, p.base_currency_wholesale,
         p.margin_wholesale_pct
  from public.products p
),
candidates as (
  select t.*
  from tiers t
  join public.products p on p.id = t.id
  where p.trashed_at is null
    and t.cost > 0
    and t.base_price > 0
    and t.cost_currency in ('USD', 'EUR')
    and t.base_currency in ('USD', 'EUR')
    and t.cost_currency <> t.base_currency
    -- Step 1 of `precioDelMargen`: a typed price in the cost's currency wins.
    -- Such a row was measured in one currency all along: leave it.
    and not exists (
      select 1
      from public.product_price_overrides o
      where o.product_id = t.id
        and o.tier = t.tier
        and o.currency = t.cost_currency
        and o.amount > 0
        -- Only an ENABLED currency counts, as in `currenciesOf`
        -- (lib/products/catalog.ts): the editor's list is the base plus the
        -- tier's `product_currencies`, and an override outside it is ignored.
        and exists (
          select 1 from public.product_currencies c
          where c.product_id = t.id and c.tier = t.tier and c.currency = t.cost_currency
        )
    )
)
select id, tier, stored as before,
       round((base_price - cost) / cost * 100, 2) as flat
from candidates;

update public.products p
set margin_retail_pct = m.flat
from pg_temp.margins_251 m
where m.id = p.id
  and m.tier = 'retail'
  and m.flat < 10000
  and p.margin_retail_pct is distinct from m.flat;

update public.products p
set margin_wholesale_pct = m.flat
from pg_temp.margins_251 m
where m.id = p.id
  and m.tier = 'wholesale'
  and m.flat < 10000
  and p.margin_wholesale_pct is distinct from m.flat;

insert into public.schema_migrations (key, description)
values (
  '251_flat_dollar_euro_margins',
  'Recalcula el margen guardado (margin_retail_pct / margin_wholesale_pct) de los productos con el costo en una moneda y el precio en la otra (dólar y euro), con la regla del 2026-12-10: el dólar y el euro son el mismo número. Decisión del dueño el 2026-12-10, «Opción B». Solo cambia el porcentaje; precios, costos y ventas quedan igual. Antes, una camisa de costo $10 y precio €11,56 decía 30 % en su ficha y 15,6 % en Reportes.'
)
on conflict (key) do nothing;

commit;

-- What changed, by tier. On a second run `cambiaron` is 0.
select tier,
       count(*) as candidatos,
       count(*) filter (where before is distinct from flat and flat < 10000) as cambiaron,
       count(*) filter (where abs(coalesce(before, 0) - flat) > 1 and flat < 10000) as mas_de_un_punto,
       count(*) filter (where flat >= 10000) as fuera_de_rango
from pg_temp.margins_251
group by tier
order by tier;
