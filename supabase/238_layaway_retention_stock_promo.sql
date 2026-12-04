-- ===========================================================================
-- 238 · LAYAWAYS, STAGE 3: THE RETENTION PER CURRENCY, THE STOCK THAT WAS
-- MISSING, AND THE LAYAWAY CHANNELS OF A PROMOTION (CT-186)
--
-- Owner's decisions of 2026-12-03, all in ../docs/APARTADO-PLAN.md
-- («Decisiones de la etapa 3») and the first one also in CT-187:
--
--   1. THE RETENTION IS A PERCENTAGE OF THE TOTAL, not of what was paid
--      («Vamos con B»), and both the percentage and the amount are stored
--      («Guardemos tanto porcentaje como monto»). It is mandatory: the screen
--      starts empty and offers «Devolver todo lo abonado», 5 % to 30 % and
--      «Otro monto».
--   2. «OTRO MONTO» IS ONE AMOUNT PER CURRENCY, typed in that currency or in
--      bolívares: «App debe permitir agregar moneda por separada, incluso en
--      bolívares y hacer la conversión a la moneda respectiva entre euros y
--      dólares». So the single `layaways.retention_percent` becomes one row per
--      currency in `layaway_retentions`, each with its own percentage.
--   3. SETTING ASIDE WHAT IS NOT ON THE SHELF ADDS IT TO THE STOCK FIRST:
--      «el sistema debería hacer el registro de ese producto en inventario, es
--      decir, sumarlo para que cuando registre los 5 que mencionas en tu
--      ejemplo sean realmente 6 con el que apartó». This displaces D4 («avisa y
--      decide el tendero») and the clamp of 236. Each line remembers how much
--      it added (`stock_added`), because cancelling asks «¿Devolver este
--      producto a tu inventario?» with [Devolver a inventario] and [Eliminar
--      producto], and «Eliminar» must take back only what was added.
--   4. A PROMOTION SAYS WHETHER IT REACHES LAYAWAYS, like its other channels:
--      «Al crear la promoción debería poder seleccionarse si también aplica
--      para el sistema de apartado, igual que la selección de canales». Two
--      switches, «Registro apartado» under the catalogue and «Ventas en
--      apartado», approved that day. Promotions that already exist start with
--      both OFF: their owner never decided to discount a layaway.
--
-- Layaways are not in production: 236 and 237 exist only in the dev branch,
-- so the column dropped here held only test data, which is carried over.
--
-- Re-runnable: every function that changes its argument list drops BOTH
-- signatures (CLAUDE.md, «A migration must survive being re-run»), and the
-- data carry-over only runs while the old column exists.
-- Order: 236, 237, then this one. Needs 232 (promotion channels).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. THE RETENTION, ONE ROW PER CURRENCY
--
-- `percent` is of that currency's total in the layaway. `amount` is what it
-- means in money, fixed when the layaway is created: 10 % of $60 is $6 from
-- day one. «Devolver todo lo abonado» is a row with 0 and 0 -- an explicit
-- answer, not a missing one, so a layaway without its rows is a bug that
-- `create_layaway` refuses.
--
-- An amount typed in bolívares keeps what was typed and the rate it was
-- converted at (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»):
-- the screen shows «Bs. 500,00», never a reconversion of the dollars.
create table if not exists public.layaway_retentions (
  layaway_id uuid not null references public.layaways (id) on delete cascade,
  currency text not null check (currency in ('USD', 'EUR', 'COP')),
  percent numeric(7, 4) not null check (percent >= 0 and percent <= 100),
  amount numeric(14, 2) not null check (amount >= 0 and amount <= 1e11),
  entry_currency text check (entry_currency is null or entry_currency = 'VES'),
  entry_amount numeric(14, 4) check (entry_amount is null or entry_amount > 0),
  rate_used numeric(18, 8) check (rate_used is null or rate_used > 0),
  created_at timestamptz not null default now(),
  primary key (layaway_id, currency),
  constraint layaway_retentions_entry_shape check (
    (entry_currency is null) = (entry_amount is null)
    and (entry_currency is null) = (rate_used is null)
    -- Bolívares only convert to dollars or euros: a Colombian book never has them.
    and (entry_currency is null or currency in ('USD', 'EUR'))
  )
);

alter table public.layaway_retentions enable row level security;
drop policy if exists "owners read own layaway retentions" on public.layaway_retentions;
create policy "owners read own layaway retentions" on public.layaway_retentions
  for select to authenticated
  using (exists (select 1 from public.layaways l where l.id = layaway_id and l.owner_id = auth.uid()));
