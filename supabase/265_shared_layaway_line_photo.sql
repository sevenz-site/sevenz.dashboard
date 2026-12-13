-- 265 · The client's layaway draws each product's photo too (CT-186)
--
-- WHY. The owner sent frame `2424:23921` on 2026-12-12 as the base for the layaway's detail:
-- «Hace falta ajustar los estilos de los detalles de apartados para que están alineados con los
-- otros detalles de transacciones». Each product line there carries its 40px photo, the square
-- the transaction details have had since 2026-12-10. The customer's detail repeats the owner's
-- (frame 26 of `2424:23647`), and the owner already decided the customer sees these photos:
-- «Las fotos también la ve el cliente, pero sin abrir el detalle del producto» (2026-12-10,
-- migration 249, which did the same for a sale's lines).
--
-- WHY A MIGRATION. The owner's face reads `layaway_lines.product_id` directly. The customer's
-- link reads `get_shared_layaways`, which builds each layaway with `layaway_as_json`, field by
-- field: a column it does not name does not exist for `/s/[token]/a/[id]`.
--
-- WHAT CROSSES: the photo's path, nothing else of the product. Not the product's id (the
-- square does not open its card on the customer's face) and never its cost. Not a new
-- disclosure either: `product-photos` is a PUBLIC bucket (084), shown in the catalogue since then.
-- A product deleted since the layaway was made has `product_id` null (`on delete set null`, 236),
-- so its line gets `null` and the square draws its empty state.
--
-- ORDER DOES NOT MATTER: the old code ignores a key it does not read, and the new code draws no
-- square while the key is missing (`photoPath` undefined in `ProductosDeLaMoneda`).
--
-- The body is 248's, the last definition of this function (243, 244 and 248 define it; checked
-- by listing all three), with one key added. Re-runnable: `create or replace`, same signature
-- and return type, so no second overload.
--
-- ENVIRONMENT: DEV first (vzqppwrwnmlbrxizskdh). Production (rabmiyqodnvnrwiartuj) after 248,
-- at the launch.

begin;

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

revoke execute on function public.layaway_as_json(uuid) from public, anon, authenticated;
grant execute on function public.layaway_as_json(uuid) to service_role;

insert into public.schema_migrations (key, description)
values (
  '265_shared_layaway_line_photo',
  'El enlace del cliente recibe la foto de cada producto del apartado (layaway_as_json añade photo_path por línea), para el cuadrado a la izquierda del nombre del frame 2424:23921. Decisión del dueño del 2026-12-10: el cliente ve las fotos, sin abrir la ficha. Solo añade una clave; el resto es el cuerpo de la 248.'
)
on conflict (key) do nothing;

commit;
