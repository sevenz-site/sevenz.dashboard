-- 292 · The weekly cap of the client's cuota notices also counts the _v2 templates.
--
-- On 2026-12-22 Meta approved installment_due_soon_v2, overdue_debt_warning_v2 and
-- layaway_installment_due_v2 (same variables, clearer bullet labels), and the code switched to
-- them. Both functions below compute `ultimo_aviso`, the last reminder a client (or a phone)
-- got from this business, with a LIST of template names. Without the new names a v2 notice
-- would not count: a client could get one notice on Monday and another on Wednesday, breaking
-- the one-per-week cap.
--
-- The OLD names stay in the list on purpose. The switch happens on a release night: a client
-- who got the old-named notice at 7:00 must not get the v2 one the same day or the same week.
-- whatsapp_sends' idempotency index is (owner_id, template, period_key), so a new name with the
-- same period_key is NOT seen as a duplicate there; this cap is what holds it. Once seven days
-- have passed after the release, the old names only match rows older than the cap and do no
-- harm, so nobody has to come back and remove them.
--
-- Runs BEFORE the code in production (CLAUDE.md, deploy step 1). The old code with this
-- migration still works: it sends the old names, which the list still counts.
--
-- Bodies copied from the LAST definition of each function: whatsapp_cuotas_candidatas from 274,
-- whatsapp_layaway_cuotas_candidatas from 243. Only the template list changes. Same signatures,
-- so `create or replace` is safe and the file survives a re-run.

begin;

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
  phone text,
  cuota_days int[]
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
        and ws.template in (
          'installment_due_soon', 'overdue_debt_warning', 'layaway_installment_due',
          'installment_due_soon_v2', 'overdue_debt_warning_v2', 'layaway_installment_due_v2'
        )
        and (
          ws.client_id = mv.client_id
          or ws.recipient = public.normalize_whatsapp_phone(c.whatsapp)
        )
    ) as ultimo_aviso,
    public.normalize_whatsapp_phone(c.whatsapp) as phone,
    mv.cuota_days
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
    and coalesce(op.pending, 0) > public.money_tolerance(mv.currency);
$fn$;

revoke execute on function public.whatsapp_cuotas_candidatas() from public, anon, authenticated;
grant execute on function public.whatsapp_cuotas_candidatas() to service_role;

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
        and ws.template in (
          'installment_due_soon', 'overdue_debt_warning', 'layaway_installment_due',
          'installment_due_soon_v2', 'overdue_debt_warning_v2', 'layaway_installment_due_v2'
        )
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
  '292_client_notice_cap_v2_templates',
  'El tope semanal de avisos de cuota al cliente (fiado y apartado) cuenta también installment_due_soon_v2, overdue_debt_warning_v2 y layaway_installment_due_v2, aprobadas por Meta el 2026-12-22. Los nombres viejos se quedan en la lista para que la noche del cambio nadie reciba el mismo aviso dos veces.'
)
on conflict (key) do nothing;

commit;