grant select on public.layaway_retentions to authenticated;
revoke all on public.layaway_retentions from anon;

-- The test layaways of the dev branch carry over: their single percentage
-- becomes one row per currency, applied to that currency's total. Runs only
-- while the old column exists, so a re-run skips it.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'layaways' and column_name = 'retention_percent'
  ) then
    execute $q$
      insert into public.layaway_retentions (layaway_id, currency, percent, amount)
      select l.id, ln.currency, coalesce(l.retention_percent, 0),
             round(sum(round(ln.quantity * ln.unit_price, 2)) * coalesce(l.retention_percent, 0) / 100, 2)
      from public.layaways l
      join public.layaway_lines ln on ln.layaway_id = l.id
      group by l.id, ln.currency, l.retention_percent
      on conflict (layaway_id, currency) do nothing
    $q$;
    alter table public.layaways drop column retention_percent;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. WHAT A LINE ADDED TO THE STOCK
--
-- NULL = it moved no stock (no product, or a product with no counted
-- quantity). 0 = there was enough. More than 0 = units that were not on the
-- shelf and were added so the whole quantity could be set aside.
alter table public.layaway_lines
  add column if not exists stock_added numeric(14, 3) check (stock_added is null or stock_added >= 0);

comment on column public.layaway_lines.stock_added is
  'CT-186, migration 238. Units added to the product''s stock because they were not on the shelf when set aside (owner''s decision of 2026-12-03). Cancelling with «No volver al inventario» takes them back off instead of returning them.';

-- THE RESERVATION, NOW WHOLE. Same lock and the same «never invent a quantity
-- for a product that has none» as 236 (107: a 0 switches it off in the public
-- catalogue). What changes is the clamp: the shortfall is added first, so the
-- line always takes its whole quantity and `stock_taken = quantity`.
--
-- The stock the product shows right after is the same as with the old clamp
-- (what was there minus what was set aside, never below zero). The difference
-- shows later: Pedro has 0 shoes, María sets 1 aside, 5 arrive and he records
-- them -- he has 5 free and 1 set aside, 6 in all, which is what the owner
-- asked for. With the clamp the layaway held nothing, and delivering it would
-- have taken one of the 5.
create or replace function public.apply_layaway_line_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_available numeric(14, 3);
  v_added numeric(14, 3);
begin
  if new.product_id is null then
    return new;
  end if;

  select stock_opening into v_available
  from public.products
  where id = new.product_id
  for update;

  if v_available is null then
    return new;
  end if;

  v_added := greatest(new.quantity - v_available, 0);

  update public.products
     set stock_opening = v_available + v_added - new.quantity,
         updated_at = now()
   where id = new.product_id;

  update public.layaway_lines
     set stock_taken = new.quantity,
         stock_added = v_added
   where id = new.id;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. CREATING A LAYAWAY, WITH ITS RETENTIONS
