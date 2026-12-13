-- 258 — The automatic WhatsApp notices to a client, in the owner's bell (MS-56)
--
-- Owner's request of 2026-12-11: «Notificar cuando se le envía WhatsApp a un cliente con
-- nombre del cliente, hora de envío, aviso del saldo o cuota que se le notificó y si el
-- cliente accedió a su perfil desde la notificación». Plan in
-- ../docs/NOTIFICACIONES-PUSH-PLAN.md §1.
--
-- WHAT THIS ADDS TO `whatsapp_sends`, and why each column:
--
--   body_params   The body parameters exactly as they went to Meta, already formatted
--                 («$20,00», «cuota 2 de 4»). The bell repeats what the client READ, so it
--                 is stored at send time and never recomputed (CLAUDE.md, «UNA CIFRA DEL
--                 PASADO NO SE CALCULA CON DATOS DE HOY»). Not backfilled: nobody knows what
--                 an old message said, and writing it today would be a guess shaped like a
--                 record.
--   open_code     A random marker that travels in the button's URL suffix, per send. Owner's
--                 decision of 2026-12-11: «por mensaje a través de la variable del botón».
--                 It is what tells "opened from THIS message" apart from "opened the link
--                 some other way", which `link_opens` (005) cannot do.
--   opened_at     The first time the client came in through that button. First only: a
--                 second tap is the same answer to the owner's question.
--   owner_read_at When the owner last saw the row in the bell.
--
-- WHY FUNCTIONS AND NOT A GRANT. `whatsapp_sends` has RLS on and no grant to anyone
-- (065): it is written only by security-definer functions with the service key, and it
-- holds every business's sends. The owner reads his own rows through
-- `owner_client_notices`, which filters by `auth.uid()` itself and takes no owner id, so
-- there is nothing to pass that could reach another business.
--
-- ONLY SENDS MADE AFTER THIS MIGRATION SHOW UP: the bell lists rows with an `open_code`.
-- Listing the old ones would land dozens of unread rows in every bell on launch day, about
-- messages sent weeks ago, and none of them could ever turn into «abrió su saldo».
--
-- Re-runnable: `add column if not exists`, `create index if not exists`, and every function
-- is new here with a single signature, so `create or replace` is safe on a second run.

begin;

alter table public.whatsapp_sends add column if not exists body_params jsonb;
alter table public.whatsapp_sends add column if not exists open_code text;
alter table public.whatsapp_sends add column if not exists opened_at timestamptz;
alter table public.whatsapp_sends add column if not exists owner_read_at timestamptz;

-- The marker has to identify ONE send. 12 base64url characters (72 random bits) make a
-- collision practically impossible, and the index turns one into an error instead of an
-- open credited to the wrong message.
create unique index if not exists whatsapp_sends_open_code_key
  on public.whatsapp_sends (open_code)
  where open_code is not null;

-- The bell reads the newest client sends of one business.
create index if not exists whatsapp_sends_owner_client_notices_idx
  on public.whatsapp_sends (owner_id, sent_at desc)
  where audience = 'client' and open_code is not null;

comment on column public.whatsapp_sends.body_params is
  'Parametros del cuerpo tal como se le mandaron a Meta, ya formateados. Lo que leyo el cliente; la campana lo repite. Desde la 258; vacio antes.';
comment on column public.whatsapp_sends.open_code is
  'Marca aleatoria por envio que viaja en el sufijo del boton (/s/<token>/w/<marca>). Dice si el cliente abrio su saldo desde ESTE mensaje. Desde la 258.';
comment on column public.whatsapp_sends.opened_at is
  'Primera vez que el cliente entro por el boton de este mensaje. Desde la 258.';
comment on column public.whatsapp_sends.owner_read_at is
  'Ultima vez que el dueno vio esta fila en la campana. Desde la 258.';

