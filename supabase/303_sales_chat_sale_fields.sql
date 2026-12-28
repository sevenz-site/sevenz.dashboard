-- 303 · WHAT A SALE REGISTERED FROM THE ASSISTANT KEEPS (MS-58, 2026-12-28)
--
-- The short form of the assistant (frames B2, B3, B5) registers with the same action as the sale
-- of today (D30), and adds four things the sale could not keep until now:
--
--   · D74, the owner's words: «Solo esta venta, el detalle muestra el precio del catálogo y el
--     precio al que se vendió por este canal». `unit_price` stays what was charged, so every total,
--     fiado and report reads it as before; `catalog_price` keeps what the catalogue said, and is
--     null when the shopkeeper did not change it. The catalogue itself is never touched.
--   · D75: «Solo en esta venta, el detalle muestra el costo del catálogo y el de este canal».
--     Same shape: `unit_cost` (migration 194) is the cost of THIS sale, which is the one Reportes
--     subtracts (rule «UNA CIFRA DEL PASADO NO SE CALCULA CON DATOS DE HOY»); `catalog_cost` keeps
--     the catalogue's, frozen in the line's currency the same way, null when unchanged.
--   · D66 and D76: «Comisiones e impuestos», per line (D69), in the line's currency, for the whole
--     line (not per unit: the frame computes 2 × (75 − 45) − 20). Reportes subtracts it. The owner
--     sees it in the transaction detail; the client never does: `get_shared_balance` builds its
--     JSON field by field and is not changed here (D36, D76).
--   · D22 and D71: the sale's photos, the payment capture and the product's, in one list with the
--     label Sevenz gave each one. Owner only, like the note (D36).
--
-- `channel` says where the sale was registered. Only 'assistant' exists; null is every other sale,
-- including all the ones written before this migration.
--
-- NOTHING IS BACKFILLED: a sale written before this has no channel price, no commissions and no
-- photos, and inventing them would present a guess as a record.

alter table public.sale_lines add column if not exists catalog_price numeric(14, 4);
alter table public.sale_lines add column if not exists catalog_cost numeric(14, 4);
alter table public.sale_lines add column if not exists commission numeric(14, 4);

alter table public.sale_lines drop constraint if exists sale_lines_catalog_price_check;
alter table public.sale_lines add constraint sale_lines_catalog_price_check
  check (catalog_price is null or catalog_price >= 0);
alter table public.sale_lines drop constraint if exists sale_lines_catalog_cost_check;
alter table public.sale_lines add constraint sale_lines_catalog_cost_check
  check (catalog_cost is null or catalog_cost >= 0);
alter table public.sale_lines drop constraint if exists sale_lines_commission_check;
alter table public.sale_lines add constraint sale_lines_commission_check
  check (commission is null or (commission >= 0 and commission <= 100000000000));

alter table public.sales add column if not exists channel text;
alter table public.sales add column if not exists photos jsonb;

alter table public.sales drop constraint if exists sales_channel_check;
alter table public.sales add constraint sales_channel_check
  check (channel is null or channel in ('assistant'));

-- At most 5 photos (the cap the owner approved with frame B9), each one a path and a label.
alter table public.sales drop constraint if exists sales_photos_check;
alter table public.sales add constraint sales_photos_check
  check (photos is null or (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 5));

-- THE MONTH'S CLOSE FOR THE SERVER (migration 213) LEARNS THE COMMISSION, so the Thursday message
-- subtracts it exactly as the Reportes card does: both run `calcularCierre`, and `qa:cierre-mensual`
-- compares them. Same signature and return type as 213, so `create or replace` replaces it in place
-- (no second overload) and the file can run again.
create or replace function public.whatsapp_monthly_close_rows(
  p_owner_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object(
    'lineas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'sale_id', l.sale_id,
               'currency', l.currency,
               'quantity', l.quantity,
               'unit_price', l.unit_price,
               'unit_cost', l.unit_cost,
               'commission', l.commission))
        from public.sale_lines l
        join public.sales s on s.id = l.sale_id
       where s.owner_id = p_owner_id
         and s.deleted_at is null
         and s.created_at >= p_from
         and s.created_at < p_to
    ), '[]'::jsonb),
    'devoluciones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'currency', r.currency,
               'quantity', r.quantity,
               'unit_price', r.unit_price,
               'amount', r.amount,
               'unit_cost', rl.unit_cost))
        from public.sale_returns r
        left join public.sale_lines rl on rl.id = r.sale_line_id
       where r.owner_id = p_owner_id
         and r.deleted_at is null
         and r.created_at >= p_from
         and r.created_at < p_to
    ), '[]'::jsonb)
  );
$fn$;

