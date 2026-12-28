-- 301 · THE SALES CHAT READS AND WRITES THROUGH FUNCTIONS, NOT TABLES (MS-58, 2026-12-28)
--
-- 300 gave the chat its tables, and its first code read them (and `owners`) straight with the
-- service role. That works in dev and cannot work in production, which revokes SELECT on the
-- businesses' tables from `service_role` (039, and `qa:service-role` fails on it). Caught by
-- that suite the same day, before anything left dev.
--
-- So every read and write the webhook needs is one SECURITY DEFINER function below, executable
-- by `service_role` only. Each takes exactly what it needs and returns exactly what the chat
-- reads: no function hands back a whole `owners` row.
--
-- SAFE TO RE-RUN: each function is dropped (its one signature) and created again.

-- Who wrote: the businesses whose WhatsApp is this number, oldest first (the order C4 lists
-- them in), and which one this number already chose (D18).
drop function if exists public.sales_chat_owners_by_phone(text);
create function public.sales_chat_owners_by_phone(p_phone text)
returns table (
  id uuid,
  business_name text,
  country text,
  sales_greeting_stopped_at timestamptz,
  sales_greeting_offered_at timestamptz,
  chosen boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.business_name::text, o.country::text, o.sales_greeting_stopped_at, o.sales_greeting_offered_at,
         exists (select 1 from public.sales_chat_senders s where s.phone = p_phone and s.owner_id = o.id)
    from public.owners o
   where p_phone ~ '^[0-9]{8,15}$'
     and o.whatsapp in (p_phone, '+' || p_phone)
   order by o.created_at, o.id;
$$;

-- The shared number's answer to C4. Refused unless that business really carries this number.
drop function if exists public.sales_chat_choose_business(text, uuid);
create function public.sales_chat_choose_business(p_phone text, p_owner uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.owners where id = p_owner and whatsapp in (p_phone, '+' || p_phone)) then
    return false;
  end if;
  insert into public.sales_chat_senders (phone, owner_id, chosen_at)
  values (p_phone, p_owner, now())
  on conflict (phone) do update set owner_id = excluded.owner_id, chosen_at = excluded.chosen_at;
  return true;
end;
$$;

-- «Detener recordatorio» (D61): p_stopped true. «Sí, mándamelo» (D60): false.
drop function if exists public.sales_chat_set_greeting(uuid, boolean);
create function public.sales_chat_set_greeting(p_owner uuid, p_stopped boolean)
returns void
language sql
security definer
set search_path = public
as $$
  update public.owners
     set sales_greeting_stopped_at = case when p_stopped then now() else null end
   where id = p_owner;
$$;

-- D65: the offer goes once every seven days. Returns true only when it is due, and stamps it in
-- the same statement, so two sales written in the same second cannot both get the offer.
drop function if exists public.sales_chat_claim_offer(uuid);
create function public.sales_chat_claim_offer(p_owner uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.owners
     set sales_greeting_offered_at = now()
   where id = p_owner
     and sales_greeting_stopped_at is not null
     and (sales_greeting_offered_at is null or sales_greeting_offered_at < now() - interval '7 days');
  return found;
end;
$$;

drop function if exists public.sales_chat_create_draft(uuid, jsonb, jsonb);
create function public.sales_chat_create_draft(p_owner uuid, p_fields jsonb, p_pending jsonb)
returns uuid
language sql
security definer
set search_path = public
as $$
  insert into public.sales_chat_drafts (owner_id, source, fields, pending_question)
  values (p_owner, 'whatsapp', coalesce(p_fields, '{}'::jsonb), p_pending)
  returning id;
$$;

-- D48: the owner tapped one of the two readings of a price. Writes it into the product the
-- question was about and clears the question. False when the draft is not this owner's, has
-- expired or has no question waiting (a second tap on an old message).
drop function if exists public.sales_chat_answer_price(uuid, uuid, text);
create function public.sales_chat_answer_price(p_owner uuid, p_draft uuid, p_reading text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_index int;
begin
  if p_reading not in ('total', 'unidad') then
    return false;
  end if;
  select (pending_question ->> 'producto')::int into v_index
    from public.sales_chat_drafts
   where id = p_draft and owner_id = p_owner and pending_question is not null and expires_at > now()
   for update;
  if v_index is null then
    return false;
  end if;
  update public.sales_chat_drafts
     set fields = jsonb_set(fields, array['productos', v_index::text, 'precioEs'], to_jsonb(p_reading), false),
         pending_question = null
   where id = p_draft and owner_id = p_owner;
  return true;
end;
$$;

-- After the reply: what the message turned out to be, and whether the reply left.
drop function if exists public.sales_chat_mark_message(text, text, boolean, text);
create function public.sales_chat_mark_message(p_wamid text, p_kind text, p_replied boolean, p_error text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.sales_chat_messages
     set kind = coalesce(p_kind, kind),
         replied = coalesce(p_replied, replied),
         error = case when p_replied is true then null else coalesce(left(p_error, 300), error) end
   where wamid = p_wamid;
$$;

-- THE APP'S SIDE: the signed-in owner opens the draft the «Registrar venta» button carries
-- (D64), and marks it used once the sale is saved. Called with the owner's own session, so the
-- check is `auth.uid()`: a draft id in someone else's hands opens nothing. Owner only in this
-- version (D1); employees come with PL-52. An expired or used draft returns no row, and the
-- form opens empty rather than with a sale that may already be in the books.
drop function if exists public.my_sales_chat_draft(uuid);
create function public.my_sales_chat_draft(p_id uuid)
returns table (fields jsonb, pending boolean, created_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
    with u as (
      update public.sales_chat_drafts d
         set opened_at = coalesce(d.opened_at, now())
       where d.id = p_id and d.owner_id = auth.uid() and d.used_at is null and d.expires_at > now()
      returning d.fields as f, d.pending_question is not null as p, d.created_at as c
    )
    select u.f, u.p, u.c from u;
end;
$$;

drop function if exists public.use_my_sales_chat_draft(uuid);
create function public.use_my_sales_chat_draft(p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.sales_chat_drafts set used_at = now()
   where id = p_id and owner_id = auth.uid() and used_at is null;
$$;

revoke all on function public.my_sales_chat_draft(uuid) from public, anon;
grant execute on function public.my_sales_chat_draft(uuid) to authenticated;
revoke all on function public.use_my_sales_chat_draft(uuid) from public, anon;
grant execute on function public.use_my_sales_chat_draft(uuid) to authenticated;

-- Service role only. Written out one by one so qa:attack-coverage can read each grant.
revoke all on function public.sales_chat_owners_by_phone(text) from public, anon, authenticated;
grant execute on function public.sales_chat_owners_by_phone(text) to service_role;
revoke all on function public.sales_chat_choose_business(text, uuid) from public, anon, authenticated;
grant execute on function public.sales_chat_choose_business(text, uuid) to service_role;
revoke all on function public.sales_chat_set_greeting(uuid, boolean) from public, anon, authenticated;
grant execute on function public.sales_chat_set_greeting(uuid, boolean) to service_role;
revoke all on function public.sales_chat_claim_offer(uuid) from public, anon, authenticated;
grant execute on function public.sales_chat_claim_offer(uuid) to service_role;
revoke all on function public.sales_chat_create_draft(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sales_chat_create_draft(uuid, jsonb, jsonb) to service_role;
revoke all on function public.sales_chat_answer_price(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.sales_chat_answer_price(uuid, uuid, text) to service_role;
revoke all on function public.sales_chat_mark_message(text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.sales_chat_mark_message(text, text, boolean, text) to service_role;

insert into public.schema_migrations (key, description)
values (
  '301_sales_chat_functions',
  'Chat de ventas por WhatsApp (MS-58): todo lo que el webhook lee y escribe pasa por funciones SECURITY DEFINER solo para service_role (sales_chat_owners_by_phone, sales_chat_choose_business, sales_chat_set_greeting, sales_chat_claim_offer, sales_chat_create_draft, sales_chat_answer_price, sales_chat_mark_message), y dos para la app con la sesión del dueño (my_sales_chat_draft abre el borrador del botón «Registrar venta», use_my_sales_chat_draft lo marca usado). Producción le quita a service_role la lectura directa de las tablas de los negocios (039); lo cazó qa:service-role en dev antes de salir.'
)
on conflict (key) do nothing;
