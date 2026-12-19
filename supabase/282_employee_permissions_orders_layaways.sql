-- 282 · PL-52 phase 2, block «Pedidos y apartados»: what an employee may write about ORDERS and
-- LAYAWAYS. Plan ../docs/EMPLEADOS-PLAN.md, sections 4 and 9.
--
-- For an owner nothing changes: member_can() answers yes to him, current_owner_id() is his own id
-- and the author is still himself.
--
--   · AN ORDER: «Registrar pedidos» seals it and takes products off it; «Descartar pedidos»
--     discards it and brings it back. One row, two permissions, so a trigger looks at WHICH
--     columns change. What the customer wrote is nobody's to change here, and neither is
--     deleting or inventing an order.
--   · A LAYAWAY is only written through these seven functions (236 gave the tables no write
--     grants). They ask for the permission, and write down who did it instead of the owner.
--   · THE TWO BACK DOORS TO A FIADO are closed here as well as in the app: delivering a layaway
--     that is not fully covered leaves a debt, so it also asks for «Fiados»; setting aside an
--     order also asks for «Registrar pedidos».
--
-- WHO DISCARDED AND WHO DELETED is written by the database (`discarded_by`, `deleted_by`), so the
-- notices of phase 3 can say «Luis» (D12). Rows from before today have nobody: it was the owner.
--
-- `undo_new_client`: a client created a moment ago for a sale or an old debt that failed leaves
-- with it. An employee never deletes clients (277), so the server does it for him, and only with
-- a client he has just created and that nothing hangs from.
--
-- The function bodies were read from DEV's catalog on 2026-12-19 and match the repo's last
-- versions (238, 239, 274, 278). Same signatures, so create or replace is enough and their grants
-- stay. Safe to re-run.

begin;

alter table public.catalog_orders add column if not exists discarded_by uuid;
alter table public.layaways add column if not exists deleted_by uuid;

-- ── ORDERS ───────────────────────────────────────────────────────────────────
drop policy if exists "owners update own catalog orders" on public.catalog_orders;
create policy "owners update own catalog orders" on public.catalog_orders
  for update to authenticated
  using (owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.member_can('orders.register')) or (select public.member_can('orders.discard'))))
  with check (owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.member_can('orders.register')) or (select public.member_can('orders.discard'))));

drop policy if exists "owners update own catalog order items" on public.catalog_order_items;
create policy "owners update own catalog order items" on public.catalog_order_items
  for update to authenticated
  using (exists (select 1 from public.catalog_orders o
                  where o.id = catalog_order_items.order_id and o.owner_id = (select public.current_owner_id()))
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.member_can('orders.register')))
  with check (exists (select 1 from public.catalog_orders o
                  where o.id = catalog_order_items.order_id and o.owner_id = (select public.current_owner_id()))
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.member_can('orders.register')));

create or replace function public.catalog_orders_guard_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_missing text;
  v_allowed text[] := array['status', 'registered_at', 'sale_id', 'discarded_at', 'discarded_by', 'restored_at'];
begin
  -- Who discarded it, whoever it was. Never taken from the request.
  if new.status = 'discarded' and old.status is distinct from 'discarded' then
    new.discarded_by := auth.uid();
  elsif new.status is distinct from 'discarded' then
    new.discarded_by := null;
  else
    new.discarded_by := old.discarded_by;
  end if;

  -- The server, the customer sending an order and the owner are not an employee of this shop.
  if auth.uid() is null or public.is_business_owner()
     or old.owner_id is distinct from public.current_owner_id() then
    return new;
  end if;

  if (to_jsonb(new) - v_allowed) is distinct from (to_jsonb(old) - v_allowed) then
    v_missing := 'owner';
  elsif ((new.status = 'discarded') is distinct from (old.status = 'discarded')
         or (new.discarded_at, new.restored_at) is distinct from (old.discarded_at, old.restored_at))
        and not public.member_can('orders.discard') then
    v_missing := 'orders.discard';
  elsif ((new.status = 'registered') is distinct from (old.status = 'registered')
         or (new.registered_at, new.sale_id) is distinct from (old.registered_at, old.sale_id))
        and not public.member_can('orders.register') then
    v_missing := 'orders.register';
  end if;

  if v_missing is not null then
    raise exception 'No tienes permiso para hacer ese cambio en el pedido.'
      using errcode = '42501', detail = v_missing;
  end if;
  return new;
