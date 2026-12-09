-- 244 · A layaway's delivery has its own title in the history, and the notices' plan is one
--       function (CT-186)
--
-- Owner's decision of 2026-12-08: the delivery of a layaway is titled «Apartado entregado»
-- («Plan separe entregado» in Colombia) in the history, not «De contado», in both views.
--
-- The owner's side reads `sales.layaway_id` directly. The client's side reads cash sales from
-- `get_shared_balance`, which does not return it; instead `layaway_as_json` (243) now lists the
-- ids of the sales each layaway's deliveries wrote, and the link already loads the client's
-- layaways through `get_shared_layaways`. Same object for both callers, one more key.
--
-- It also splits the PLAN half out of `layaway_notices_blocked_reason` (243) into
-- `layaway_notices_plan`, because the owner's screens now need it on its own: the payment's box
-- and the Mi negocio switch show «Ya tienes activas…» (Max), «…durante tu prueba gratis» (trial)
-- or the Max notice (no plan) -- frames 1d, 1e, 1f, 1g, 28, 28b, 28c. One function decides it
-- for the sender and for the screens, so a screen can never say «activas» while the cron
-- skips the business. `layaway_notices_blocked_reason` keeps its signature and its answers.
--
-- ENVIRONMENT: DEV first (vzqppwrwnmlbrxizskdh). Production after 243, at the launch.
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

-- ── The notices' plan: 'trial', 'max' or 'none' ──────────────────────────────────────────────
-- Same rows and the same reading as 243: an unexpired trial, or an active subscription whose own
-- limits or plan limits include `layaway_whatsapp_notices`. Read by the service role only (the
-- owner's screens ask through a server action that passes the session's own id).
create or replace function public.layaway_notices_plan(p_owner uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1 from public.subscriptions s
      where s.owner_id = p_owner
        and s.estado = 'demo'
        and (s.demo_termina_el is null or s.demo_termina_el >= now())
    ) then 'trial'
    when exists (
      select 1
      from public.subscriptions s
      left join public.plans p on p.code = s.plan_code
      where s.owner_id = p_owner
        and s.estado = 'activa'
        and coalesce(
          (s.limites ->> 'layaway_whatsapp_notices')::boolean,
          (p.limites ->> 'layaway_whatsapp_notices')::boolean,
          false
        )
    ) then 'max'
    else 'none'
  end;
$$;

revoke execute on function public.layaway_notices_plan(uuid) from public, anon, authenticated;
grant execute on function public.layaway_notices_plan(uuid) to service_role;

-- Same answers as 243 (paused, switched_off, no_plan, null), now reading the plan above.
create or replace function public.layaway_notices_blocked_reason(p_owner uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not public.owner_puede_escribir(p_owner) then 'paused'
    when not coalesce((select o.layaway_whatsapp_notices from public.owners o where o.id = p_owner), false)
      then 'switched_off'
    when public.layaway_notices_plan(p_owner) = 'none' then 'no_plan'
    else null
  end;
$$;

revoke execute on function public.layaway_notices_blocked_reason(uuid) from public, anon, authenticated;
grant execute on function public.layaway_notices_blocked_reason(uuid) to service_role;


insert into public.schema_migrations (key, description)
values (
  '244_layaway_delivery_sale_ids',
  'CT-186: cada apartado del enlace del cliente trae los ids de las ventas de sus entregas (layaway_as_json.sale_ids), para que el historial del cliente titule esa fila «Apartado entregado» en vez de «De contado» (decisión del dueño del 2026-12-08). Y layaway_notices_plan (prueba, max o ninguno) separa la parte del plan de layaway_notices_blocked_reason, para que la casilla del pago y el interruptor de Mi negocio lean la misma decisión que el envío.'
)
on conflict (key) do nothing;

commit;
