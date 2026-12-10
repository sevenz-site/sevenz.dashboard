-- 243 · The layaway's WhatsApp notices to the client (CT-186, stage 7)
--
-- The first version, owner's decision of 2026-11-30: three templates, all approved by Meta and
-- compared with `../docs/WHATSAPP-PLANTILLAS.md` on 2026-12-08.
--
--   layaway_created            when the layaway is created (T1)
--   layaway_ready_for_pickup   with the payment that completes it in every currency (T3)
--   layaway_installment_due    before each installment, like the fiado's (T4)
--
-- This file gives the code what it needs and decides WHO may receive them. The code composes
-- and sends (`lib/whatsapp/layaway-notices.ts`).
--
-- WHO, all of it here, so the cron and the actions ask the same question:
--   - the client has a phone, consent (`client_accepts_whatsapp`) and is not in the trash;
--   - the layaway is not in the trash;
--   - the business can write (`owner_puede_escribir`: not paused, not blocked);
--   - the business has NOT switched them off (`owners.layaway_whatsapp_notices`, 236);
--   - AND the business is in its free trial, or on a plan whose limits say
--     `layaway_whatsapp_notices: true` -- Max, migration 234. Owner's decisions of 2026-12-02:
--     «se activarán solo cuando un cliente adquiera el plan de sevenz mayor a 19.50», and
--     «durante la prueba gratis funcionan». The limit is read from the subscription's own copy
--     first, then from the plan's catalogue row, exactly as `product_photo_cap` (235) reads
--     `photos_per_product`. Without 234 no plan carries the key, so only trials qualify: the
--     gate fails closed, never open.
--
-- WHAT CHANGES FOR WHAT ALREADY RUNS:
--
--   1. `whatsapp_send_begin` gains `p_layaway_id`. Until now a send to a client REQUIRED a
--      movement (`sin_movimiento`), and a layaway is not a movement (D1: it is not debt). With
--      `p_layaway_id` null the function behaves exactly as in 101, line by line, so every
--      existing send is unaffected. The photo-import check (MS-7) stays movement-only: a
--      layaway is always typed by the shopkeeper.
--   2. `whatsapp_cuotas_candidatas` (223) counts `layaway_installment_due` in its weekly cap.
--      T4 shares the fiado's cap: one cuota notice per phone and business per week, across both
--      families (T-tope, decided 2026-11-30). The fiado's goes first the day both are due: the
--      cron runs the fiado pass before the layaway pass, and the layaway pass sees that send.
--   3. `get_shared_layaways` (242) builds each layaway with the new `layaway_as_json`, so the
--      client's link and the messages read the SAME object. Its answer does not change.
--
-- Re-runnable: the gate's two signatures are both dropped; the rest is `create or replace`
-- with unchanged signatures, or new.

begin;

-- ── 1. One layaway as the client sees it ────────────────────────────────────
-- The object of `get_shared_layaways` (242), unchanged, so the parser of the link
-- (`lib/layaways/shared.ts`) reads the messages' layaways too. Internal: no grant to the
-- browser. The definer functions below and `get_shared_layaways` call it as their owner.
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

-- ── 2. The client's link, now through the same builder ─────────────────────
create or replace function public.get_shared_layaways(p_token text)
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
      select json_agg(public.layaway_as_json(l.id) order by l.created_at desc, l.id)
      from public.layaways l
      where l.client_id = (select client_id from c)
        and l.deleted_at is null
    ), '[]'::json)
  end;
$$;

revoke execute on function public.get_shared_layaways(text) from public;
grant execute on function public.get_shared_layaways(text) to anon, authenticated;

-- ── 3. May this business send them at all? ──────────────────────────────────
-- `null` when it may; otherwise a stable reason the code counts and logs:
--   paused         the business cannot write (paused, blocked, trial or payment expired)
--   switched_off   the shopkeeper turned them off in Mi negocio
--   no_plan        neither in the trial nor on a plan that includes them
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
    when exists (
      select 1
      from public.subscriptions s
      left join public.plans p on p.code = s.plan_code
      where s.owner_id = p_owner
        and (
          -- The trial. An expired one already answered `paused` above; asked again so this
          -- line is true on its own.
          (s.estado = 'demo' and (s.demo_termina_el is null or s.demo_termina_el >= now()))
          or (
            s.estado = 'activa'
            and coalesce(
              (s.limites ->> 'layaway_whatsapp_notices')::boolean,
              (p.limites ->> 'layaway_whatsapp_notices')::boolean,
              false
            )
          )
        )
    ) then null
    else 'no_plan'
  end;
