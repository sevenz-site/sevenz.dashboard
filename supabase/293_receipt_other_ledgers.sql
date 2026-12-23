-- 293_receipt_other_ledgers.sql
--
-- ENVIRONMENT: DEV branch (vzqppwrwnmlbrxizskdh) first. Production
-- (rabmiyqodnvnrwiartuj) only when the owner says to launch, and BEFORE the code that reads
-- `other_balances` (lib/whatsapp/recibo-cliente.ts).
--
-- WHAT IT DOES. `movement_notice_target` also returns `other_balances`: what the client still
-- owes in his OTHER ledgers, so the receipt can say «Te queda por pagar $0,00 y €30,00».
--
-- Owner's decision of 2026-12-23, relayed by the Release session: «Opción A: el recibo dice
-- «$0,00 y €30,00». María ve todo lo que debe.» The case: María owes $20 and €30, pays the $20,
-- and `abono_confirmation_v4` told her «Te queda por pagar $0,00», which reads as if she owed
-- nothing. Same approved template: only the value of {{new_balance}} changes.
--
-- WHICH LEDGERS. Only the other ones with something to pay (> 0). A ledger at zero has nothing to
-- add, and a ledger in credit cannot go after «Te queda por pagar»: written without its minus
-- (the CLAUDE.md rule for credit) it would read as debt. Colombian businesses have one ledger
-- (currency null) and get an empty list, so their receipt is unchanged.
--
-- WHERE THE FIGURE COMES FROM: `client_summary_all`, the same balance as the «Por cobrar» card
-- of the client's screen and of /s/[token]. A receipt that disagrees with the link its own
-- button opens reads as an error.
--
-- ORDER-SAFE BOTH WAYS. Old code ignores the new key; new code without this migration finds no
-- key and sends the paid ledger alone, as today. Run it first anyway: without it the new code
-- changes nothing.
--
-- RE-RUNNABLE: same signature and same return type, so `create or replace` replaces it in place.
-- Body copied from the last definition (101_recordatorio_de_plazo); the only addition is
-- `other_balances`.

begin;

create or replace function public.movement_notice_target(
  p_movement_id uuid,
  p_reminder boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  m record;
  v_display text;
  v_others jsonb;
begin
  select
    mv.id, mv.client_id, mv.source, mv.deleted_at, mv.type, mv.amount,
    mv.currency, mv.running_balance, mv.plazo_dias, mv.created_at,
    c.owner_id, c.name as client_name, c.whatsapp, c.trashed_at as client_trashed_at,
    o.business_name, o.first_name,
    (
      select sl.token from public.share_links sl
      where sl.client_id = c.id
      order by sl.created_at desc, sl.id desc limit 1
    ) as share_token
  into m
  from public.movements mv
  join public.clients c on c.id = mv.client_id
  join public.owners o on o.id = c.owner_id
  where mv.id = p_movement_id;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  if m.source <> 'manual' and not coalesce(p_reminder, false) then
    return jsonb_build_object('ok', false, 'reason', 'photo_import');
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

  v_display := case
    when coalesce(btrim(m.first_name), '') = '' then m.business_name
    else btrim(m.first_name) || ' (' || m.business_name || ')'
  end;

  -- The other ledgers with something still to pay, dollars before euros. Empty for a Colombian
  -- business (currency null): it has one ledger.
  select coalesce(
    jsonb_agg(jsonb_build_object('currency', x.cur, 'balance', x.bal) order by x.ord),
    '[]'::jsonb
  )
  into v_others
  from public.client_summary_all cs
  cross join lateral (
    values ('USD', cs.balance_usd, 1), ('EUR', cs.balance_eur, 2)
  ) as x(cur, bal, ord)
  where cs.client_id = m.client_id
    and m.currency is not null
    and x.cur <> m.currency
    and x.bal > 0;

  return jsonb_build_object(
    'ok', true,
    'movement_id', m.id,
    'client_id', m.client_id,
    'owner_id', m.owner_id,
    'client_name', m.client_name,
    'phone', public.normalize_whatsapp_phone(m.whatsapp),
    'type', m.type,
    'amount', m.amount,
    'currency', m.currency,
    'new_balance', m.running_balance,
    'other_balances', v_others,
    'business_display', v_display,
    'share_token', m.share_token
  );
end;
$fn$;

comment on function public.movement_notice_target(uuid, boolean) is
  'Si este movimiento puede generar un aviso al cliente, y todo lo que la plantilla necesita. MS-7 estrechado el 2026-10-14. Desde la 293 (2026-12-23) devuelve también other_balances: lo que el cliente debe en sus otros libros, para que el recibo diga «$0,00 y €30,00».';

revoke execute on function public.movement_notice_target(uuid, boolean) from public, anon, authenticated;
grant execute on function public.movement_notice_target(uuid, boolean) to service_role;

insert into public.schema_migrations (key, description)
values (
  '293_receipt_other_ledgers',
  'movement_notice_target devuelve other_balances: lo que el cliente todavía debe en sus OTROS libros (solo los mayores que cero, dólares antes que euros, leídos de client_summary_all como la tarjeta «Por cobrar»). Decisión del dueño del 2026-12-23: el recibo abono_confirmation_v4 dice «Te queda por pagar $0,00 y €30,00» en vez de solo «$0,00». Misma plantilla aprobada, solo cambia el valor de new_balance. Correr antes del código; sin ella el código manda el libro pagado solo, como antes.'
)
on conflict (key) do nothing;

commit;
