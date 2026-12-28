-- 300 · THE SALES CHAT BY WHATSAPP, FIRST PIECE: WHAT COMES IN (MS-58, 2026-12-28)
--
-- Owner's go-ahead that day: «Sí, empieza». The plan is ../docs/WHATSAPP-CHAT-VENTAS-PLAN.md;
-- the decisions quoted below by number (D1..D65) are written there with his words.
--
-- WHAT THIS CREATES, and what each piece is for:
--
--   · `sales_chat_messages`: one row per message that reaches the webhook. Two jobs:
--       1. DEDUPLICATION. Kapso retries a delivery that did not get its 200 in 10 s (twice, ~50 s
--          in all). Without a unique key per message, a slow Gemini call answers twice and counts
--          twice. `wamid` is WhatsApp's own id for the message, so it is the key.
--       2. THE 7 QUESTIONS A DAY (K3, D49). Counted from these rows, never from a counter column
--          that a failed reply could leave out of step.
--     No phone number and no message text are stored: the owner's id says who, and the text is
--     not needed after the reply.
--
--   · `sales_chat_drafts`: what the owner said about a sale, waiting for the «Registrar venta»
--     button (D47, D59, D64). The button opens the app with the draft's id; the app shows it only
--     to that owner, after signing in («Ningún enlace abre la cuenta sin sesión», plan §3). The
--     fields are what the model read, kept as it read them: the form resolves them against the
--     catalogue, and the owner checks every one before anything is saved (D43 rule 1).
--
--   · `sales_chat_senders`: the business a shared number chose (D18). Two businesses can carry
--     the same WhatsApp; the chat asks once and remembers.
--
--   · `owners.sales_greeting_stopped_at` / `sales_greeting_offered_at`: the «Detener
--     recordatorio» tap (D61) and the last time the chat offered to turn the greeting back on
--     (D60, at most once a week by D65). The morning send reads the first before every message.
--
-- ALL THREE TABLES: RLS on, no policies, no grants to `anon` or `authenticated`. They are written
-- by the webhook and read by server code with the service role, which checks the owner explicitly
-- (CLAUDE.md, «Explicit ownership checks»). Same shape as `whatsapp_sends` (065).
--
-- SAFE TO RE-RUN: every statement is `if not exists`, `create or replace` or dropped first.

alter table public.owners add column if not exists sales_greeting_stopped_at timestamptz;
alter table public.owners add column if not exists sales_greeting_offered_at timestamptz;

create table if not exists public.sales_chat_messages (
  id uuid primary key default gen_random_uuid(),
  wamid text not null,
  owner_id uuid references public.owners (id) on delete cascade,
  received_at timestamptz not null default now(),
  kind text not null,
  counts boolean not null default false,
  replied boolean not null default false,
  error text
);

create unique index if not exists sales_chat_messages_wamid_key on public.sales_chat_messages (wamid);
create index if not exists sales_chat_messages_owner_idx on public.sales_chat_messages (owner_id, received_at desc);

alter table public.sales_chat_messages drop constraint if exists sales_chat_messages_kind_check;
alter table public.sales_chat_messages add constraint sales_chat_messages_kind_check check (kind in (
  'question',         -- a question about sales, answered (counts)
  'sale',             -- a sale written in the chat, answered with the button (counts, D47)
  'sale_intent',      -- «quiero registrar una venta», no data: the empty form (counts)
  'clarification',    -- the answer to the assistant's own question (D48; never counts, D49)
  'other',            -- anything else, answered with the help line (counts)
  'stop_greeting',    -- «Detener recordatorio» (D61)
  'greeting_yes',     -- «Sí, mándamelo» (D60)
  'greeting_no',      -- «No, gracias» (D60)
  'choose_business',  -- a shared number picking its business (D18)
  'unknown_number',   -- a number that is no owner's
  'not_in_plan',      -- a free business (plan §4)
  'limit_reached',    -- the eighth question of the day (K3)
  'unsupported',      -- audio, a photo, a sticker
  'failed'            -- the reply could not be built; the owner was told so
));

