-- 274 · «Nothing owed» is half a thousandth in dollars and euros, in the database too
--
-- WHY A SECOND FILE. 273 moved the roundings to three decimals and left the tolerances (0,005)
-- on purpose, reading them as one-sided checks that only accept the app's figure. Six of them
-- are not one-sided: they DECIDE something, and the app, which since 2026-12-17 decides the same
-- thing with half a thousandth, now reaches the opposite answer. Found reviewing the layaway
-- code the same day:
--
--   · deliver_layaway: Ana takes her rice and still owes $0,003. The app sends the fiado for
--     $0,003; the database, which calls anything up to $0,005 «nothing owed», refuses it as
--     `fiado_sobra`, and the delivery cannot be registered.
--   · cancel_layaway: a layaway holding $0,003 is in the app's settlement and outside the
--     database's (`moneda_sin_dinero`).
--   · change_layaway_deadline: which installments are already paid is walked with a different
--     margin on each side, so the new calendar the app sends may not add up for the database.
--   · add_layaway_payment: «fully paid» was answered with half a cent; the app shows $0,003 left.
--   · whatsapp_ledger_states and whatsapp_cuotas_candidatas: a debt of $0,003 counted in the app
--     and not in the WhatsApp messages. No refusal, but the message would contradict the screen.
--
-- WHAT IT CHANGES. `public.money_tolerance(currency)`, half of the currency's smallest unit
-- (mirrors `moneyTolerance` in lib/money/decimals.ts), and those six bodies use it. Each body is
-- the latest one (273 for the first two), line for line, with only those comparisons changed.
--
-- WHAT IT STILL LEAVES ALONE: checks that only refuse an amount larger than allowed
-- (movements_guard_insert, registrar_abono_repartido, the payment trigger of 237, the returns
-- guards of 188/189, create_layaway). Half a cent of slack there accepts every figure the app
-- sends, and tightening them adds a way to refuse a legitimate abono for nothing anyone sees.
--
-- ENVIRONMENT: DEV first (vzqppwrwnmlbrxizskdh), after 273. Production at the launch, after 273.
-- Re-runnable: every function keeps its signature and return type.

begin;

create or replace function public.money_tolerance(p_currency text)
returns numeric
language sql
immutable
parallel safe
set search_path = ''
as $$
  select 0.5 / power(10::numeric, public.money_decimals(p_currency));
$$;

comment on function public.money_tolerance(text) is
  'Media unidad mínima de la moneda: por debajo de esto dos montos son el mismo. 0,0005 en dólares y euros, 0,005 en pesos. Espejo de moneyTolerance en lib/money/decimals.ts.';

grant execute on function public.money_tolerance(text) to authenticated, service_role;

-- deliver_layaway: body of 273, with its 0,005 replaced by money_tolerance.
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

  insert into public.sales (owner_id, client_id, created_by, layaway_id)
  values (v_owner, v_layaway.client_id, v_owner, p_layaway_id)
  returning id into v_sale_id;

  for v_currency in
    select distinct l.currency from public.layaway_lines l where l.id = any(p_line_ids)
  loop
    v_book := case when v_currency in ('USD', 'EUR') then v_currency end;

    select sum(round(l.quantity * l.unit_price, public.money_decimals(l.currency))) into v_value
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

      v_line_value := round(v_line.quantity * v_line.unit_price, public.money_decimals(v_line.currency));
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

-- cancel_layaway: body of 273, with its 0,005 replaced by money_tolerance.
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
      select coalesce(sum(round(l.quantity * l.unit_price, public.money_decimals(l.currency))), 0),
             coalesce(sum(round(l.quantity * l.unit_price, public.money_decimals(l.currency))) filter (where l.delivered_at is null), 0)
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

-- add_layaway_payment: body of 237, with its 0,005 replaced by money_tolerance.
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
  where b.remaining > public.money_tolerance(b.currency);

  return query select v_payment_id, v_pending = 0;
end;
$$;

-- change_layaway_deadline: body of 237, with its 0,005 replaced by money_tolerance.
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
    nullif(btrim(p_reason), ''), v_owner
  );

  update public.layaways
     set deadline = p_deadline,
         installments = greatest(1, least(52, v_count))
   where id = p_layaway_id;

  return query select p_layaway_id, v_kept, v_superseded;
end;
$$;