end;
$fn$;
revoke execute on function public.catalog_orders_guard_member() from public, anon, authenticated;
drop trigger if exists catalog_orders_guard_member on public.catalog_orders;
create trigger catalog_orders_guard_member before update on public.catalog_orders
  for each row execute function public.catalog_orders_guard_member();

-- ── A CLIENT THAT WAS ONLY HALF CREATED ──────────────────────────────────────
create or replace function public.undo_new_client(p_owner uuid, p_client uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
begin
  delete from public.clients c
   where c.id = p_client and c.owner_id = p_owner and not c.is_walk_in
     and c.created_at > now() - interval '10 minutes'
     and not exists (select 1 from public.movements m where m.client_id = c.id)
     and not exists (select 1 from public.sales s where s.client_id = c.id)
     and not exists (select 1 from public.layaways l where l.client_id = c.id);
  return found;
end;
$fn$;
revoke execute on function public.undo_new_client(uuid, uuid) from public, anon, authenticated;
grant execute on function public.undo_new_client(uuid, uuid) to service_role;

-- ── LAYAWAYS ─────────────────────────────────────────────────────────────────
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
as $fn$
#variable_conflict use_column
declare
  -- The OUT names above are also column names (`layaway_lines.layaway_id`,
  -- `layaways.transaction_code`). Without the line above every query below
  -- that names them fails with «column reference is ambiguous».
  v_owner uuid := public.current_owner_id();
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
  if not public.member_can('layaways.create')
     or (p_catalog_order_id is not null and not public.member_can('orders.register')) then
    raise exception 'sin_permiso' using errcode = 'P0001';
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
    p_catalog_order_id, nullif(btrim(p_description), ''), p_photo_path, auth.uid()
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
      auth.uid()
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
$fn$;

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
as $fn$
#variable_conflict use_column
declare
  v_owner uuid := public.current_owner_id();
  v_payment_id uuid;
  v_pending int;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.member_can('layaways.create') then
    raise exception 'sin_permiso' using errcode = 'P0001';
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
    p_payment_method, p_photo_path, nullif(btrim(p_description), ''), auth.uid()
  )
  returning id into v_payment_id;

  select count(*) into v_pending
  from public.layaway_book(p_layaway_id) b
  where b.remaining > public.money_tolerance(b.currency);

  return query select v_payment_id, v_pending = 0;
end;
$fn$;

