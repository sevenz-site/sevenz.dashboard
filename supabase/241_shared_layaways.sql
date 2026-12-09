-- 241 · The client's link shows his layaways (CT-186, stage 6)
--
-- Frames 13 («Tus apartados», under the balance) and 26 (the layaway's detail, «sin botones»)
-- of section `2424:23647`, and D11 of `../docs/APARTADO-PLAN.md`: the client sees his products,
-- what he paid, «Falta para retirar» (never «Por cobrar»: a layaway is not debt), the deadline
-- and what the business keeps if he cancels.
--
-- WHICH LAYAWAYS. Owner's answer of 2026-12-08: «También los entregados y cancelados, debe haber
-- filtro por estado y los vivos por defecto». So this returns EVERY layaway of the client that is
-- not in the papelera, in any state; the screen filters, and opens on the live ones.
--
-- A FUNCTION OF ITS OWN, NOT A KEY OF `get_shared_balance`. That one is ~420 lines rewritten by
-- every migration that touches it (the last in 232), and `get_shared_open_charges` and
-- `get_shared_days_since_payment` (145) already set the pattern of a small definer function per
-- question, resolved by the token alone. A failure here leaves the balance page whole: the
-- caller draws no layaway section rather than a broken link.
--
-- IT RETURNS ROWS, NOT FIGURES. «Abonado», «Falta para retirar», the state and the installments'
-- status are computed in TypeScript by the same functions the owner's screens use
-- (`lib/layaways/book.ts`, `installment-status.ts`), so the two faces cannot disagree. Computing
-- them here a second time is the trap of `CT-124`.
--
-- WHAT IT DOES NOT RETURN, on purpose: who registered anything, photos of payments, the deadline
-- changes' reasons, and the stock the shopkeeper added (`stock_added`). None of it is drawn in
-- the frames, and the rule of this function's siblings is that a column not named here does not
-- exist for the client.
--
-- `null` for an unknown token, like `get_shared_balance`: the page already 404s on that, and an
-- error text never reaches a public caller (CLAUDE.md, «Mask raw errors»).
--
-- RE-RUNNABLE: the function is dropped with its exact argument list before being created.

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
  '241_shared_layaways',
  'CT-186, apartado, etapa 6: get_shared_layaways(token) devuelve al enlace del cliente todos sus apartados que no están en la papelera, en cualquier estado, con sus productos, abonos, cuotas vigentes, retención acordada y lo que pasó con el dinero si se canceló. Decisión del dueño el 2026-12-08: el cliente ve también los entregados y cancelados, con filtro por estado y los vivos por defecto. Devuelve filas, no cifras: lo abonado, lo que falta y el estado se calculan con las mismas funciones que la pantalla del dueño. Nada lo lee hasta que salga la pantalla del cliente.'
)
on conflict (key) do nothing;

commit;
