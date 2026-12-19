-- 280 · PL-52 phase 2, blocks «Registrar» and «Transacciones»: what an employee may write
-- about MONEY. Plan ../docs/EMPLEADOS-PLAN.md, sections 4 and 9.
--
-- For an owner nothing changes: member_can() and is_business_owner() both answer yes to him, and
-- current_owner_id() is his own id.
--
-- WHAT A MEMBER NEVER GETS, AND WHY
--
--   · DELETING A ROW. The app undoes a half-written sale by erasing it, and it does that with the
--     server's key. With a DELETE policy a cashier could charge $30 and erase the sale within its
--     first ten minutes (the ledger rules allow it that long), leaving nothing for Marta to see.
--   · WRITING THE NOTICE OF A DELETION. Decision D12 of 2026-12-10: «Cualquiera con aviso a Marta
--     con el nombre del usuario que lo hizo […] La notificación no se elimina». If the app wrote
--     it, whoever called the database directly would delete without a trace. So a trigger writes
--     it as the row goes, and closes it only when the row comes back. The owner's own deletions
--     keep the path they had: his app writes them.
--   · SELLING IN SOMEONE ELSE'S NAME. `sales.created_by` must be the session, and lines and
--     payments may only be added to a sale of one's own.
--
-- WHAT THIS DOES NOT STOP, said so nobody rediscovers it: the price of a line is checked by the
-- app, not here, so a technical employee calling the database by hand can write a line at another
-- price. The sale still carries his name.
--
-- The function bodies were read from DEV's catalog on 2026-12-19 (their last versions). Only who
-- the business is, the permission and the author change in them.
--
-- Safe to re-run: policies are altered to a full expression, triggers dropped first, functions
-- keep their signatures.

begin;

do $$
begin
  if to_regprocedure('public.clients_guard_member()') is null then
    raise exception '280 necesita la 277: córrela primero.';
  end if;
end;
$$;

-- ── 1. Registering ──────────────────────────────────────────────────────────

alter policy "owners insert own sales" on public.sales
  with check (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.is_business_owner())
      or (created_by = (select auth.uid()) and deleted_at is null and ((select public.member_can('sales.cash')) or (select public.member_can('sales.credit')))
          and (catalog_order_id is null or (select public.member_can('orders.register')))))
  );

-- A line with no product is its own permission (D10): $5 typed for something worth $50.
alter policy "owners insert own sale lines" on public.sale_lines
  with check (
    exists (select 1 from public.sales s
             where s.id = sale_lines.sale_id and s.owner_id = (select public.current_owner_id())
               and ((select public.is_business_owner())
                 or (s.created_by = (select auth.uid()) and ((select public.member_can('sales.cash')) or (select public.member_can('sales.credit')))
                     and (sale_lines.product_id is not null or (select public.member_can('sales.no_product'))))))
    and public.owner_puede_escribir((select public.current_owner_id()))
  );

alter policy "owners insert own sale payments" on public.sale_payments
  with check (
    exists (select 1 from public.sales s
             where s.id = sale_payments.sale_id and s.owner_id = (select public.current_owner_id())
               and ((select public.is_business_owner())
                 or (s.created_by = (select auth.uid()) and ((select public.member_can('sales.cash')) or (select public.member_can('sales.credit'))))))
    and public.owner_puede_escribir((select public.current_owner_id()))
  );

-- Three things a member may add to a client's ledger: the old debt of a client he registers
-- (277), what is left unpaid of a sale he made, and an abono. A return only enters through its
-- function, which the ledger rules already demand of everyone.
alter policy "owners insert own movements" on public.movements
  with check (
    exists (select 1 from public.clients c
             where c.id = movements.client_id and c.owner_id = (select public.current_owner_id()))
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.is_business_owner())
      or (is_old_debt and type = 'charge' and sale_id is null
          and (select public.member_can('clients.create')) and (select public.member_can('sales.credit')))
      or (not is_old_debt and type = 'charge' and (select public.member_can('sales.credit'))
          and exists (select 1 from public.sales s
                       where s.id = movements.sale_id and s.client_id = movements.client_id
                         and s.created_by = (select auth.uid())))
      or (type = 'payment' and sale_id is null and (select public.member_can('sales.payment'))))
  );

-- The photo of a fiado, of an abono or of what was paid at the counter.
alter policy "owners upload own attachments" on storage.objects
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = ((select public.current_owner_id()))::text
    and (((select public.member_can('sales.cash')) or (select public.member_can('sales.credit'))) or (select public.member_can('sales.payment')))
  );

-- «Ver saldo de clientes y compartir su enlace»: the first share creates the link.
alter policy "owners manage own share links (insert)" on public.share_links
  with check (
    exists (select 1 from public.clients c
             where c.id = share_links.client_id and c.owner_id = (select public.current_owner_id()))
    and (select public.member_can('clients.balance'))
  );

-- 277's list, plus «Activar avisos»: declaring the permission during a sale also marks the client
-- as asked. The trigger below still says which column each one may move.
alter policy "owners update own clients" on public.clients
  using (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.member_can('clients.edit')) or (select public.member_can('clients.bad_payer'))
      or (select public.member_can('clients.trash')) or (select public.member_can('clients.create'))
      or (select public.member_can('clients.whatsapp_on')))
  )
  with check (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.member_can('clients.edit')) or (select public.member_can('clients.bad_payer'))
      or (select public.member_can('clients.trash')) or (select public.member_can('clients.create'))
      or (select public.member_can('clients.whatsapp_on')))
  );