revoke execute on function public.whatsapp_monthly_close_rows(uuid, timestamptz, timestamptz) from public;
revoke execute on function public.whatsapp_monthly_close_rows(uuid, timestamptz, timestamptz) from anon;
revoke execute on function public.whatsapp_monthly_close_rows(uuid, timestamptz, timestamptz) from authenticated;
grant execute on function public.whatsapp_monthly_close_rows(uuid, timestamptz, timestamptz) to service_role;

-- B7: AFTER SAVING, THE CONVERSATION SAYS «Venta registrada» WITH «Ver venta». The turn keeps
-- which sale and which book (the detail lives at /transacciones/venta/<id>/<usd|eur|cop>), and its
-- link is 'venta'. Written by the server only; the address is built from these two, never stored.
alter table public.sales_chat_turns add column if not exists sale_id uuid references public.sales (id) on delete set null;
alter table public.sales_chat_turns add column if not exists sale_book text;
alter table public.sales_chat_turns drop constraint if exists sales_chat_turns_sale_book_check;
alter table public.sales_chat_turns add constraint sales_chat_turns_sale_book_check
  check (sale_book is null or sale_book in ('usd', 'eur', 'cop'));
alter table public.sales_chat_turns drop constraint if exists sales_chat_turns_link_check;
alter table public.sales_chat_turns add constraint sales_chat_turns_link_check
  check (link is null or link in ('cierre', 'registrar', 'venta'));

-- Both signatures dropped: 302's and this one, so the file runs again (CLAUDE.md, «A migration
-- must survive being re-run»).
drop function if exists public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb);
drop function if exists public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb, uuid, text);
create function public.sales_chat_add_turn(
  p_owner uuid,
  p_since timestamptz,
  p_source text,
  p_role text,
  p_body text,
  p_photos jsonb,
  p_draft uuid,
  p_link text,
  p_choices jsonb,
  p_sale uuid,
  p_sale_book text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  delete from public.sales_chat_turns where owner_id = p_owner and created_at < p_since;
  -- A sale of another business is never linked: the id is checked against the owner here too.
  insert into public.sales_chat_turns (owner_id, source, role, body, photos, draft_id, link, choices, sale_id, sale_book)
  values (
    p_owner, p_source, p_role, left(coalesce(p_body, ''), 4000), p_photos, p_draft, p_link, p_choices,
    (select s.id from public.sales s where s.id = p_sale and s.owner_id = p_owner),
    p_sale_book
  )
  returning id into v_id;
  return v_id;
end;
$$;

drop function if exists public.sales_chat_turns_since(uuid, timestamptz);
create function public.sales_chat_turns_since(p_owner uuid, p_since timestamptz)
returns table (
  id uuid,
  created_at timestamptz,
  source text,
  role text,
  body text,
  photos jsonb,
  draft_id uuid,
  link text,
  choices jsonb,
  sale_id uuid,
  sale_book text
)
language sql
stable
security definer
set search_path = public
as $$
  select t.id, t.created_at, t.source, t.role, t.body, t.photos, t.draft_id, t.link, t.choices, t.sale_id, t.sale_book
    from public.sales_chat_turns t
   where t.owner_id = p_owner and t.created_at >= p_since
   order by t.created_at, t.id
   limit 300;
$$;

revoke all on function public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb, uuid, text) from public;
revoke all on function public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb, uuid, text) from anon;
revoke all on function public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb, uuid, text) from authenticated;
grant execute on function public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb, uuid, text) to service_role;
revoke all on function public.sales_chat_turns_since(uuid, timestamptz) from public;
revoke all on function public.sales_chat_turns_since(uuid, timestamptz) from anon;
revoke all on function public.sales_chat_turns_since(uuid, timestamptz) from authenticated;
grant execute on function public.sales_chat_turns_since(uuid, timestamptz) to service_role;

insert into public.schema_migrations (key, description)
values (
  '303_sales_chat_sale_fields',
  'Chat de ventas (MS-58): la venta registrada desde el asistente guarda el precio y el costo del catálogo cuando se cambiaron para esa venta (sale_lines.catalog_price, catalog_cost, D74 y D75), las comisiones e impuestos por línea (sale_lines.commission, D66 y D76), las fotos con su etiqueta (sales.photos, D71) y el canal (sales.channel = assistant). whatsapp_monthly_close_rows devuelve la comisión para que el cierre del jueves la reste igual que Reportes. La conversación del asistente guarda la venta de «Venta registrada» (sales_chat_turns.sale_id y sale_book, link venta) y sales_chat_add_turn / sales_chat_turns_since la reciben y la devuelven. Nada se rellena hacia atrás.'
)
on conflict (key) do nothing;
