-- ===========================================================================
-- 237 · LAYAWAYS, STAGE 2: DELIVER, CANCEL, CHANGE THE DEADLINE, TRASH (CT-186)
--
-- Builds on 236. Plan and every owner decision: ../docs/APARTADO-PLAN.md
-- (private repo); frames 8, 9, 11, 12, 17, 19, 20, 21, 27 and 27b of the
-- Figma section «Apartado / Plan separe · CT-186», approved 2026-12-03.
--
-- Same design as 236: the owner reads his rows and writes only through these
-- functions, each one checking the owner, the paused account and the amounts
-- in a single transaction.
--
-- ---------------------------------------------------------------------------
-- THE ONE SUM EVERYTHING HERE DEPENDS ON, PER CURRENCY
--
--   total      Σ round(quantity × unit_price, 2) of the lines not released
--   charged    the part of delivered lines that went to a fiado (early delivery)
--   paid       Σ layaway_payments
--   remaining  total − charged − paid      what the customer still has to pay
--   held       paid − (delivered − charged) the customer's money the business
--                                          holds for products not yet delivered
--
-- `layaway_book()` computes it once, and the payment ceiling (D9), delivery,
-- cancellation and the deadline change all read it. Before 237 the ceiling
-- ignored `charged`, which only exists from here on.
--
-- Re-runnable: `if not exists`, `drop ... if exists` on every signature this
-- file creates, `create or replace` where the signature is unchanged.
-- Owner's quotes stay in Spanish, verbatim.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. THE COLUMNS THIS STAGE NEEDS

-- The sale a delivery creates points back at its layaway, so the sale's
-- detail can say «del apartado HGKB481» and the layaway can list its
-- deliveries (frames 19 and 20). `set null`: trashing a cancelled layaway
-- never takes a sale with it.
alter table public.sales
  add column if not exists layaway_id uuid references public.layaways (id) on delete set null;
create index if not exists sales_layaway_idx on public.sales (layaway_id) where layaway_id is not null;

-- The rows a cancellation writes in the ledger (credit, or money applied to a
-- fiado) say which layaway they came from. They are `return` rows, so the
-- history shows them as «Devolución»: owner's decision of 2026-12-03.
alter table public.movements
  add column if not exists layaway_id uuid references public.layaways (id) on delete set null;
create index if not exists movements_layaway_idx on public.movements (layaway_id) where layaway_id is not null;

-- EARLY DELIVERY (D8): the part of a line's value that was not covered by
-- what the customer had paid, and became a fiado. Frozen at delivery so the
-- layaway never asks for that money again: from then on it is owed in the
-- ledger, with its own term.
alter table public.layaway_lines
  add column if not exists charged_amount numeric(14, 2)
    check (charged_amount is null or charged_amount >= 0);

-- «Pasar a otro producto» (frame 11) is a cancellation whose money stays as
-- the customer's credit and pays a new sale. The flag only tells the detail
-- and the messages which of the two it was; the money is the same credit.
alter table public.layaways
  add column if not exists moved_to_other_product boolean not null default false;

-- ---------------------------------------------------------------------------
-- 2. WHAT HAPPENED TO THE MONEY WHEN A LAYAWAY WAS CANCELLED, PER CURRENCY
--
-- Frame 21: «Abonado, Devuelto, Retenido», per currency. Stored, not derived,
-- because it is what the shopkeeper and the customer agreed at the counter.
-- `to_fiados` and `to_credit` are also written in `movements` (they move the
-- balance); `refunded` and `retained` never touch the ledger.
create table if not exists public.layaway_cancellations (
  id uuid primary key default gen_random_uuid(),
  layaway_id uuid not null references public.layaways (id) on delete cascade,
  currency text not null check (currency in ('USD', 'EUR', 'COP')),
  held numeric(14, 2) not null check (held >= 0),
  refunded numeric(14, 2) not null default 0 check (refunded >= 0),
  retained numeric(14, 2) not null default 0 check (retained >= 0),
  to_fiados numeric(14, 2) not null default 0 check (to_fiados >= 0),
  to_credit numeric(14, 2) not null default 0 check (to_credit >= 0),
  refund_method text check (
    refund_method is null or refund_method in (
      'mobile_payment', 'cash', 'card', 'biopago', 'bank_transfer', 'binance_usdt',
      'zelle', 'paypal', 'zinli', 'nequi', 'qr', 'other'
    )
  ),
  payment_group_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  constraint layaway_cancellations_adds_up
    check (abs(refunded + retained + to_fiados + to_credit - held) <= 0.01)
);

create unique index if not exists layaway_cancellations_one_per_currency
  on public.layaway_cancellations (layaway_id, currency);