$$;

revoke execute on function public.layaway_notices_blocked_reason(uuid) from public, anon, authenticated;
grant execute on function public.layaway_notices_blocked_reason(uuid) to service_role;

-- ── 4. Everything one notice needs, asked right before sending ──────────────
-- Same contract as `movement_notice_target` (101): `ok` false with a reason, or everything the
-- template needs. It never decides WHICH template: the code does, from the layaway.
create or replace function public.layaway_notice_target(p_layaway_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  m record;
  v_blocked text;
begin
  select
    l.id, l.owner_id, l.client_id, l.deleted_at, l.status,
    c.name as client_name, c.whatsapp, c.trashed_at as client_trashed_at,
    o.business_name, o.country,
    (
      select sl.token from public.share_links sl
      where sl.client_id = c.id
      order by sl.created_at desc, sl.id desc limit 1
    ) as share_token
  into m
  from public.layaways l
  join public.clients c on c.id = l.client_id
  join public.owners o on o.id = l.owner_id
  where l.id = p_layaway_id;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if m.deleted_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'deleted');
  end if;
  if m.client_trashed_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'client_trashed');
  end if;
  if public.normalize_whatsapp_phone(m.whatsapp) is null then
    return jsonb_build_object('ok', false, 'reason', 'no_phone');
  end if;
  if not public.client_accepts_whatsapp(m.client_id) then
    return jsonb_build_object('ok', false, 'reason', 'no_consent');
  end if;
  v_blocked := public.layaway_notices_blocked_reason(m.owner_id);
  if v_blocked is not null then
    return jsonb_build_object('ok', false, 'reason', v_blocked);
  end if;

  return jsonb_build_object(
    'ok', true,
    'layaway_id', m.id,
    'owner_id', m.owner_id,
    'client_id', m.client_id,
    'client_name', m.client_name,
    'phone', public.normalize_whatsapp_phone(m.whatsapp),
    'business_name', m.business_name,
    'country', m.country,
    'share_token', m.share_token,
    'layaway', public.layaway_as_json(m.id)
  );
end;
$fn$;

revoke execute on function public.layaway_notice_target(uuid) from public, anon, authenticated;
grant execute on function public.layaway_notice_target(uuid) to service_role;

-- ── 5. The send gate, which until now only knew movements ───────────────────
drop function if exists public.whatsapp_send_begin(uuid, text, text, text, text, uuid, uuid, boolean);
drop function if exists public.whatsapp_send_begin(uuid, text, text, text, text, uuid, uuid, boolean, uuid);