--
-- 236's body. What changes: `p_retention_percent numeric` becomes
-- `p_retentions jsonb`, one entry per currency of the lines:
--   [{currency, percent, amount, entry_currency, entry_amount, rate_used}]
-- The server action works the figures out (a preset percentage gives the
-- amount; «Otro monto» gives the percentage); this checks what the database
-- can check by itself: one answer per currency, nothing above the total, the
-- two figures saying the same thing, and bolívares that convert to the amount.
drop function if exists public.create_layaway(uuid, date, int, numeric, text, text, uuid, jsonb, jsonb, jsonb);
drop function if exists public.create_layaway(uuid, date, int, jsonb, text, text, uuid, jsonb, jsonb, jsonb);
create function public.create_layaway(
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

    select coalesce(sum(round(quantity * unit_price, 2)), 0) into v_total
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
         or abs(round(v_entry_amount / v_rate, 2) - v_amount) > 0.01 then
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
    select coalesce(sum(round(quantity * unit_price, 2)), 0) into v_total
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

revoke execute on function public.create_layaway(uuid, date, int, jsonb, text, text, uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.create_layaway(uuid, date, int, jsonb, text, text, uuid, jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. CANCELLING: THE AGREED AMOUNT, AND THE QUESTION ABOUT THE ADDED STOCK
--
-- 237's body. Two changes:
--
--   · THE RETENTION CEILING is the amount agreed for that currency, no longer
--     a percentage of what was paid. After a partial delivery it shrinks in
--     proportion to what is still set aside (edge 20 of the plan: «la
--     retención se calcula solo sobre lo que queda»), and it never passes
--     what the business still holds. María sets aside $60 with $6 agreed and
--     cancels having paid $4: at most $4 stays.
--   · `p_discard_added`: the lines whose shopkeeper answered «Eliminar
--     producto» to «¿Devolver este producto a tu inventario?». Their added
--     units are not returned; what really was on the shelf is. Only lines
--     that added something can be named (the question is not asked for the
--     others).
drop function if exists public.cancel_layaway(uuid, text, boolean, jsonb);
drop function if exists public.cancel_layaway(uuid, text, boolean, jsonb, uuid[]);
create function public.cancel_layaway(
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
      where b.currency = v_item->>'currency' and b.held > v_holgura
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
      -- THE AGREED AMOUNT (238), in proportion to what is still set aside,
      -- and never more than what the business holds.
      select r.amount into v_agreed from public.layaway_retentions r
       where r.layaway_id = p_layaway_id and r.currency = v_book_row.currency;
      select coalesce(sum(round(l.quantity * l.unit_price, 2)), 0),
             coalesce(sum(round(l.quantity * l.unit_price, 2)) filter (where l.delivered_at is null), 0)
        into v_cur_total, v_undelivered
        from public.layaway_lines l
       where l.layaway_id = p_layaway_id and l.currency = v_book_row.currency;
      v_ceiling := least(
        round(coalesce(v_agreed, 0) * v_undelivered / nullif(v_cur_total, 0), 2),
        v_held
      );
      -- Half a cent, like every other ceiling here: a whole cent of tolerance
      -- would let $1.01 through on an agreed $1.00.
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

revoke execute on function public.cancel_layaway(uuid, text, boolean, jsonb, uuid[]) from public, anon;
grant execute on function public.cancel_layaway(uuid, text, boolean, jsonb, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. THE TRASH, WITH THE SAME QUESTION
--
-- 237's body. A layaway with no payments that goes to the trash returns its
-- products like a cancellation does, so it can leave the same phantom unit,
-- and takes the same `p_discard_added`.
drop function if exists public.trash_layaway(uuid);
drop function if exists public.trash_layaway(uuid, uuid[]);
create function public.trash_layaway(p_layaway_id uuid, p_discard_added uuid[] default null)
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

  update public.layaways set deleted_at = now() where id = p_layaway_id;

  return query select p_layaway_id, v_returned > 0;
end;
$$;

revoke execute on function public.trash_layaway(uuid, uuid[]) from public, anon;
grant execute on function public.trash_layaway(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. THE LAYAWAY CHANNELS OF A PROMOTION
--
-- Default FALSE, unlike 232's four: a promotion saved before today never
-- considered layaways (owner, 2026-12-03, «aprobado» to that default).
alter table public.promotions add column if not exists channel_catalog_layaway boolean not null default false;
alter table public.promotions add column if not exists channel_sale_layaway boolean not null default false;
alter table public.promotions drop constraint if exists promotions_some_channel;
alter table public.promotions
  add constraint promotions_some_channel check (
    channel_catalog_cash or channel_catalog_credit or channel_catalog_layaway
    or channel_sale_cash or channel_sale_credit or channel_sale_layaway
  );
comment on column public.promotions.channel_catalog_layaway is
  'CT-186. A catalogue order registered as a layaway keeps the discount. With it on, the customer sees the promotion in the catalogue like the other catalogue channels. Migration 238.';
comment on column public.promotions.channel_sale_layaway is
  'CT-186. A direct sale registered as a layaway (Nueva venta, chip «Apartado») gets the discount. Migration 238.';

-- 6a. Saving, with the two new keys. 232's body; the argument list is unchanged.
drop function if exists public.save_promotion(uuid, text, text, date, date, date, boolean, text, numeric, integer, jsonb);
drop function if exists public.save_promotion(uuid, text, text, date, date, date, boolean, text, numeric, integer, jsonb, jsonb);
create function public.save_promotion(
  p_id uuid,
  p_name text,
  p_banner_path text,
  p_starts_on date,
  p_ends_on date,
  p_extended_until date,
  p_includes_wholesale boolean,
  p_code text,
  p_code_percent numeric,
  p_code_max_uses integer,
  -- [{ "percent": number, "wholesale_percent": number|null, "all_products": bool,
  --    "include": [uuid], "exclude": [uuid] }]
  p_groups jsonb,
  -- { "catalog_cash": bool, "catalog_credit": bool, "catalog_layaway": bool,
  --   "sale_cash": bool, "sale_credit": bool, "sale_layaway": bool }
  p_channels jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid := p_id;
  g jsonb;
  v_group uuid;
  v_pos smallint := 0;
  v_cc boolean := coalesce((p_channels ->> 'catalog_cash')::boolean, false);
  v_cf boolean := coalesce((p_channels ->> 'catalog_credit')::boolean, false);
  v_sc boolean := coalesce((p_channels ->> 'sale_cash')::boolean, false);
  v_sf boolean := coalesce((p_channels ->> 'sale_credit')::boolean, false);
  v_cl boolean := coalesce((p_channels ->> 'catalog_layaway')::boolean, false);
  v_sl boolean := coalesce((p_channels ->> 'sale_layaway')::boolean, false);
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if p_groups is null or jsonb_typeof(p_groups) <> 'array' or jsonb_array_length(p_groups) = 0 then
    raise exception 'sin_grupos' using errcode = 'P0001';
  end if;
  if not (v_cc or v_cf or v_sc or v_sf or v_cl or v_sl) then
    raise exception 'sin_canales' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.promotions (owner_id, name, banner_path, starts_on, ends_on, extended_until,
                                   includes_wholesale, code, code_percent, code_max_uses,
                                   channel_catalog_cash, channel_catalog_credit,
                                   channel_sale_cash, channel_sale_credit,
                                   channel_catalog_layaway, channel_sale_layaway)
    values (v_owner, btrim(p_name), p_banner_path, p_starts_on, p_ends_on, p_extended_until,
            true, p_code, p_code_percent, p_code_max_uses, v_cc, v_cf, v_sc, v_sf, v_cl, v_sl)
    returning id into v_id;
  else
    update public.promotions
       set name = btrim(p_name), banner_path = p_banner_path, starts_on = p_starts_on,
           ends_on = p_ends_on, extended_until = p_extended_until,
           includes_wholesale = true,
           code = p_code, code_percent = p_code_percent, code_max_uses = p_code_max_uses,
           channel_catalog_cash = v_cc, channel_catalog_credit = v_cf,
           channel_sale_cash = v_sc, channel_sale_credit = v_sf,
           channel_catalog_layaway = v_cl, channel_sale_layaway = v_sl
     where id = v_id and owner_id = v_owner;
    if not found then
      raise exception 'promocion_ajena' using errcode = 'P0001';
    end if;
    delete from public.promotion_groups where promotion_id = v_id and owner_id = v_owner;
  end if;

  for g in select * from jsonb_array_elements(p_groups) loop
    insert into public.promotion_groups (owner_id, promotion_id, percent, wholesale_percent, all_products, position)
    values (v_owner, v_id, (g ->> 'percent')::numeric,
            nullif(g ->> 'wholesale_percent', '')::numeric,
            coalesce((g ->> 'all_products')::boolean, false), v_pos)
    returning id into v_group;
    v_pos := v_pos + 1;

    insert into public.promotion_group_items (owner_id, promotion_id, group_id, product_id, kind)
    select v_owner, v_id, v_group, x::uuid, 'include'
    from jsonb_array_elements_text(coalesce(g -> 'include', '[]'::jsonb)) x;

    insert into public.promotion_group_items (owner_id, promotion_id, group_id, product_id, kind)
    select v_owner, v_id, v_group, x::uuid, 'exclude'
    from jsonb_array_elements_text(coalesce(g -> 'exclude', '[]'::jsonb)) x;
  end loop;

  return v_id;
end;
$$;
revoke execute on function public.save_promotion(uuid, text, text, date, date, date, boolean, text, numeric, integer, jsonb, jsonb) from public, anon;
grant execute on function public.save_promotion(uuid, text, text, date, date, date, boolean, text, numeric, integer, jsonb, jsonb) to authenticated;

-- 6b. What the customer reads. 232's body: a promotion that reaches catalogue
-- orders ONLY as layaways is still shown, because the customer has to see it
-- for his order to carry the discount the owner then keeps.
create or replace function public.get_shared_promotion(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  pr public.promotions;
  v_today date;
  v_percents json;
  v_wholesale json;
begin
  select owner_id into v_owner from public.catalog_share_links where token = p_token;
  if v_owner is null then return null; end if;
  pr := public.active_promotion(v_owner);
  if pr.id is null then return null; end if;
  -- Owner's answer of 2026-11-28: without the catalogue channel the customer sees nothing.
  -- 238: a layaway-only catalogue channel counts as reaching the catalogue.
  if not (pr.channel_catalog_cash or pr.channel_catalog_credit or pr.channel_catalog_layaway) then return null; end if;
  v_today := public.business_today(v_owner);

  select json_object_agg(x.id, x.pct) filter (where x.pct is not null),
         json_object_agg(x.id, x.wpct) filter (where x.wpct is not null)
    into v_percents, v_wholesale
  from (
    select p.id,
           public.promotion_percent(pr.id, p.id, 'retail') as pct,
           public.promotion_percent(pr.id, p.id, 'wholesale') as wpct
    from public.products p
    where p.owner_id = v_owner and p.trashed_at is null
      and (p.published_retail or p.published_wholesale)
  ) x;

  return json_build_object(
    'id', pr.id,
    'name', pr.name,
    'banner_path', pr.banner_path,
    'ends_on', pr.ends_on,
    'last_day', public.promotion_last_day(pr),
    'extended', pr.extended_until is not null and v_today > pr.ends_on,
    'includes_wholesale', true,
    'has_code', false,
    'percents', coalesce(v_percents, '{}'::json),
    'wholesale_percents', coalesce(v_wholesale, '{}'::json),
    -- Which payment kinds keep it when the owner registers the order.
    'catalog_cash', pr.channel_catalog_cash,
    'catalog_credit', pr.channel_catalog_credit,
    -- 238.
    'catalog_layaway', pr.channel_catalog_layaway
  );
end;
$$;
revoke execute on function public.get_shared_promotion(text) from public;
grant execute on function public.get_shared_promotion(text) to anon, authenticated;

-- 6c. The owner's active promotion, with the two new channels. 232's body.
create or replace function public.owner_promotion_percents()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  pr public.promotions;
  v_retail json;
  v_wholesale json;
begin
  if v_owner is null then return null; end if;
  pr := public.active_promotion(v_owner);
  if pr.id is null then return null; end if;

  select json_object_agg(x.id, x.pct) filter (where x.pct is not null),
         json_object_agg(x.id, x.wpct) filter (where x.wpct is not null)
    into v_retail, v_wholesale
  from (
    select p.id,
           public.promotion_percent(pr.id, p.id, 'retail') as pct,
           public.promotion_percent(pr.id, p.id, 'wholesale') as wpct
    from public.products p
    where p.owner_id = v_owner and p.trashed_at is null
  ) x;

  return json_build_object(
    'id', pr.id,
    'name', pr.name,
    'retail', coalesce(v_retail, '{}'::json),
    'wholesale', coalesce(v_wholesale, '{}'::json),
    'channels', json_build_object(
      'catalog_cash', pr.channel_catalog_cash,
      'catalog_credit', pr.channel_catalog_credit,
      'sale_cash', pr.channel_sale_cash,
      'sale_credit', pr.channel_sale_credit,
      -- 238.
      'catalog_layaway', pr.channel_catalog_layaway,
      'sale_layaway', pr.channel_sale_layaway
    )
  );
end;
$$;
revoke execute on function public.owner_promotion_percents() from public, anon;
grant execute on function public.owner_promotion_percents() to authenticated;

-- 6d. create_catalog_order_core: 232's body; only the reach of the catalogue
-- changes, for the same reason as 6b.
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

  select country into v_country from public.owners where id = v_owner_id;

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
        case when v_moneda = 'VES' then 4 else 2 end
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
        v_precio := round(v_precio * (100 - v_pct) / 100, case when v_moneda = 'VES' then 4 else 2 end);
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

revoke execute on function public.create_catalog_order_core(text, text, text, text, text, boolean, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The ledger. The description is read by the owner during the parity check,
-- so it stays in Spanish (CLAUDE.md).
insert into public.schema_migrations (key, description)
values (
  '238_layaway_retention_stock_promo',
  'CT-186, apartado etapa 3: la retención pasa a ser por moneda (tabla layaway_retentions, % del total y monto, tecleable en bolívares) y deja de ser layaways.retention_percent; apartar sin existencia suma lo que falta al inventario y lo reserva entero (layaway_lines.stock_added); al cancelar o mandar a la papelera, «Eliminar producto» no devuelve lo sumado; y las promociones ganan dos canales de apartado (catálogo y venta directa), apagados en las que ya existen. Decisiones del dueño del 2026-12-03.'
)
on conflict (key) do nothing;