alter table public.layaway_cancellations enable row level security;
drop policy if exists "owners read own layaway cancellations" on public.layaway_cancellations;
create policy "owners read own layaway cancellations" on public.layaway_cancellations
  for select to authenticated
  using (exists (select 1 from public.layaways l where l.id = layaway_id and l.owner_id = auth.uid()));
grant select on public.layaway_cancellations to authenticated;
revoke all on public.layaway_cancellations from anon;

-- ---------------------------------------------------------------------------
-- 3. THE BOOK OF A LAYAWAY, PER CURRENCY
--
-- Internal: only the functions below call it. The screens compute the same
-- figures from the rows they already read, with one function in `lib/`.
drop function if exists public.layaway_book(uuid);
create function public.layaway_book(p_layaway_id uuid)
returns table (
  currency text,
  total numeric,
  delivered numeric,
  charged numeric,
  paid numeric,
  remaining numeric,
  held numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with lines as (
    select l.currency,
           sum(round(l.quantity * l.unit_price, 2)) as total,
           sum(case when l.delivered_at is not null then round(l.quantity * l.unit_price, 2) else 0 end) as delivered,
           sum(coalesce(l.charged_amount, 0)) as charged
    from public.layaway_lines l
    where l.layaway_id = p_layaway_id and l.released_at is null
    group by l.currency
  ),
  pays as (
    select p.currency, sum(p.amount) as paid
    from public.layaway_payments p
    where p.layaway_id = p_layaway_id
    group by p.currency
  )
  select coalesce(l.currency, p.currency),
         coalesce(l.total, 0),
         coalesce(l.delivered, 0),
         coalesce(l.charged, 0),
         coalesce(p.paid, 0),
         coalesce(l.total, 0) - coalesce(l.charged, 0) - coalesce(p.paid, 0),
         coalesce(p.paid, 0) - (coalesce(l.delivered, 0) - coalesce(l.charged, 0))
  from lines l
  full join pays p on p.currency = l.currency;
$$;

revoke all on function public.layaway_book(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. THE PAYMENT CEILING (D9), NOW AWARE OF EARLY DELIVERIES
--
-- 236's trigger compared the payment with total − paid. After an early
-- delivery part of the total is a fiado, owed in the ledger: without
-- subtracting it, the layaway would accept that same money a second time and
-- the customer would pay one product twice. Same signature: `create or replace`.
create or replace function public.layaway_payment_within_remaining()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_total numeric;
  v_remaining numeric;
begin
  select status into v_status from public.layaways where id = new.layaway_id for update;
  if v_status is distinct from 'open' then
    raise exception 'apartado_cerrado' using errcode = 'P0001';
  end if;

  select b.total, b.remaining into v_total, v_remaining
  from public.layaway_book(new.layaway_id) b
  where b.currency = new.currency;

  if coalesce(v_total, 0) = 0 then
    raise exception 'moneda_sin_productos' using errcode = 'P0001';
  end if;

  -- `remaining` already counts the rows inserted before this one, never this
  -- one: the trigger is BEFORE INSERT.
  if new.amount - v_remaining > 0.005 then
    raise exception 'abono_excede_lo_que_falta' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

-- `add_layaway_payment` decides `fully_paid` from the same book. Same
-- signature as 236, so `create or replace`.
create or replace function public.add_layaway_payment(
  p_layaway_id uuid,
  p_currency text,
  p_amount numeric,
  p_entry_currency text,
  p_entry_amount numeric,
  p_rate_used numeric,
  p_payment_method text,
  p_photo_path text,
  p_description text
)
returns table (payment_id uuid, fully_paid boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_owner uuid := auth.uid();
  v_payment_id uuid;
  v_pending int;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  perform 1 from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is null;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;

  insert into public.layaway_payments (
    layaway_id, currency, amount, entry_currency, entry_amount, rate_used,
    payment_method, photo_path, description, created_by
  )
  values (
    p_layaway_id, p_currency, p_amount, p_entry_currency, p_entry_amount, p_rate_used,
    p_payment_method, p_photo_path, nullif(btrim(p_description), ''), v_owner
  )
  returning id into v_payment_id;

  select count(*) into v_pending
  from public.layaway_book(p_layaway_id) b
  where b.remaining > 0.005;

  return query select v_payment_id, v_pending = 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. DELIVERING (frames 8, 9, 19, 20)
--
-- The customer takes some or all of the products still set aside. Each
-- delivery is ONE normal sale (`sales.layaway_id`), so Reportes, returns and
-- the history treat it like any other from that day on (D3).
--
-- WHAT IS COVERED, per currency (D13b, owner's decision of 2026-11-30): a
-- product is covered when what was paid in its currency, minus what earlier
-- deliveries already used, reaches it. What is not covered is an EARLY
-- DELIVERY (D8): the uncovered part becomes a fiado in the ledger, with the
-- term and the sealed rate the server action sends in `p_charges`. A
-- delivery that leaves something uncovered and brings no charge for that
-- currency is refused: the screen must say it (frame 9), never the database
-- silently.
--
-- THE STOCK IS NOT TAKEN TWICE. Every `sale_lines` insert fires 163's
-- trigger, which takes stock. The layaway already took it when it was
-- created. So each delivered line first PUTS BACK what it reserved
-- (`stock_taken`) and then the sale line takes it again, in this same
-- transaction. The sale line ends up with its own `stock_taken`, which is
-- what 163's trash trigger gives back if the sale is ever deleted. Marking
-- the sale line «already taken» instead would leave that trigger with
-- nothing to return.
--
-- THE SALE'S PAYMENT is one row per currency for the covered amount, typed
-- in that same currency. It is an allocation of money already received, not
-- something anyone typed at the counter, so no bolívar figure is invented for
-- it: the typed bolívares stay on the layaway's own payments, where the
-- customer paid them («SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»).
--
-- `p_charges`: [{currency, plazo_dias, cuotas, description, photo_path,
--   rate_mode_used, exchange_rate_used, official_bcv_rate_at_time,
--   entry_currency, rate_usd_at_time, rate_eur_at_time}] -- one per currency
--   left uncovered, as `registrarVenta` builds them for a fiado.
drop function if exists public.deliver_layaway(uuid, uuid[], jsonb);
create function public.deliver_layaway(
  p_layaway_id uuid,
  p_line_ids uuid[],
  p_charges jsonb default '[]'::jsonb
)
returns table (sale_id uuid, fully_delivered boolean, charge_ids uuid[])
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_owner uuid := auth.uid();
  v_layaway public.layaways%rowtype;
  v_sale_id uuid;
  v_currency text;
  v_book text;
  v_value numeric;
  v_available numeric;
  v_covered numeric;
  v_owed numeric;
  v_left numeric;
  v_line record;
  v_line_value numeric;
  v_line_covered numeric;
  v_charge jsonb;
  v_charge_id uuid;
  v_charge_ids uuid[] := '{}';
  v_stock numeric;
  v_open int;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  -- Owner's decision of 2026-11-30: «No se permite entregar con cuenta pausada».
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  select * into v_layaway from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is null
   for update;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;
  if v_layaway.status <> 'open' then
    raise exception 'apartado_cerrado' using errcode = 'P0001';
  end if;

  if p_line_ids is null or cardinality(p_line_ids) = 0 then
    raise exception 'sin_productos' using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_charges, '[]'::jsonb)) <> 'array' then
    raise exception 'formato' using errcode = 'P0001';
  end if;

  -- Every id is a line of THIS layaway, still set aside. Ids come from the
  -- browser: this is the lock, not the backstop.
  if (select count(*) from public.layaway_lines l
       where l.id = any(p_line_ids) and l.layaway_id = p_layaway_id
         and l.delivered_at is null and l.released_at is null)
     <> cardinality(array(select distinct unnest(p_line_ids))) then
    raise exception 'linea_no_valida' using errcode = 'P0001';
  end if;

  -- Every charge names a currency being delivered, once. Without this a
  -- charge for a currency not in the delivery would simply be skipped, and
  -- the screen would believe a fiado was written that never was.
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) c
    where not exists (
      select 1 from public.layaway_lines l
      where l.id = any(p_line_ids) and l.currency = c->>'currency'
    )
  ) or (
    select count(*) <> count(distinct c->>'currency')
    from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) c
  ) then
    raise exception 'fiado_sobra' using errcode = 'P0001';
  end if;

  -- The ledger may be written (early delivery): one writer per customer.
  perform pg_advisory_xact_lock(hashtext('movements:' || v_layaway.client_id::text));

  insert into public.sales (owner_id, client_id, created_by, layaway_id)
  values (v_owner, v_layaway.client_id, v_owner, p_layaway_id)
  returning id into v_sale_id;

  for v_currency in
    select distinct l.currency from public.layaway_lines l where l.id = any(p_line_ids)
  loop
    v_book := case when v_currency in ('USD', 'EUR') then v_currency end;

    select sum(round(l.quantity * l.unit_price, 2)) into v_value
    from public.layaway_lines l
    where l.id = any(p_line_ids) and l.currency = v_currency;

    -- `held` read BEFORE this delivery marks anything: what the customer's
    -- payments still cover in this currency.
    select greatest(coalesce(b.held, 0), 0) into v_available
    from public.layaway_book(p_layaway_id) b where b.currency = v_currency;
    v_available := coalesce(v_available, 0);

    v_covered := least(v_value, v_available);
    v_owed := v_value - v_covered;

    v_charge := null;
    select c into v_charge
    from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) c
    where c->>'currency' = v_currency
    limit 1;

    if v_owed > 0.005 and v_charge is null then
      raise exception 'falta_fiado' using errcode = 'P0001';
    end if;
    if v_owed <= 0.005 and v_charge is not null then
      -- A charge for a currency that is fully covered would create a debt
      -- nobody owes. Refused rather than ignored, so the screen and the
      -- database cannot disagree about what was delivered.
      raise exception 'fiado_sobra' using errcode = 'P0001';
    end if;

    -- Each line: give back what it reserved, then let the sale line take it
    -- (163's trigger), and split the covered money across the lines in order.
    v_left := v_covered;
    for v_line in
      select l.* from public.layaway_lines l
      where l.id = any(p_line_ids) and l.currency = v_currency
      order by l.created_at, l.id
    loop
      if v_line.product_id is not null and v_line.stock_taken is not null then
        select stock_opening into v_stock from public.products
         where id = v_line.product_id for update;
        if v_stock is not null then
          update public.products
             set stock_opening = v_stock + v_line.stock_taken, updated_at = now()
           where id = v_line.product_id;
        end if;
      end if;

      insert into public.sale_lines (
        sale_id, product_id, name, quantity, unit_price, currency, tier,
        list_price, promo_percent, unit_cost, supplier
      )
      values (
        v_sale_id, v_line.product_id, v_line.name, v_line.quantity, v_line.unit_price,
        v_line.currency, v_line.tier, v_line.list_price, v_line.promo_percent,
        v_line.unit_cost, v_line.supplier
      );

      v_line_value := round(v_line.quantity * v_line.unit_price, 2);
      v_line_covered := least(v_line_value, v_left);
      v_left := v_left - v_line_covered;

      update public.layaway_lines
         set delivered_at = now(),
             sale_id = v_sale_id,
             charged_amount = case when v_line_value - v_line_covered > 0 then v_line_value - v_line_covered end
       where id = v_line.id;
    end loop;

    if v_covered > 0 then
      insert into public.sale_payments (sale_id, currency, amount, entry_currency, entry_amount)
      values (v_sale_id, v_currency, v_covered, v_currency, v_covered);
    end if;

    if v_owed > 0.005 then
      insert into public.movements (
        client_id, created_by, type, amount, currency, description, photo_path,
        source, plazo_dias, cuotas, sale_id, rate_mode_used, exchange_rate_used,
        official_bcv_rate_at_time, entry_currency, entry_amount,
        rate_usd_at_time, rate_eur_at_time
      )
      values (
        v_layaway.client_id, v_owner, 'charge', v_owed, v_book,
        nullif(btrim(v_charge->>'description'), ''),
        nullif(v_charge->>'photo_path', ''),
        'manual',
        (v_charge->>'plazo_dias')::int,
        (v_charge->>'cuotas')::int,
        v_sale_id,
        v_charge->>'rate_mode_used',
        (v_charge->>'exchange_rate_used')::numeric,
        (v_charge->>'official_bcv_rate_at_time')::numeric,
        v_charge->>'entry_currency',
        case when v_charge->>'entry_currency' is not null then v_owed end,
        (v_charge->>'rate_usd_at_time')::numeric,
        (v_charge->>'rate_eur_at_time')::numeric
      )
      returning id into v_charge_id;
      v_charge_ids := v_charge_ids || v_charge_id;
    end if;
  end loop;

  -- CLAUDE.md: a function that writes movements recalculates the balance.
  if cardinality(v_charge_ids) > 0 then
    perform public.recalc_client_running_balance(v_layaway.client_id);
  end if;

  select count(*) into v_open from public.layaway_lines l
   where l.layaway_id = p_layaway_id and l.delivered_at is null and l.released_at is null;
  if v_open = 0 then
    update public.layaways set status = 'delivered' where id = p_layaway_id;
  end if;

  return query select v_sale_id, v_open = 0, v_charge_ids;
end;
$$;

revoke execute on function public.deliver_layaway(uuid, uuid[], jsonb) from public, anon;
grant execute on function public.deliver_layaway(uuid, uuid[], jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. CANCELLING (frames 11, 12, 21)
--
-- What happens to the money is decided per currency by the shopkeeper, and
-- this function only checks that ALL of it is spoken for:
--
--   refunded   handed back at the counter, with its method. Never in the ledger
--   retained   kept by the business: only when the CUSTOMER cancels, and never
--              more than the percentage agreed when the layaway was created
--              (D7). When the business cannot deliver there is no retention
--              (frame 12)
--   fiados     applied to fiados of the same customer in the same currency,
--              chosen one by one. Owner's decision of 2026-12-03: «Igual a
--              devoluciones, el tendero elige abonar a su fiado o devolver
--              todo el dinero del apartado». Never applied on its own: the
--              money of a layaway and of a fiado do not cross by themselves
--              (edge 11 of the plan, lesson of CT-138)
--   to_credit  left as the customer's credit (saldo a favor), only with no
--              debt left in that currency after the fiados -- the same rule
--              as returns (185). «Pasar a otro producto» is this, with the
--              flag set: the new sale then uses the credit
--
-- In the ledger a credit or a fiado payment is a `return` row, so the
-- history shows «Devolución» (owner's decision of 2026-12-03), grouped by
-- `payment_group_id` like a return, and carrying `layaway_id`.
--
-- Only what the business still HOLDS is settled: after a partial delivery,
-- what the delivered products used is already a sale (edge 20 of the plan).
-- The products still set aside go back on the shelf, exactly what each line
-- reserved (`stock_taken`).
--
-- `p_settlement`: [{currency, refunded, retained, to_credit, refund_method,
--   fiados: [{fiado_id, amount}]}]
drop function if exists public.cancel_layaway(uuid, text, boolean, jsonb);
create function public.cancel_layaway(
  p_layaway_id uuid,
  p_cancelled_by text,
  p_moved_to_other_product boolean,
  p_settlement jsonb
)
returns table (layaway_id uuid, movement_ids uuid[])
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_owner uuid := auth.uid();
  v_layaway public.layaways%rowtype;
  v_book_row record;
  v_item jsonb;
  v_fiado jsonb;
  v_book text;
  v_held numeric;
  v_refunded numeric;
  v_retained numeric;
  v_credit numeric;
  v_to_fiados numeric;
  v_target uuid;
  v_target_amount numeric;
  v_target_pending numeric;
  v_other_debt numeric;
  v_method text;
  v_group uuid;
  v_movement_id uuid;
  v_movement_ids uuid[] := '{}';
  v_holgura constant numeric := 0.005;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;
  if p_cancelled_by is null or p_cancelled_by not in ('client', 'business') then
    raise exception 'quien_cancela' using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_settlement, '[]'::jsonb)) <> 'array' then
    raise exception 'formato' using errcode = 'P0001';
  end if;

  select * into v_layaway from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is null
   for update;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;
  if v_layaway.status <> 'open' then
    raise exception 'apartado_cerrado' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtext('movements:' || v_layaway.client_id::text));

  -- A currency in the settlement that the layaway does not hold money in is
  -- a mistake of the screen, not something to ignore.
  for v_item in select * from jsonb_array_elements(coalesce(p_settlement, '[]'::jsonb)) loop
    if not exists (
      select 1 from public.layaway_book(p_layaway_id) b
      where b.currency = v_item->>'currency' and b.held > v_holgura
    ) then
      raise exception 'moneda_sin_dinero' using errcode = 'P0001';
    end if;
    if (select count(*) from jsonb_array_elements(p_settlement) x
         where x->>'currency' = v_item->>'currency') > 1 then
      raise exception 'moneda_repetida' using errcode = 'P0001';
    end if;
  end loop;

  -- ── EVERY CURRENCY WITH MONEY HELD, VALIDATED AND WRITTEN ───────────────
  for v_book_row in
    select b.currency, round(b.held, 2) as held
    from public.layaway_book(p_layaway_id) b
    where b.held > v_holgura
  loop
    select x into v_item from jsonb_array_elements(coalesce(p_settlement, '[]'::jsonb)) x
     where x->>'currency' = v_book_row.currency;
    if v_item is null then
      -- ALL OF IT HAS TO BE SPOKEN FOR, as in returns: a request that says
      -- nothing about a currency's money gets a refusal, never a default.
      raise exception 'falta_decidir_el_dinero' using errcode = 'P0001';
    end if;

    v_book := case when v_book_row.currency in ('USD', 'EUR') then v_book_row.currency end;
    v_held := v_book_row.held;
    v_refunded := coalesce((v_item->>'refunded')::numeric, 0);
    v_retained := coalesce((v_item->>'retained')::numeric, 0);
    v_credit := coalesce((v_item->>'to_credit')::numeric, 0);
    v_method := nullif(btrim(coalesce(v_item->>'refund_method', '')), '');
    v_to_fiados := 0;

    if v_refunded < 0 or v_retained < 0 or v_credit < 0 then
      raise exception 'monto_invalido' using errcode = 'P0001';
    end if;

    if v_retained > 0 then
      if p_cancelled_by <> 'client' then
        raise exception 'sin_retencion_si_cancela_el_negocio' using errcode = 'P0001';
      end if;
      -- Half a cent, like every other ceiling here: a whole cent of tolerance
      -- would let $1.01 through on an agreed $1.00.
      if v_retained - round(v_held * coalesce(v_layaway.retention_percent, 0) / 100, 2) > 0.005 then
        raise exception 'retencion_mayor_a_la_acordada' using errcode = 'P0001';
      end if;
    end if;

    if v_refunded > 0 and v_method is null then
      raise exception 'falta_metodo' using errcode = 'P0001';
    end if;

    if jsonb_typeof(coalesce(v_item->'fiados', '[]'::jsonb)) <> 'array' then
      raise exception 'formato' using errcode = 'P0001';
    end if;

    for v_fiado in select * from jsonb_array_elements(coalesce(v_item->'fiados', '[]'::jsonb)) loop
      v_target := (v_fiado->>'fiado_id')::uuid;
      v_target_amount := (v_fiado->>'amount')::numeric;
      if v_target_amount is null or v_target_amount <= 0 then
        raise exception 'monto_invalido' using errcode = 'P0001';
      end if;
      if (select count(*) from jsonb_array_elements(v_item->'fiados') x
           where (x->>'fiado_id')::uuid = v_target) > 1 then
        raise exception 'fiado_repetido' using errcode = 'P0001';
      end if;
      -- Same customer, live charge, same book.
      perform 1 from public.movements t
       where t.id = v_target and t.client_id = v_layaway.client_id and t.type = 'charge'
         and t.deleted_at is null and t.currency is not distinct from v_book;
      if not found then
        raise exception 'fiado_ajeno' using errcode = 'P0001';
      end if;
      select o.pending into v_target_pending
      from public.get_open_charges_for_client(v_layaway.client_id) o
      where o.movement_id = v_target;
      if v_target_pending is null then
        raise exception 'fiado_saldado' using errcode = 'P0001';
      end if;
      if v_target_amount - v_target_pending > v_holgura then
        raise exception 'excede_el_fiado' using errcode = 'P0001';
      end if;
      v_to_fiados := v_to_fiados + v_target_amount;
    end loop;

    if abs(v_refunded + v_retained + v_to_fiados + v_credit - v_held) > 0.01 then
      raise exception 'reparto_no_cuadra' using errcode = 'P0001';
    end if;

    if v_credit > 0 then
      -- SALDO A FAVOR ONLY WITH NO DEBT LEFT IN THIS BOOK, as in returns (185):
      -- a credit next to an open fiado in the same currency is two figures
      -- that should have cancelled each other, and the screen would show both.
      select coalesce(sum(o.pending), 0) into v_other_debt
      from public.get_open_charges_for_client(v_layaway.client_id) o
      where o.currency is not distinct from v_book;
      if v_other_debt - v_to_fiados > v_holgura then
        raise exception 'hay_deuda_en_esa_moneda' using errcode = 'P0001';
      end if;
    end if;

    v_group := null;
    if v_credit > 0 or v_to_fiados > 0 then
      v_group := gen_random_uuid();
      -- ITS OWN ROW, as a return: the credit, or zero when everything went to
      -- fiados. It is the row the history shows.
      insert into public.movements (
        client_id, created_by, type, amount, currency, source, payment_group_id, layaway_id
      )
      values (
        v_layaway.client_id, v_owner, 'return', v_credit, v_book, 'manual', v_group, p_layaway_id
      )
      returning id into v_movement_id;
      v_movement_ids := v_movement_ids || v_movement_id;

      for v_fiado in select * from jsonb_array_elements(coalesce(v_item->'fiados', '[]'::jsonb)) loop
        insert into public.movements (
          client_id, created_by, type, amount, currency, source,
          applies_to_movement_id, payment_group_id, layaway_id
        )
        values (
          v_layaway.client_id, v_owner, 'return', (v_fiado->>'amount')::numeric, v_book, 'manual',
          (v_fiado->>'fiado_id')::uuid, v_group, p_layaway_id
        )
        returning id into v_movement_id;
        v_movement_ids := v_movement_ids || v_movement_id;
      end loop;
    end if;

    insert into public.layaway_cancellations (
      layaway_id, currency, held, refunded, retained, to_fiados, to_credit,
      refund_method, payment_group_id, created_by
    )
    values (
      p_layaway_id, v_book_row.currency, v_held, v_refunded, v_retained, v_to_fiados, v_credit,
      case when v_refunded > 0 then v_method end, v_group, v_owner
    );
  end loop;

  -- BACK ON THE SHELF: exactly what each line still set aside reserved.
  update public.products p
     set stock_opening = p.stock_opening + l.stock_taken,
         updated_at = now()
    from public.layaway_lines l
   where l.layaway_id = p_layaway_id
     and l.delivered_at is null and l.released_at is null
     and l.product_id = p.id
     and l.stock_taken is not null
     and p.stock_opening is not null;

  update public.layaway_lines
     set released_at = now()
   where layaway_id = p_layaway_id and delivered_at is null and released_at is null;

  update public.layaways
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = p_cancelled_by,
         moved_to_other_product = coalesce(p_moved_to_other_product, false)
   where id = p_layaway_id;

  if cardinality(v_movement_ids) > 0 then
    perform public.recalc_client_running_balance(v_layaway.client_id);
  end if;

  return query select p_layaway_id, v_movement_ids;