-- ── 2. Deleting and restoring ───────────────────────────────────────────────

-- Both are an update of deleted_at, and the ledger rules (177, 180) already refuse any other
-- column to everyone, the author and the balance included.
alter policy "owners update own sales" on public.sales
  using (owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id())) and (select public.member_can('transactions.delete')))
  with check (owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id())) and (select public.member_can('transactions.delete')));
alter policy "owners update own movements" on public.movements
  using (exists (select 1 from public.clients c
             where c.id = movements.client_id and c.owner_id = (select public.current_owner_id()))
    and public.owner_puede_escribir((select public.current_owner_id())) and (select public.member_can('transactions.delete')))
  with check (exists (select 1 from public.clients c
             where c.id = movements.client_id and c.owner_id = (select public.current_owner_id()))
    and public.owner_puede_escribir((select public.current_owner_id())) and (select public.member_can('transactions.delete')));

-- Who deleted it, like sale_deletions has since 252. The column first and its default after, so
-- the notices that already exist stay empty instead of taking whoever runs this.
alter table public.movement_deletions add column if not exists deleted_by uuid;
alter table public.movement_deletions alter column deleted_by set default auth.uid();

create or replace function public.note_member_movement_deletion()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if auth.uid() is null or public.is_business_owner() then
    return null;
  end if;

  if new.deleted_at is null then
    update public.movement_deletions set restored_at = now()
     where movement_id = new.id and restored_at is null;
    return null;
  end if;

  -- A return writes its own, inside its function. A split abono is ONE thing deleted: its lines
  -- share the code and the instant, and the first to arrive speaks for all.
  if new.type = 'return' or exists (
    select 1
      from public.movement_deletions d
      join public.movements m on m.id = d.movement_id
     where d.restored_at is null
       and (m.id = new.id
         or (new.type = 'payment' and m.type = 'payment' and m.client_id = new.client_id
             and m.transaction_code = new.transaction_code and m.deleted_at = new.deleted_at))
  ) then
    return null;
  end if;

  insert into public.movement_deletions (movement_id, owner_id, client_id, deleted_by)
  values (new.id, public.current_owner_id(), new.client_id, auth.uid());
  return null;
end;
$fn$;
revoke execute on function public.note_member_movement_deletion() from public, anon, authenticated;

drop trigger if exists movements_note_member_deletion on public.movements;
create trigger movements_note_member_deletion
  after update on public.movements
  for each row when (old.deleted_at is distinct from new.deleted_at)
  execute function public.note_member_movement_deletion();

create or replace function public.note_member_sale_deletion()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if auth.uid() is null or public.is_business_owner() then
    return null;
  end if;

  if new.deleted_at is null then
    update public.sale_deletions set restored_at = now()
     where sale_id = new.id and restored_at is null;
    return null;
  end if;

  -- A sale whose fiado went with it already has that notice, and restoring it revives the sale.
  if exists (select 1 from public.movements m
              where m.sale_id = new.id and m.deleted_at = new.deleted_at) then
    return null;
  end if;

  insert into public.sale_deletions (sale_id, owner_id, client_id, deleted_by)
  values (new.id, new.owner_id, new.client_id, auth.uid())
  on conflict do nothing;
  return null;
end;
$fn$;
revoke execute on function public.note_member_sale_deletion() from public, anon, authenticated;

drop trigger if exists sales_note_member_deletion on public.sales;
create trigger sales_note_member_deletion
  after update on public.sales
  for each row when (old.deleted_at is distinct from new.deleted_at)
  execute function public.note_member_sale_deletion();

-- ── 3. The counter client ───────────────────────────────────────────────────

-- A sale with no client hangs from «Mostrador», one per shop and created by the first one. A
-- cashier may not create clients, so this does it for that row and no other.
create or replace function public.ensure_walk_in_client()
returns table (id uuid, name text)
language plpgsql
security definer
set search_path = public
as $fn$
#variable_conflict use_column
declare
  v_owner uuid := public.current_owner_id();
begin
  if v_owner is null or not public.owner_puede_escribir(v_owner)
     or not (public.member_can('sales.cash') or public.member_can('sales.credit')) then
    return;
  end if;

  insert into public.clients (owner_id, name, is_walk_in)
  select v_owner, 'Mostrador', true
   where not exists (select 1 from public.clients c where c.owner_id = v_owner and c.is_walk_in)
  on conflict do nothing;

  update public.clients c
     set trashed_at = null, deleted_at = null, trashed_balance = null,
         trashed_balance_usd = null, trashed_balance_eur = null
   where c.owner_id = v_owner and c.is_walk_in
     and (c.trashed_at is not null or c.deleted_at is not null);

  return query select c.id, c.name from public.clients c where c.owner_id = v_owner and c.is_walk_in;
end;
$fn$;
revoke execute on function public.ensure_walk_in_client() from public, anon;
grant execute on function public.ensure_walk_in_client() to authenticated;

create or replace function public.clients_guard_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_missing text;
  v_hidden text[] := array['trashed_at', 'deleted_at', 'trashed_balance', 'trashed_balance_usd', 'trashed_balance_eur'];
  v_allowed text[] := array['name', 'whatsapp', 'address', 'email', 'document_id', 'document_type',
    'document_country', 'document_source', 'profile_picture_path', 'is_flagged', 'trashed_at',
    'trashed_balance', 'trashed_balance_usd', 'trashed_balance_eur', 'whatsapp_consent_asked_at'];