-- ── 1. Stamping a send, right after reserving it and before calling Meta ────────────────
--
-- A separate call instead of two more arguments on `whatsapp_send_begin`: that function is
-- the gate every message goes through, with four caps, and changing its signature means
-- dropping both overloads under the deploy-order rule. A failure here costs the bell row,
-- never the message: the callers send with the plain token when this fails.
create or replace function public.whatsapp_send_note(
  p_id uuid,
  p_open_code text,
  p_body_params jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.whatsapp_sends
  set open_code = p_open_code,
      body_params = p_body_params
  where id = p_id
    and audience = 'client';
end;
$$;

revoke execute on function public.whatsapp_send_note(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.whatsapp_send_note(uuid, text, jsonb) to service_role;

-- ── 2. The client tapped the button ────────────────────────────────────────────────────
--
-- Called by `app/s/[token]/w/[code]/route.ts` with the service key. Both halves of the URL
-- have to agree: the marker AND the client's own token. A marker copied onto another
-- client's link credits nothing. Only a message Meta accepted (`ok`) can be opened.
create or replace function public.whatsapp_send_mark_opened(p_token text, p_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_found boolean;
begin
  update public.whatsapp_sends ws
  set opened_at = now()
  from public.share_links sl
  where ws.open_code = p_code
    and sl.token = p_token
    and sl.client_id = ws.client_id
    and ws.ok is true
    and ws.opened_at is null;
  v_found := found;
  return v_found;
end;
$$;

revoke execute on function public.whatsapp_send_mark_opened(text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_send_mark_opened(text, text) to service_role;

-- ── 3. The owner's bell ────────────────────────────────────────────────────────────────
--
-- UNREAD has two ways in: a row he has not seen, and a row he saw before the client opened
-- it. The second is the owner's «una sola fila que pasa a "✓ abrió su saldo"» (2026-12-11):
-- the row does not duplicate, it comes back to the top of his attention.
--
-- Rows still in flight (`ok` null) are left out: they turn into sent or failed within
-- seconds, and a row that says neither would be a third state the owner has no use for.
create or replace function public.owner_client_notices(p_limit integer default 50)
returns table (
  id uuid,
  client_id uuid,
  client_name text,
  template text,
  sent_at timestamptz,
  ok boolean,
  body_params jsonb,
  opened_at timestamptz,
  unread boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    ws.id,
    ws.client_id,
    c.name,
    ws.template,
    ws.sent_at,
    ws.ok,
    ws.body_params,
    ws.opened_at,
    (ws.owner_read_at is null or (ws.opened_at is not null and ws.opened_at > ws.owner_read_at))
  from public.whatsapp_sends ws
  left join public.clients c on c.id = ws.client_id
  where ws.owner_id = auth.uid()
    and ws.audience = 'client'
    and ws.open_code is not null
    and ws.ok is not null
  order by ws.sent_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

revoke execute on function public.owner_client_notices(integer) from public, anon;
grant execute on function public.owner_client_notices(integer) to authenticated, service_role;

-- The badge. Capped like every other count of the bell (lib/notifications/unread-count.ts):
-- it renders «9+», so nothing past the cap is worth counting.
create or replace function public.owner_unread_client_notices(p_cap integer default 10)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from (
    select 1
    from public.whatsapp_sends ws
    where ws.owner_id = auth.uid()
      and ws.audience = 'client'
      and ws.open_code is not null
      and ws.ok is not null
      and (ws.owner_read_at is null or (ws.opened_at is not null and ws.opened_at > ws.owner_read_at))
    limit least(greatest(coalesce(p_cap, 10), 1), 100)
  ) x;
$$;

revoke execute on function public.owner_unread_client_notices(integer) from public, anon;
grant execute on function public.owner_unread_client_notices(integer) to authenticated, service_role;

-- Opening the bell marks what it showed as seen, like every other row there.
create or replace function public.owner_mark_client_notices_read()
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.whatsapp_sends ws
  set owner_read_at = now()
  where ws.owner_id = auth.uid()
    and ws.audience = 'client'
    and ws.open_code is not null
    and ws.ok is not null
    and (ws.owner_read_at is null or (ws.opened_at is not null and ws.opened_at > ws.owner_read_at));
$$;

revoke execute on function public.owner_mark_client_notices_read() from public, anon;
grant execute on function public.owner_mark_client_notices_read() to authenticated, service_role;

insert into public.schema_migrations (key, description)
values (
  '258_client_notices_in_bell',
  'MS-56: los WhatsApp automaticos a clientes salen en la campana del dueno. whatsapp_sends gana body_params (lo que leyo el cliente, guardado al enviar), open_code (marca por envio en el sufijo del boton, decision del dueno del 2026-12-11), opened_at (primera vez que el cliente abrio su saldo desde ESE mensaje) y owner_read_at. Funciones: whatsapp_send_note y whatsapp_send_mark_opened (solo service_role), owner_client_notices, owner_unread_client_notices y owner_mark_client_notices_read (el dueno, filtradas por auth.uid()). Solo cuentan los envios hechos despues de esta migracion; no se rellena el pasado.'
)
on conflict (key) do nothing;

commit;

-- ── verification, after running the above ───────────────────────────────────────────────
--
-- 1. anon cannot call any of the five; the owner only the three of the bell:
--
-- select p.proname,
--        has_function_privilege('anon', p.oid, 'execute') as anon,
--        has_function_privilege('authenticated', p.oid, 'execute') as authenticated
-- from pg_proc p join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public'
--   and p.proname in ('whatsapp_send_note', 'whatsapp_send_mark_opened', 'owner_client_notices',
--                     'owner_unread_client_notices', 'owner_mark_client_notices_read');
--
-- EXPECTED: anon false in all five; authenticated true only in the three owner_*.
