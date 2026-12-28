-- 298: the note «Lo pediste a … con −X%» goes only on the units the customer ordered.
--
-- Owner's decision of 2026-12-27, asked with the case in front of him: María orders 2 socks at
-- $5,00 (50 % off), the shopkeeper raises them to 3 and registers a layaway with «Registro
-- apartado» off. `registrarVenta` splits the line in two -- 2 units ordered and 1 added -- and both
-- halves carry the same `catalog_order_item_id`, so with 297 both said «Lo pediste a $5,00 con
-- −50%», including the sock she never ordered. His answer: «Solo en lo pedido».
--
-- The two halves are stored in one transaction, so `created_at` cannot tell them apart and the id
-- is random. What can: the ordered half always holds exactly the ordered quantity. So the line's
-- `ordered` object now also returns the order item's `id` and `quantity`, and the page keeps the
-- note on one line per item (`lib/layaways/promo-not-applied.ts`).
--
-- Only `layaway_as_json` changes, and only by two keys inside `ordered`. It is the body of 297
-- with those keys added; same signature and return type, so `create or replace` replaces it in
-- place and the file can be run twice. `get_shared_layaways` and the WhatsApp texts are unchanged.
--
-- Run in DEV first, then in PRODUCTION, after 297 and before the code that reads `ordered.id`.
-- The code from 297 ignores the new keys, so running it early is harmless.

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
          -- NEW IN 298: `id` and `quantity`, so the page can tell the units she ordered from the
          -- ones the shopkeeper added (both halves of a split line carry the same item).
          select json_build_object('id', ci.id, 'quantity', ci.quantity, 'unit_price', ci.unit_price, 'promo_percent', ci.promo_percent, 'currency', ci.currency)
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
  '298_layaway_ordered_quantity',
  'layaway_as_json.lines[].ordered también devuelve el id y la cantidad del producto pedido, para que la nota «Lo pediste a … con −X%» salga solo en las unidades que el cliente pidió y no en las que el tendero agregó al registrar. Decisión del dueño del 2026-12-27 («Solo en lo pedido»). Va después de la 297.'
)
on conflict (key) do nothing;