begin
  -- The server, an owner, and a client's own link (where the session, if any, is of another
  -- business) are not an employee of this shop.
  if auth.uid() is null or public.is_business_owner()
     or old.owner_id is distinct from public.current_owner_id() then
    return new;
  end if;

  -- THE WALK-IN COMING BACK FROM THE PAPELERA (280), which `ensure_walk_in_client` does for a
  -- counter sale. Only that row and only that way: out, with nothing else touched.
  if old.is_walk_in and new.trashed_at is null and new.deleted_at is null
     and (to_jsonb(new) - v_hidden) is not distinct from (to_jsonb(old) - v_hidden)
     and (public.member_can('sales.cash') or public.member_can('sales.credit')) then
    return new;
  end if;

  -- What is not listed is the owner's: a column added next year is born closed, like a new
  -- permission is. `deleted_at`, `owner_id` and `is_walk_in` are out on purpose.
  if (to_jsonb(new) - v_allowed) is distinct from (to_jsonb(old) - v_allowed) then
    v_missing := 'owner';
  elsif (new.name, new.whatsapp, new.address, new.email, new.document_id, new.document_type,
         new.document_country, new.document_source, new.profile_picture_path)
        is distinct from
        (old.name, old.whatsapp, old.address, old.email, old.document_id, old.document_type,
         old.document_country, old.document_source, old.profile_picture_path)
        and not public.member_can('clients.edit') then
    v_missing := 'clients.edit';
  elsif new.is_flagged is distinct from old.is_flagged and not public.member_can('clients.bad_payer') then
    v_missing := 'clients.bad_payer';
  elsif (new.trashed_at, new.trashed_balance, new.trashed_balance_usd, new.trashed_balance_eur)
        is distinct from
        (old.trashed_at, old.trashed_balance, old.trashed_balance_usd, old.trashed_balance_eur)
        and not public.member_can('clients.trash') then
    v_missing := 'clients.trash';
  end if;

  if v_missing is not null then
    raise exception 'No tienes permiso para hacer ese cambio en el cliente.'
      using errcode = '42501', detail = v_missing;
  end if;
  return new;
end;
$fn$;
revoke execute on function public.clients_guard_member() from public, anon, authenticated;

-- ── 4. The functions these screens call, which knew only the owner ──────────

