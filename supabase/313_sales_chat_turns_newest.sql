-- 313: the chat's day reads its NEWEST 300 turns, not its first 300 (MS-58).
--
-- Found on 2026-12-30 while testing V15 in DEV: `sales_chat_turns_since` (303) ordered the day's
-- turns oldest first and cut at 300. With 313 turns that day, the 13 newest never came back: the
-- chat ended at a message from an hour before, the answers just given vanished on reload, and
-- everything built on «today's turns» read a stale day (V13's open cards of a message, the
-- unsaved-sale reminder, V15's previous question).
--
-- Plain story: María has sold all day through the chat, about a hundred messages. At 9 p.m. she
-- asks how many boots she sold, gets the answer, reloads, and the answer is gone, along with her
-- last sales' cards. Nothing failed; the chat just stopped at noon.
--
-- The fix keeps the cap (a day's chat is drawn whole, and 300 turns is about a hundred messages)
-- but takes the 300 NEWEST, still returned oldest first, as every caller expects. Same signature
-- and same columns, so `create or replace` replaces it in place and the file can be run again.

create or replace function public.sales_chat_turns_since(p_owner uuid, p_since timestamptz)
returns table (
  id uuid,
  created_at timestamptz,
  source text,
  role text,
  body text,
  photos jsonb,
  draft_id uuid,
  link text,
  choices jsonb,
  sale_id uuid,
  sale_book text
)
language sql
stable
security definer
set search_path = public
as $$
  select n.id, n.created_at, n.source, n.role, n.body, n.photos, n.draft_id, n.link, n.choices, n.sale_id, n.sale_book
    from (
      select t.id, t.created_at, t.source, t.role, t.body, t.photos, t.draft_id, t.link, t.choices, t.sale_id, t.sale_book
        from public.sales_chat_turns t
       where t.owner_id = p_owner and t.created_at >= p_since
       order by t.created_at desc, t.id desc
       limit 300
    ) n
   order by n.created_at, n.id;
$$;

revoke all on function public.sales_chat_turns_since(uuid, timestamptz) from public;
revoke all on function public.sales_chat_turns_since(uuid, timestamptz) from anon;
revoke all on function public.sales_chat_turns_since(uuid, timestamptz) from authenticated;
grant execute on function public.sales_chat_turns_since(uuid, timestamptz) to service_role;

insert into public.schema_migrations (key, description)
values (
  '313_sales_chat_turns_newest',
  'Chat de ventas (MS-58): la conversación del día trae sus 300 turnos MÁS RECIENTES, no los 300 primeros. Con más de 300 turnos en un día, los últimos mensajes y respuestas desaparecían del chat al recargar, y lo que lee el día (tarjetas abiertas, recordatorio, pregunta anterior de V15) leía uno viejo. Encontrado en DEV el 2026-12-30.'
)
on conflict (key) do nothing;
