-- 256_latest_published_rate.sql
--
-- The rate the app uses is the LATEST one the BCV has published, with nobody ticking anything.
--
-- Owner's decision of 2026-12-11: «El input "Aplicar tasa BCV prevista para el [Fecha]", vamos
-- a eliminarla, el sistema la aplicará automáticamente cuando está disponible, es decir el
-- sistema siempre debe aplicar la última tasa actualizada disponible, el ajuste debe aplicar en
-- todos los flujos (venta, pedidos, calculadora, abono, web, etc)». And, asked what changes the
-- moment the BCV publishes tomorrow's rate: «Toda la app».
--
-- WHAT IT DISPLACES. Migration 053 stored the next rate («la prevista») next to the one in
-- force so that a CHECKBOX could ask the server to seal it. It stays stored exactly the same
-- way; what changes is that `get_current_bcv_rate()` now hands it out as THE rate. Every
-- database function that prices something in bolívares reads that function (the client's
-- balance, the catalogue, the orders), and so do the app's own screens, so the change is made
-- here once instead of in each of them.
--
-- THE RULE lives in `latest_published_rate`, a pure function, so it can be tested with invented
-- figures without touching the table of rates: the next rate replaces the one in force when it
-- is newer and believable. No clock: it keeps applying after its date arrives, until a newer row
-- says otherwise, so a page that reads an old row never falls back to the old rate at midnight.
--
-- NO CAP ON HOW FAR IT MOVES. Owner's decision of 2026-12-12: «sin tope». The first version of
-- this file refused a next rate more than 5 % away from the one in force (a safety net of ours);
-- its cost, put to him with a named case, was a real devaluation of more than 5 % priced at the
-- old rate for a night. What it guarded against, a broken reading (2026-11-05: a euro of 1,006
-- where it was 1.006,xx), is now refused by what the reading is and not by how far it moved: a
-- dollar of at least Bs. 100 and a euro between 0.7 and 1.6 dollars, the same two tests the
-- resolver applies before storing anything (`lib/exchange-rate/rate-guard.ts`). Here they catch
-- a broken row an older deploy may have stored. This file was corrected in place because it had
-- not reached production; dev runs it again, and the ledger row's description is updated. The
-- same rule is
-- written in TypeScript (`lib/exchange-rate/latest-published.ts`) for a rate fetched during a
-- request; `npm run qa:latest-published-rate` holds the two to the same answers.
--
-- `get_current_bcv_rate()` keeps its columns, so this is a `create or replace` and nothing has
-- to be dropped. When the next rate is the one handed out, `prevista_*` come back null: there
-- is nothing left to offer. Old code deployed against this function sees no checkbox and the
-- new rate, which is the intended result; that is why this migration goes BEFORE the code.
--
-- Safe to run more than once.

begin;

create or replace function public.latest_published_rate(
  p_usd numeric,
  p_eur numeric,
  p_rate_date date,
  p_next_usd numeric,
  p_next_eur numeric,
  p_next_date date
)
returns table (usd numeric, eur numeric, rate_date date, from_next boolean)
language sql
immutable
as $$
  select
    case when a.applies then p_next_usd else p_usd end,
    case when a.applies then p_next_eur else p_eur end,
    case when a.applies then p_next_date else p_rate_date end,
    a.applies
  from (
    select coalesce(
      p_next_usd is not null and p_next_eur is not null and p_next_date is not null
      and p_next_usd > 0 and p_next_eur > 0 and p_usd > 0 and p_eur > 0
      and (p_rate_date is null or p_next_date > p_rate_date)
      and p_next_usd >= 100
      and p_next_eur / p_next_usd between 0.7 and 1.6,
      false
    ) as applies
  ) a;
$$;

-- Same audience as the function that calls it: it runs with the caller's rights.
revoke all on function public.latest_published_rate(numeric, numeric, date, numeric, numeric, date) from public, anon;
grant execute on function public.latest_published_rate(numeric, numeric, date, numeric, numeric, date)
  to authenticated, service_role;

create or replace function public.get_current_bcv_rate()
returns table (
  usd numeric,
  eur numeric,
  source text,
  fetched_at timestamptz,
  rate_date date,
  prevista_usd numeric,
  prevista_eur numeric,
  prevista_date date
)
language sql
stable
as $$
  select l.usd, l.eur, f.source, f.fetched_at, l.rate_date,
         case when l.from_next then null else f.prevista_usd end,
         case when l.from_next then null else f.prevista_eur end,
         case when l.from_next then null else f.prevista_date end
  from (
    select r.usd, r.eur, r.source, r.fetched_at, r.rate_date,
           r.prevista_usd, r.prevista_eur, r.prevista_date
    from public.bcv_exchange_rate_fetches r
    where r.needs_review = false
    order by r.fetched_at desc
    limit 1
  ) f
  cross join lateral public.latest_published_rate(
    f.usd, f.eur, f.rate_date, f.prevista_usd, f.prevista_eur, f.prevista_date
  ) l;
$$;

grant execute on function public.get_current_bcv_rate() to authenticated, service_role;

insert into public.schema_migrations (key, description)
values (
  '256_latest_published_rate',
  'La app usa sola la última tasa que el BCV publicó: get_current_bcv_rate() entrega la tasa siguiente en cuanto está guardada, si es más nueva y creíble (dólar de al menos Bs. 100, euro entre 0,7 y 1,6 dólares), sin tope de cuánto se mueve (decisión del dueño del 2026-12-12), y se quita la casilla «Aplicar tasa BCV prevista». La regla vive en latest_published_rate.'
)
on conflict (key) do update set description = excluded.description;

commit;

-- ── check, after running the above ─────────────────────────────────────────
--   select * from public.get_current_bcv_rate();
--   select * from public.latest_published_rate(938.40, 1021.45, date '2026-12-10', 943.10, 1026.30, date '2026-12-11');
--   -- expected: 943.10 | 1026.30 | 2026-12-11 | true
