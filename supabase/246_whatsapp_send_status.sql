-- 246 · The layaway's success screen reads its WhatsApp notice through a function (CT-186)
--
-- ENVIRONMENT: run in DEV first (vzqppwrwnmlbrxizskdh). Production (rabmiyqodnvnrwiartuj)
-- comes later, at the launch of v0.18.0, BEFORE the code.
-- Re-runnable: `create or replace` with an unchanged signature, grants restated, `on conflict`
-- on the ledger. Writes no data.
--
-- WHAT IT FIXES. «Le enviamos a María el resumen por WhatsApp» on the layaway's success screen
-- (`layawayCreatedNoticeShown`, lib/whatsapp/layaway-notices.ts) asked `whatsapp_sends` directly
-- with the service key. That table has RLS on, no policy and no grant (065), and production
-- revokes SELECT from `service_role` on tables like it: the read works in dev and cannot work
-- in production -- the /admin outage of 2026-09-05, the reason 067 put every write to this
-- table behind a function. The failure would have been silent: the read errors, the function
-- answers «not shown», and the sentence never appears for any business, with the message sent.
-- Found by `qa:service-role` in the v0.18.0 checklist on 2026-12-09, before it shipped.
--
-- WHAT IT RETURNS. For one business, one template and one period key: whether a send exists and
-- whether Kapso accepted it. `ok` null is a reservation still waiting on Kapso.
--
-- A FAILED TRY AND A LATER GOOD ONE CAN BOTH EXIST: the unique index of 067 ignores failed rows,
-- so the turn can be taken again. The row that is not a failure wins, then the newest. The old
-- direct read used `maybeSingle()`, which errors on two rows and so hid the sentence in exactly
-- the case where the retry went through.
--
-- WHO CALLS IT: the server only, with the service key and the owner's id taken from the session.
-- Revoked from public, anon and authenticated (all three: on Supabase a new function is granted
-- to each of them by name).

begin;

create or replace function public.whatsapp_send_status(
  p_owner_id uuid,
  p_template text,
  p_period_key text
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select jsonb_build_object('found', true, 'ok', s.ok)
        from public.whatsapp_sends s
       where s.owner_id = p_owner_id
         and s.template = p_template
         and s.period_key = p_period_key
       order by (s.ok is false), s.sent_at desc
       limit 1
    ),
    jsonb_build_object('found', false, 'ok', null)
  );
$$;

revoke execute on function public.whatsapp_send_status(uuid, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_send_status(uuid, text, text) to service_role;

comment on function public.whatsapp_send_status(uuid, text, text) is
  'Whether a WhatsApp send exists for (owner, template, period key) and whether Kapso accepted it: {found, ok}. ok null = reserved, still waiting. A non-failed row wins over a failed one. Server only (service_role): whatsapp_sends has no grant, so the app cannot read it directly in production. Migration 246.';

insert into public.schema_migrations (key, description)
values (
  '246_whatsapp_send_status',
  'whatsapp_send_status(owner, plantilla, clave): dice si un envío de WhatsApp existe y si Kapso lo aceptó. La pantalla de «apartado registrado» leía whatsapp_sends directo con la clave de servicio, que funciona en dev y no en producción (la tabla no tiene permisos): la frase «Le enviamos el resumen por WhatsApp» no habría salido nunca en producción. Lo encontró qa:service-role en el checklist de la v0.18.0. Solo el servidor puede llamarla. No escribe datos.'
)
on conflict (key) do nothing;

commit;
