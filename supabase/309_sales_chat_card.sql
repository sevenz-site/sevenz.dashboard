-- 309 · THE SALE IN THE CHAT, WITHOUT THE FORM (MS-58, D85 to D88, frames V1 to V21).
--
-- Owner's decision of 2026-12-28: the three-step form goes («Se quita»). The chat answers with a
-- card («Así entendí la venta») and saves only with its «Guardar venta» button. Three pieces of
-- the database come with it:
--
--   1. `claim_my_sales_chat_draft` / `unclaim_my_sales_chat_draft`: «Guardar venta» saves ONCE
--      (frames V4 and V12). The claim marks the draft used and returns its fields in one
--      statement, so two taps, or a resend after a lost signal, cannot both get it: the second
--      finds `used_at` set and gets nothing. If the sale is then refused (`registrarVenta`
--      checks everything again), the server gives the draft back with the unclaim, so the card
--      can be fixed and tapped again. Owner session, `auth.uid()`, like `use_my_sales_chat_draft`
--      (301), which stays for the WhatsApp side.
--
--   2. `sales_chat_search_turns`: the search in the chat (D87, frame V20) over the last 30 days
--      (D88, owner's decision of 2026-12-29: «Sí, 30 días», which displaces D68's «Solo la del
--      día»). In SQL and not in the browser: 30 days can be thousands of turns, and only the
--      matches travel. Accent- and case-blind (`unaccent_immutable`, migration 172), so
--      «leonardo» finds «Leonardo» and «jose» finds «José».
--
--   3. `sales_chat_stale_chat_photos`: the chat's photos (`<owner>/chat/` in `attachments`) were
--      never deleted, found on 2026-12-29 while writing D88. The nightly cleanup now removes the
--      ones older than the cut-off that no sale keeps as its receipt (`sales.photos`, 303) and no
--      remaining turn or open draft shows. This only LISTS them: the route deletes through the
--      Storage API, because a row deleted from `storage.objects` in SQL leaves the file behind.
--
-- The 30 days themselves need no change here: `sales_chat_add_turn` (303) deletes what is older
-- than the `p_since` the server passes, and the server now passes 30 days back.

-- 1. Claim and give back a draft, owner session.
drop function if exists public.claim_my_sales_chat_draft(uuid);
create function public.claim_my_sales_chat_draft(p_id uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  update public.sales_chat_drafts
     set used_at = now()
   where id = p_id
     and owner_id = auth.uid()
     and used_at is null
     and expires_at > now()
     and pending_question is null
  returning fields;
$$;

drop function if exists public.unclaim_my_sales_chat_draft(uuid);
create function public.unclaim_my_sales_chat_draft(p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.sales_chat_drafts
     set used_at = null
   where id = p_id
     and owner_id = auth.uid()
     and used_at is not null
     and expires_at > now();
$$;

revoke all on function public.claim_my_sales_chat_draft(uuid) from public, anon;
grant execute on function public.claim_my_sales_chat_draft(uuid) to authenticated;
revoke all on function public.unclaim_my_sales_chat_draft(uuid) from public, anon;
grant execute on function public.unclaim_my_sales_chat_draft(uuid) to authenticated;

-- 2. The search, service role only (the server checked the session and passes the owner).
drop function if exists public.sales_chat_search_turns(uuid, timestamptz, text);
create function public.sales_chat_search_turns(p_owner uuid, p_since timestamptz, p_query text)
returns table (id uuid, created_at timestamptz, role text, body text)
language sql
stable
security definer
set search_path = public
as $$
  select t.id, t.created_at, t.role, t.body
    from public.sales_chat_turns t
   where t.owner_id = p_owner
     and t.created_at >= p_since
     and char_length(trim(coalesce(p_query, ''))) >= 2
     -- `strpos`, not `like`: a «%» or «_» typed in the search is a character, not a wildcard.
     and strpos(public.unaccent_immutable(lower(t.body)), public.unaccent_immutable(lower(trim(p_query)))) > 0
   order by t.created_at desc, t.id desc
   limit 100;
$$;

revoke all on function public.sales_chat_search_turns(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.sales_chat_search_turns(uuid, timestamptz, text) to service_role;

-- 3. The chat photos nobody keeps any more, service role only.
drop function if exists public.sales_chat_stale_chat_photos(timestamptz);
create function public.sales_chat_stale_chat_photos(p_before timestamptz)
returns table (name text)
language sql
stable
security definer
set search_path = public, storage
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'attachments'
     and o.name ~ '^[0-9a-f-]{36}/chat/'
     and o.created_at < p_before
     and not exists (
       select 1 from public.sales s, jsonb_array_elements(coalesce(s.photos, '[]'::jsonb)) f
        where f->>'path' = o.name
     )
     and not exists (
       select 1 from public.sales_chat_turns t, jsonb_array_elements(coalesce(t.photos, '[]'::jsonb)) f
        where f->>'path' = o.name
     )
     and not exists (
       select 1 from public.sales_chat_drafts d, jsonb_array_elements(coalesce(d.fields->'fotos', '[]'::jsonb)) f
        where d.used_at is null and d.expires_at > now() and f->>'path' = o.name
     )
   order by o.created_at
   limit 1000;
$$;

revoke all on function public.sales_chat_stale_chat_photos(timestamptz) from public, anon, authenticated;
grant execute on function public.sales_chat_stale_chat_photos(timestamptz) to service_role;

insert into public.schema_migrations (key, description)
values (
  '309_sales_chat_card',
  'Venta por chat sin formulario (MS-58, D85 a D88): claim_my_sales_chat_draft y unclaim_my_sales_chat_draft (guardar la tarjeta una sola vez), sales_chat_search_turns (buscador del chat en los últimos 30 días, sin acentos) y sales_chat_stale_chat_photos (fotos del chat que ninguna venta, turno ni borrador abierto guarda, para la limpieza de cada noche).'
)
on conflict (key) do nothing;
