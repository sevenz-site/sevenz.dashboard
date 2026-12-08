-- 240 · «Plazos de pago» follows the date range of Reportes
--
-- Owner's request of 2026-12-08: *«El resto de métricas de reportes (las que no
-- son cierres) deben mostrarse según el margen de fecha seleccionado en
-- filtros»*, with «Plazos de pago» among the four he chose. What he was told it
-- would mean, and agreed to: the sheet counts only the fiados MADE in the
-- range. A client whose only open fiado is from September does not appear when
-- November is chosen; one with an open fiado from November appears, judged by
-- that fiado alone.
--
-- WITH NO DATE CHOSEN NOTHING CHANGES. That is the default (also 2026-12-08)
-- and the screen then keeps reading `client_summary`, as before. This matters
-- beyond tidiness: the `atencion_cobros` WhatsApp template quotes «Plazos
-- vencidos» and its button opens Reportes with no date, so the two figures
-- must stay the same arithmetic.
--
-- ONE IMPLEMENTATION, NOT TWO. The ranking below is `146`'s, moved into a
-- function that takes an optional window on the charge's date, and
-- `get_worst_unpaid_charge_by_ledger` becomes a one-line call to it with no
-- window -- the same move `146` made for `get_worst_unpaid_charge`. A second
-- copy of the ranking for the range would agree today and drift the first
-- time one of them is touched; this repo already paid that lesson with
-- `CT-124`.
--
-- The old function keeps its name, its argument and its `returns table`, so
-- `create or replace` really replaces it and `client_summary` (migration 154),
-- which calls it per client, needs no change.
--
-- RE-RUNNABLE: every function is dropped with its exact argument list before
-- being created, except the old one, which is replaced in place (a drop would
-- fail: the view depends on it).

begin;

-- ===========================================================================
-- 1. THE WORST OPEN CHARGE OF EACH LEDGER, OPTIONALLY WITHIN A WINDOW
--
-- `p_from` / `p_to` bound the charge's own date (`charge_at`), both inclusive;
-- `null` means unbounded on that side. Everything else is `146`, unchanged:
-- the same CTEs, the same three sort keys plus the tie-breaker.
--
-- `pending_total` is new: what the ledger's open charges in the window still
-- owe, summed. With a window, it is the amount the sheet shows next to the
-- client -- the ledger's balance would include fiados outside the range.
drop function if exists public.get_worst_unpaid_charge_by_ledger_between(uuid, timestamptz, timestamptz);

create function public.get_worst_unpaid_charge_by_ledger_between(
  p_client_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  currency text,
  charge_at timestamptz,
  plazo_dias int,
  due_at timestamptz,
  overdue_count int,
  pending_total numeric
)
language sql
stable
as $fn$
  with open_charges as (
    select
      oc.currency   as ledger,
      oc.charge_at  as taken_at,
      oc.plazo_dias as term_days,
      oc.amount     as total,
      oc.pending    as left_to_pay,
      greatest(coalesce(oc.cuotas, 1), 1) as parts
    from public.get_open_charges_for_client(p_client_id) oc
    where (p_from is null or oc.charge_at >= p_from)
      and (p_to is null or oc.charge_at <= p_to)
  ),
  with_due as (
    -- WHOLE CUOTAS ONLY, as in `146`, `134` and `126`: half a cuota does not
    -- move the deadline.
    select
      o.*,
      case
        when o.term_days is null then null
        else o.taken_at + (interval '1 day' * (o.term_days::numeric
             * (least(
                  o.parts - 1,
                  case when o.total > 0
                       then floor((o.total - o.left_to_pay) / (o.total / o.parts))
                       else 0 end
                ) + 1) / o.parts))
      end as due
    from open_charges o
  ),
  ranked as (
    select
      w.*,
      -- A charge with no term counts as overdue from the day it was taken.
      count(*) filter (where coalesce(w.due, w.taken_at) < now())
        over (partition by w.ledger) as overdue,
      sum(w.left_to_pay) over (partition by w.ledger) as owed
    from with_due w
  )
  select distinct on (r.ledger)
    r.ledger,
    r.taken_at,
    r.term_days,
    r.due,
    r.overdue::int,
    r.owed
  from ranked r
  order by
    r.ledger,
    (case when coalesce(r.due, r.taken_at) < now() then 0 else 1 end),
    (case when coalesce(r.due, r.taken_at) < now() and r.term_days is null then 1 else 0 end),
    coalesce(r.due, r.taken_at),
    r.taken_at;
$fn$;

revoke execute on function public.get_worst_unpaid_charge_by_ledger_between(uuid, timestamptz, timestamptz) from public;
grant execute on function public.get_worst_unpaid_charge_by_ledger_between(uuid, timestamptz, timestamptz) to authenticated;

-- ===========================================================================
-- 2. THE OLD ONE DELEGATES, WITH NO WINDOW
--
-- Same name, argument and columns as `146`, so this replaces it in place and
-- `client_summary` keeps calling it. `pending_total` is left out: its caller
-- never had it.
create or replace function public.get_worst_unpaid_charge_by_ledger(p_client_id uuid)
returns table (
  currency text,
  charge_at timestamptz,
  plazo_dias int,
  due_at timestamptz,
  overdue_count int
)
language sql
stable
as $fn$
  select w.currency, w.charge_at, w.plazo_dias, w.due_at, w.overdue_count
  from public.get_worst_unpaid_charge_by_ledger_between(p_client_id, null, null) w;
$fn$;

revoke execute on function public.get_worst_unpaid_charge_by_ledger(uuid) from public;
grant execute on function public.get_worst_unpaid_charge_by_ledger(uuid) to authenticated;

-- ===========================================================================
-- 3. EVERY CLIENT OF ONE BUSINESS AT ONCE, FOR REPORTES
--
-- One call instead of one per client. SECURITY INVOKER (the default): the
-- owner's session only sees its own clients through RLS, so passing another
-- owner's id returns nothing. `p_owner_id` is explicit and not `auth.uid()` so
-- the `qa/` suites, which run with the service key, can call it too. The page
-- passes `user.id` from the session, never a value from the browser.
--
-- Clients in the trash are left out, as `client_summary` leaves them out.
drop function if exists public.get_open_charge_states_between(uuid, timestamptz, timestamptz);

create function public.get_open_charge_states_between(
  p_owner_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  client_id uuid,
  currency text,
  charge_at timestamptz,
  plazo_dias int,
  due_at timestamptz,
  overdue_count int,
  pending_total numeric
)
language sql
stable
as $fn$
  select c.id, w.currency, w.charge_at, w.plazo_dias, w.due_at, w.overdue_count, w.pending_total
  from public.clients c
  cross join lateral public.get_worst_unpaid_charge_by_ledger_between(c.id, p_from, p_to) w
  where c.owner_id = p_owner_id
    and c.trashed_at is null
    and c.deleted_at is null;
$fn$;

revoke execute on function public.get_open_charge_states_between(uuid, timestamptz, timestamptz) from public;
grant execute on function public.get_open_charge_states_between(uuid, timestamptz, timestamptz) to authenticated;

insert into public.schema_migrations (key, description)
values (
  '240_plazos_by_range',
  'v0.16.0: «Plazos de pago» de Reportes sigue el rango de fechas (solo los fiados abiertos hechos en el rango); get_worst_unpaid_charge_by_ledger delega en una versión con ventana opcional, sin cambiar su resultado'
)
on conflict (key) do nothing;

commit;
