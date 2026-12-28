-- 306 · THE SALES CHAT READS THE WHOLE BUSINESS, OVER WHATSAPP TOO (MS-58, D78 and D80).
--
-- Owner's decisions of 2026-12-28: the assistant answers about «todo su negocio, más la
-- documentación de ayuda» (D78), and WhatsApp answers «igual que Sevenz» (D80). The first part
-- covers what is owed: the total, one client's debt, who owes most, who is overdue, and the day's
-- rate.
--
-- WHY A FUNCTION. Inside Sevenz those answers are read with the owner's own session, the same
-- `client_summary` query Inicio and Clientes run, so they cannot disagree with the screens. A
-- WhatsApp message has no session, and production gives the service role no SELECT on the
-- businesses' tables (migration 301). This hands the chat the SAME view's rows for ONE owner,
-- the one the server already resolved from the sender's phone (`sales_chat_owners_by_phone`),
-- and nothing else. The owner id never comes from the message text.
--
-- WHAT IT RETURNS, one jsonb:
--   country   the business's country, which decides one book (COP) or two (USD and EUR).
--   walk_in   the «Mostrador» client's id, left out of every answer as the screens leave it out.
--   clients   every `client_summary` row of the owner: hidden clients are already out (the view
--             filters `trashed_at` and `deleted_at`).
--   settings  `owner_exchange_settings`: the CUSTOM rate, when the owner set one.
--
-- Service role only, like every other `sales_chat_*` function.

drop function if exists public.sales_chat_business_rows(uuid);

create function public.sales_chat_business_rows(p_owner uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'country', (select o.country from public.owners o where o.id = p_owner),
    'walk_in', (
      select c.id from public.clients c
       where c.owner_id = p_owner and c.is_walk_in
       limit 1
    ),
    'clients', coalesce((
      select jsonb_agg(to_jsonb(cs) order by cs.client_id)
        from public.client_summary cs
       where cs.owner_id = p_owner
    ), '[]'::jsonb),
    'settings', (
      select to_jsonb(s) from public.owner_exchange_settings s where s.owner_id = p_owner
    )
  )
  where p_owner is not null;
$$;

revoke all on function public.sales_chat_business_rows(uuid) from public, anon, authenticated;
grant execute on function public.sales_chat_business_rows(uuid) to service_role;

insert into public.schema_migrations (key, description)
values (
  '306_sales_chat_business_rows',
  'Chat de ventas (MS-58, D78 y D80): sales_chat_business_rows(owner), solo service_role. Le da al chat de WhatsApp las mismas filas de client_summary que leen Inicio y Clientes (más el país, el cliente Mostrador y la tasa personalizada) para contestar por cobrar, deuda de un cliente, quién debe más, vencidos y la tasa del día.'
)
on conflict (key) do nothing;