create or replace function public.deliver_layaway(
  p_layaway_id uuid,
  p_line_ids uuid[],
  p_charges jsonb default '[]'::jsonb
)
returns table (sale_id uuid, fully_delivered boolean, charge_ids uuid[])
language plpgsql
security definer
set search_path = public
as $fn$
#variable_conflict use_column
declare
  v_owner uuid := public.current_owner_id();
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
  if not public.member_can('layaways.manage') then
    raise exception 'sin_permiso' using errcode = 'P0001';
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
  values (v_owner, v_layaway.client_id, auth.uid(), p_layaway_id, v_layaway.usd_eur_decimals)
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
    -- What the payments do not cover is a fiado, and giving credit is its own permission.
    if v_owed > public.money_tolerance(v_currency) and not public.member_can('sales.credit') then
      raise exception 'sin_permiso' using errcode = 'P0001';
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
        v_layaway.client_id, auth.uid(), 'charge', v_owed, v_book,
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
$fn$;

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
as $fn$
#variable_conflict use_column
declare
  v_owner uuid := public.current_owner_id();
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
  if not public.member_can('layaways.manage') then
    raise exception 'sin_permiso' using errcode = 'P0001';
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
        v_layaway.client_id, auth.uid(), 'return', v_credit, v_book, 'manual', v_group, p_layaway_id
      )
      returning id into v_movement_id;
      v_movement_ids := v_movement_ids || v_movement_id;

      for v_fiado in select * from jsonb_array_elements(coalesce(v_item->'fiados', '[]'::jsonb)) loop
        insert into public.movements (
          client_id, created_by, type, amount, currency, source,
          applies_to_movement_id, payment_group_id, layaway_id
        )
        values (
          v_layaway.client_id, auth.uid(), 'return', (v_fiado->>'amount')::numeric, v_book, 'manual',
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
      case when v_refunded > 0 then v_method end, v_group, auth.uid()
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
$fn$;

create or replace function public.change_layaway_deadline(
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
as $fn$
#variable_conflict use_column
declare
  v_owner uuid := public.current_owner_id();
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
  if not public.member_can('layaways.manage') then
    raise exception 'sin_permiso' using errcode = 'P0001';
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
      if v_running - v_paid_after_initial <= public.money_tolerance(v_currency) then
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
    nullif(btrim(p_reason), ''), auth.uid()
  );

  update public.layaways
     set deadline = p_deadline,
         installments = greatest(1, least(52, v_count))
   where id = p_layaway_id;

  return query select p_layaway_id, v_kept, v_superseded;
end;
$fn$;

create or replace function public.trash_layaway(p_layaway_id uuid, p_discard_added uuid[] default null)
returns table (layaway_id uuid, stock_returned boolean)
language plpgsql
security definer
set search_path = public
as $fn$
#variable_conflict use_column
declare
  v_owner uuid := public.current_owner_id();
  v_layaway public.layaways%rowtype;
  v_returned int := 0;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.member_can('layaways.manage') then
    raise exception 'sin_permiso' using errcode = 'P0001';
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

    -- «ELIMINAR PRODUCTO» ONLY FOR A LINE STILL SET ASIDE THAT ADDED UNITS: the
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

    -- Owner, 2026-12-02: its products add back to the stock.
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
    get diagnostics v_returned = row_count;

    update public.layaway_lines
       set released_at = now()
     where layaway_id = p_layaway_id and delivered_at is null and released_at is null;
  end if;

  update public.layaways set deleted_at = now(), deleted_by = auth.uid() where id = p_layaway_id;

  return query select p_layaway_id, v_returned > 0;
end;
$fn$;

create or replace function public.restore_layaway(p_layaway_id uuid)
returns table (layaway_id uuid, added jsonb)
language plpgsql
security definer
set search_path = public
as $fn$
#variable_conflict use_column
declare
  v_owner uuid := public.current_owner_id();
  v_layaway public.layaways%rowtype;
  v_line record;
  v_available numeric(14, 3);
  v_added numeric(14, 3);
  v_report jsonb := '[]'::jsonb;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.member_can('layaways.manage') then
    raise exception 'sin_permiso' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  select * into v_layaway from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is not null
   for update;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;

  if v_layaway.status = 'open' then
    for v_line in
      select l.* from public.layaway_lines l
      where l.layaway_id = p_layaway_id
        and l.released_at is not null and l.delivered_at is null
      order by l.created_at, l.id
    loop
      v_available := null;
      if v_line.product_id is not null then
        select stock_opening into v_available from public.products
         where id = v_line.product_id
         for update;
      end if;

      if v_available is null then
        update public.layaway_lines
           set released_at = null, stock_taken = null, stock_added = null
         where id = v_line.id;
      else
        v_added := greatest(v_line.quantity - v_available, 0);
        update public.products
           set stock_opening = v_available + v_added - v_line.quantity,
               updated_at = now()
         where id = v_line.product_id;
        update public.layaway_lines
           set released_at = null, stock_taken = v_line.quantity, stock_added = v_added
         where id = v_line.id;
        if v_added > 0 then
          v_report := v_report || jsonb_build_object('name', v_line.name, 'added', v_added);
        end if;
      end if;
    end loop;
  end if;

  update public.layaways set deleted_at = null, deleted_by = null where id = p_layaway_id;

  return query select p_layaway_id, v_report;
end;
$fn$;

insert into public.schema_migrations (key, description)
values (
  '282_employee_permissions_orders_layaways',
  'PL-52 fase 2, bloque Pedidos y apartados: lo que un empleado puede guardar de pedidos y apartados, cada cosa con su permiso, y quién descartó un pedido o eliminó un apartado. Entregar un apartado que deja deuda pide además el permiso de fiados. Para el dueño no cambia nada.'
)
on conflict (key) do nothing;

commit;
