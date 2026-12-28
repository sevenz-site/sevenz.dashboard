-- 302 · THE ASSISTANT KEEPS THE DAY'S CONVERSATION, AND ONLY THAT DAY'S (MS-58, 2026-12-28)
--
-- D68, owner's decision of 2026-12-28 («Solo la del día»): the assistant inside Sevenz shows the
-- day's questions and answers, the ones written in the app and the ones written by WhatsApp, and
-- they are gone the next day. Frame B1 draws it as one conversation.
--
-- Until this migration the chat kept no text at all: `sales_chat_messages` (300) stores only
-- what kind each message was, to count the seven a day. This table stores the words.
--
-- «GONE THE NEXT DAY» IS ENFORCED TWICE: every write deletes that owner's turns from before the
-- start of the business day (the server passes it, as it does for the seven-a-day count), and
-- `sales_chat_purge_turns` deletes everyone's older than a cut-off, for the morning cron, so an
-- owner who wrote once and never again does not keep yesterday's words for good. Reads only ask
-- for today, so a turn the purge has not reached yet is never shown either.
--
-- WHAT A TURN MAY HOLD: a cédula or a phone typed into a sale goes into the Nota (D43) and into
-- this text for one day. Said to the owner with D68 as its worst case; the Política de
-- privacidad has to name it before production.
--
-- Server only: RLS on, no policy, nothing granted to anon or authenticated. Reached through the
-- functions below, executable by `service_role` alone, after the server checked the session
-- (the app) or Kapso's signature and the sender (WhatsApp).
--
-- SAFE TO RE-RUN.

create table if not exists public.sales_chat_turns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners (id) on delete cascade,
  created_at timestamptz not null default now(),
  source text not null check (source in ('whatsapp', 'app')),
  role text not null check (role in ('owner', 'assistant')),
  body text not null default '' check (char_length(body) <= 4000),
  -- [{ "path": "<owner>/chat/<uuid>.jpg", "kind": "pago" | "producto" }], only on the owner's
  -- turns written in the app (D70; D73 keeps WhatsApp to text).
  photos jsonb,
  -- The draft a «Registrar venta» opens, when the turn produced one.
  draft_id uuid references public.sales_chat_drafts (id) on delete set null,
  -- What the bubble links to: 'cierre' (Ver cierre del día) or 'registrar' (the form).
  link text check (link in ('cierre', 'registrar')),
  -- Reply buttons under an assistant turn: [{ "id": "precio:<draft>:total", "title": "$150 en total" }],
  -- the D48 price question asked in the app the same way it is asked on WhatsApp.
  choices jsonb
);
-- For a run of this file over an earlier copy of itself.
alter table public.sales_chat_turns add column if not exists choices jsonb;

create index if not exists sales_chat_turns_owner_created on public.sales_chat_turns (owner_id, created_at);

alter table public.sales_chat_turns enable row level security;
revoke all on public.sales_chat_turns from anon, authenticated;
grant select, insert, update, delete on public.sales_chat_turns to service_role;

-- One turn. Deletes this owner's turns from before `p_since` first (D68).
drop function if exists public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text);
drop function if exists public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb);
create function public.sales_chat_add_turn(
  p_owner uuid,
  p_since timestamptz,
  p_source text,
  p_role text,
  p_body text,
  p_photos jsonb,
  p_draft uuid,
  p_link text,
  p_choices jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  delete from public.sales_chat_turns where owner_id = p_owner and created_at < p_since;
  insert into public.sales_chat_turns (owner_id, source, role, body, photos, draft_id, link, choices)
  values (p_owner, p_source, p_role, left(coalesce(p_body, ''), 4000), p_photos, p_draft, p_link, p_choices)
  returning id into v_id;
  return v_id;
end;
$$;

-- The day's conversation, oldest first.
drop function if exists public.sales_chat_turns_since(uuid, timestamptz);
create function public.sales_chat_turns_since(p_owner uuid, p_since timestamptz)
returns table (
  id uuid,
  created_at timestamptz,
  source text,
  role text,
  body text,
  photos jsonb,
  draft_id uuid,
  link text,
  choices jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  select t.id, t.created_at, t.source, t.role, t.body, t.photos, t.draft_id, t.link, t.choices
    from public.sales_chat_turns t
   where t.owner_id = p_owner and t.created_at >= p_since
   order by t.created_at, t.id
   limit 300;
$$;

-- For the morning cron: everyone's turns older than the cut-off. Returns how many went.
drop function if exists public.sales_chat_purge_turns(timestamptz);
create function public.sales_chat_purge_turns(p_before timestamptz)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  delete from public.sales_chat_turns where created_at < p_before;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- A draft written in the app (D43, D70): the sale typed in the chat of Sevenz, with its photos.
-- The webhook's own (`sales_chat_create_draft`, 301) stays as it is, source 'whatsapp'.
drop function if exists public.sales_chat_create_app_draft(uuid, jsonb);
drop function if exists public.sales_chat_create_app_draft(uuid, jsonb, jsonb);
create function public.sales_chat_create_app_draft(p_owner uuid, p_fields jsonb, p_pending jsonb)
returns uuid
language sql
security definer
set search_path = public
as $$
  insert into public.sales_chat_drafts (owner_id, source, fields, pending_question)
  values (p_owner, 'app', coalesce(p_fields, '{}'::jsonb), p_pending)
  returning id;
$$;

-- Service role only. Written out one by one so qa:attack-coverage can read each grant.
revoke all on function public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.sales_chat_add_turn(uuid, timestamptz, text, text, text, jsonb, uuid, text, jsonb) to service_role;
revoke all on function public.sales_chat_turns_since(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.sales_chat_turns_since(uuid, timestamptz) to service_role;
revoke all on function public.sales_chat_purge_turns(timestamptz) from public, anon, authenticated;
grant execute on function public.sales_chat_purge_turns(timestamptz) to service_role;
revoke all on function public.sales_chat_create_app_draft(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sales_chat_create_app_draft(uuid, jsonb, jsonb) to service_role;

insert into public.schema_migrations (key, description)
values (
  '302_sales_chat_turns',
  'Chat de ventas (MS-58, D68): tabla sales_chat_turns con la conversación del día (texto de la app y de WhatsApp, fotos de la app), que se borra al día siguiente: cada escritura borra lo de antes del inicio del día del negocio y sales_chat_purge_turns lo barre para todos. Funciones solo para service_role: sales_chat_add_turn, sales_chat_turns_since, sales_chat_purge_turns, sales_chat_create_app_draft.'
)
on conflict (key) do nothing;
