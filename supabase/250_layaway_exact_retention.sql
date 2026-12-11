-- 250 · A layaway's retention is kept exact, not rounded to cents (CT-186)
--
-- WHAT WAS WRONG. Ana sets aside rice of $1,45 with a 10 % retention. 10 % of $1,45 is $0,145;
-- the app stored $0,14 (a floating-point product rounded to cents, on the low side), so the
-- business retained 9,7 % of a layaway it had agreed at 10 %. Any total whose percentage does not
-- land on a whole cent was rounded one way or the other ($3,05 at 10 % was kept as $0,31).
--
-- THE DECISION. Owner's, 2026-12-10: «debería ser $1.45 sin redondeo», and, put the three options
-- with that case ($0,14 as it was, $0,15 to the cent, $0,145 exact): «Exacta, $0,145». Told its
-- cost before he chose: it is the only dollar figure of the app with a third or fourth decimal
-- («Retienes $0,145 (10 %)», «Devuelves $1,305»), and cash cannot pay it to the last digit.
--
-- WHAT THIS CHANGES.
--   1. `layaway_retentions.amount` and `layaway_cancellations.refunded / retained` keep four
--      decimals. Four are enough and exact: a total has cents and a preset is a whole
--      percentage, so total × percent / 100 never needs a fifth. `numeric(16, 4)` and not
--      `(14, 4)`: the columns were `(14, 2)`, twelve digits before the point, and a peso total
--      must not lose two of them for gaining two decimals.
--   2. `cancel_layaway` computes the retention ceiling to four decimals instead of two. Its body
--      is the one of 238, line for line; only that scale and two comments change.
--
-- WHAT IT LEAVES ALONE.
--   · `held`, `to_fiados`, `to_credit`: money that was paid or that goes to the ledger, in cents.
--   · «Otro monto»: the shopkeeper types it; bolívares convert to cents as a payment does.
--   · Layaways agreed before this ran keep the rounded amount they were agreed with. The past is
--     not recomputed: the customer was told that figure. Production has none, the feature
--     launches with this migration.
--   · `create_layaway`: its checks compare with a cent of tolerance and already accept the exact
--     figure.
--
-- ORDER: THIS FIRST, THE CODE AFTER. In the other order nothing fails and nothing is lost, the
-- exact figure is rounded on the way in: the columns still have two decimals, so $0,145 is stored
-- as $0,15 and $1,305 as $1,31 (the `adds_up` check allows the cent that leaves over), and the
-- screens show those.
--
-- ENVIRONMENT: DEV first (vzqppwrwnmlbrxizskdh). Production after 248, at the launch.
-- Re-runnable: `alter column … type` to the type a column already has is a no-op, and
-- `create or replace` keeps the signature and the return type of 238.

begin;

-- ---------------------------------------------------------------------------
-- 1. FOUR DECIMALS WHERE THE RETENTION LIVES
-- ---------------------------------------------------------------------------
alter table public.layaway_retentions
  alter column amount type numeric(16, 4);

alter table public.layaway_cancellations
  alter column refunded type numeric(16, 4),
  alter column retained type numeric(16, 4);

-- ---------------------------------------------------------------------------
-- 2. THE CEILING OF A CANCELLATION, TO FOUR DECIMALS
-- ---------------------------------------------------------------------------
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
      -- and never more than what the business holds. FOUR DECIMALS SINCE 250:
      -- the agreed amount is exact now, and so is its share of what is left
      -- (15 % of $3.05 is $0.4575; with $1.45 still set aside, $0.2175).
      select r.amount into v_agreed from public.layaway_retentions r
       where r.layaway_id = p_layaway_id and r.currency = v_book_row.currency;
      select coalesce(sum(round(l.quantity * l.unit_price, 2)), 0),
             coalesce(sum(round(l.quantity * l.unit_price, 2)) filter (where l.delivered_at is null), 0)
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

insert into public.schema_migrations (key, description)
values (
  '250_layaway_exact_retention',
  'La retención de un apartado se guarda exacta y no redondeada a céntimos (decisión del dueño del 2026-12-10, «Exacta, $0,145»): layaway_retentions.amount y layaway_cancellations.refunded / retained pasan a cuatro decimales, y cancel_layaway calcula el tope de la retención con cuatro decimales. Los apartados anteriores conservan el monto con que se acordaron.'
)
on conflict (key) do nothing;

commit;