-- whatsapp_ledger_states: body of 205, with its 0,005 replaced by money_tolerance.
create or replace function public.whatsapp_ledger_states(p_owner_id uuid)
returns table (client_id uuid, ledger text, balance numeric, state text)
language sql
stable
security definer
set search_path = public
as $fn$
  select cs.client_id,
         b.ledger,
         b.balance::numeric,
         case
           when b.plazo is not null and b.due is not null and b.due < now() then 'overdue'
           when b.plazo is not null and b.due is not null and b.due <= now() + interval '7 days' then 'due_soon'
         end
    from public.client_summary cs
    join public.owners o on o.id = cs.owner_id
   cross join lateral (values
     ('COP', cs.balance,     cs.worst_unpaid_charge_plazo_dias_cop, cs.worst_unpaid_charge_due_at_cop),
     ('USD', cs.balance_usd, cs.worst_unpaid_charge_plazo_dias_usd, cs.worst_unpaid_charge_due_at_usd),
     ('EUR', cs.balance_eur, cs.worst_unpaid_charge_plazo_dias_eur, cs.worst_unpaid_charge_due_at_eur)
   ) as b (ledger, balance, plazo, due)
   where cs.owner_id = p_owner_id
     -- Half a unit is not a debt, per currency: the same rule as `HOLGURA` in
     -- lib/estado-del-plazo.ts (0,0005 in dollars and euros since 273/274, 0,005 in pesos).
     and b.balance > public.money_tolerance(b.ledger)
     -- A Venezuelan business keeps dollars and euros; a Colombian one, pesos. The same split
     -- `porCobrar` in lib/whatsapp/cartera-summary.ts has always made.
     and case when o.country = 'VE' then b.ledger in ('USD', 'EUR') else b.ledger = 'COP' end;
$fn$;

-- whatsapp_cuotas_candidatas: body of 257, with its 0,005 replaced by money_tolerance.
create or replace function public.whatsapp_cuotas_candidatas()
returns table (
  movement_id uuid,
  client_id uuid,
  owner_id uuid,
  created_at timestamptz,
  amount numeric,
  currency text,
  plazo_dias int,
  cuotas int,
  pendiente numeric,
  business_name text,
  country text,
  is_flagged boolean,
  balance numeric,
  balance_usd numeric,
  balance_eur numeric,
  ultimo_aviso timestamptz,
  phone text,
  cuota_days int[]
)
language sql
stable
security definer
set search_path = public
as $fn$
  select
    mv.id,
    mv.client_id,
    cl.owner_id,
    mv.created_at,
    mv.amount,
    mv.currency,
    mv.plazo_dias,
    mv.cuotas,
    coalesce(op.pending, 0) as pendiente,
    o.business_name,
    o.country,
    coalesce(c.is_flagged, false) as is_flagged,
    cl.balance,
    cl.balance_usd,
    cl.balance_eur,
    (
      select max(ws.sent_at)
      from public.whatsapp_sends ws
      where ws.owner_id = cl.owner_id
        and ws.audience = 'client'
        and ws.reminder is true
        and ws.ok is not false
        and ws.template in ('installment_due_soon', 'overdue_debt_warning', 'layaway_installment_due')
        and (
          ws.client_id = mv.client_id
          or ws.recipient = public.normalize_whatsapp_phone(c.whatsapp)
        )
    ) as ultimo_aviso,
    public.normalize_whatsapp_phone(c.whatsapp) as phone,
    mv.cuota_days
  from public.movements mv
  join public.clients c on c.id = mv.client_id
  join public.client_summary_all cl on cl.client_id = mv.client_id
  join public.owners o on o.id = cl.owner_id
  left join lateral (
    select oc.pending
    from public.get_open_charges_for_client(mv.client_id) oc
    where oc.movement_id = mv.id
  ) op on true
  where mv.type = 'charge'
    and mv.deleted_at is null
    and mv.plazo_dias is not null
    and mv.plazo_dias > 0
    and mv.created_at + (interval '1 day' * (mv.plazo_dias + 16)) >= now()
    and cl.trashed_at is null
    and cl.deleted_at is null
    and (case mv.currency
           when 'USD' then cl.balance_usd
           when 'EUR' then cl.balance_eur
           else cl.balance
         end) > 0
    and public.normalize_whatsapp_phone(c.whatsapp) is not null
    and public.client_accepts_whatsapp(mv.client_id)
    and public.owner_puede_escribir(cl.owner_id)
    and coalesce(op.pending, 0) > public.money_tolerance(mv.currency);
$fn$;

insert into public.schema_migrations (key, description)
values ('274_money_tolerance', 'Tolerancia de «nada pendiente» por moneda (0,0005 en dólares y euros): money_tolerance() y seis funciones del apartado y de WhatsApp')
on conflict (key) do nothing;

commit;