create table if not exists public.sales_chat_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners (id) on delete cascade,
  source text not null,
  fields jsonb not null default '{}'::jsonb,
  -- D48: the question the assistant asked about this draft, waiting for its button.
  pending_question jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  opened_at timestamptz,
  used_at timestamptz
);

alter table public.sales_chat_drafts drop constraint if exists sales_chat_drafts_source_check;
alter table public.sales_chat_drafts add constraint sales_chat_drafts_source_check
  check (source in ('whatsapp', 'app'));

create index if not exists sales_chat_drafts_owner_idx on public.sales_chat_drafts (owner_id, created_at desc);

create table if not exists public.sales_chat_senders (
  phone text primary key,
  owner_id uuid not null references public.owners (id) on delete cascade,
  chosen_at timestamptz not null default now()
);

alter table public.sales_chat_messages enable row level security;
alter table public.sales_chat_drafts enable row level security;
alter table public.sales_chat_senders enable row level security;

revoke all on public.sales_chat_messages from anon, authenticated;
revoke all on public.sales_chat_drafts from anon, authenticated;
revoke all on public.sales_chat_senders from anon, authenticated;
grant select, insert, update, delete on public.sales_chat_messages to service_role;
grant select, insert, update, delete on public.sales_chat_drafts to service_role;
grant select, insert, update, delete on public.sales_chat_senders to service_role;

-- RECORD A MESSAGE AND CLAIM ITS PLACE IN THE DAY, IN ONE STEP.
--
-- Returns `duplicate` when this `wamid` was already recorded (a Kapso retry: do nothing), and
-- otherwise the kind actually written: a counting message over the limit is written as
-- `limit_reached` and does not count. The lock per owner is what makes two messages sent in the
-- same second unable to both be the seventh.
--
-- `p_since` is the start of the business's own day, worked out by the app from its country.
drop function if exists public.record_sales_chat_message(text, uuid, text, boolean, timestamptz, int);
create function public.record_sales_chat_message(
  p_wamid text,
  p_owner uuid,
  p_kind text,
  p_counts boolean,
  p_since timestamptz,
  p_limit int
)
returns table (written_kind text, used int, duplicate boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used int := 0;
  v_kind text := p_kind;
  v_counts boolean := p_counts;
begin
  if exists (select 1 from public.sales_chat_messages where wamid = p_wamid) then
    return query select null::text, 0, true;
    return;
  end if;

  if p_owner is not null then
    perform pg_advisory_xact_lock(hashtext('sales_chat:' || p_owner::text));
    select count(*) into v_used
      from public.sales_chat_messages
     where owner_id = p_owner and counts and received_at >= p_since;
    if v_counts and v_used >= p_limit then
      v_kind := 'limit_reached';
      v_counts := false;
    end if;
  end if;

  insert into public.sales_chat_messages (wamid, owner_id, kind, counts)
  values (p_wamid, p_owner, v_kind, v_counts)
  on conflict (wamid) do nothing;
  if not found then
    return query select null::text, 0, true;
    return;
  end if;

  return query select v_kind, v_used + (case when v_counts then 1 else 0 end), false;
end;
$$;

revoke all on function public.record_sales_chat_message(text, uuid, text, boolean, timestamptz, int) from public, anon, authenticated;
grant execute on function public.record_sales_chat_message(text, uuid, text, boolean, timestamptz, int) to service_role;

insert into public.schema_migrations (key, description)
values (
  '300_sales_chat',
  'Chat de ventas por WhatsApp (MS-58), primera pieza: sales_chat_messages (cada mensaje que entra, sin texto ni teléfono; evita contestar dos veces y cuenta las 7 preguntas del día), sales_chat_drafts (la venta escrita, esperando el botón «Registrar venta»), sales_chat_senders (el negocio que eligió un número compartido), owners.sales_greeting_stopped_at y sales_greeting_offered_at (el toque de «Detener recordatorio» y la última propuesta de reactivarlo), y record_sales_chat_message(). Tablas sin grants a anon ni authenticated.'
)
on conflict (key) do nothing;
