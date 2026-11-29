-- 231 · CT-184: a sale keeps the promotion its lines carried, and the owner's direct sale
-- reads the active promotion.
--
-- ===========================================================================
-- WHY
--
-- Owner's request of 2026-11-28, registering a catalogue order made in Black Friday: «Al
-- registrar el pedido veo que se aplica el descuento pero no hay cue visual que muestre como en
-- el catálogo el precio original tachado ni el porcentaje del descuento que se le está
-- aplicando, debe aparecer en todas las interfaces que se muestran los precios de los productos
-- con descuentos, tanto en pedidos como venta. En la venta directa los productos también deben
-- reflejar el descuento de la promoción a la que pertenezcan». And the rule that came with it:
-- «todo descuento debe verse tachado en todas las interfaces incluyendo el porcentaje de
-- descuento».
--
-- WHAT IT DISPLACES: «Sí, solo catálogo» (2026-11-27). The promotion discounted only catalogue
-- orders; from now on the owner's direct sale (Nueva venta, fiado or contado) applies it too.
--
-- A sale is shown for months after it happened, and its struck-through price has to be the one
-- of THAT day, not today's list price (CLAUDE.md, «UNA CIFRA DEL PASADO NO SE CALCULA CON DATOS
-- DE HOY»). `sale_lines` kept only the price paid, so the list price and the % are stored now,
-- at insert, like `catalog_order_items` does since 228.
--
-- ===========================================================================
-- WHAT CHANGES
--
--   1. `sale_lines.list_price` and `promo_percent`, both null for a line without a promotion,
--      with the same shape check as `catalog_order_items_promo_shape` (228). Sales before this
--      migration have them null: their discount, if any, is not invented backwards.
--   2. `owner_promotion_percents()`: the signed-in owner's active promotion and each product's
--      % per tier, for the direct sale (the screen shows it, `registrarVenta` applies it).
--      `promotion_percent` stays closed to `authenticated`; this returns only the caller's own.
--
-- `sale_lines` is append-only (guards of 180): adding nullable columns changes no row, and the
-- insert guard does not look at them. Re-runnable: `add column if not exists`, the check
-- dropped before being added, `create or replace` with an unchanged signature.

-- ── 1. What a sale line carried ────────────────────────────────────────────
alter table public.sale_lines add column if not exists list_price numeric(14, 4);
alter table public.sale_lines add column if not exists promo_percent numeric(5, 2);
alter table public.sale_lines drop constraint if exists sale_lines_promo_shape;
alter table public.sale_lines
  add constraint sale_lines_promo_shape check (
    (promo_percent is null and list_price is null)
    or (promo_percent > 0 and promo_percent <= 90 and list_price > 0 and list_price >= unit_price)
  );
comment on column public.sale_lines.list_price is
  'CT-184. The unit price before the promotion, when one applied; unit_price is after it. Frozen at insert. Migration 231.';
comment on column public.sale_lines.promo_percent is
  'CT-184. The promotion % this line carried (catalogue order or direct sale). Null: no promotion. Migration 231.';

-- ── 2. The owner's active promotion, for his direct sale ───────────────────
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
    'wholesale', coalesce(v_wholesale, '{}'::json)
  );
end;
$$;
revoke execute on function public.owner_promotion_percents() from public, anon;
grant execute on function public.owner_promotion_percents() to authenticated;

insert into public.schema_migrations (key, description)
values ('231_sale_line_promotion', 'CT-184: la venta guarda el precio de lista y el % de la promoción de cada línea, y la venta directa lee la promoción activa (owner_promotion_percents)')
on conflict (key) do nothing;