create or replace function public.registrar_abono_repartido(p_lineas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_owner uuid := public.current_owner_id();
  v_client uuid;
  v_grupo uuid := gen_random_uuid();
  v_n int;
  v_linea jsonb;
  v_fiado uuid;
  v_monto numeric;
  v_pendiente numeric;
  v_moneda text;
  v_monedas text[] := '{}';
  v_monedas_reales text[] := '{}';
  v_ids uuid[] := '{}';
  v_nuevo uuid;
  v_holgura constant numeric := 0.005;
begin
  if v_owner is null then
    return json_build_object('ok', false, 'code', 'sin_sesion');
  end if;

  if not public.member_can('sales.payment') then
    return json_build_object('ok', false, 'code', 'sin_permiso');
  end if;

  if not public.owner_puede_escribir(v_owner) then
    return json_build_object('ok', false, 'code', 'cuenta_pausada');
  end if;

  if jsonb_typeof(p_lineas) <> 'array' then
    return json_build_object('ok', false, 'code', 'formato');
  end if;

  v_n := jsonb_array_length(p_lineas);
  if v_n < 1 or v_n > 50 then
    return json_build_object('ok', false, 'code', 'tamano');
  end if;

  select m.client_id into v_client
  from public.movements m
  join public.clients c on c.id = m.client_id
  where m.id = (p_lineas -> 0 ->> 'fiado_id')::uuid
    and m.deleted_at is null
    and c.owner_id = v_owner
    and c.trashed_at is null
    and c.deleted_at is null;

  if v_client is null then
    return json_build_object('ok', false, 'code', 'fiado_ajeno');
  end if;

  for v_linea in select * from jsonb_array_elements(p_lineas)
  loop
    v_fiado := (v_linea ->> 'fiado_id')::uuid;
    v_monto := (v_linea ->> 'amount')::numeric;

    if v_monto is null or v_monto <= 0 then
      return json_build_object('ok', false, 'code', 'monto_invalido', 'fiado_id', v_fiado);
    end if;

    select m.currency into v_moneda
    from public.movements m
    where m.id = v_fiado
      and m.client_id = v_client
      and m.type = 'charge'
      and m.deleted_at is null;

    if not found then
      return json_build_object('ok', false, 'code', 'fiado_ajeno', 'fiado_id', v_fiado);
    end if;

    if (select count(*) from jsonb_array_elements(p_lineas) l
        where (l ->> 'fiado_id')::uuid = v_fiado) > 1 then
      return json_build_object('ok', false, 'code', 'fiado_repetido', 'fiado_id', v_fiado);
    end if;

    select o.pending into v_pendiente
    from public.get_open_charges_for_client(v_client) o
    where o.movement_id = v_fiado;

    if v_pendiente is null then
      return json_build_object('ok', false, 'code', 'fiado_saldado', 'fiado_id', v_fiado);
    end if;

    if v_monto - v_pendiente > v_holgura then
      return json_build_object(
        'ok', false, 'code', 'excede_el_fiado',
        'fiado_id', v_fiado, 'pendiente', v_pendiente
      );
    end if;

    if not (coalesce(v_moneda, '~COP~') = any (v_monedas)) then
      v_monedas := array_append(v_monedas, coalesce(v_moneda, '~COP~'));
      v_monedas_reales := array_append(v_monedas_reales, v_moneda);
    end if;
  end loop;

  for v_linea in select * from jsonb_array_elements(p_lineas)
  loop
    v_fiado := (v_linea ->> 'fiado_id')::uuid;

    select m.currency into v_moneda
    from public.movements m
    where m.id = v_fiado;

    insert into public.movements (
      client_id, created_by, type, amount, currency, description, source,
      photo_path, applies_to_movement_id, payment_group_id,
      rate_mode_used, exchange_rate_used, official_bcv_rate_at_time,
      entry_currency, entry_amount, rate_usd_at_time, rate_eur_at_time,
      payment_method
    )
    values (
      v_client,
      auth.uid(),
      'payment',
      (v_linea ->> 'amount')::numeric,
      v_moneda,
      nullif(btrim(coalesce(v_linea ->> 'description', '')), ''),
      'manual',
      nullif(btrim(coalesce(v_linea ->> 'photo_path', '')), ''),
      v_fiado,
      v_grupo,
      v_linea ->> 'rate_mode_used',
      (v_linea ->> 'exchange_rate_used')::numeric,
      (v_linea ->> 'official_bcv_rate_at_time')::numeric,
      v_linea ->> 'entry_currency',
      (v_linea ->> 'entry_amount')::numeric,
      (v_linea ->> 'rate_usd_at_time')::numeric,
      (v_linea ->> 'rate_eur_at_time')::numeric,
      nullif(btrim(coalesce(v_linea ->> 'payment_method', '')), '')
    )
    returning id into v_nuevo;

    v_ids := array_append(v_ids, v_nuevo);
  end loop;

  perform public.recalc_client_running_balance(v_client);

  return json_build_object(
    'ok', true,
    'group_id', v_grupo,
    'client_id', v_client,
    'currency', case
      when array_length(v_monedas_reales, 1) = 1 then v_monedas_reales[1]
      else null
    end,
    'currencies', to_jsonb(v_monedas_reales),
    'movement_ids', to_jsonb(v_ids)
  );
end;
$fn$;

create or replace function public.registrar_devolucion(
  p_movement_id uuid,
  p_line_id uuid,
  p_quantity numeric,
  p_fiados jsonb default '[]'::jsonb,
  p_a_favor numeric default 0,
  p_efectivo numeric default 0,
  p_metodo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_owner uuid := public.current_owner_id();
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
  if not public.member_can('transactions.returns') then
    return jsonb_build_object('ok', false, 'code', 'sin_permiso');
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
    v_fiado.client_id, auth.uid(), 'return', v_own, v_fiado.currency, 'manual',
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
      v_fiado.client_id, auth.uid(), 'return', (v_item ->> 'amount')::numeric,
      v_fiado.currency, 'manual', (v_item ->> 'fiado_id')::uuid, v_return_id
    );
  end loop;

  if coalesce(p_a_favor, 0) > 0 then
    insert into public.movements (
      client_id, created_by, type, amount, currency, source, payment_group_id
    )
    values (
      v_fiado.client_id, auth.uid(), 'return', p_a_favor, v_fiado.currency, 'manual', v_return_id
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
    v_own, v_to_fiados, coalesce(p_a_favor, 0), coalesce(p_efectivo, 0), v_stock, auth.uid(),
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

create or replace function public.registrar_devolucion_contado(
  p_sale_id uuid,
  p_line_id uuid,
  p_quantity numeric,
  p_fiados jsonb default '[]'::jsonb,
  p_a_favor numeric default 0,
  p_efectivo numeric default 0,
  p_metodo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_owner uuid := public.current_owner_id();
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
  if not public.member_can('transactions.returns') then
    return jsonb_build_object('ok', false, 'code', 'sin_permiso');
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
    v_sale.client_id, auth.uid(), 'return', coalesce(p_a_favor, 0), v_book, 'manual', v_return_id
  )
  returning id, transaction_code into v_own_row, v_code;

  for v_item in select * from jsonb_array_elements(coalesce(p_fiados, '[]'::jsonb))
  loop
    insert into public.movements (
      client_id, created_by, type, amount, currency, source,
      applies_to_movement_id, payment_group_id
    )
    values (
      v_sale.client_id, auth.uid(), 'return', (v_item ->> 'amount')::numeric,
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
    0, v_to_fiados, coalesce(p_a_favor, 0), coalesce(p_efectivo, 0), v_stock, auth.uid(),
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

create or replace function public.eliminar_devolucion(p_movement_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_owner uuid := public.current_owner_id();
  v_return public.sale_returns%rowtype;
  v_now timestamptz := now();
  v_stock numeric;
  v_removed numeric;
  v_spent_on uuid;
begin
  if v_owner is null then
    return jsonb_build_object('ok', false, 'code', 'sin_sesion');
  end if;
  if not public.member_can('transactions.delete') then
    return jsonb_build_object('ok', false, 'code', 'sin_permiso');
  end if;
  if not public.owner_puede_escribir(v_owner) then
    return jsonb_build_object('ok', false, 'code', 'cuenta_pausada');
  end if;

  select r.* into v_return
  from public.sale_returns r
  join public.movements m on m.payment_group_id = r.id
  where m.id = p_movement_id
    and m.type = 'return'
    and r.owner_id = v_owner
    and r.deleted_at is null
  for update of r;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_encontrada');
  end if;

  perform pg_advisory_xact_lock(hashtext('movements:' || v_return.client_id::text));

  -- THE SALDO ALREADY PAID FOR SOMETHING. See the header.
  v_spent_on := public.return_credit_spent_on(v_return.id);
  if v_spent_on is not null then
    return jsonb_build_object('ok', false, 'code', 'saldo_usado', 'charge_id', v_spent_on);
  end if;

  update public.movements
     set deleted_at = v_now
   where payment_group_id = v_return.id
     and type = 'return'
     and deleted_at is null;

  update public.sale_returns set deleted_at = v_now where id = v_return.id;

  -- WHAT WENT ON THE SHELF COMES OFF IT, clamped: those units may have been
  -- sold again since, and a negative shelf means nothing. What really came off
  -- is written down, because that and not `stock_returned` is what a restore
  -- may put back. See 188's header.
  if v_return.stock_returned is not null and v_return.product_id is not null then
    select p.stock_opening into v_stock
    from public.products p where p.id = v_return.product_id for update;

    if v_stock is not null then
      v_removed := least(v_stock, v_return.stock_returned);
      update public.products
         set stock_opening = v_stock - v_removed,
             updated_at = now()
       where id = v_return.product_id;
      update public.sale_returns set stock_removed = v_removed where id = v_return.id;
    end if;
  end if;

  -- ONE NOTICE, like a split abono: the shopkeeper did one thing.
  insert into public.movement_deletions (movement_id, owner_id, client_id)
  select m.id, v_owner, v_return.client_id
  from public.movements m
  where m.payment_group_id = v_return.id
    and m.applies_to_movement_id is not distinct from v_return.charge_movement_id
  limit 1;

  perform public.recalc_client_running_balance(v_return.client_id);

  return jsonb_build_object('ok', true, 'client_id', v_return.client_id);
end;
$fn$;

create or replace function public.restaurar_devolucion(p_movement_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_owner uuid := public.current_owner_id();
  v_return public.sale_returns%rowtype;
  v_line_qty numeric;
  v_returned numeric;
  v_row record;
  v_pending numeric;
  v_stock numeric;
begin
  if v_owner is null then
    return jsonb_build_object('ok', false, 'code', 'sin_sesion');
  end if;
  if not public.member_can('transactions.delete') then
    return jsonb_build_object('ok', false, 'code', 'sin_permiso');
  end if;
  if not public.owner_puede_escribir(v_owner) then
    return jsonb_build_object('ok', false, 'code', 'cuenta_pausada');
  end if;

  select r.* into v_return
  from public.sale_returns r
  join public.movements m on m.payment_group_id = r.id
  where m.id = p_movement_id
    and m.type = 'return'
    and r.owner_id = v_owner
    and r.deleted_at is not null
  for update of r;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_encontrada');
  end if;

  perform pg_advisory_xact_lock(hashtext('movements:' || v_return.client_id::text));

  -- ITS FIADO, IF IT HAS ONE, AND ITS SALE HAVE TO STILL BE THERE.
  if (v_return.charge_movement_id is not null and not exists (
    select 1 from public.movements m
    where m.id = v_return.charge_movement_id and m.deleted_at is null
  )) or not exists (
    select 1 from public.sales s
    where s.id = v_return.sale_id and s.deleted_at is null
  ) then
    return jsonb_build_object('ok', false, 'code', 'fiado_eliminado');
  end if;

  -- THE SAME UNITS CANNOT COME BACK TWICE. Between the delete and this restore
  -- the shopkeeper may have registered the return again, which is the likely
  -- reason a return gets deleted at all.
  select l.quantity into v_line_qty from public.sale_lines l where l.id = v_return.sale_line_id;
  select coalesce(sum(r.quantity), 0) into v_returned
  from public.sale_returns r
  where r.sale_line_id = v_return.sale_line_id and r.deleted_at is null;

  if v_return.quantity - (v_line_qty - v_returned) > 0.0005 then
    return jsonb_build_object('ok', false, 'code', 'ya_devuelto');
  end if;

  -- EVERY LINE AIMED AT A FIADO HAS TO STILL FIT. Otherwise the balance would
  -- drop by money the queue cannot place, and the two figures would part.
  for v_row in
    select m.applies_to_movement_id, m.amount
    from public.movements m
    where m.payment_group_id = v_return.id
      and m.type = 'return'
      and m.applies_to_movement_id is not null
      and m.amount > 0
  loop
    select coalesce(sum(o.pending), 0) into v_pending
    from public.get_open_charges_for_client(v_return.client_id) o
    where o.movement_id = v_row.applies_to_movement_id;

    if v_row.amount - v_pending > 0.005 then
      return jsonb_build_object('ok', false, 'code', 'ya_no_cabe');
    end if;
  end loop;

  update public.movements
     set deleted_at = null
   where payment_group_id = v_return.id
     and type = 'return'
     and deleted_at = v_return.deleted_at;

  update public.sale_returns set deleted_at = null, stock_removed = null where id = v_return.id;

  if v_return.stock_returned is not null and v_return.product_id is not null then
    select p.stock_opening into v_stock
    from public.products p where p.id = v_return.product_id for update;

    if v_stock is not null then
      update public.products
         set stock_opening = v_stock + coalesce(v_return.stock_removed, v_return.stock_returned),
             updated_at = now()
       where id = v_return.product_id;
    end if;
  end if;

  update public.movement_deletions d
     set restored_at = now()
   where d.restored_at is null
     and d.movement_id in (
       select m.id from public.movements m where m.payment_group_id = v_return.id
     );

  perform public.recalc_client_running_balance(v_return.client_id);

  return jsonb_build_object('ok', true, 'client_id', v_return.client_id);
end;
$fn$;

create or replace function public.import_libreta(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_owner        uuid := public.current_owner_id();
  v_nuevos       jsonb := coalesce(p_payload -> 'clients_new', '[]'::jsonb);
  v_docs         jsonb := coalesce(p_payload -> 'client_documents', '[]'::jsonb);
  v_whats        jsonb := coalesce(p_payload -> 'client_whatsapps', '[]'::jsonb);
  v_movs         jsonb := coalesce(p_payload -> 'movements', '[]'::jsonb);
  -- CT-33. Opcional: sin ella la funcion se comporta como la 077.
  v_restaurar    jsonb := coalesce(p_payload -> 'restore_clients', '[]'::jsonb);
  v_item         jsonb;
  v_ids          uuid[];
  v_id           uuid;
  v_doc          text;
  v_nombre       text;
  v_malos        int;
  v_choque       record;
  v_mapa         jsonb := '{}'::jsonb;
  v_vistos       text[] := '{}';
  v_creados      int := 0;
  v_insertados   int := 0;
  v_arranque     timestamptz := now();
  v_fecha        timestamptz;
begin
  -- ── 1. Quién ──────────────────────────────────────────────────────────
  if v_owner is null then
    return jsonb_build_object('ok', false, 'code', 'sin_sesion');
  end if;

  if not public.member_can('sales.import_notebook') then
    return jsonb_build_object('ok', false, 'code', 'sin_permiso');
  end if;

  if not public.owner_puede_escribir(v_owner) then
    return jsonb_build_object('ok', false, 'code', 'cuenta_pausada');
  end if;

  if jsonb_array_length(v_movs) = 0 then
    return jsonb_build_object('ok', false, 'code', 'sin_movimientos');
  end if;

  -- ── 2. Cada client_id que llega, ¿es de este dueño y está visible? ─────
  select array_agg(distinct x)
    into v_ids
  from (
    select (e ->> 'client_id')::uuid as x from jsonb_array_elements(v_movs) e
     where e ->> 'client_id' is not null
    union
    select (e ->> 'client_id')::uuid from jsonb_array_elements(v_docs) e
     where e ->> 'client_id' is not null
    union
    select (e ->> 'client_id')::uuid from jsonb_array_elements(v_whats) e
     where e ->> 'client_id' is not null
  ) t;

  if v_ids is not null then
    select count(*) into v_malos
    from unnest(v_ids) i
    where not exists (
      select 1 from public.clients c
       where c.id = i and c.owner_id = v_owner
    );
    if v_malos > 0 then
      return jsonb_build_object('ok', false, 'code', 'cliente_invalido');
    end if;

    -- CT-33: SALVO LOS QUE EL DUEÑO PIDIO RECUPERAR. Sin este `not in`, la
    -- funcion rechazaba aqui y no llegaba nunca a restaurar a nadie.
    select c.name into v_nombre
    from public.clients c
    where c.owner_id = v_owner
      and c.id = any(v_ids)
      and (c.trashed_at is not null or c.deleted_at is not null)
      and c.id not in (
        select (value #>> '{}')::uuid from jsonb_array_elements(v_restaurar)
      )
    limit 1;
    if v_nombre is not null then
      return jsonb_build_object('ok', false, 'code', 'cliente_en_papelera', 'client_name', v_nombre);
    end if;
  end if;

  -- ── 3. Los clientes nuevos, antes de crear ninguno ────────────────────
  for v_item in select * from jsonb_array_elements(v_nuevos) loop
    if coalesce(btrim(v_item ->> 'name'), '') = '' then
      return jsonb_build_object('ok', false, 'code', 'falta_nombre');
    end if;

    v_doc := nullif(btrim(coalesce(v_item ->> 'document_id', '')), '');
    if v_doc is null then
      return jsonb_build_object('ok', false, 'code', 'falta_documento',
                                'client_name', v_item ->> 'name');
    end if;

    v_doc := regexp_replace(lower(v_doc), '[^a-z0-9]', '', 'g');

    select c.name,
           (c.trashed_at is not null or c.deleted_at is not null) as oculto
      into v_choque
    from public.clients c
    where c.owner_id = v_owner
      and c.document_id is not null
      and regexp_replace(lower(c.document_id), '[^a-z0-9]', '', 'g') = v_doc
    order by (c.trashed_at is not null or c.deleted_at is not null) desc
    limit 1;

    -- CT-29b, corregido por CT-33. Un choque confirmado se acepta, este el
    -- otro cliente visible o no.
    if found and not coalesce((v_item ->> 'confirm_duplicate')::boolean, false) then
      return jsonb_build_object('ok', false, 'code', 'documento_de_otro_cliente',
                                'client_name', v_choque.name,
                                'hidden', v_choque.oculto);
    end if;

    if v_doc = any(v_vistos) then
      return jsonb_build_object('ok', false, 'code', 'documento_repetido_en_lote',
                                'client_name', v_item ->> 'name');
    end if;
    v_vistos := v_vistos || v_doc;
  end loop;

  -- ── 4. Cada movimiento apunta a algo que va a existir ─────────────────
  for v_item in select * from jsonb_array_elements(v_movs) loop
    if v_item ->> 'client_id' is null then
      if v_item ->> 'client_key' is null
         or not exists (
           select 1 from jsonb_array_elements(v_nuevos) n
            where n ->> 'key' = v_item ->> 'client_key'
         ) then
        return jsonb_build_object('ok', false, 'code', 'referencia_invalida');
      end if;
    end if;
  end loop;

  -- ══ A partir de aquí SE ESCRIBE. Cualquier excepción deshace la tanda ══

  -- ── 4b. CT-33: recuperar a los que el dueño pidio ─────────────────────
  --
  -- VA AQUI Y NO ARRIBA. Un `return` de plpgsql NO revierte lo ya escrito,
  -- asi que entre las validaciones un rechazo posterior habria dejado al
  -- cliente de vuelta en la cartera mientras la pantalla decia "no se guardo
  -- nada". Aqui abajo ya no queda ninguna validacion que pueda rechazar.
  if jsonb_array_length(v_restaurar) > 0 then
    update public.clients c
       set trashed_at = null,
           deleted_at = null,
           trashed_balance = null,
           trashed_balance_usd = null,
           trashed_balance_eur = null
     where c.owner_id = v_owner
       and c.id in (
         select (value #>> '{}')::uuid from jsonb_array_elements(v_restaurar)
       );

    insert into public.client_hides (client_id, owner_id, action)
    select c.id, v_owner, 'restored'
      from public.clients c
     where c.owner_id = v_owner
       and c.id in (
         select (value #>> '{}')::uuid from jsonb_array_elements(v_restaurar)
       );
  end if;

  -- ── 5. Los clientes nuevos ────────────────────────────────────────────
  for v_item in select * from jsonb_array_elements(v_nuevos) loop
    insert into public.clients (owner_id, name, document_id, whatsapp,
                                document_source, document_country)
    values (
      v_owner,
      btrim(v_item ->> 'name'),
      btrim(v_item ->> 'document_id'),
      nullif(btrim(coalesce(v_item ->> 'whatsapp', '')), ''),
      'owner',
      v_item ->> 'document_country'
    )
    returning id into v_id;

    v_mapa := v_mapa || jsonb_build_object(v_item ->> 'key', v_id::text);
    v_creados := v_creados + 1;
  end loop;

  -- ── 6. Documento de un cliente que no tenía ───────────────────────────
  for v_item in select * from jsonb_array_elements(v_docs) loop
    update public.clients
       set document_id = btrim(v_item ->> 'document_id'),
           document_source = 'owner'
     where id = (v_item ->> 'client_id')::uuid
       and owner_id = v_owner
       and document_id is null;
  end loop;

  -- ── 7. WhatsApp, si el cliente no tenía ───────────────────────────────
  for v_item in select * from jsonb_array_elements(v_whats) loop
    update public.clients
       set whatsapp = btrim(v_item ->> 'whatsapp')
     where id = (v_item ->> 'client_id')::uuid
       and owner_id = v_owner
       and whatsapp is null;
  end loop;

  -- ── 8. Los movimientos ────────────────────────────────────────────────
  for v_item in select * from jsonb_array_elements(v_movs) loop
    v_id := coalesce(
      (v_item ->> 'client_id')::uuid,
      (v_mapa ->> (v_item ->> 'client_key'))::uuid
    );

    v_fecha := nullif(btrim(coalesce(v_item ->> 'created_at', '')), '')::timestamptz;

    if v_fecha is null or v_fecha > v_arranque or v_fecha < timestamptz '2015-01-01' then
      v_fecha := v_arranque;
    end if;

    v_fecha := v_fecha + (v_insertados * interval '1 millisecond');

    insert into public.movements (
      client_id, created_by, type, amount, currency, description, source,
      rate_mode_used, exchange_rate_used, official_bcv_rate_at_time,
      entry_currency, entry_amount, rate_usd_at_time, rate_eur_at_time,
      created_at,
      owner_note
    )
    values (
      v_id,
      auth.uid(),
      v_item ->> 'type',
      (v_item ->> 'amount')::numeric,
      v_item ->> 'currency',
      v_item ->> 'description',
      'photo_import',
      v_item ->> 'rate_mode_used',
      (v_item ->> 'exchange_rate_used')::numeric,
      (v_item ->> 'official_bcv_rate_at_time')::numeric,
      v_item ->> 'entry_currency',
      (v_item ->> 'entry_amount')::numeric,
      (v_item ->> 'rate_usd_at_time')::numeric,
      (v_item ->> 'rate_eur_at_time')::numeric,
      v_fecha,
      nullif(btrim(coalesce(v_item ->> 'owner_note', '')), '')
    );

    v_insertados := v_insertados + 1;
  end loop;

  -- ── 9. Reconstruir las cadenas de saldo de cada cliente tocado ────────
  for v_item in
    select distinct to_jsonb(x.id) as id
    from (
      select (e ->> 'client_id')::uuid as id from jsonb_array_elements(v_movs) e
       where e ->> 'client_id' is not null
      union
      select (v_mapa ->> k)::uuid from jsonb_object_keys(v_mapa) k
    ) x
    where x.id is not null
  loop
    perform public.recalc_client_running_balance((v_item #>> '{}')::uuid);
  end loop;

  return jsonb_build_object('ok', true,
                            'imported', v_insertados,
                            'clients_created', v_creados);
end;
$fn$;

create or replace function public.owner_promotion_percents()
returns json
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_owner uuid := public.current_owner_id();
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
$fn$;

create or replace function public.refresh_stock_alerts()
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  r record;
begin
  if public.current_owner_id() is null then
    return;
  end if;
  for r in
    select id from public.products
    where owner_id = (select public.current_owner_id())
      and trashed_at is null
      and stock_opening is not null
  loop
    perform public.sync_stock_alert(r.id);
  end loop;
end;
$fn$;

create or replace function public.ledger_rule_hit(p_table text, p_rule text, p_enforced boolean, p_detail text)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if (select count(*) from public.ledger_rule_hits
      where owner_id is not distinct from public.current_owner_id() and at > now() - interval '1 hour') >= 100 then
    return;
  end if;
  insert into public.ledger_rule_hits (owner_id, table_name, rule, enforced, detail)
  values (public.current_owner_id(), p_table, p_rule, p_enforced, left(p_detail, 500));
  if random() < 0.01 then
    delete from public.ledger_rule_hits where at < now() - interval '90 days';
  end if;
exception when others then
  null;
end;
$fn$;

create or replace function public.record_movement_rejection(
  p_reason             text,
  p_source             text,
  p_client_id          uuid default null,
  p_amount             numeric default null,
  p_attempted_currency text default null,
  p_rows_affected      integer default 1
)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if public.current_owner_id() is null then
    return;
  end if;

  insert into public.movement_rejections (
    owner_id, reason, source, client_id, amount, attempted_currency, rows_affected
  )
  values (
    public.current_owner_id(), p_reason, p_source, p_client_id, p_amount, p_attempted_currency,
    coalesce(p_rows_affected, 1)
  );
end;
$fn$;

-- Every one keeps the grants it had: `create or replace` does not touch them.

-- ── 5. What only the server may do ──────────────────────────────────────────

-- PRODUCTION REVOKES SELECT FROM service_role ON THE CUSTOMER TABLES and DEV does not, so a
-- direct read or a filtered delete with the server's key works here and fails there
-- (qa/service-role-reads.mjs). These are the ways in. None is for a session: a cashier who could
-- call the first one would erase his own sale with no notice.

-- A sale that failed halfway leaves nothing. Only the one this person has just written, and only
-- within the ten minutes the ledger rules allow.
create or replace function public.undo_half_saved_sale(p_sale uuid, p_by uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not exists (select 1 from public.sales s
                  where s.id = p_sale and s.created_by = p_by
                    and s.created_at > now() - interval '10 minutes') then
    return false;
  end if;
  delete from public.movements where sale_id = p_sale;
  delete from public.sales where id = p_sale;
  return true;
end;
$fn$;
revoke execute on function public.undo_half_saved_sale(uuid, uuid) from public, anon, authenticated;
grant execute on function public.undo_half_saved_sale(uuid, uuid) to service_role;

-- The seal of an order. Without a status it only writes down its first sale, and only if it has
-- none, which is what registering does; with one, it writes the whole seal again.
create or replace function public.seal_catalog_order(
  p_owner uuid,
  p_order uuid,
  p_sale uuid,
  p_status text default null,
  p_registered_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if p_sale is not null and not exists (
    select 1 from public.sales s where s.id = p_sale and s.owner_id = p_owner and s.catalog_order_id = p_order
  ) then
    raise exception 'seal_catalog_order: the sale is not of this order';
  end if;
  if p_status is null then
    update public.catalog_orders set sale_id = p_sale
     where id = p_order and owner_id = p_owner and sale_id is null;
  else
    update public.catalog_orders set status = p_status, sale_id = p_sale, registered_at = p_registered_at
     where id = p_order and owner_id = p_owner;
  end if;
end;
$fn$;
revoke execute on function public.seal_catalog_order(uuid, uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.seal_catalog_order(uuid, uuid, uuid, text, timestamptz) to service_role;

-- What the team screens say about the business: its name, who runs it and its plan. No row means
-- that the id is not an owner.
create or replace function public.team_business_facts(p_owner uuid)
returns table (business_name text, first_name text, last_name text, plan_code text, plan_status text)
language sql
stable
security definer
set search_path = public
as $fn$
  select o.business_name::text, o.first_name::text, o.last_name::text, s.plan_code::text, s.estado::text
    from public.owners o
    left join public.subscriptions s on s.owner_id = o.id
   where o.id = p_owner;
$fn$;
revoke execute on function public.team_business_facts(uuid) from public, anon, authenticated;
grant execute on function public.team_business_facts(uuid) to service_role;

insert into public.schema_migrations (key, description)
values (
  '280_employee_permissions_sales',
  'PL-52 fase 2, bloques Registrar y Transacciones: lo que un empleado puede guardar del dinero, cada cosa con su permiso (contado, sin producto, fiado, abono, libreta, eliminar y restaurar, devoluciones). Ningún empleado borra filas, y el aviso de lo que elimina lo escribe la base con su nombre. Para el dueño no cambia nada.'
)
on conflict (key) do nothing;

commit;
