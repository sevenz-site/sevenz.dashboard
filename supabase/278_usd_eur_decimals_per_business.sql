-- 278 · Each business chooses two or three decimals for dollars and euros
--
-- THE REQUEST. Owner's, 2026-12-18: «usuarios mencionan que trabajar con 3 decimales en dólares y
-- euros es confuso, hagamos esa opción customizable desde "Mi negocio", cada negocio puede
-- seleccionar si trabajar con 2 ó 3 decimales para dólares y euros». And, asked as choices that
-- day: «2 para todos» (every business starts at two), and a price already typed with three
-- «Se queda en $0,125». It displaces his «Todo, siempre 3» of 2026-12-17 (migration 273).
--
-- WHAT IT CHANGES.
--   1. `owners.usd_eur_decimals`, 2 or 3, two by default.
--   2. The same column on `sales`, `layaways` and `catalog_orders`: THE DECIMALS THE RECORD WAS
--      MADE WITH, filled by a trigger. Totals are worked out again from the lines every time a
--      record is opened (3 sweets at $0,125 are $0,38 at two and $0,375 at three), so without
--      it a business changing the option would change what its customers were already charged.
--      CLAUDE.md, «UNA CIFRA DEL PASADO NO SE CALCULA CON DATOS DE HOY».
--   3. `money_decimals(currency, usd_eur)`. The one-argument version stays: it answers what the
--      columns HOLD (three), and is what stored amounts are compared with. `money_tolerance` is
--      untouched for the same reason: a debt of $0,004 left from last week is still a debt.
--   4. Twelve functions work their products out with the right number. Each body is the latest
--      one, line for line; what changed is marked «NEW IN 278» or is a money_decimals call.
--   5. `link_usd_eur_decimals(token)` for the customer's pages, and `usd_eur_decimals_by_owner()`
--      for the daily batches (service role only: it has no SELECT on `owners` in production).
--
-- THE PAST. Records made between 273 and this file were worked out with three decimals and are
-- marked so; everything older, with two. Only the first run does it. No amount is rewritten.
--
-- WHAT IT LEAVES ALONE: every stored amount, and the numeric(16,4) columns of 273.
--
-- ORDER: THIS FIRST, THE CODE AFTER. The code already live keeps working: it ignores the new
-- columns and keys, and its three-decimal figures are within the cent these functions allow.
--
-- ENVIRONMENT: DEV first (vzqppwrwnmlbrxizskdh). Production at the launch, after 273 and 274.
-- Re-runnable: `if not exists`, `create or replace`, and the marking of the past runs once.

begin;

alter table public.owners
  add column if not exists usd_eur_decimals smallint not null default 2;
alter table public.owners drop constraint if exists owners_usd_eur_decimals_check;
alter table public.owners
  add constraint owners_usd_eur_decimals_check check (usd_eur_decimals in (2, 3));

comment on column public.owners.usd_eur_decimals is
  'Decimales con que el negocio trabaja dólares y euros: 2 o 3. Se elige en «Mi negocio». Decisión del dueño del 2026-12-18.';

-- With a default only while it is added, so the existing rows take 2 without being rewritten.
alter table public.sales add column if not exists usd_eur_decimals smallint not null default 2;
alter table public.layaways add column if not exists usd_eur_decimals smallint not null default 2;
alter table public.catalog_orders add column if not exists usd_eur_decimals smallint not null default 2;

alter table public.sales drop constraint if exists sales_usd_eur_decimals_check;
alter table public.sales add constraint sales_usd_eur_decimals_check check (usd_eur_decimals in (2, 3));
alter table public.layaways drop constraint if exists layaways_usd_eur_decimals_check;
alter table public.layaways add constraint layaways_usd_eur_decimals_check check (usd_eur_decimals in (2, 3));
alter table public.catalog_orders drop constraint if exists catalog_orders_usd_eur_decimals_check;
alter table public.catalog_orders add constraint catalog_orders_usd_eur_decimals_check check (usd_eur_decimals in (2, 3));

-- THE DAYS AT THREE DECIMALS, once. The triggers are off only for this update: `sales` has guards
-- that refuse or re-check changes to old rows, and this one touches no amount.
do $do$
declare
  v_since timestamptz;
begin
  if exists (select 1 from public.schema_migrations where key = '278_usd_eur_decimals_per_business') then
    return;
  end if;
  select applied_at into v_since from public.schema_migrations where key = '273_usd_eur_three_decimals';
  if v_since is null then
    raise exception 'Falta la migración 273_usd_eur_three_decimals: córrela antes que esta.';
  end if;
  alter table public.sales disable trigger user;
  update public.sales set usd_eur_decimals = 3 where created_at >= v_since;
  alter table public.sales enable trigger user;
  alter table public.layaways disable trigger user;
  update public.layaways set usd_eur_decimals = 3 where created_at >= v_since;
  alter table public.layaways enable trigger user;
  alter table public.catalog_orders disable trigger user;
  update public.catalog_orders set usd_eur_decimals = 3 where created_at >= v_since;
  alter table public.catalog_orders enable trigger user;
end;
$do$;

alter table public.sales alter column usd_eur_decimals drop default;
alter table public.layaways alter column usd_eur_decimals drop default;
alter table public.catalog_orders alter column usd_eur_decimals drop default;

-- One trigger function for the three: all of them carry `owner_id`. It fills, never overrides:
-- `deliver_layaway` sends the layaway's own number.
create or replace function public.seal_usd_eur_decimals()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.usd_eur_decimals is null then
    select o.usd_eur_decimals into new.usd_eur_decimals from public.owners o where o.id = new.owner_id;
    new.usd_eur_decimals := coalesce(new.usd_eur_decimals, 2);
  end if;
  return new;
end;
$$;
revoke execute on function public.seal_usd_eur_decimals() from public, anon, authenticated;

drop trigger if exists sales_seal_usd_eur_decimals on public.sales;
create trigger sales_seal_usd_eur_decimals
  before insert on public.sales
  for each row execute function public.seal_usd_eur_decimals();
drop trigger if exists layaways_seal_usd_eur_decimals on public.layaways;
create trigger layaways_seal_usd_eur_decimals
  before insert on public.layaways
  for each row execute function public.seal_usd_eur_decimals();
drop trigger if exists catalog_orders_seal_usd_eur_decimals on public.catalog_orders;
create trigger catalog_orders_seal_usd_eur_decimals
  before insert on public.catalog_orders
  for each row execute function public.seal_usd_eur_decimals();

create or replace function public.money_decimals(p_currency text, p_usd_eur int)
returns int
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_currency in ('USD', 'EUR') then case when p_usd_eur = 3 then 3 else 2 end
    else public.money_decimals(p_currency)
  end;
$$;

comment on function public.money_decimals(text, int) is
  'Decimales con que se CALCULA un monto: en dólares y euros, los que usa el negocio (2 o 3). Espejo de moneyDecimals en lib/money/decimals.ts.';

grant execute on function public.money_decimals(text, int) to authenticated, service_role;

-- The number for a page a customer opens, balance or catalogue. Nothing else about the business.
create or replace function public.link_usd_eur_decimals(p_token text)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select o.usd_eur_decimals::int
  from public.owners o
  where o.id = coalesce(
    (select c.owner_id from public.share_links sl join public.clients c on c.id = sl.client_id where sl.token = p_token),
    (select k.owner_id from public.catalog_share_links k where k.token = p_token)
  );
$$;
revoke execute on function public.link_usd_eur_decimals(text) from public;
grant execute on function public.link_usd_eur_decimals(text) to anon, authenticated, service_role;

