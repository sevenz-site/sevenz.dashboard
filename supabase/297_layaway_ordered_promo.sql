-- 297: the customer's link says when the discount she ordered with did not reach her layaway.
--
-- Owner's decision of 2026-12-27 («que la clienta la vea en su enlace»): María orders socks at
-- $5,00 in the catalogue (50 % off), the shopkeeper registers the order as a layaway with
-- «Registro apartado» off, and the layaway goes at $10,00. Her link (`/s/[token]/a/[layawayId]`)
-- showed «1 × $10,00» and nothing else. The order already sealed the price she saw
-- (`catalog_order_items.unit_price`, `promo_percent`), and every layaway line made from an order
-- keeps `catalog_order_item_id` (236), so nothing new is stored: the link only has to return it.
--
-- Only `layaway_as_json` changes, and only by one key per line, `ordered`. It is the body of 278,
-- the last definition (241 -> 242 -> 243 -> 244 -> 248 -> 265 -> 278), with that key added. Its
-- signature and return type do not change, so `create or replace` replaces it in place and the file
-- can be run twice. `get_shared_layaways` and the WhatsApp texts call it and are unchanged; the
-- texts ignore the new key (no template changes, owner's rule).
--
-- Run in DEV first, then in PRODUCTION before the code that reads `ordered`. The old code ignores
-- the key, so running it early is harmless.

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
        'photo_path', (select pr.photo_path from public.products pr where pr.id = x.product_id),
        -- NEW IN 297: what the customer ordered this line at, sealed by the catalogue order when it
        -- was sent. Null for a direct sale. The page decides whether to say the discount did not
        -- reach the layaway (`lib/layaways/promo-not-applied.ts`).
        'ordered', (
          select json_build_object('unit_price', ci.unit_price, 'promo_percent', ci.promo_percent, 'currency', ci.currency)
          from public.catalog_order_items ci
          where ci.id = x.catalog_order_item_id
        )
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

insert into public.schema_migrations (key, description)
values (
  '297_layaway_ordered_promo',
  'El enlace del cliente recibe, por cada línea de un apartado que viene de un pedido del catálogo, el precio y el descuento con que el cliente lo pidió (layaway_as_json.lines[].ordered), para decirle que la promoción no aplica al apartado. Decisión del dueño del 2026-12-27. Solo añade una clave; el resto es el cuerpo de la 278.'
)
on conflict (key) do nothing;
