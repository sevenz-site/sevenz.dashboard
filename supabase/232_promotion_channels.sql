-- 232 · CT-184: where a promotion applies -- catalogue orders (registered de contado and/or a
-- fiado), direct sales de contado, direct sales a fiado.
--
-- ===========================================================================
-- WHY
--
-- Owner's request of 2026-11-28: «que el dueño pueda elegir los canales por donde aplica el
-- descuento, ejemplo, poder elegir entre compras por catálogo/pedidos, venta de contada, fiado, ya
-- que puede haber un dueño que solo quiera hacer una promo a través de un canal o tipo de
-- transacción específica». His answers that day, to the edges put to him:
--
--   1. A direct sale's cart shows the discounted price, with a line naming the channel:
--      «El 30% de descuento aplica solo para pago de contado».
--   2. A promotion on catalogue orders also says whether it holds when the order is registered
--      de contado, a fiado, or both -- and THAT decides, at registration.
--   3. A fiado with a partial payment is a fiado («Correcto»).
--   4. Without the catalogue channel the customer sees nothing of the promotion; the owner still
--      sees the chips on his own catalogue.
--
-- Frames approved on 2026-11-28 («Aprobados»): 3/3b (the block «¿Dónde aplica el descuento?»),
-- 8/9 (the «Dónde aplica» row), 21b, 28, 29, 30 and 31 of section 2325:23662.
--
-- ===========================================================================
-- WHAT CHANGES
--
--   1. Four booleans on `promotions`, default true (a promotion saved before this migration
--      keeps applying everywhere, as it did), and a check that at least one is on.
--   2. `save_promotion` takes them, as a 12th argument. Changing the argument list needs
--      drop + create; both signatures are dropped so a re-run works (CLAUDE.md, «A migration must
--      survive being re-run»). Promotions are not in production yet, so no deployed code calls
--      the 11-argument one there.
--   3. `get_shared_promotion` returns null when the promotion does not reach catalogue orders,
--      and says which payment kinds it holds for, for the banner's «Solo pagando de contado».
--   4. `owner_promotion_percents` (231) adds the four channels, for the direct sale and the
--      registration of an order.
--   5. `create_catalog_order_core`: without the catalogue channel, an order is sealed at list
--      price. With it, the order is sealed discounted, as before; whether the discount survives
--      is decided when the owner registers it, by how it is paid (`registrarVenta`).
--   6. `get_shared_balance`: each sale line also returns `list_price` and `promo_percent`, so the
--      customer's link shows the struck price the owner's screen shows. Needs 231's columns.
--
-- Order: 228, 230, 231, then this one.

-- ── 1. The channels ────────────────────────────────────────────────────────
alter table public.promotions add column if not exists channel_catalog_cash boolean not null default true;
alter table public.promotions add column if not exists channel_catalog_credit boolean not null default true;
alter table public.promotions add column if not exists channel_sale_cash boolean not null default true;
alter table public.promotions add column if not exists channel_sale_credit boolean not null default true;
alter table public.promotions drop constraint if exists promotions_some_channel;
alter table public.promotions
  add constraint promotions_some_channel check (
    channel_catalog_cash or channel_catalog_credit or channel_sale_cash or channel_sale_credit
  );
comment on column public.promotions.channel_catalog_cash is
  'CT-184. A catalogue order registered de contado keeps the discount. Off with channel_catalog_credit too: the customer never sees the promotion. Migration 232.';
comment on column public.promotions.channel_catalog_credit is
  'CT-184. A catalogue order registered a fiado (a partial payment counts as fiado) keeps the discount. Migration 232.';
comment on column public.promotions.channel_sale_cash is
  'CT-184. A direct sale (Nueva venta) paid in full gets the discount. Migration 232.';
comment on column public.promotions.channel_sale_credit is
  'CT-184. A direct sale left a fiado, whole or partly, gets the discount. Migration 232.';

-- ── 2. Saving, with the channels ───────────────────────────────────────────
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
  -- { "catalog_cash": bool, "catalog_credit": bool, "sale_cash": bool, "sale_credit": bool }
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
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if p_groups is null or jsonb_typeof(p_groups) <> 'array' or jsonb_array_length(p_groups) = 0 then
    raise exception 'sin_grupos' using errcode = 'P0001';
  end if;
  if not (v_cc or v_cf or v_sc or v_sf) then
    raise exception 'sin_canales' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.promotions (owner_id, name, banner_path, starts_on, ends_on, extended_until,
                                   includes_wholesale, code, code_percent, code_max_uses,
                                   channel_catalog_cash, channel_catalog_credit,
                                   channel_sale_cash, channel_sale_credit)
    values (v_owner, btrim(p_name), p_banner_path, p_starts_on, p_ends_on, p_extended_until,
            true, p_code, p_code_percent, p_code_max_uses, v_cc, v_cf, v_sc, v_sf)
    returning id into v_id;
  else
    update public.promotions
       set name = btrim(p_name), banner_path = p_banner_path, starts_on = p_starts_on,
           ends_on = p_ends_on, extended_until = p_extended_until,
           includes_wholesale = true,
           code = p_code, code_percent = p_code_percent, code_max_uses = p_code_max_uses,
           channel_catalog_cash = v_cc, channel_catalog_credit = v_cf,
           channel_sale_cash = v_sc, channel_sale_credit = v_sf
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

-- ── 3. What the customer reads: nothing, without the catalogue channel ──────
-- 230's body, plus the null return and the two catalogue flags.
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
  if not (pr.channel_catalog_cash or pr.channel_catalog_credit) then return null; end if;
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
    'catalog_credit', pr.channel_catalog_credit
  );
end;
$$;
revoke execute on function public.get_shared_promotion(text) from public;
grant execute on function public.get_shared_promotion(text) to anon, authenticated;

-- ── 4. The owner's active promotion, with its channels ─────────────────────
-- 231's body, plus `channels`. Every product, published or not: the owner sells both.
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
      'sale_credit', pr.channel_sale_credit
    )
  );
end;
$$;
revoke execute on function public.owner_promotion_percents() from public, anon;
grant execute on function public.owner_promotion_percents() to authenticated;

-- ── 5. create_catalog_order_core: 228's body; only the promotion read changes ──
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
  if v_promo.id is not null and not (v_promo.channel_catalog_cash or v_promo.channel_catalog_credit) then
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

-- ── 6. get_shared_balance: 216's body; each sale line adds list_price and promo_percent ──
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
      'is_old_debt', m.is_old_debt,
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
    group by s.id, s.transaction_code, s.created_at, case when sp.currency in ('USD', 'EUR') then sp.currency end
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
values ('232_promotion_channels', 'CT-184: la promoción dice dónde aplica (pedidos del catálogo de contado y/o a fiado, ventas de contado, ventas a fiado); sin el canal del catálogo el cliente no la ve, y el enlace de saldo enseña el precio tachado de cada línea')
on conflict (key) do nothing;
