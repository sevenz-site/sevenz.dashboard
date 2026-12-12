-- ═══════════════════════════════════════════════════════════════════════
-- 263 · A CLIENT'S EMAIL, OPTIONAL: on the ficha, and in the catalogue cart
--
-- Owner's request of 2026-12-11: «Formulario "Quién hace el pedido" y agregar nuevo
-- cliente agregar input "Correo", en ambos como opcional». Asked the same day where it
-- shows afterwards, he chose «En la ficha y en Editar»: the client's ficha lists it and
-- «Editar cliente» changes it. The email an order carries goes to the ficha when the
-- order is registered: a new ficha takes it, an existing ficha only when it has none.
-- Nothing is sent to these addresses yet; this only stores them.
--
-- (258 is the bell's notices; 259 to 262 were left to the PL-52 work in progress.)
--
-- ───────────────────────────────────────────────────────────────────────
-- WHAT CHANGES
--
--   1. `clients.email` and `catalog_orders.customer_email`, both nullable, with the same
--      shape check `lib/clients/email.ts` applies before saving. The check is deliberately
--      no stricter than that function: if the app accepted what the database refuses, the
--      save would fail with a constraint name on the shopkeeper's screen.
--   2. `create_catalog_order` gains `p_customer_email`, default null, the way 157 added
--      the address. A browser still holding the previous bundle calls it with nine named
--      arguments for hours after a deploy; with the default that call still resolves and
--      the order is saved without an email, which is what happened before. The other way
--      round would refuse every order from a stale tab.
--
-- RE-RUNNABLE. `add column if not exists`, each check dropped before being added, and
-- BOTH signatures of `create_catalog_order` dropped before the create (CLAUDE.md, «A
-- migration must survive being re-run»): the nine-argument one from 157 and the
-- ten-argument one this file creates.
--
-- NO GRANT CHANGES. `clients` is read and written by the owner under RLS with table-level
-- grants, so the new column is covered; `catalog_orders` is only written through
-- `create_catalog_order` (security definer).
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. The columns ─────────────────────────────────────────────────────
alter table public.clients add column if not exists email text;
alter table public.clients drop constraint if exists clients_email_shape;
alter table public.clients
  add constraint clients_email_shape check (
    email is null
    or (char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
  );
comment on column public.clients.email is
  'Optional. Typed by the shopkeeper, or carried over from a catalogue order. Nothing is sent to it yet. Migration 263.';

alter table public.catalog_orders add column if not exists customer_email text;
alter table public.catalog_orders drop constraint if exists catalog_orders_customer_email_shape;
alter table public.catalog_orders
  add constraint catalog_orders_customer_email_shape check (
    customer_email is null
    or (char_length(customer_email) <= 254 and customer_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
  );
comment on column public.catalog_orders.customer_email is
  'Optional email the customer typed in the cart. Copied to the ficha when the order is registered. Migration 263.';

-- ── 2. The cart sends it ───────────────────────────────────────────────
drop function if exists public.create_catalog_order(text, text, text, text, text, boolean, text, jsonb, text);
drop function if exists public.create_catalog_order(text, text, text, text, text, boolean, text, jsonb, text, text);

create function public.create_catalog_order(
  p_token text,
  p_customer_name text,
  p_customer_document text,
  p_customer_document_type text,
  p_customer_whatsapp text,
  p_wants_notices boolean,
  p_consent_text text,
  p_items jsonb,
  -- Optional since 157: a customer who gives no address still gets to order.
  p_customer_address text default null,
  -- Optional, same reason. Since 263.
  p_customer_email text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_resultado jsonb;
  v_direccion text;
  v_correo text;
begin
  v_direccion := nullif(btrim(coalesce(p_customer_address, '')), '');
  v_correo := lower(nullif(btrim(coalesce(p_customer_email, '')), ''));

  -- A MALFORMED EMAIL IS DROPPED, NOT REFUSED. The cart validates it with the same rule
  -- first, so reaching here with a bad one means a hand-made request or a stale bundle.
  -- Losing the order over an optional field would cost the shopkeeper a sale; losing the
  -- field costs nothing he had.
  if v_correo is not null
     and (char_length(v_correo) > 254 or v_correo !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    v_correo := null;
  end if;

  v_resultado := public.create_catalog_order_core(
    p_token,
    p_customer_name,
    p_customer_document,
    p_customer_document_type,
    p_customer_whatsapp,
    p_wants_notices,
    p_consent_text,
    p_items
  );

  -- Written AFTER, and only when the order was created: same transaction, so an order
  -- either has its lines, its address and its email, or does not exist.
  if coalesce((v_resultado ->> 'ok')::boolean, false)
     and (v_direccion is not null or v_correo is not null) then
    update public.catalog_orders
      set customer_address = coalesce(left(v_direccion, 200), customer_address),
          customer_email = coalesce(v_correo, customer_email)
      where id = (v_resultado ->> 'order_id')::uuid;
  end if;

  return v_resultado;
end;
$fn$;

revoke execute on function public.create_catalog_order(text, text, text, text, text, boolean, text, jsonb, text, text) from public;
grant execute on function public.create_catalog_order(text, text, text, text, text, boolean, text, jsonb, text, text) to anon, authenticated;

comment on function public.create_catalog_order(text, text, text, text, text, boolean, text, jsonb, text, text) is
  'Crea un pedido del catalogo desde la pantalla publica. Acepta la direccion (157) y el correo (263), opcionales, y delega el resto en create_catalog_order_core.';

insert into public.schema_migrations (key, description)
values (
  '263_client_email',
  'clients.email y catalog_orders.customer_email, opcionales. create_catalog_order acepta el correo del carrito (p_customer_email).'
)
on conflict (key) do nothing;
