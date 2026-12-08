-- 242 · The client's layaway payments carry their photo and description (CT-186, stage 6)
--
-- Owner's decision of 2026-12-08, «Hacer la pantalla»: the chevron of frame 26's payment rows
-- opens a screen of that payment on the client's link, the copy of the owner's
-- `apartados/[id]/abonos/[paymentId]` without actions. That screen shows the photo and the
-- description, so this function now returns them.
--
-- THIS DISPLACES WHAT 241 SAID, and both stay written: 241 left the photos out because no frame
-- drew them. The precedent that decides is older: on 2026-10-19 the owner chose that the client
-- sees the photo of his ordinary abonos (`app/s/[token]/t/[movementId]/page.tsx`, «HASTA HOY EL
-- CLIENTE NO VEÍA NINGUNA, a propósito… eligió que sí la vea»). A layaway payment is the same
-- money with the same attachment, so it follows the same rule.
--
-- THE PHOTO IS SIGNED BY THE PAGE, with the service key, from the `photo_path` THIS function
-- returns for THIS token's client. Never from anything in the URL.
--
-- Everything else is 241 unchanged. Same signature, so a plain drop + create; re-runnable.

begin;

drop function if exists public.get_shared_layaways(text);

create function public.get_shared_layaways(p_token text)
returns json
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select sl.client_id
    from public.share_links sl
    where sl.token = p_token
  )
  select case
    when not exists (select 1 from c) then null
    else coalesce((
      select json_agg(
        json_build_object(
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
              'amount', r.amount,
              'entry_currency', r.entry_currency,
              'entry_amount', r.entry_amount
            ))
            from public.layaway_retentions r
            where r.layaway_id = l.id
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
        order by l.created_at desc, l.id
      )
      from public.layaways l
      where l.client_id = (select client_id from c)
        and l.deleted_at is null
    ), '[]'::json)
  end;
$$;

revoke execute on function public.get_shared_layaways(text) from public;
grant execute on function public.get_shared_layaways(text) to anon, authenticated;

insert into public.schema_migrations (key, description)
values (
  '242_shared_layaway_payment_photo',
  'CT-186, apartado, etapa 6: get_shared_layaways devuelve también la foto y la descripción de cada abono, para la pantalla del abono del apartado en el enlace del cliente. Decisión del dueño el 2026-12-08 («Hacer la pantalla»), siguiendo la del 2026-10-19: el cliente ve la foto de sus abonos. La foto se firma en el servidor con la ruta que devuelve esta función, nunca con una que llegue por la URL.'
)
on conflict (key) do nothing;

commit;