-- The businesses at three: two is the default, so being absent is an answer.
create or replace function public.usd_eur_decimals_by_owner()
returns table (owner_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select o.id from public.owners o where o.usd_eur_decimals = 3;
$$;
revoke execute on function public.usd_eur_decimals_by_owner() from public, anon, authenticated;
grant execute on function public.usd_eur_decimals_by_owner() to service_role;

-- layaway_book: body of 273, at the layaway's own decimals.
create or replace function public.layaway_book(p_layaway_id uuid)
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
           sum(round(l.quantity * l.unit_price, public.money_decimals(l.currency, a.usd_eur_decimals))) as total,
           sum(case when l.delivered_at is not null then round(l.quantity * l.unit_price, public.money_decimals(l.currency, a.usd_eur_decimals)) else 0 end) as delivered,
           sum(coalesce(l.charged_amount, 0)) as charged
    from public.layaway_lines l
    join public.layaways a on a.id = l.layaway_id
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

-- create_layaway: body of 273, at the layaway's own decimals.
create or replace function public.create_layaway(
  p_client_id uuid,
  p_deadline date,
  p_installments int,
  p_retentions jsonb,
  p_description text,
  p_photo_path text,
  p_catalog_order_id uuid,
  p_lines jsonb,
  p_installment_rows jsonb,
  p_initial_payment jsonb
)
returns table (layaway_id uuid, transaction_code text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  -- The OUT names above are also column names (`layaway_lines.layaway_id`,
  -- `layaways.transaction_code`). Without the line above every query below
  -- that names them fails with «column reference is ambiguous».
  v_owner uuid := auth.uid();
  v_layaway public.layaways%rowtype;
  v_line jsonb;
  v_row jsonb;
  v_ret jsonb;
  v_currency text;
  v_total numeric;
  v_paid numeric;
  v_planned numeric;
  v_percent numeric;
  v_amount numeric;
  v_entry_amount numeric;
  v_rate numeric;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  -- Whose customer, explicitly: the rule of CLAUDE.md for every id that
  -- arrives from the browser. And never the walk-in customer: a layaway needs
  -- someone to give the money back to (frame 1b). His phone is optional
  -- (owner, 2026-12-03): without it he only gets no WhatsApp messages.
  perform 1 from public.clients
   where id = p_client_id and owner_id = v_owner and trashed_at is null and not is_walk_in;
  if not found then
    raise exception 'cliente_no_valido' using errcode = 'P0001';
  end if;

  if p_catalog_order_id is not null then
    perform 1 from public.catalog_orders where id = p_catalog_order_id and owner_id = v_owner;
    if not found then
      raise exception 'pedido_no_valido' using errcode = 'P0001';
    end if;
  end if;

  -- A loose floor on purpose: the database clock is UTC, and at 9 p.m. in
  -- Venezuela it is already tomorrow there, so «after today» is checked by
  -- the server action in the business's own zone. This only refuses a date
  -- that is in the past everywhere.
  if p_deadline is null or p_deadline < current_date then
    raise exception 'fecha_limite_no_valida' using errcode = 'P0001';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 60 then
    raise exception 'productos_no_validos' using errcode = 'P0001';
  end if;

  if p_retentions is null or jsonb_typeof(p_retentions) <> 'array' then
    raise exception 'falta_la_retencion' using errcode = 'P0001';
  end if;

  insert into public.layaways (
    owner_id, client_id, deadline, installments,
    catalog_order_id, description, photo_path, created_by
  )
  values (
    v_owner, p_client_id, p_deadline, coalesce(p_installments, 1),
    p_catalog_order_id, nullif(btrim(p_description), ''), p_photo_path, v_owner
  )
  returning * into v_layaway;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    insert into public.layaway_lines (
      layaway_id, product_id, name, quantity, unit_price, currency, tier,
      list_price, promo_percent, unit_cost, supplier, catalog_order_item_id
    )
    values (
      v_layaway.id,
      nullif(v_line->>'product_id', '')::uuid,
      v_line->>'name',
      (v_line->>'quantity')::numeric,
      (v_line->>'unit_price')::numeric,
      v_line->>'currency',
      v_line->>'tier',
      (v_line->>'list_price')::numeric,
      (v_line->>'promo_percent')::numeric,
      (v_line->>'unit_cost')::numeric,
      v_line->>'supplier',
      nullif(v_line->>'catalog_order_item_id', '')::uuid
    );
  end loop;

  -- THE RETENTION: ONE ANSWER PER CURRENCY, AND NO OTHER. A currency left
  -- without one would be read later as «no retention» -- a decision nobody
  -- made, in the customer's favour or against him.
  if jsonb_array_length(p_retentions)
     <> (select count(distinct currency) from public.layaway_lines where layaway_id = v_layaway.id) then
    raise exception 'falta_la_retencion' using errcode = 'P0001';
  end if;

  for v_currency in select distinct currency from public.layaway_lines where layaway_id = v_layaway.id loop
    select x into v_ret from jsonb_array_elements(p_retentions) x where x->>'currency' = v_currency;
    if v_ret is null then
      raise exception 'falta_la_retencion' using errcode = 'P0001';
    end if;

    select coalesce(sum(round(quantity * unit_price, public.money_decimals(v_currency, v_layaway.usd_eur_decimals))), 0) into v_total
      from public.layaway_lines where layaway_id = v_layaway.id and currency = v_currency;
    v_percent := (v_ret->>'percent')::numeric;
    v_amount := (v_ret->>'amount')::numeric;

    if v_percent is null or v_amount is null
       or v_percent < 0 or v_percent > 100
       or v_amount < 0 or v_amount - v_total > 0.005 then
      raise exception 'retencion_no_valida' using errcode = 'P0001';
    end if;
    -- The two figures say the same thing. A cent of tolerance for a preset
    -- percentage (the amount is rounded to cents) plus what four decimals of
    -- a computed percentage can lose on a large peso total.
    if abs(v_amount - v_total * v_percent / 100) > 0.01 + v_total * 0.000001 then
      raise exception 'retencion_no_valida' using errcode = 'P0001';
    end if;

    v_entry_amount := (v_ret->>'entry_amount')::numeric;
    v_rate := (v_ret->>'rate_used')::numeric;
    if v_ret->>'entry_currency' is not null then
      if v_ret->>'entry_currency' <> 'VES' or v_currency not in ('USD', 'EUR')
         or v_entry_amount is null or v_entry_amount <= 0 or v_rate is null or v_rate <= 0
         or abs(round(v_entry_amount / v_rate, public.money_decimals(v_currency, v_layaway.usd_eur_decimals)) - v_amount) > 0.01 then
        raise exception 'retencion_no_valida' using errcode = 'P0001';
      end if;
    end if;

    insert into public.layaway_retentions (
      layaway_id, currency, percent, amount, entry_currency, entry_amount, rate_used
    )
    values (
      v_layaway.id, v_currency, v_percent, v_amount,
      v_ret->>'entry_currency',
      case when v_ret->>'entry_currency' is not null then v_entry_amount end,
      case when v_ret->>'entry_currency' is not null then v_rate end
    );
  end loop;

  if p_initial_payment is not null and jsonb_typeof(p_initial_payment) = 'object' then
    insert into public.layaway_payments (
      layaway_id, currency, amount, entry_currency, entry_amount, rate_used,
      payment_method, photo_path, description, is_initial, created_by
    )
    values (
      v_layaway.id,
      p_initial_payment->>'currency',
      (p_initial_payment->>'amount')::numeric,
      p_initial_payment->>'entry_currency',
      (p_initial_payment->>'entry_amount')::numeric,
      (p_initial_payment->>'rate_used')::numeric,
      p_initial_payment->>'payment_method',
      p_initial_payment->>'photo_path',
      p_initial_payment->>'description',
      true,
      v_owner
    );
  end if;

  if p_installment_rows is not null and jsonb_typeof(p_installment_rows) = 'array' then
    for v_row in select * from jsonb_array_elements(p_installment_rows) loop
      insert into public.layaway_installments (layaway_id, number, due_date, currency, amount)
      values (
        v_layaway.id,
        (v_row->>'number')::smallint,
        (v_row->>'due_date')::date,
        v_row->>'currency',
        (v_row->>'amount')::numeric
      );
    end loop;
  end if;

  -- THE CALENDAR ADDS UP TO WHAT IS LEFT, per currency (236, unchanged).
  for v_currency in select distinct currency from public.layaway_lines where layaway_id = v_layaway.id loop
    select coalesce(sum(round(quantity * unit_price, public.money_decimals(v_currency, v_layaway.usd_eur_decimals))), 0) into v_total
      from public.layaway_lines where layaway_id = v_layaway.id and currency = v_currency;
    select coalesce(sum(amount), 0) into v_paid
      from public.layaway_payments where layaway_id = v_layaway.id and currency = v_currency;
    select coalesce(sum(amount), 0) into v_planned
      from public.layaway_installments
     where layaway_id = v_layaway.id and currency = v_currency and superseded_at is null;
    if abs((v_total - v_paid) - v_planned) > 0.01 then
      raise exception 'cuotas_no_cuadran' using errcode = 'P0001';
    end if;
  end loop;

  return query select v_layaway.id, v_layaway.transaction_code;
end;
$$;

-- deliver_layaway: body of 274, at the layaway's own decimals.
create or replace function public.deliver_layaway(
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

  -- NEW IN 278: the sale keeps the layaway's decimals, or its lines would add up to another
  -- figure than the one agreed.
  insert into public.sales (owner_id, client_id, created_by, layaway_id, usd_eur_decimals)
  values (v_owner, v_layaway.client_id, v_owner, p_layaway_id, v_layaway.usd_eur_decimals)
  returning id into v_sale_id;

  for v_currency in
    select distinct l.currency from public.layaway_lines l where l.id = any(p_line_ids)
  loop
    v_book := case when v_currency in ('USD', 'EUR') then v_currency end;

    select sum(round(l.quantity * l.unit_price, public.money_decimals(l.currency, v_layaway.usd_eur_decimals))) into v_value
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

    if v_owed > public.money_tolerance(v_currency) and v_charge is null then
      raise exception 'falta_fiado' using errcode = 'P0001';
    end if;
    if v_owed <= public.money_tolerance(v_currency) and v_charge is not null then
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

      v_line_value := round(v_line.quantity * v_line.unit_price, public.money_decimals(v_line.currency, v_layaway.usd_eur_decimals));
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

    if v_owed > public.money_tolerance(v_currency) then
      insert into public.movements (
        client_id, created_by, type, amount, currency, description, photo_path,
        source, plazo_dias, cuotas, cuota_days, sale_id, rate_mode_used, exchange_rate_used,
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
        case when jsonb_typeof(v_charge->'cuota_days') = 'array' then (
          select array_agg(d.value::int order by d.ord)
          from jsonb_array_elements_text(v_charge->'cuota_days') with ordinality as d(value, ord)
        ) end,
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

-- cancel_layaway: body of 274, at the layaway's own decimals.
create or replace function public.cancel_layaway(
  p_layaway_id uuid,
  p_cancelled_by text,
  p_moved_to_other_product boolean,
  p_settlement jsonb,
  p_discard_added uuid[] default null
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
  v_agreed numeric;
  v_cur_total numeric;
  v_undelivered numeric;
  v_ceiling numeric;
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
      where b.currency = v_item->>'currency' and b.held > public.money_tolerance(b.currency)
    ) then
      raise exception 'moneda_sin_dinero' using errcode = 'P0001';
    end if;
    if (select count(*) from jsonb_array_elements(p_settlement) x
         where x->>'currency' = v_item->>'currency') > 1 then
      raise exception 'moneda_repetida' using errcode = 'P0001';
    end if;
  end loop;

  -- «NO VOLVER AL INVENTARIO» ONLY FOR A LINE STILL SET ASIDE THAT ADDED UNITS: the
  -- question is never asked for the others, so naming one is a mistake of the
  -- screen, not something to ignore.
  if exists (
    select 1 from unnest(coalesce(p_discard_added, '{}'::uuid[])) d(id)
    where not exists (
      select 1 from public.layaway_lines l
      where l.id = d.id and l.layaway_id = p_layaway_id
        and l.delivered_at is null and l.released_at is null
        and coalesce(l.stock_added, 0) > 0
    )
  ) then
    raise exception 'linea_no_valida' using errcode = 'P0001';
  end if;

  -- ── EVERY CURRENCY WITH MONEY HELD, VALIDATED AND WRITTEN ───────────────
  for v_book_row in
    select b.currency, round(b.held, public.money_decimals(b.currency)) as held
    from public.layaway_book(p_layaway_id) b
    where b.held > public.money_tolerance(b.currency)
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
      -- THE AGREED AMOUNT (238), in proportion to what is still set aside,
      -- and never more than what the business holds. FOUR DECIMALS SINCE 250:
      -- the agreed amount is exact now, and so is its share of what is left
      -- (15 % of $3.05 is $0.4575; with $1.45 still set aside, $0.2175).
      select r.amount into v_agreed from public.layaway_retentions r
       where r.layaway_id = p_layaway_id and r.currency = v_book_row.currency;
      select coalesce(sum(round(l.quantity * l.unit_price, public.money_decimals(l.currency, v_layaway.usd_eur_decimals))), 0),
             coalesce(sum(round(l.quantity * l.unit_price, public.money_decimals(l.currency, v_layaway.usd_eur_decimals))) filter (where l.delivered_at is null), 0)
        into v_cur_total, v_undelivered
        from public.layaway_lines l
       where l.layaway_id = p_layaway_id and l.currency = v_book_row.currency;
      v_ceiling := least(
        round(coalesce(v_agreed, 0) * v_undelivered / nullif(v_cur_total, 0), 4),
        v_held
      );
      -- Half a cent, like every other ceiling here: a whole cent of tolerance
      -- would let $1.01 through on an agreed $1.00. Left at half a cent in 250
      -- on purpose: a screen still rounding to cents sends $0.15 or $0.14 for
      -- an agreed $0.145, and both have to keep going through.
      if v_retained - coalesce(v_ceiling, 0) > 0.005 then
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
      if v_target_amount - v_target_pending > public.money_tolerance(v_book_row.currency) then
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
      if v_other_debt - v_to_fiados > public.money_tolerance(v_book_row.currency) then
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
     set stock_opening = p.stock_opening + l.stock_taken
                         - case when l.id = any(coalesce(p_discard_added, '{}'::uuid[]))
                                then coalesce(l.stock_added, 0) else 0 end,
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

-- create_catalog_order_core: body of 273. A price as typed is never rounded; a converted or
-- discounted one is, at the business's decimals.
create or replace function public.create_catalog_order_core(
  p_token text,
  p_customer_name text,
  p_customer_document text,
  p_customer_document_type text,
  p_customer_whatsapp text,
  p_wants_notices boolean,
  p_consent_text text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  -- The caps, as in 216: 50 lines, 20 orders per minute per link (CT-68).
  c_max_lineas constant int := 50;
  c_max_por_minuto constant int := 20;

  v_owner_id uuid;
  v_link_id uuid;
  v_recientes int;
  v_phone text;
  v_nombre text;
  v_documento text;
  v_tipo_documento text;
  v_order_id uuid;
  v_item jsonb;
  v_n_items int;

  p public.products%rowtype;
  v_cantidad numeric;
  v_moneda text;
  v_tier text;
  v_base text;
  v_precio numeric;
  v_fijado numeric;
  v_min numeric;

  v_monedas json;
  v_country text;
  -- NEW IN 278: the decimals this business works with in dollars and euros.
  v_usd_eur smallint;
  v_settings public.owner_exchange_settings%rowtype;
  v_rate_usd numeric;
  v_rate_eur numeric;
  v_rate_usdt numeric;
  v_bs_base numeric;
  v_bs_destino numeric;

  -- NEW IN 228 (CT-184): the promotion, read ONCE for the whole order, like the rate, so
  -- an order sent at 23:59:59 cannot hold half its lines discounted.
  v_promo public.promotions;
  v_pct numeric;
  v_lista numeric;
begin
  select owner_id, id into v_owner_id, v_link_id
  from public.catalog_share_links
  where token = p_token;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'enlace_invalido');
  end if;

  select count(*) into v_recientes
  from public.catalog_orders
  where catalog_link_id = v_link_id
    and created_at > now() - interval '1 minute';
  if v_recientes >= c_max_por_minuto then
    return jsonb_build_object('ok', false, 'reason', 'demasiadas_ordenes');
  end if;

  v_nombre := btrim(coalesce(p_customer_name, ''));
  v_documento := btrim(coalesce(p_customer_document, ''));
  if v_nombre = '' or length(v_nombre) > 120 then
    return jsonb_build_object('ok', false, 'reason', 'nombre_invalido');
  end if;
  if v_documento = '' or length(v_documento) > 40 then
    return jsonb_build_object('ok', false, 'reason', 'documento_invalido');
  end if;

  v_phone := public.normalize_whatsapp_phone(p_customer_whatsapp);
  if v_phone is null then
    return jsonb_build_object('ok', false, 'reason', 'whatsapp_invalido');
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'sin_productos');
  end if;
  v_n_items := jsonb_array_length(p_items);
  if v_n_items = 0 then
    return jsonb_build_object('ok', false, 'reason', 'sin_productos');
  end if;
  if v_n_items > c_max_lineas then
    return jsonb_build_object('ok', false, 'reason', 'demasiados_productos');
  end if;

  select country, usd_eur_decimals into v_country, v_usd_eur from public.owners where id = v_owner_id;

  -- The document letter, validated against the country (155/216, unchanged).
  v_tipo_documento := nullif(btrim(coalesce(p_customer_document_type, '')), '');
  if v_tipo_documento is not null then
    if v_country = 'VE' and v_tipo_documento not in ('V', 'E', 'J') then
      v_tipo_documento := null;
    elsif v_country = 'CO' and v_tipo_documento not in ('CC', 'CE', 'NIT') then
      v_tipo_documento := null;
    elsif v_country is null then
      v_tipo_documento := null;
    end if;
  end if;
  if v_country = 'VE' then
    select * into v_settings from public.owner_exchange_settings where owner_id = v_owner_id;
    if v_settings.rate_mode = 'CUSTOM'
       and v_settings.custom_rate_usd is not null and v_settings.custom_rate_usd > 0
       and v_settings.custom_rate_eur is not null and v_settings.custom_rate_eur > 0 then
      v_rate_usd := v_settings.custom_rate_usd;
      v_rate_eur := v_settings.custom_rate_eur;
    else
      select r.usd, r.eur into v_rate_usd, v_rate_eur from public.get_current_bcv_rate() r;
    end if;
    v_rate_usdt := public.get_current_usdt_rate();
  end if;

  v_promo := public.active_promotion(v_owner_id);
  -- NEW IN 232: a promotion that does not reach catalogue orders discounts nothing here, and the
  -- customer never saw it (get_shared_promotion returns null for it).
  -- 238: a layaway-only catalogue channel still reaches the catalogue.
  if v_promo.id is not null and not (v_promo.channel_catalog_cash or v_promo.channel_catalog_credit
                                     or v_promo.channel_catalog_layaway) then
    v_promo := null;
  end if;

  insert into public.catalog_orders (
    owner_id, catalog_link_id,
    customer_name, customer_document, customer_document_type,
    customer_whatsapp, customer_whatsapp_raw,
    wants_whatsapp_notices, promotion_id
  )
  values (
    v_owner_id, v_link_id,
    v_nombre, v_documento, v_tipo_documento,
    v_phone, btrim(coalesce(p_customer_whatsapp, '')),
    coalesce(p_wants_notices, false), v_promo.id
  )
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    select * into p
    from public.products
    where id = (v_item ->> 'product_id')::uuid
      and owner_id = v_owner_id
      and trashed_at is null
      and (published_retail or published_wholesale);
    if not found then
      raise exception 'producto_invalido' using errcode = 'P0001';
    end if;

    v_cantidad := (v_item ->> 'quantity')::numeric;
    if v_cantidad is null or v_cantidad <= 0 or v_cantidad > 99999999999 then
      raise exception 'cantidad_invalida' using errcode = 'P0001';
    end if;

    v_min := p.wholesale_min_quantity;
    if not (p.published_retail and p.price_retail is not null) then
      v_tier := 'wholesale';
    elsif not (p.published_wholesale and p.price_wholesale is not null) then
      v_tier := 'retail';
    elsif v_min is null then
      v_tier := 'retail';
    elsif v_cantidad >= v_min then
      v_tier := 'wholesale';
    else
      v_tier := 'retail';
    end if;

    if v_tier = 'wholesale'
       and not (p.published_retail and p.price_retail is not null)
       and v_min is not null and v_cantidad < v_min then
      raise exception 'cantidad_bajo_el_minimo' using errcode = 'P0001';
    end if;

    v_precio := case when v_tier = 'wholesale' then p.price_wholesale else p.price_retail end;
    if v_precio is null then
      raise exception 'sin_precio' using errcode = 'P0001';
    end if;

    v_base := case when v_tier = 'wholesale'
                   then p.base_currency_wholesale
                   else p.base_currency_retail end;
    if v_base is null then
      raise exception 'sin_precio' using errcode = 'P0001';
    end if;

    v_moneda := upper(btrim(coalesce(v_item ->> 'currency', '')));
    v_monedas := public.product_catalog_currencies(p.id, v_tier, v_base);
    if v_moneda <> v_base
       and not exists (
         select 1 from json_array_elements_text(v_monedas) m where m.value = v_moneda
       )
       and not exists (
         select 1 from public.product_price_overrides o
         where o.product_id = p.id and o.tier = v_tier and o.currency = v_moneda
       )
    then
      raise exception 'moneda_invalida' using errcode = 'P0001';
    end if;

    select amount into v_fijado
    from public.product_price_overrides
    where product_id = p.id and tier = v_tier and currency = v_moneda;

    if found and v_fijado is not null and v_fijado > 0 then
      v_precio := v_fijado;
    elsif v_moneda <> v_base then
      v_bs_base := case v_base
        when 'VES' then 1
        when 'USD' then nullif(v_rate_usd, 0)
        when 'EUR' then nullif(v_rate_eur, 0)
        when 'USDT' then nullif(v_rate_usdt, 0)
        else null end;
      v_bs_destino := case v_moneda
        when 'VES' then 1
        when 'USD' then nullif(v_rate_usd, 0)
        when 'EUR' then nullif(v_rate_eur, 0)
        when 'USDT' then nullif(v_rate_usdt, 0)
        else null end;
      if v_bs_base is null or v_bs_destino is null then
        raise exception 'sin_tasa' using errcode = 'P0001';
      end if;
      v_precio := round(
        (v_precio * v_bs_base) / v_bs_destino,
        public.money_decimals(v_moneda, v_usd_eur)
      );
      if v_precio <= 0 then
        raise exception 'sin_precio' using errcode = 'P0001';
      end if;
    end if;

    -- NEW IN 228: THE PROMOTION, applied to the price already resolved -- pinned ones too
    -- (owner's decision: the bolívares pinned by hand are discounted like the rest), with
    -- the same rounding as the price itself and as `aplicarPromocion` in TypeScript.
    v_pct := null;
    v_lista := null;
    if v_promo.id is not null then
      v_pct := public.promotion_percent(v_promo.id, p.id, v_tier);
      if v_pct is not null then
        v_lista := v_precio;
        v_precio := round(v_precio * (100 - v_pct) / 100, public.money_decimals(v_moneda, v_usd_eur));
        if v_precio <= 0 then
          raise exception 'sin_precio' using errcode = 'P0001';
        end if;
      end if;
    end if;

    insert into public.catalog_order_items (
      order_id, product_id, product_name,
      quantity, unit_price, currency, tier, comment,
      list_price, promo_percent, promotion_id
    )
    values (
      v_order_id, p.id, p.name,
      v_cantidad, v_precio, v_moneda, v_tier,
      nullif(btrim(coalesce(left(v_item ->> 'comment', 500), '')), ''),
      v_lista, v_pct, case when v_pct is not null then v_promo.id end
    );
  end loop;

  if coalesce(p_wants_notices, false) and btrim(coalesce(p_consent_text, '')) <> '' then
    insert into public.client_whatsapp_consents (phone, event, consent_text, source)
    values (v_phone, 'granted', btrim(p_consent_text), 'client_order');
  end if;

  return jsonb_build_object('ok', true, 'order_id', v_order_id);

exception
  when sqlstate 'P0001' then
    return jsonb_build_object('ok', false, 'reason', sqlerrm);
  when others then
    raise warning 'create_catalog_order fallo inesperado: % (%)', sqlerrm, sqlstate;
    return jsonb_build_object('ok', false, 'reason', 'error');
end;
$fn$;

-- registrar_devolucion: body of 273. The value of what comes back is worked out with the sale's
-- own decimals, as the line was charged; stored amounts keep the three the columns hold.
create or replace function public.registrar_devolucion(
  p_movement_id uuid,
  p_line_id uuid,
  p_quantity numeric,
  p_fiados jsonb default '[]'::jsonb,
  p_a_favor numeric default 0,
  p_efectivo numeric default 0,
  -- MIGRATION 214: how the cash went back. Ignored when no cash goes back.
  p_metodo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_owner uuid := auth.uid();
  v_fiado public.movements%rowtype;
  v_line public.sale_lines%rowtype;
  v_returned numeric;
  v_returned_value numeric;
  v_amount numeric;
  v_pending numeric;
  v_own numeric;
  v_excess numeric;
  v_item jsonb;
  v_target uuid;
  v_target_amount numeric;
  v_target_pending numeric;
  v_to_fiados numeric := 0;
  v_other_debt numeric;
  v_ceiling numeric;
  v_return_id uuid := gen_random_uuid();
  v_own_row uuid;
  v_stock numeric;
  v_code text;
  -- NEW IN 278: the decimals the sale was made with.
  v_usd_eur smallint;
  -- Half a cent, the tolerance the abonos use.
  v_holgura constant numeric := 0.005;
begin
  if v_owner is null then
    return jsonb_build_object('ok', false, 'code', 'sin_sesion');
  end if;
  if not public.owner_puede_escribir(v_owner) then
    return jsonb_build_object('ok', false, 'code', 'cuenta_pausada');
  end if;
  if p_quantity is null or p_quantity <= 0 then
    return jsonb_build_object('ok', false, 'code', 'cantidad_invalida');
  end if;
  if jsonb_typeof(coalesce(p_fiados, '[]'::jsonb)) <> 'array'
     or coalesce(p_a_favor, 0) < 0 or coalesce(p_efectivo, 0) < 0 then
    return jsonb_build_object('ok', false, 'code', 'formato');
  end if;
  if jsonb_array_length(coalesce(p_fiados, '[]'::jsonb)) > 50 then
    return jsonb_build_object('ok', false, 'code', 'tamano');
  end if;

  -- THE FIADO AND ITS OWNER, EXPLICITLY. The ids come from the browser and this
  -- function reads with its own rights, so this is the lock, not the backstop.
  select m.* into v_fiado
  from public.movements m
  join public.clients c on c.id = m.client_id
  where m.id = p_movement_id
    and m.type = 'charge'
    and m.deleted_at is null
    and c.owner_id = v_owner
    and c.trashed_at is null
    and c.deleted_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'fiado_ajeno');
  end if;

  -- An old debt has no purchase (CLAUDE.md), and a fiado with no sale has no
  -- lines to return.
  if v_fiado.is_old_debt or v_fiado.sale_id is null then
    return jsonb_build_object('ok', false, 'code', 'sin_productos');
  end if;

  select s.usd_eur_decimals into v_usd_eur from public.sales s
  where s.id = v_fiado.sale_id and s.owner_id = v_owner and s.deleted_at is null;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'venta_eliminada');
  end if;

  -- One at a time per client: two returns of the same line could each fit, and
  -- their fiados' pending is read just below.
  perform pg_advisory_xact_lock(hashtext('movements:' || v_fiado.client_id::text));

  -- THE LINE, IN THIS FIADO'S BOOK. `sale_lines` spells the Colombian book
  -- 'COP' and `movements` spells it NULL, so a raw comparison never matches for
  -- a Colombian business: the trap `qa:colombia` exists for.
  select l.* into v_line
  from public.sale_lines l
  where l.id = p_line_id
    and l.sale_id = v_fiado.sale_id
    and coalesce(case when l.currency in ('USD', 'EUR') then l.currency end, '')
        = coalesce(v_fiado.currency, '');

  if not found then
    return jsonb_build_object('ok', false, 'code', 'linea_ajena');
  end if;

  select coalesce(sum(r.quantity), 0), coalesce(sum(r.amount), 0) into v_returned, v_returned_value
  from public.sale_returns r
  where r.sale_line_id = p_line_id and r.deleted_at is null;

  if p_quantity - (v_line.quantity - v_returned) > 0.0005 then
    return jsonb_build_object(
      'ok', false, 'code', 'excede_la_cantidad',
      'disponible', v_line.quantity - v_returned
    );
  end if;

  -- THE VALUE OF THE LINE SO FAR, LESS WHAT ALREADY CAME BACK. Rounded on the
  -- running total and not unit by unit, so three returns of $3,335 add up to the
  -- $10,01 of the line. See 188's header.
  v_amount := round((v_returned + p_quantity) * v_line.unit_price, public.money_decimals(v_fiado.currency, v_usd_eur)) - v_returned_value;
  if v_amount <= 0 then
    return jsonb_build_object('ok', false, 'code', 'sin_valor');
  end if;

  -- THE VALUE CANNOT PASS WHAT THIS BOOK OF THE SALE WAS WORTH. A fiado can be
  -- typed below the sum of its lines (a rounded-down price), so the last unit
  -- is worth what is left. See 188's header.
  select v_fiado.amount
         + coalesce((
             select sum(sp.amount) from public.sale_payments sp
             where sp.sale_id = v_fiado.sale_id
               and coalesce(case when sp.currency in ('USD', 'EUR') then sp.currency end, '')
                   = coalesce(v_fiado.currency, '')
           ), 0)
         - coalesce((
             select sum(r.amount) from public.sale_returns r
             where r.charge_movement_id = v_fiado.id and r.deleted_at is null
           ), 0)
    into v_ceiling;

  if v_ceiling <= v_holgura then
    return jsonb_build_object('ok', false, 'code', 'excede_la_venta', 'tope', v_ceiling);
  end if;
  v_amount := least(v_amount, round(v_ceiling, public.money_decimals(v_fiado.currency)));

  -- WHAT THIS FIADO STILL OWES, from the one function that knows it. Called,
  -- never copied: `CT-124` is what a second copy of that sum cost.
  select coalesce(sum(o.pending), 0) into v_pending
  from public.get_open_charges_for_client(v_fiado.client_id) o
  where o.movement_id = v_fiado.id;

  v_own := least(v_amount, v_pending);
  v_excess := round(v_amount - v_own, public.money_decimals(v_fiado.currency));
  if v_excess < v_holgura then
    v_own := v_amount;
    v_excess := 0;
  end if;

  -- ── EVERY OTHER FIADO, VALIDATED BEFORE ANYTHING IS WRITTEN ──────────────
  for v_item in select * from jsonb_array_elements(coalesce(p_fiados, '[]'::jsonb))
  loop
    v_target := (v_item ->> 'fiado_id')::uuid;
    v_target_amount := (v_item ->> 'amount')::numeric;

    if v_target_amount is null or v_target_amount <= 0 then
      return jsonb_build_object('ok', false, 'code', 'monto_invalido', 'fiado_id', v_target);
    end if;

    if v_target = v_fiado.id then
      return jsonb_build_object('ok', false, 'code', 'fiado_propio', 'fiado_id', v_target);
    end if;

    if (select count(*) from jsonb_array_elements(p_fiados) x
        where (x ->> 'fiado_id')::uuid = v_target) > 1 then
      return jsonb_build_object('ok', false, 'code', 'fiado_repetido', 'fiado_id', v_target);
    end if;

    -- SAME CLIENT, LIVE CHARGE, SAME BOOK. `is not distinct from` keeps the
    -- NULL of a Colombian book as a book of its own.
    perform 1
    from public.movements t
    where t.id = v_target
      and t.client_id = v_fiado.client_id
      and t.type = 'charge'
      and t.deleted_at is null
      and t.currency is not distinct from v_fiado.currency;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'fiado_ajeno', 'fiado_id', v_target);
    end if;

    select o.pending into v_target_pending
    from public.get_open_charges_for_client(v_fiado.client_id) o
    where o.movement_id = v_target;

    if v_target_pending is null then
      return jsonb_build_object('ok', false, 'code', 'fiado_saldado', 'fiado_id', v_target);
    end if;
    if v_target_amount - v_target_pending > v_holgura then
      return jsonb_build_object(
        'ok', false, 'code', 'excede_el_fiado',
        'fiado_id', v_target, 'pendiente', v_target_pending
      );
    end if;

    v_to_fiados := v_to_fiados + v_target_amount;
  end loop;

  -- THE LEFT-OVER HAS TO BE SPOKEN FOR, WHOLE. Nothing is assumed: a browser
  -- that says nothing about it gets a refusal, never a default destination.
  if abs(v_to_fiados + coalesce(p_a_favor, 0) + coalesce(p_efectivo, 0) - v_excess) > 0.01 then
    return jsonb_build_object('ok', false, 'code', 'reparto_no_cuadra', 'sobrante', v_excess);
  end if;

  -- SALDO A FAVOR ONLY WITH NO DEBT LEFT IN THIS BOOK. See the header.
  if coalesce(p_a_favor, 0) > 0 then
    select coalesce(sum(o.pending), 0) into v_other_debt
    from public.get_open_charges_for_client(v_fiado.client_id) o
    where o.movement_id <> v_fiado.id
      and o.currency is not distinct from v_fiado.currency;

    if v_other_debt - v_to_fiados > v_holgura then
      return jsonb_build_object('ok', false, 'code', 'hay_deuda_en_esa_moneda', 'deuda', v_other_debt);
    end if;
  end if;

  -- ── AND ONLY NOW IT IS WRITTEN ───────────────────────────────────────────

  -- ITS OWN LINE, ALWAYS, even at zero. See the header.
  insert into public.movements (
    client_id, created_by, type, amount, currency, source,
    applies_to_movement_id, payment_group_id
  )
  values (
    v_fiado.client_id, v_owner, 'return', v_own, v_fiado.currency, 'manual',
    v_fiado.id, v_return_id
  )
  returning id, transaction_code into v_own_row, v_code;

  for v_item in select * from jsonb_array_elements(coalesce(p_fiados, '[]'::jsonb))
  loop
    insert into public.movements (
      client_id, created_by, type, amount, currency, source,
      applies_to_movement_id, payment_group_id
    )
    values (
      v_fiado.client_id, v_owner, 'return', (v_item ->> 'amount')::numeric,
      v_fiado.currency, 'manual', (v_item ->> 'fiado_id')::uuid, v_return_id
    );
  end loop;

  if coalesce(p_a_favor, 0) > 0 then
    insert into public.movements (
      client_id, created_by, type, amount, currency, source, payment_group_id
    )
    values (
      v_fiado.client_id, v_owner, 'return', p_a_favor, v_fiado.currency, 'manual', v_return_id
    );
  end if;

  -- BACK ON THE SHELF. Only a counted quantity: a 0 born here would switch the
  -- product off in the public catalogue (migration 163). `for update` for the
  -- same reason the sale trigger locks it.
  if v_line.product_id is not null then
    select p.stock_opening into v_stock
    from public.products p
    where p.id = v_line.product_id
    for update;

    if v_stock is not null then
      update public.products
         set stock_opening = v_stock + p_quantity,
             updated_at = now()
       where id = v_line.product_id;
      v_stock := p_quantity;
    end if;
  end if;

  insert into public.sale_returns (
    id, owner_id, client_id, sale_id, sale_line_id, charge_movement_id,
    product_id, product_name, quantity, unit_price, amount, currency,
    to_own, to_fiados, to_credit, to_cash, stock_returned, created_by,
    refund_method
  )
  values (
    v_return_id, v_owner, v_fiado.client_id, v_fiado.sale_id, p_line_id, v_fiado.id,
    v_line.product_id, v_line.name, p_quantity, v_line.unit_price, v_amount, v_fiado.currency,
    v_own, v_to_fiados, coalesce(p_a_favor, 0), coalesce(p_efectivo, 0), v_stock, v_owner,
    -- No cash back, no method: the column's check refuses one on a return with no cash.
    case when coalesce(p_efectivo, 0) > 0 then nullif(btrim(coalesce(p_metodo, '')), '') end
  );

  -- SEVERAL ROWS IN ONE TRANSACTION SHARE `created_at`, so the insert trigger
  -- chains them in uuid order. CLAUDE.md: whoever writes several movements at
  -- once recalculates.
  perform public.recalc_client_running_balance(v_fiado.client_id);

  return jsonb_build_object(
    'ok', true,
    'return_id', v_return_id,
    'movement_id', v_own_row,
    'client_id', v_fiado.client_id,
    'transaction_code', v_code,
    'amount', v_amount,
    'to_own', v_own,
    'to_fiados', v_to_fiados,
    'to_credit', coalesce(p_a_favor, 0),
    'to_cash', coalesce(p_efectivo, 0)
  );
end;
$fn$;

-- registrar_devolucion_contado: body of 273. Same rule.
create or replace function public.registrar_devolucion_contado(
  p_sale_id uuid,
  p_line_id uuid,
  p_quantity numeric,
  p_fiados jsonb default '[]'::jsonb,
  p_a_favor numeric default 0,
  p_efectivo numeric default 0,
  -- MIGRATION 214: how the cash went back. Ignored when no cash goes back.
  p_metodo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_owner uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_walk_in boolean;
  v_line public.sale_lines%rowtype;
  v_book text;
  v_returned numeric;
  v_returned_value numeric;
  v_amount numeric;
  v_item jsonb;
  v_target uuid;
  v_target_amount numeric;
  v_target_pending numeric;
  v_to_fiados numeric := 0;
  v_other_debt numeric;
  v_ceiling numeric;
  v_return_id uuid := gen_random_uuid();
  v_own_row uuid;
  v_stock numeric;
  v_code text;
  -- Half a cent, the tolerance the abonos use.
  v_holgura constant numeric := 0.005;
begin
  if v_owner is null then
    return jsonb_build_object('ok', false, 'code', 'sin_sesion');
  end if;
  if not public.owner_puede_escribir(v_owner) then
    return jsonb_build_object('ok', false, 'code', 'cuenta_pausada');
  end if;
  if p_quantity is null or p_quantity <= 0 then
    return jsonb_build_object('ok', false, 'code', 'cantidad_invalida');
  end if;
  if jsonb_typeof(coalesce(p_fiados, '[]'::jsonb)) <> 'array'
     or coalesce(p_a_favor, 0) < 0 or coalesce(p_efectivo, 0) < 0 then
    return jsonb_build_object('ok', false, 'code', 'formato');
  end if;
  if jsonb_array_length(coalesce(p_fiados, '[]'::jsonb)) > 50 then
    return jsonb_build_object('ok', false, 'code', 'tamano');
  end if;

  -- THE SALE AND ITS OWNER, EXPLICITLY. The ids come from the browser and this
  -- function reads with its own rights, so this is the lock, not the backstop.
  select s.* into v_sale
  from public.sales s
  join public.clients c on c.id = s.client_id
  where s.id = p_sale_id
    and s.owner_id = v_owner
    and s.deleted_at is null
    and c.owner_id = v_owner
    and c.trashed_at is null
    and c.deleted_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'venta_ajena');
  end if;

  select c.is_walk_in into v_walk_in from public.clients c where c.id = v_sale.client_id;

  -- One at a time per client: two returns of the same line could each fit.
  perform pg_advisory_xact_lock(hashtext('movements:' || v_sale.client_id::text));

  select l.* into v_line
  from public.sale_lines l
  where l.id = p_line_id and l.sale_id = p_sale_id;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'linea_ajena');
  end if;

  -- `sale_lines` spells the Colombian book 'COP' and `movements` spells it NULL.
  v_book := case when v_line.currency in ('USD', 'EUR') then v_line.currency end;

  -- A BOOK THAT LEFT A CHARGE IS NOT CASH. It has a fiado, also one settled with
  -- saldo a favor, and `registrar_devolucion` is the one that knows its debt.
  if exists (
    select 1 from public.movements m
    where m.sale_id = p_sale_id
      and m.type = 'charge'
      and m.deleted_at is null
      and m.currency is not distinct from v_book
  ) then
    return jsonb_build_object('ok', false, 'code', 'tiene_fiado');
  end if;

  select coalesce(sum(r.quantity), 0), coalesce(sum(r.amount), 0) into v_returned, v_returned_value
  from public.sale_returns r
  where r.sale_line_id = p_line_id and r.deleted_at is null;

  if p_quantity - (v_line.quantity - v_returned) > 0.0005 then
    return jsonb_build_object(
      'ok', false, 'code', 'excede_la_cantidad',
      'disponible', v_line.quantity - v_returned
    );
  end if;

  -- Rounded on the running total of the line. See 188's header.
  v_amount := round((v_returned + p_quantity) * v_line.unit_price, public.money_decimals(v_line.currency, v_sale.usd_eur_decimals)) - v_returned_value;
  if v_amount <= 0 then
    return jsonb_build_object('ok', false, 'code', 'sin_valor');
  end if;

  -- THE VALUE CANNOT PASS WHAT WAS COLLECTED IN THIS BOOK, less what already
  -- came back. Paying back more than came in is the worst this function can do,
  -- so the last unit of a sale collected below its lines is worth what is left.
  select coalesce((
           select sum(sp.amount) from public.sale_payments sp
           where sp.sale_id = p_sale_id
             and (case when sp.currency in ('USD', 'EUR') then sp.currency end)
                 is not distinct from v_book
         ), 0)
         - coalesce((
           select sum(r.amount) from public.sale_returns r
           where r.sale_id = p_sale_id
             and r.deleted_at is null
             and r.currency is not distinct from v_book
         ), 0)
    into v_ceiling;

  if v_ceiling <= v_holgura then
    return jsonb_build_object('ok', false, 'code', 'excede_la_venta', 'tope', v_ceiling);
  end if;
  v_amount := least(v_amount, round(v_ceiling, public.money_decimals(v_line.currency)));

  -- ── EVERY FIADO, VALIDATED BEFORE ANYTHING IS WRITTEN ────────────────────
  for v_item in select * from jsonb_array_elements(coalesce(p_fiados, '[]'::jsonb))
  loop
    v_target := (v_item ->> 'fiado_id')::uuid;
    v_target_amount := (v_item ->> 'amount')::numeric;

    if v_target_amount is null or v_target_amount <= 0 then
      return jsonb_build_object('ok', false, 'code', 'monto_invalido', 'fiado_id', v_target);
    end if;

    if (select count(*) from jsonb_array_elements(p_fiados) x
        where (x ->> 'fiado_id')::uuid = v_target) > 1 then
      return jsonb_build_object('ok', false, 'code', 'fiado_repetido', 'fiado_id', v_target);
    end if;

    -- SAME CLIENT, LIVE CHARGE, SAME BOOK.
    perform 1
    from public.movements t
    where t.id = v_target
      and t.client_id = v_sale.client_id
      and t.type = 'charge'
      and t.deleted_at is null
      and t.currency is not distinct from v_book;
    if not found then
      return jsonb_build_object('ok', false, 'code', 'fiado_ajeno', 'fiado_id', v_target);
    end if;

    select o.pending into v_target_pending
    from public.get_open_charges_for_client(v_sale.client_id) o
    where o.movement_id = v_target;

    if v_target_pending is null then
      return jsonb_build_object('ok', false, 'code', 'fiado_saldado', 'fiado_id', v_target);
    end if;
    if v_target_amount - v_target_pending > v_holgura then
      return jsonb_build_object(
        'ok', false, 'code', 'excede_el_fiado',
        'fiado_id', v_target, 'pendiente', v_target_pending
      );
    end if;

    v_to_fiados := v_to_fiados + v_target_amount;
  end loop;

  -- ALL OF IT HAS TO BE SPOKEN FOR. Nothing is assumed: a browser that says
  -- nothing about the money gets a refusal, never a default destination.
  if abs(v_to_fiados + coalesce(p_a_favor, 0) + coalesce(p_efectivo, 0) - v_amount) > 0.01 then
    return jsonb_build_object('ok', false, 'code', 'reparto_no_cuadra', 'valor', v_amount);
  end if;

  if coalesce(p_a_favor, 0) > 0 then
    -- NOBODY TO HOLD IT. The Mostrador is every anonymous buyer at once, and
    -- `qa:venta-accion` already keeps it from carrying a balance.
    if v_walk_in then
      return jsonb_build_object('ok', false, 'code', 'sin_cliente');
    end if;

    -- SALDO A FAVOR ONLY WITH NO DEBT LEFT IN THIS BOOK. See 185's header.
    select coalesce(sum(o.pending), 0) into v_other_debt
    from public.get_open_charges_for_client(v_sale.client_id) o
    where o.currency is not distinct from v_book;

    if v_other_debt - v_to_fiados > v_holgura then
      return jsonb_build_object('ok', false, 'code', 'hay_deuda_en_esa_moneda', 'deuda', v_other_debt);
    end if;
  end if;

  -- ── AND ONLY NOW IT IS WRITTEN ───────────────────────────

  -- ITS LINE, ALWAYS, even at zero. See the header.
  insert into public.movements (
    client_id, created_by, type, amount, currency, source, payment_group_id
  )
  values (
    v_sale.client_id, v_owner, 'return', coalesce(p_a_favor, 0), v_book, 'manual', v_return_id
  )
  returning id, transaction_code into v_own_row, v_code;

  for v_item in select * from jsonb_array_elements(coalesce(p_fiados, '[]'::jsonb))
  loop
    insert into public.movements (
      client_id, created_by, type, amount, currency, source,
      applies_to_movement_id, payment_group_id
    )
    values (
      v_sale.client_id, v_owner, 'return', (v_item ->> 'amount')::numeric,
      v_book, 'manual', (v_item ->> 'fiado_id')::uuid, v_return_id
    );
  end loop;

  -- BACK ON THE SHELF. Only a counted quantity: a 0 born here would switch the
  -- product off in the public catalogue (migration 163).
  if v_line.product_id is not null then
    select p.stock_opening into v_stock
    from public.products p
    where p.id = v_line.product_id
    for update;

    if v_stock is not null then
      update public.products
         set stock_opening = v_stock + p_quantity,
             updated_at = now()
       where id = v_line.product_id;
      v_stock := p_quantity;
    end if;
  end if;

  insert into public.sale_returns (
    id, owner_id, client_id, sale_id, sale_line_id, charge_movement_id,
    product_id, product_name, quantity, unit_price, amount, currency,
    to_own, to_fiados, to_credit, to_cash, stock_returned, created_by,
    refund_method
  )
  values (
    v_return_id, v_owner, v_sale.client_id, p_sale_id, p_line_id, null,
    v_line.product_id, v_line.name, p_quantity, v_line.unit_price, v_amount, v_book,
    0, v_to_fiados, coalesce(p_a_favor, 0), coalesce(p_efectivo, 0), v_stock, v_owner,
    -- No cash back, no method: the column's check refuses one on a return with no cash.
    case when coalesce(p_efectivo, 0) > 0 then nullif(btrim(coalesce(p_metodo, '')), '') end
  );

  -- CLAUDE.md: whoever writes several movements at once recalculates.
  perform public.recalc_client_running_balance(v_sale.client_id);

  return jsonb_build_object(
    'ok', true,
    'return_id', v_return_id,
    'movement_id', v_own_row,
    'client_id', v_sale.client_id,
    'transaction_code', v_code,
    'amount', v_amount,
    'to_fiados', v_to_fiados,
    'to_credit', coalesce(p_a_favor, 0),
    'to_cash', coalesce(p_efectivo, 0)
  );
end;
$fn$;

-- whatsapp_business_weekly_targets: body of 273, at each business's decimals.
create or replace function public.whatsapp_business_weekly_targets(p_period text, p_prev_period text)
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  with recipients as (
    select o.id,
           o.whatsapp,
           o.first_name,
           o.business_name,
           o.country,
           o.created_at,
           o.usd_eur_decimals,
           coalesce(o.low_stock_threshold, 5) as threshold,
           -- `owner_puede_escribir` is STABLE: evaluated once per owner.
           not public.owner_puede_escribir(o.id) as paused,
           coalesce(s.is_test_account, false) as is_test
      from public.owners o
      left join public.subscriptions s on s.owner_id = o.id
     -- The consent rule of every owner message (119), written once more on purpose: this is
     -- the one that decides who is actually written to.
     where o.whatsapp is not null
       and btrim(o.whatsapp) <> ''
       and o.whatsapp_opt_in_at is not null
       and (o.whatsapp_opt_out_at is null or o.whatsapp_opt_in_at > o.whatsapp_opt_out_at)
  ),
  slots as (
    select array['cartera_summary', 'cartera_summary_v2', 'cartera_pausada', 'cartera_pausada_v2',
                 'negocio_resumen', 'ventas_resumen', 'primera_semana', 'negocio_estado'] as monday,
           array['cartera_attention', 'atencion_cobros', 'atencion_negocio', 'atencion_productos',
                 'cierre_mensual'] as thursday
  )
  select jsonb_build_object(
    'owner_id', r.id,
    'whatsapp', r.whatsapp,
    'first_name', r.first_name,
    'business_name', r.business_name,
    'country', r.country,
    'paused', r.paused,
    'is_test', r.is_test,
    'ledgers', coalesce((
      select jsonb_object_agg(x.ledger, jsonb_build_object(
               'due', x.due,
               'overdue_count', x.overdue_count,
               'overdue_amount', x.overdue_amount,
               'soon_count', x.soon_count,
               'soon_amount', x.soon_amount))
        from (
          select ls.ledger,
                 round(sum(ls.balance), public.money_decimals(ls.ledger, r.usd_eur_decimals)) as due,
                 count(*) filter (where ls.state = 'overdue') as overdue_count,
                 round(coalesce(sum(ls.balance) filter (where ls.state = 'overdue'), 0), public.money_decimals(ls.ledger, r.usd_eur_decimals)) as overdue_amount,
                 count(*) filter (where ls.state = 'due_soon') as soon_count,
                 round(coalesce(sum(ls.balance) filter (where ls.state = 'due_soon'), 0), public.money_decimals(ls.ledger, r.usd_eur_decimals)) as soon_amount
            from public.whatsapp_ledger_states(r.id) ls
           group by ls.ledger
        ) x
    ), '{}'::jsonb),
    -- Distinct CLIENTS with an overdue book, for the two templates that predate the family
    -- (`cartera_summary_v2`, `cartera_pausada`) and say «Clientes con plazo vencido: N». A
    -- client late in both books is one client there.
    'overdue_clients', (
      select count(distinct ls.client_id)
        from public.whatsapp_ledger_states(r.id) ls
       where ls.state = 'overdue'),
    -- What was SOLD, line by line, in the last 7 days: Σ quantity × unit price per book. Not
    -- what came in at the till (that is Reportes' «Ventas», which nets returns and counts
    -- payments). The message says «Ventas registradas», and that is what this counts.
    'sales', coalesce((
      select jsonb_object_agg(y.ledger, jsonb_build_object('count', y.n, 'amount', y.amount))
        from (
          select sl.currency as ledger,
                 count(distinct sa.id) as n,
                 round(sum(sl.quantity * sl.unit_price), public.money_decimals(sl.currency, r.usd_eur_decimals)) as amount
            from public.sales sa
            join public.sale_lines sl on sl.sale_id = sa.id
           where sa.owner_id = r.id
             and sa.deleted_at is null
             and sa.created_at > now() - interval '7 days'
             and case when r.country = 'VE' then sl.currency in ('USD', 'EUR') else sl.currency = 'COP' end
           group by sl.currency
        ) y
    ), '{}'::jsonb),
    -- `stockState` in lib/products/availability.ts, the rule both faces of the app share:
    -- out at zero or below; low above zero and at or under the threshold, only when the
    -- threshold is above zero («0» is «no me avises»). Uncounted products are neither.
    'out_of_stock', (
      select count(*) from public.products p
       where p.owner_id = r.id and p.trashed_at is null
         and p.stock_opening is not null and p.stock_opening <= 0),
    'low_stock', (
      select count(*) from public.products p
       where p.owner_id = r.id and p.trashed_at is null
         and r.threshold > 0
         and p.stock_opening is not null and p.stock_opening > 0 and p.stock_opening <= r.threshold),
    -- Not registered and not discarded: `isUnregistered` in lib/orders/catalog-orders.ts.
    'open_orders', (
      select count(*) from public.catalog_orders co
       where co.owner_id = r.id and co.status not in ('registered', 'discarded')),
    -- NULL, not zero, when there is nothing to compare against: no Thursday message went out
    -- last week. «0 nuevos» would claim a comparison that never happened.
    'new_overdue_clients', case
      when exists (
        select 1 from public.whatsapp_sends w
         where w.owner_id = r.id and w.period_key = p_prev_period and w.ok is true
           and w.template in ('atencion_cobros', 'atencion_negocio', 'atencion_productos'))
      then (
        select count(distinct ls.client_id)
          from public.whatsapp_ledger_states(r.id) ls
         where ls.state = 'overdue'
           and not exists (
             select 1 from public.whatsapp_attention_memory m
              where m.owner_id = r.id and m.period_key = p_prev_period and m.client_id = ls.client_id))
    end,
    -- HOW MANY OF TODAY'S ITEMS ARE NEW SINCE LAST THURSDAY. Only last week's memory counts,
    -- the same «jueves anterior» as `new_overdue_clients`; with no Thursday sent last week,
    -- every item counts as new. A product that went from low to out IS new (it got worse);
    -- one that went from out to low is NOT (it was restocked, and was already on last week's
    -- list as out).
    'new_attention_items', (
      select count(*)
        from public.whatsapp_attention_items(r.id) it
       where not exists (
         select 1 from public.whatsapp_sends w
          where w.owner_id = r.id and w.period_key = p_prev_period and w.ok is true
            and w.template in ('atencion_cobros', 'atencion_negocio', 'atencion_productos'))
          or not exists (
         select 1 from public.whatsapp_attention_item_memory m
          where m.owner_id = r.id and m.period_key = p_prev_period and m.item_id = it.item_id
            and (m.kind = it.kind or (it.kind = 'low' and m.kind = 'out')))),
    'monday_used', exists (
      select 1 from public.whatsapp_sends w, slots
       where w.owner_id = r.id and w.period_key = p_period and w.ok is not false
         and w.template = any (slots.monday)),
    'thursday_used', exists (
      select 1 from public.whatsapp_sends w, slots
       where w.owner_id = r.id and w.period_key = p_period and w.ok is not false
         and w.template = any (slots.thursday)),
    -- 207: WHAT THE THREE MONDAY TEMPLATES APPROVED ON 2026-11-15 NEED TO CHOOSE.
    -- Whole days since the account was created, to find its first Monday with 5 or more.
    'account_age_days', floor(extract(epoch from (now() - r.created_at)) / 86400)::int,
    -- «Clientes registrados»: the client list the shopkeeper sees, so neither the bin nor
    -- the counter client the app creates for walk-in sales.
    'clients_count', (
      select count(*) from public.clients c
       where c.owner_id = r.id and c.trashed_at is null and c.deleted_at is null
         and not coalesce(c.is_walk_in, false)),
    'products_count', (
      select count(*) from public.products p
       where p.owner_id = r.id and p.trashed_at is null),
    -- «Si registró algo»: a client, a product or a sale. An account that only signed up
    -- gets no first-week summary, which would be all zeros.
    'has_records', (
      exists (select 1 from public.clients c
               where c.owner_id = r.id and not coalesce(c.is_walk_in, false))
      or exists (select 1 from public.products p where p.owner_id = r.id)
      or exists (select 1 from public.sales sa where sa.owner_id = r.id and sa.deleted_at is null)),
    -- `primera_semana` goes once in the life of an account. A failed send (ok false) does
    -- not count, so the next Monday inside the window can still deliver it.
    'first_week_sent', exists (
      select 1 from public.whatsapp_sends w
       where w.owner_id = r.id and w.template = 'primera_semana' and w.ok is not false),
    -- «Máximo tres lunes seguidos, y se detiene». Three Mondays fit in 22 days and no more,
    -- so three delivered `negocio_estado` in that window are three in a row. Any other
    -- Monday template in between leaves fewer than three there and the count starts over.
    'status_streak', (
      select count(*) from public.whatsapp_sends w
       where w.owner_id = r.id and w.template = 'negocio_estado' and w.ok is true
         and w.sent_at > now() - interval '22 days'),
    'phone_slots_used', (
      select count(*) from public.whatsapp_sends w
        join public.owners o2 on o2.id = w.owner_id, slots
       where o2.whatsapp = r.whatsapp and w.period_key = p_period and w.ok is not false
         and (w.template = any (slots.monday) or w.template = any (slots.thursday)))
  )
  from recipients r;
$fn$;

-- push_morning_targets: body of 273, at each business's decimals.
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
                 round(sum(ls.balance), public.money_decimals(ls.ledger, o.usd_eur_decimals)) as due,
                 count(*) filter (where ls.state = 'overdue') as overdue_count,
                 round(coalesce(sum(ls.balance) filter (where ls.state = 'overdue'), 0), public.money_decimals(ls.ledger, o.usd_eur_decimals)) as overdue_amount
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

-- push_order_notice: body of 266, plus the order's decimals.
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
           -- NEW IN 278: the decimals the order was made with.
           'usd_eur_decimals', o.usd_eur_decimals,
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

-- layaway_as_json: body of 265, plus two keys.
create or replace function public.layaway_as_json(p_layaway_id uuid)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'id', l.id,
    'transaction_code', l.transaction_code,
    'created_at', l.created_at,
    'deadline', l.deadline,
    'status', l.status,
    'cancelled_at', l.cancelled_at,
    'cancelled_by', l.cancelled_by,
    -- NEW IN 278: the decimals it was made with, and the ones the business works with today.
    'usd_eur_decimals', l.usd_eur_decimals,
    'owner_usd_eur_decimals', (select o.usd_eur_decimals from public.owners o where o.id = l.owner_id),
    'lines', coalesce((
      select json_agg(json_build_object(
        'id', x.id,
        'name', x.name,
        'quantity', x.quantity,
        'unit_price', x.unit_price,
        'currency', x.currency,
        'tier', x.tier,
        'list_price', x.list_price,
        'promo_percent', x.promo_percent,
        'delivered_at', x.delivered_at,
        'released_at', x.released_at,
        'charged_amount', x.charged_amount,
        -- NEW IN 265: the product's photo, for the square left of the name.
        'photo_path', (select pr.photo_path from public.products pr where pr.id = x.product_id)
      ) order by x.created_at, x.id)
      from public.layaway_lines x
      where x.layaway_id = l.id
    ), '[]'::json),
    'payments', coalesce((
      select json_agg(json_build_object(
        'id', p.id,
        'currency', p.currency,
        'amount', p.amount,
        'entry_currency', p.entry_currency,
        'entry_amount', p.entry_amount,
        'payment_method', p.payment_method,
        'photo_path', p.photo_path,
        'description', p.description,
        'is_initial', p.is_initial,
        'created_at', p.created_at
      ) order by p.created_at, p.id)
      from public.layaway_payments p
      where p.layaway_id = l.id
    ), '[]'::json),
    'installments', coalesce((
      select json_agg(json_build_object(
        'number', i.number,
        'due_date', i.due_date,
        'currency', i.currency,
        'amount', i.amount
      ) order by i.number, i.currency)
      from public.layaway_installments i
      where i.layaway_id = l.id
        and i.superseded_at is null
    ), '[]'::json),
    'retentions', coalesce((
      select json_agg(json_build_object(
        'currency', r.currency,
        'percent', r.percent,
        'amount', r.amount,
        'entry_currency', r.entry_currency,
        'entry_amount', r.entry_amount
      ))
      from public.layaway_retentions r
      where r.layaway_id = l.id
    ), '[]'::json),
    'sale_ids', coalesce((
      select json_agg(s.id order by s.created_at, s.id)
      from public.sales s
      where s.layaway_id = l.id
        and s.deleted_at is null
    ), '[]'::json),
    'cancellations', coalesce((
      select json_agg(json_build_object(
        'currency', k.currency,
        'held', k.held,
        'refunded', k.refunded,
        'retained', k.retained,
        'to_fiados', k.to_fiados,
        'to_credit', k.to_credit
      ))
      from public.layaway_cancellations k
      where k.layaway_id = l.id
    ), '[]'::json)
  )
  from public.layaways l
  where l.id = p_layaway_id;