create function public.whatsapp_send_begin(
  p_owner_id uuid,
  p_template text,
  p_period_key text,
  p_audience text default 'owner',
  p_recipient text default null,
  p_client_id uuid default null,
  p_movement_id uuid default null,
  p_reminder boolean default false,
  -- New in 243, last and defaulted, so every existing call resolves unchanged.
  p_layaway_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_id uuid;
  v_mes int;
  v_destinatarios_hoy int;
  v_clientes_hoy int;
  v_recordatorios_negocio int;
  v_origen text;
  v_tope_mensual constant int := 1600;
  v_tope_diario_destinatarios constant int := 200;
  v_tope_diario_clientes constant int := 150;
  v_tope_recordatorios_negocio constant int := 20;
  v_audience text := coalesce(p_audience, 'owner');
  v_clave text := coalesce(p_recipient, p_owner_id::text);
begin
  if v_audience not in ('owner', 'client') then
    return jsonb_build_object('skip', 'audiencia_invalida');
  end if;

  if v_audience = 'client' then
    if p_movement_id is null and p_layaway_id is null then
      return jsonb_build_object('skip', 'sin_movimiento');
    end if;

    if p_movement_id is not null then
      select source into v_origen from public.movements where id = p_movement_id;

      if v_origen is null then
        return jsonb_build_object('skip', 'movimiento_no_existe');
      end if;

      -- MS-7, narrowed in 101: a photo import only stops what fires on save.
      if v_origen <> 'manual' and not coalesce(p_reminder, false) then
        return jsonb_build_object('skip', 'photo_import');
      end if;
    else
      -- A layaway notice: the layaway exists, is this business's, and is not in the trash.
      if not exists (
        select 1 from public.layaways l
        where l.id = p_layaway_id and l.owner_id = p_owner_id and l.deleted_at is null
      ) then
        return jsonb_build_object('skip', 'apartado_no_existe');
      end if;
    end if;
  end if;

  update public.whatsapp_sends
  set ok = false, error = 'sin respuesta'
  where ok is null and sent_at < now() - interval '15 minutes';

  select count(*) into v_mes
  from public.whatsapp_sends
  where sent_at >= date_trunc('month', now()) and ok is not false;

  if v_mes >= v_tope_mensual then
    return jsonb_build_object('skip', 'tope_mensual', 'enviados_mes', v_mes);
  end if;

  select
    count(distinct coalesce(recipient, owner_id::text)),
    count(distinct coalesce(recipient, owner_id::text)) filter (where audience = 'client')
  into v_destinatarios_hoy, v_clientes_hoy
  from public.whatsapp_sends
  where sent_at >= now() - interval '24 hours' and ok is not false;

  if not exists (
    select 1 from public.whatsapp_sends
    where coalesce(recipient, owner_id::text) = v_clave
      and sent_at >= now() - interval '24 hours' and ok is not false
  ) then
    if v_destinatarios_hoy >= v_tope_diario_destinatarios then
      return jsonb_build_object('skip', 'tope_diario', 'destinatarios_hoy', v_destinatarios_hoy);
    end if;

    if v_audience = 'client' and v_clientes_hoy >= v_tope_diario_clientes then
      return jsonb_build_object('skip', 'tope_diario_clientes', 'clientes_hoy', v_clientes_hoy);
    end if;
  end if;

  if v_audience = 'client' and coalesce(p_reminder, false) then
    select count(distinct coalesce(recipient, owner_id::text))
    into v_recordatorios_negocio
    from public.whatsapp_sends
    where owner_id = p_owner_id
      and audience = 'client'
      and reminder is true
      and sent_at >= now() - interval '24 hours'
      and ok is not false;

    if v_recordatorios_negocio >= v_tope_recordatorios_negocio then
      return jsonb_build_object(
        'skip', 'tope_recordatorios_negocio',
        'recordatorios_hoy', v_recordatorios_negocio
      );
    end if;
  end if;

  insert into public.whatsapp_sends (
    owner_id, template, period_key, audience, recipient, client_id, reminder
  )
  values (
    p_owner_id, p_template, p_period_key, v_audience, p_recipient, p_client_id,
    coalesce(p_reminder, false)
  )
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('skip', 'ya_enviado');
  end if;

  return jsonb_build_object(
    'id', v_id,
    'alarma', v_mes >= (v_tope_mensual * 0.7)::int,
    'enviados_mes', v_mes
  );
end;
$fn$;

comment on function public.whatsapp_send_begin(uuid, text, text, text, text, uuid, uuid, boolean, uuid) is
  'Reserva el turno de un envio antes de llamar a Kapso. Tres topes: 200 destinatarios unicos/24h, 150 de clientes, y 20 recordatorios por negocio y por dia (MS-27). Un envio a cliente exige p_movement_id o, desde la 243, p_layaway_id (los avisos del apartado). MS-7 solo mira movimientos.';

revoke execute on function public.whatsapp_send_begin(uuid, text, text, text, text, uuid, uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_send_begin(uuid, text, text, text, text, uuid, uuid, boolean, uuid) to service_role;

-- ── 6. The fiado's weekly cap now sees the layaway's notice too ─────────────
-- 223 unchanged except the template list of `ultimo_aviso`.
create or replace function public.whatsapp_cuotas_candidatas()
returns table (
  movement_id uuid,
  client_id uuid,
  owner_id uuid,
  created_at timestamptz,
  amount numeric,
  currency text,
  plazo_dias int,
  cuotas int,
  pendiente numeric,
  business_name text,
  country text,
  is_flagged boolean,
  balance numeric,
  balance_usd numeric,
  balance_eur numeric,
  ultimo_aviso timestamptz,
  phone text
)
language sql
stable
security definer
set search_path = public
as $fn$
  select
    mv.id,
    mv.client_id,
    cl.owner_id,
    mv.created_at,
    mv.amount,
    mv.currency,
    mv.plazo_dias,
    mv.cuotas,
    coalesce(op.pending, 0) as pendiente,
    o.business_name,
    o.country,
    coalesce(c.is_flagged, false) as is_flagged,
    cl.balance,
    cl.balance_usd,
    cl.balance_eur,
    (
      select max(ws.sent_at)
      from public.whatsapp_sends ws
      where ws.owner_id = cl.owner_id
        and ws.audience = 'client'
        and ws.reminder is true
        and ws.ok is not false
        and ws.template in ('installment_due_soon', 'overdue_debt_warning', 'layaway_installment_due')
        and (
          ws.client_id = mv.client_id
          or ws.recipient = public.normalize_whatsapp_phone(c.whatsapp)
        )
    ) as ultimo_aviso,
    public.normalize_whatsapp_phone(c.whatsapp) as phone
  from public.movements mv
  join public.clients c on c.id = mv.client_id
  join public.client_summary_all cl on cl.client_id = mv.client_id
  join public.owners o on o.id = cl.owner_id
  left join lateral (
    select oc.pending
    from public.get_open_charges_for_client(mv.client_id) oc
    where oc.movement_id = mv.id
  ) op on true
  where mv.type = 'charge'
    and mv.deleted_at is null
    and mv.plazo_dias is not null
    and mv.plazo_dias > 0
    and mv.created_at + (interval '1 day' * (mv.plazo_dias + 16)) >= now()
    and cl.trashed_at is null
    and cl.deleted_at is null
    and (case mv.currency
           when 'USD' then cl.balance_usd
           when 'EUR' then cl.balance_eur
           else cl.balance
         end) > 0
    and public.normalize_whatsapp_phone(c.whatsapp) is not null
    and public.client_accepts_whatsapp(mv.client_id)
    and public.owner_puede_escribir(cl.owner_id)
    and coalesce(op.pending, 0) > 0.005;
$fn$;

-- ── 7. Who might get T4 today ───────────────────────────────────────────────
-- Open layaways with a live installment due in the next 8 days. A coarse filter: which
-- installment is due TODAY, and whether it is already covered, is decided in the code with
-- `installmentStatuses`, the function that paints the «Estado» column, so the message and the
-- table cannot disagree. `ultimo_aviso` counts BOTH families (T-tope).
create or replace function public.whatsapp_layaway_cuotas_candidatas()
returns table (
  layaway_id uuid,
  owner_id uuid,
  client_id uuid,
  phone text,
  business_name text,
  country text,
  ultimo_aviso timestamptz,
  layaway json
)
language sql
stable
security definer
set search_path = public
as $fn$
  select
    l.id,
    l.owner_id,
    l.client_id,
    public.normalize_whatsapp_phone(c.whatsapp),
    o.business_name,
    o.country,
    (
      select max(ws.sent_at)
      from public.whatsapp_sends ws
      where ws.owner_id = l.owner_id
        and ws.audience = 'client'
        and ws.reminder is true
        and ws.ok is not false
        and ws.template in ('installment_due_soon', 'overdue_debt_warning', 'layaway_installment_due')
        and (
          ws.client_id = l.client_id
          or ws.recipient = public.normalize_whatsapp_phone(c.whatsapp)
        )
    ),
    public.layaway_as_json(l.id)
  from public.layaways l
  join public.clients c on c.id = l.client_id
  join public.owners o on o.id = l.owner_id
  where l.status = 'open'
    and l.deleted_at is null
    and c.trashed_at is null
    and public.normalize_whatsapp_phone(c.whatsapp) is not null
    and public.client_accepts_whatsapp(l.client_id)
    and public.layaway_notices_blocked_reason(l.owner_id) is null
    and exists (
      select 1 from public.layaway_installments i
      where i.layaway_id = l.id
        and i.superseded_at is null
        and i.due_date between current_date - 1 and current_date + 8
    );
$fn$;

revoke execute on function public.whatsapp_layaway_cuotas_candidatas() from public, anon, authenticated;
grant execute on function public.whatsapp_layaway_cuotas_candidatas() to service_role;

insert into public.schema_migrations (key, description)
values (
  '243_layaway_whatsapp_notices',
  'CT-186, apartado, etapa 7: los tres avisos de WhatsApp al cliente (layaway_created, layaway_ready_for_pickup, layaway_installment_due). La puerta de envío (whatsapp_send_begin) acepta un apartado además de un movimiento; layaway_notices_blocked_reason decide si el negocio puede mandarlos (prueba gratis o un plan con layaway_whatsapp_notices, es decir Max, y el interruptor de Mi negocio encendido); layaway_notice_target y whatsapp_layaway_cuotas_candidatas dan lo que el mensaje necesita; el tope semanal de cuotas cuenta las dos familias, fiado y apartado. get_shared_layaways construye cada apartado con layaway_as_json y contesta lo mismo que antes. Decisiones del dueño del 2026-11-30 y 2026-12-02.'
)
on conflict (key) do nothing;

commit;