end;
$$;

revoke execute on function public.cancel_layaway(uuid, text, boolean, jsonb) from public, anon;
grant execute on function public.cancel_layaway(uuid, text, boolean, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. CHANGING THE DEADLINE (frames 27 and 27b)
--
-- «Las cuotas pagadas no cambian. Lo que falta se reparte entre hoy y la nueva
-- fecha.» So the installments already PAID IN FULL stay as they are, and
-- every other live one is superseded (`superseded_at`, never deleted, so the
-- old calendar can still be read). A partly paid installment is replaced:
-- its money is not lost, it counts towards the new ones.
--
-- Which installments are paid is decided here, in order (by number), with
-- the payments after the initial one -- the initial payment is not an
-- installment (236). The new rows arrive from the server action, and must
-- make the calendar add up again: kept + new = what the customer pays after
-- the initial payment, minus what early deliveries moved to a fiado.
--
-- The previous date and the reason stay in `layaway_deadline_changes` (27b:
-- «si la fecha se cambia más de una vez, se listan todos los cambios»). The
-- agreed retention does not change. The state goes back to «En curso» by
-- itself, because «Vencido» is derived from the date.
--
-- `p_installment_rows`: [{number, due_date, currency, amount}] -- the new
-- ones only, numbered after the kept ones of their currency.
drop function if exists public.change_layaway_deadline(uuid, date, int, jsonb, text);
create function public.change_layaway_deadline(
  p_layaway_id uuid,
  p_deadline date,
  p_installments int,
  p_installment_rows jsonb,
  p_reason text
)
returns table (layaway_id uuid, kept int, superseded int)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_owner uuid := auth.uid();
  v_layaway public.layaways%rowtype;
  v_currency text;
  v_paid_after_initial numeric;
  v_running numeric;
  v_inst record;
  v_kept int := 0;
  v_superseded int := 0;
  v_row jsonb;
  v_owed numeric;
  v_planned numeric;
  v_now timestamptz := now();
  v_count int;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  select * into v_layaway from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is null
   for update;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;
  if v_layaway.status <> 'open' then
    raise exception 'apartado_cerrado' using errcode = 'P0001';
  end if;

  -- Same loose floor as 236: «after today» in the business's own zone is
  -- the server action's check; the database only refuses the past.
  if p_deadline is null or p_deadline < current_date then
    raise exception 'fecha_limite_no_valida' using errcode = 'P0001';
  end if;
  if p_installments is null or p_installments < 1 or p_installments > 52 then
    raise exception 'cuotas_no_validas' using errcode = 'P0001';
  end if;
  if p_reason is not null and length(p_reason) > 300 then
    raise exception 'motivo_largo' using errcode = 'P0001';
  end if;

  -- Which live installments are paid in full, per currency, in order.
  for v_currency in
    select distinct i.currency from public.layaway_installments i
    where i.layaway_id = p_layaway_id and i.superseded_at is null
  loop
    select coalesce(sum(p.amount), 0) into v_paid_after_initial
    from public.layaway_payments p
    where p.layaway_id = p_layaway_id and p.currency = v_currency and not p.is_initial;

    v_running := 0;
    for v_inst in
      select i.* from public.layaway_installments i
      where i.layaway_id = p_layaway_id and i.currency = v_currency and i.superseded_at is null
      order by i.number
    loop
      v_running := v_running + v_inst.amount;
      if v_running - v_paid_after_initial <= 0.005 then
        v_kept := v_kept + 1;
      else
        update public.layaway_installments set superseded_at = v_now where id = v_inst.id;
        v_superseded := v_superseded + 1;
      end if;
    end loop;
  end loop;

  if p_installment_rows is not null and jsonb_typeof(p_installment_rows) = 'array' then
    for v_row in select * from jsonb_array_elements(p_installment_rows) loop
      if (v_row->>'due_date')::date > p_deadline then
        raise exception 'cuota_despues_de_la_fecha' using errcode = 'P0001';
      end if;
      insert into public.layaway_installments (layaway_id, number, due_date, currency, amount)
      values (
        p_layaway_id,
        (v_row->>'number')::smallint,
        (v_row->>'due_date')::date,
        v_row->>'currency',
        (v_row->>'amount')::numeric
      );
    end loop;
  end if;

  -- THE CALENDAR STILL ADDS UP, per currency: everything after the initial
  -- payment, less what early deliveries moved to a fiado.
  for v_currency in
    select b.currency from public.layaway_book(p_layaway_id) b
  loop
    select b.total - b.charged
           - coalesce((select sum(p.amount) from public.layaway_payments p
                       where p.layaway_id = p_layaway_id and p.currency = v_currency and p.is_initial), 0)
      into v_owed
    from public.layaway_book(p_layaway_id) b where b.currency = v_currency;

    select coalesce(sum(i.amount), 0) into v_planned
    from public.layaway_installments i
    where i.layaway_id = p_layaway_id and i.currency = v_currency and i.superseded_at is null;

    if abs(v_owed - v_planned) > 0.01 then
      raise exception 'cuotas_no_cuadran' using errcode = 'P0001';
    end if;
  end loop;

  select coalesce(max(c), 0) into v_count
  from (
    select count(*) as c from public.layaway_installments i
    where i.layaway_id = p_layaway_id and i.superseded_at is null
    group by i.currency
  ) t;

  insert into public.layaway_deadline_changes (
    layaway_id, previous_deadline, new_deadline, installments, reason, created_by
  )
  values (
    p_layaway_id, v_layaway.deadline, p_deadline, p_installments,
    nullif(btrim(p_reason), ''), v_owner
  );

  update public.layaways
     set deadline = p_deadline,
         installments = greatest(1, least(52, v_count))
   where id = p_layaway_id;

  return query select p_layaway_id, v_kept, v_superseded;
end;
$$;

revoke execute on function public.change_layaway_deadline(uuid, date, int, jsonb, text) from public, anon;
grant execute on function public.change_layaway_deadline(uuid, date, int, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. THE TRASH (frames 17, 17b, 17c)
--
-- Owner's decision of 2026-12-02: «No debería poder mandarse a la papelera
-- con abonos, a menos que esté cancelado». So:
--
--   no payments and nothing delivered, any live state  -> trash, stock back
--   cancelled                                          -> trash; the money
--       stays as it was settled (refunded, retained, credit) and the sales of
--       what was delivered stay too: that money already left the till
--   with payments and not cancelled                    -> refused, and the
--       screen sends the shopkeeper to «Cancelar apartado» (17b)
--   delivered lines and not cancelled                  -> refused: each
--       delivery is a sale, with its own way to the trash
--
-- RESTORING is undecided on purpose (owner, 2026-12-02: «De acuerdo queda tal
-- cuál»): a restored layaway would have to reserve its products again, and
-- they may be gone. There is no restore function until that is decided.
--
-- A layaway born from a catalogue order un-seals the order when trashed (D14,
-- edge 22). How a layaway seals an order is built in stage 3, so that half
-- lands there, in this same function, when the seal exists.
drop function if exists public.trash_layaway(uuid);
create function public.trash_layaway(p_layaway_id uuid)
returns table (layaway_id uuid, stock_returned boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_owner uuid := auth.uid();
  v_layaway public.layaways%rowtype;
  v_returned int := 0;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  select * into v_layaway from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is null
   for update;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;

  if v_layaway.status <> 'cancelled' then
    if exists (select 1 from public.layaway_payments p where p.layaway_id = p_layaway_id) then
      raise exception 'tiene_abonos' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.layaway_lines l
               where l.layaway_id = p_layaway_id and l.delivered_at is not null) then
      raise exception 'tiene_entregas' using errcode = 'P0001';
    end if;

    -- Owner, 2026-12-02: its products add back to the stock.
    update public.products p
       set stock_opening = p.stock_opening + l.stock_taken,
           updated_at = now()
      from public.layaway_lines l
     where l.layaway_id = p_layaway_id
       and l.delivered_at is null and l.released_at is null
       and l.product_id = p.id
       and l.stock_taken is not null
       and p.stock_opening is not null;
    get diagnostics v_returned = row_count;

    update public.layaway_lines
       set released_at = now()
     where layaway_id = p_layaway_id and delivered_at is null and released_at is null;
  end if;

  update public.layaways set deleted_at = now() where id = p_layaway_id;

  return query select p_layaway_id, v_returned > 0;
end;
$$;

revoke execute on function public.trash_layaway(uuid) from public, anon;
grant execute on function public.trash_layaway(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The ledger. The description is read by the owner during the parity check,
-- so it stays in Spanish (CLAUDE.md).
insert into public.schema_migrations (key, description)
values (
  '237_layaway_lifecycle',
  'CT-186, apartado / plan separe, etapa 2: entregar (todo, en parte, y sin completar el pago como fiado), cancelar con lo que pasa con el dinero por moneda (devolver, retener, abonar a fiados elegidos o dejar a favor, como «Devolución» en el historial), cambiar la fecha límite (las cuotas pagadas se quedan) y la papelera (solo sin abonos, o cancelado). Columnas nuevas: sales.layaway_id, movements.layaway_id, layaway_lines.charged_amount, layaways.moved_to_other_product; tabla layaway_cancellations. El tope del abono ahora descuenta lo que pasó a fiado. Nada lo lee todavía.'
)
on conflict (key) do nothing;
