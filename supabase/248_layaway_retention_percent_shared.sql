-- 248 · The client's side receives the retention's agreed percentage (CT-186)
--
-- WHAT WAS WRONG. A layaway of $3,05 with a 10 % retention read «Retienes $0,31 (10,2 %)»:
-- 10 % of $3,05 is $0,305, the book keeps cents, and the screens worked the percentage back
-- from the rounded amount ($0,31 / $3,05 = 10,16 %). The shopkeeper chose 10 %.
-- Owner's correction of 2026-12-10: «Corrígelo».
--
-- `layaway_retentions.percent` has stored the agreed figure since 238 -- the preset as chosen,
-- or the typed amount over the total for «Otro monto». The owner's screens read the table and
-- now use it (`retentionPercentLabel` in `lib/layaways/percent.ts`). The CLIENT's link and the
-- WhatsApp text read `layaway_as_json`, which built its retentions field by field without it.
-- This adds the one key; everything else is the body of 244, unchanged.
--
-- ORDER DOES NOT MATTER, on purpose: the old code ignores a key it does not read, and the new
-- code falls back to the amount while the key is missing. So the worst a wrong order does is
-- keep showing «10,2 %» on the client's side until this runs.
--
-- ENVIRONMENT: DEV first (vzqppwrwnmlbrxizskdh). Production after 244, at the launch.
-- Re-runnable: `create or replace` with the same signature and return type.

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
        'charged_amount', x.charged_amount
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
        -- NEW IN 248: the percentage as agreed, not one worked back from `amount`.
        'percent', r.percent,
        'amount', r.amount,
        'entry_currency', r.entry_currency,
        'entry_amount', r.entry_amount
      ))
      from public.layaway_retentions r
      where r.layaway_id = l.id
    ), '[]'::json),
    -- NEW IN 244: the sales its deliveries wrote (`sales.layaway_id`, 237). The client's history
    -- titles those rows «Apartado entregado» instead of «De contado» (owner's decision of
    -- 2026-12-08); `get_shared_balance` does not carry `layaway_id`, and this list is cheaper
    -- than rewriting its ~420 lines for one field.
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
  '248_layaway_retention_percent_shared',
  'El enlace del cliente y el texto de WhatsApp reciben el porcentaje de retención tal como se acordó (layaway_retentions.percent), para que «10 %» no salga como «10,2 %» al recalcularlo desde el monto redondeado. Corrección del dueño del 2026-12-10. Solo añade una clave a layaway_as_json; el resto es el cuerpo de la 244.'
)
on conflict (key) do nothing;

commit;