$$;

-- get_shared_balance: body of 271, plus `usd_eur_decimals` on each movement and cash sale.
create or replace function public.get_shared_balance(p_token text, p_limit int default 50)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client public.clients%rowtype;
  v_business text;
  v_owner_whatsapp text;
  v_owner_logo_path text;
  v_payment_info text;
  v_movements json;
  -- LAS VENTAS PAGADAS ENTERAS y cuántas hay en total. Ver la cabecera.
  v_contado json;
  v_contado_total int;
  v_movement_total int;
  v_balance numeric(14, 4);
  v_balance_usd numeric(14, 4);
  v_balance_eur numeric(14, 4);
  v_owner_country text;
  v_settings public.owner_exchange_settings%rowtype;
  v_bcv_usd numeric;
  v_bcv_eur numeric;
  v_fiado_ids uuid[];
  v_cargo_ids uuid[];
  v_fiados json;
  v_abonos json;
begin
  select c.* into v_client
  from public.share_links sl
  join public.clients c on c.id = sl.client_id
  where sl.token = p_token;

  if not found then
    return null;
  end if;

  insert into public.link_opens (client_id, opened_date)
  values (v_client.id, current_date)
  on conflict (client_id, opened_date) do update
    set read_at = null,
        opened_at = now();

  select business_name, whatsapp, logo_path, payment_info, country
    into v_business, v_owner_whatsapp, v_owner_logo_path, v_payment_info, v_owner_country
  from public.owners where id = v_client.owner_id;

  select count(*) into v_movement_total
  from public.movements
  where client_id = v_client.id and deleted_at is null;

  select json_agg(
    json_build_object(
      'id', m.id,
      'type', m.type,
      'amount', m.amount,
      'currency', m.currency,
      'description', m.description,
      'running_balance', m.running_balance,
      'needs_review', m.needs_review,
      'transaction_code', m.transaction_code,
      'plazo_dias', m.plazo_dias,
      'cuotas', m.cuotas,
      'cuota_days', m.cuota_days,
      'is_old_debt', m.is_old_debt,
      -- NEW IN 278: the decimals its sale was made with. Null without a sale.
      'usd_eur_decimals', (select s.usd_eur_decimals from public.sales s where s.id = m.sale_id),
      -- MIGRATION 185. Both are built field by field here, so a column this
      -- function does not name does not exist for the client.
      'paid_with_credit', m.paid_with_credit,
      'devolucion', case when m.type = 'return' then (
        select json_build_object(
          'product_name', r.product_name,
          'quantity', r.quantity,
          'unit_price', r.unit_price,
          'amount', r.amount,
          'to_own', r.to_own,
          'to_fiados', r.to_fiados,
          'to_credit', r.to_credit,
          'to_cash', r.to_cash,
          'charge_movement_id', r.charge_movement_id,
          -- MIGRATION 214: how the cash went back, as the owner sees it.
          'refund_method', r.refund_method,
          -- MIGRATION 186: a return of a cash sale has no fiado to link back
          -- to, so its detail links to the sale.
          'sale_id', r.sale_id
        )
        from public.sale_returns r
        where r.id = m.payment_group_id
      ) end,
      'applies_to_movement_id', m.applies_to_movement_id,
      'photo_path', m.photo_path,
      -- MIGRATION 214: how an abono was paid. The client sees it as the owner does (owner's
      -- decision of 2026-11-17, «Sí, igual que el dueño»).
      'payment_method', m.payment_method,
      -- And how what was paid at the moment of the purchase came in, when every payment of this
      -- book used the same method. Two methods have no single honest answer, and null draws none.
      'abono_inicial_metodo', (
        select case when count(distinct sp.payment_method) = 1 and count(*) = count(sp.payment_method)
                    then min(sp.payment_method) end
        from public.sale_payments sp
        where sp.sale_id = m.sale_id
          and coalesce(sp.currency, 'COP') = coalesce(m.currency, 'COP')
      ),
      -- THE NEW ONE. What was paid on the spot when this fiado was registered,
      -- summed over that sale's payments. Zero when there is no sale, no
      -- payment, or the movement is itself a payment -- see the header: zero
      -- is a value here, and the screen draws it.
      -- CHANGED IN 140: ONLY THE PAYMENTS IN THIS MOVEMENT'S OWN BOOK.
      -- The `coalesce(..., 'COP')` on both sides is the same normalization
      -- this function already uses for the sale's lines: `sale_payments`
      -- writes the Colombian book as 'COP' and `movements` writes it NULL.
      'abono_inicial', coalesce(
        (
          select sum(sp.amount)
          from public.sale_payments sp
          where sp.sale_id = m.sale_id
            and coalesce(sp.currency, 'COP') = coalesce(m.currency, 'COP')
        ),
        0
      ),
      -- LOS BOLÍVARES QUE EL TENDERO TECLEÓ AL COMPRAR, cuando los tecleó así.
      --
      -- Mandan sobre `abono_inicial × la tasa`, que es una reconversión y
      -- devuelve otra cifra: Bs. 1.000 entregados al registrar la venta salían
      -- como «Bs. 1.003,02». Regla crítica del 2026-10-24 en CLAUDE.md.
      --
      -- SOLO SI TODOS LOS PAGOS DE ESE LIBRO se teclearon en bolívares: con uno
      -- en bolívares y otro en divisa no hay una cifra tecleada que describa la
      -- suma, y entonces vale más la conversión, que al menos es coherente. Es
      -- la misma regla que ya aplican la fila de contado y la pantalla del
      -- tendero.
      'abono_inicial_bs', (
        select case
                 when count(*) > 0
                  and count(*) = count(*) filter (
                        where sp.entry_currency = 'VES' and sp.entry_amount is not null
                      )
                 then round(sum(sp.entry_amount), 4)
               end
        from public.sale_payments sp
        where sp.sale_id = m.sale_id
          and coalesce(sp.currency, 'COP') = coalesce(m.currency, 'COP')
      ),
      'rate_mode_used', m.rate_mode_used,
      'exchange_rate_used', m.exchange_rate_used,
      'official_bcv_rate_at_time', m.official_bcv_rate_at_time,
      'entry_currency', m.entry_currency,
      'entry_amount', m.entry_amount,
      'rate_usd_at_time', m.rate_usd_at_time,
      'rate_eur_at_time', m.rate_eur_at_time,
      'created_at', m.created_at,
      -- THE NEW ONE IN 132. What this fiado still owes, so the client's
      -- history can keep making sense once the abonos stop being listed.
      -- Null for a payment: a payment owes nothing, and zero would read as
      -- «settled», which is a statement about a debt.
      'pending',
        case when m.type = 'charge' then coalesce(oc.pending, 0) end,
      -- QUE SE LLEVO -- migracion 139. Las lineas de la venta de la que nacio
      -- este movimiento, SOLO LAS DE SU MONEDA. El porque del filtro y los
      -- bordes estan en la cabecera.
      'productos', coalesce(
        (
          select json_agg(
            json_build_object(
              'name', sl.name,
              'quantity', sl.quantity,
              'unit_price', sl.unit_price,
              -- NEW IN 232: the promotion the line carried (migration 231), for the struck price.
              'list_price', sl.list_price,
              'promo_percent', sl.promo_percent,
              -- MIGRATION 249: the product's cover, so the client's line draws the same square
              -- the owner's does. Copied from 249 so the order of the two does not matter.
              'photo_path', (select p.photo_path from public.products p where p.id = sl.product_id),
              -- NEW IN 271: the bolívares typed for a sale with no product, shown as typed.
              'entry_currency', sl.entry_currency,
              'entry_amount', sl.entry_amount,
              -- MIGRATION 185: how many units came back, so the client's card
              -- marks the same line the owner's does.
              'devuelto', coalesce((
                select sum(r.quantity)
                from public.sale_returns r
                where r.sale_line_id = sl.id and r.deleted_at is null
              ), 0)
            ) order by sl.name
          )
          from public.sale_lines sl
          where sl.sale_id = m.sale_id
            and coalesce(sl.currency, 'COP') = coalesce(m.currency, 'COP')
        ),
        '[]'::json
      )
    ) order by m.created_at asc
  )
  into v_movements
  from (
    select *
    from public.movements
    where client_id = v_client.id and deleted_at is null
    order by created_at desc
    limit p_limit
  ) m
  -- THE SAME SOURCE THE OWNER'S SCREEN USES. `get_open_charges_for_client`
  -- is the only thing that knows what each fiado still owes; the row's own
  -- `running_balance` is the client's balance in that book, which is a
  -- different number and the one that stops being explainable here.
  --
  -- LEFT JOIN, and the missing rows are the answer, not a gap: a charge that
  -- is not among the open ones is fully paid, so `coalesce(..., 0)` is what
  -- marks it settled. An inner join would drop every paid fiado from the
  -- client's history, which is the opposite of what this is for.
  left join public.get_open_charges_for_client(v_client.id) oc
    on oc.movement_id = m.id;

  -- THE SAME WINDOW, ASKED AGAIN, AND IT HAS TO BE IDENTICAL: a different
  -- `limit` here would resolve cards for movements that are not on the page
  -- and miss the ones that are.
  select
    array_agg(m.applies_to_movement_id) filter (where m.applies_to_movement_id is not null),
    array_agg(m.id) filter (where m.type = 'charge')
  into v_fiado_ids, v_cargo_ids
  from (
    select *
    from public.movements
    where client_id = v_client.id and deleted_at is null
    order by created_at desc
    limit p_limit
  ) m;

  if v_fiado_ids is not null and array_length(v_fiado_ids, 1) > 0 then
    select json_object_agg(f.id, json_build_object(
      'movement_id', f.id,
      'sale_id', f.sale_id,
      'fecha', f.created_at,
      'currency', f.currency,
      'amount', f.amount,
      'pending', coalesce(a.pending, 0),
      'transaction_code', f.transaction_code,
      'plazo_dias', f.plazo_dias,
      'cuotas', f.cuotas,
      'cuota_days', f.cuota_days,
      'description', f.description
    ))
    into v_fiados
    from public.movements f
    left join (
      select oc.movement_id, oc.pending
      from public.get_open_charges_for_client(v_client.id) oc
    ) a on a.movement_id = f.id
    where f.client_id = v_client.id
      and f.deleted_at is null
      and f.type = 'charge'
      and f.id = any(v_fiado_ids);
  end if;

  if v_cargo_ids is not null and array_length(v_cargo_ids, 1) > 0 then
    select json_object_agg(x.applies_to_movement_id, x.lista) into v_abonos
    from (
      select
        p.applies_to_movement_id,
        json_agg(json_build_object(
          'transaction_code', p.transaction_code,
          'entry_currency', p.entry_currency,
          'entry_amount', p.entry_amount,
          'movement_id', p.id,
          'fecha', p.created_at,
          'currency', p.currency,
          'amount', p.amount,
          'description', p.description,
          'payment_method', p.payment_method,
          -- THE NEW ONE IN 133: the rate this payment sealed, so the client's
          -- card can print «Bs. … al día del abono» the way the owner's does.
          -- Null for a Colombian business and for anything older than sealing,
          -- and the card simply draws no line then.
          'exchange_rate_used', p.exchange_rate_used,
          -- MIGRATION 185: a return that reached this fiado is listed with
          -- its abonos, under its own name. It is not money that came in.
          'tipo', p.type
        ) order by p.created_at desc) as lista
      from public.movements p
      where p.client_id = v_client.id
        and p.deleted_at is null
        and p.type in ('payment', 'return')
        and p.amount > 0
        and p.applies_to_movement_id = any(v_cargo_ids)
      group by p.applies_to_movement_id
    ) x;
  end if;

  -- ── LAS VENTAS DE CONTADO ────────────────────────────────────────────
  --
  -- One row per (sale, book) that has payments in that book and NO live
  -- charge in it. The same rule `filasDeContado` applies on the owner's
  -- side, written again here because this function builds its JSON field by
  -- field and a column it does not name does not exist for the client.
  --
  -- THE JOIN KEY IS THE NORMALISED BOOK, never the raw column: the sale
  -- tables spell the Colombian book 'COP' and `movements` spells it NULL.
  -- The header explains what skipping that costs.
  with pagos as (
    select
      s.id as sale_id,
      s.transaction_code,
      s.created_at,
      -- NEW IN 278: the decimals the sale was made with.
      s.usd_eur_decimals,
      -- NORMALISED TO THE LEDGER'S SPELLING, see the header. Grouping by the
      -- raw `sp.currency` would put a Colombian sale in a 'COP' bucket that
      -- nothing downstream can match.
      case when sp.currency in ('USD', 'EUR') then sp.currency end as currency,
      sum(sp.amount) as amount,
      -- Only when every payment of that book was typed the same way; mixing
      -- forms has no single honest figure and the screen falls back to what
      -- was stored. Same rule as the owner's screen.
      case when count(distinct coalesce(sp.entry_currency, sp.currency)) = 1
           then min(coalesce(sp.entry_currency, sp.currency)) end as entry_currency,
      case when count(distinct coalesce(sp.entry_currency, sp.currency)) = 1
           then sum(coalesce(sp.entry_amount, sp.amount)) end as entry_amount,
      min(sp.rate_used) as rate_used,
      min(sp.description) filter (where sp.description is not null and sp.description <> '') as description,
      -- MIGRATION 214, the same rule as `abono_inicial_metodo`: one method for every payment of
      -- that book, or none.
      case when count(distinct sp.payment_method) = 1 and count(*) = count(sp.payment_method)
           then min(sp.payment_method) end as payment_method
    from public.sales s
    join public.sale_payments sp on sp.sale_id = s.id
    where s.client_id = v_client.id and s.deleted_at is null
    group by s.id, s.transaction_code, s.created_at, s.usd_eur_decimals, case when sp.currency in ('USD', 'EUR') then sp.currency end
  ),
  cargos as (
    select m.sale_id, coalesce(m.currency, '') as moneda
    from public.movements m
    where m.client_id = v_client.id
      and m.type = 'charge'
      and m.sale_id is not null
      and m.deleted_at is null
  ),
  contado as (
    select p.*
    from pagos p
    where not exists (
      select 1 from cargos c
      where c.sale_id = p.sale_id and c.moneda = coalesce(p.currency, '')
    )
  )
  select
    (select count(*) from contado),
    (
      select json_agg(x order by x.created_at desc)
      from (
        select
          c.sale_id,
          c.transaction_code,
          c.created_at,
          c.usd_eur_decimals,
          c.currency,
          c.amount,
          c.entry_currency,
          c.entry_amount,
          c.rate_used,
          c.description,
          c.payment_method,
          coalesce(
            (
              select json_agg(json_build_object(
                'name', sl.name,
                'quantity', sl.quantity,
                'unit_price', sl.unit_price,
              -- NEW IN 232: the promotion the line carried (migration 231), for the struck price.
              'list_price', sl.list_price,
              'promo_percent', sl.promo_percent,
                -- MIGRATION 249: the product's cover. Same as the block above.
                'photo_path', (select p.photo_path from public.products p where p.id = sl.product_id),
                -- NEW IN 271: the bolívares typed for a sale with no product. Same as above.
                'entry_currency', sl.entry_currency,
                'entry_amount', sl.entry_amount,
                -- MIGRATION 186: the same mark a fiado's lines carry.
                'devuelto', coalesce((
                  select sum(r.quantity)
                  from public.sale_returns r
                  where r.sale_line_id = sl.id and r.deleted_at is null
                ), 0)
              ) order by sl.name)
              from public.sale_lines sl
              where sl.sale_id = c.sale_id
                -- Same normalisation as the payments: `sale_lines` spells the
                -- Colombian book 'COP' and `c.currency` now holds NULL for it.
                and coalesce(case when sl.currency in ('USD', 'EUR') then sl.currency end, '')
                    = coalesce(c.currency, '')
            ),
            '[]'::json
          ) as lineas
        from contado c
        order by c.created_at desc
        limit p_limit
      ) x
    )
  into v_contado_total, v_contado;

  select coalesce(balance, 0), coalesce(balance_usd, 0), coalesce(balance_eur, 0)
    into v_balance, v_balance_usd, v_balance_eur
  from public.client_summary_all where client_id = v_client.id;

  if v_owner_country = 'VE' then
    select * into v_settings from public.owner_exchange_settings where owner_id = v_client.owner_id;
    select r.usd, r.eur into v_bcv_usd, v_bcv_eur from public.get_current_bcv_rate() r;
  end if;

  return json_build_object(
    'business_name', v_business,
    'owner_whatsapp', v_owner_whatsapp,
    'owner_logo_path', v_owner_logo_path,
    'client_name', v_client.name,
    'has_document_id', (v_client.document_id is not null and trim(v_client.document_id) <> ''),
    'whatsapp_last4', right(coalesce(v_client.whatsapp, ''), 4),
    'balance', coalesce(v_balance, 0),
    'balance_usd', coalesce(v_balance_usd, 0),
    'balance_eur', coalesce(v_balance_eur, 0),
    'movements', coalesce(v_movements, '[]'::json),
    'movement_total', coalesce(v_movement_total, 0),
    'ventas_de_contado', coalesce(v_contado, '[]'::json),
    'contado_total', coalesce(v_contado_total, 0),
    'fiados_abonados', coalesce(v_fiados, '{}'::json),
    'abonos_por_fiado', coalesce(v_abonos, '{}'::json),
    'owner_country', v_owner_country,
    'rate_mode', v_settings.rate_mode,
    'current_bcv_usd', v_bcv_usd,
    'current_bcv_eur', v_bcv_eur,
    'custom_rate_usd', v_settings.custom_rate_usd,
    'custom_rate_eur', v_settings.custom_rate_eur
  );
end;
$$;

insert into public.schema_migrations (key, description)
values ('278_usd_eur_decimals_per_business', 'Cada negocio elige 2 o 3 decimales en dólares y euros (owners.usd_eur_decimals, 2 por defecto); ventas, apartados y pedidos guardan los decimales con que se hicieron, y doce funciones los usan')
on conflict (key) do nothing;

commit;
