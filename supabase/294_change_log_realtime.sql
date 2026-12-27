-- 294 — AN OPEN APP LEARNS, WITHIN A SECOND OR TWO, THAT ITS BUSINESS CHANGED ON ANOTHER DEVICE.
--
-- Owner's request of 2026-12-27: «los elementos dinámicos como montos, usuarios y sus datos deben
-- cargarse al abrir el app y mantenerse durante la sesión sin reiniciarse al salir de la página», and,
-- asked what happens when the tablet registers an abono while the phone has the app open: «las
-- cifras que cambian desde otro aparato deberían verse de inmediato sin sacrificar velocidad del
-- sistema». He chose Supabase Realtime plus a check every minute («Sí, constrúyela») after a risk
-- review that compared it with polling every 5 seconds.
--
-- WHY A SECRET CHANNEL AND NOT ROW LEVEL SECURITY. The plan he approved listened with Realtime's
-- postgres_changes, which checks each row against RLS as the signed-in user. The browser has no
-- signed-in user: since the owner's decision of 2026-12-08 the session cookie is HttpOnly and
-- nothing in the browser talks to Supabase as the owner (lib/supabase/cookie-options.ts). Giving
-- the browser a session back would undo that decision, so this file does not. Instead each
-- business gets a random channel name (122 bits, `change_channels.token`), handed by the server
-- only to that business's own signed-in pages, and the database broadcasts «changed» on it.
-- What the channel carries: the change's id and an opaque tag of the browser that wrote it. Never
-- an amount, a name or a row id. Whoever learns a token learns WHEN a business writes, nothing
-- else; and a fake «changed» sent on it costs one cheap check, because the app only refreshes when
-- `change_marker()` confirms a newer change (components/dashboard/live-sync.tsx).
--
-- WHAT THIS DOES.
--   1. Every write to a table a screen of the owner shows fires `mark_change()`, once per
--      transaction and business: one row in `change_log`, and one broadcast on the business's
--      channel (Realtime «Broadcast from Database», realtime.send).
--   2. `change_marker(token)` returns the newest change id. The app calls it every minute, on
--      return to the app and on reconnect: iOS kills the socket in the background, and this is
--      what makes a lost broadcast cost at most a minute instead of a stale screen.
--   3. `my_change_channel()` gives a signed-in page its business's token.
--
-- WHY A LOG AND NOT ONE ROW PER BUSINESS THAT GETS UPDATED. An updated row is locked until its
-- transaction commits, so two devices of the same shop writing at once would wait for each other, and
-- a long import would hold a sale on the tablet for seconds. Inserts never wait on each other.
--
-- ONE MARK PER TRANSACTION, NOT PER ROW. A transaction that writes many rows (a recalculated
-- ledger, an imported notebook, a sale's lines) marks once: a transaction-local flag
-- (set_config(..., true)) lets only the first of its writes mark. A sale saved in several requests
-- is several transactions and sends a few messages, a few hundred ms apart; the app folds them into
-- one check (SETTLE_MS in live-sync.tsx).
--
-- IT NEVER BREAKS A WRITE. The body runs inside its own exception block: if marking fails, the
-- sale is saved anyway and the other devices learn of it on their next change or check. A
-- shopkeeper must never lose a sale with the client waiting because of a refresh signal.
--
-- OLD ROWS ARE TRIMMED BY THE WRITER, without a cron: each mark deletes that business's rows older
-- than an hour, except the newest, skipping any row another transaction holds (skip locked).
--
-- THE GLOBAL ROW (owner 00000000-…): the daily BCV rate, which every «Bs. … hoy» depends on. It is
-- not broadcast (one public topic for every shop would be one anyone could spam); the minute check
-- reads it, so a new rate shows within a minute.
--
-- THE WRITER'S OWN ECHO. The server's Supabase client forwards the browser's `sz_origin` cookie as
-- the `x-sz-origin` header (lib/supabase/server.ts); PostgREST exposes request headers to the
-- trigger, which puts the tag in the broadcast. The tab that just saved knows the change is its own
-- and does not render the page a second time. A write with no tag (a cron, the SQL editor, a
-- customer's catalogue order) simply refreshes everyone.
--
-- LEFT OUT ON PURPOSE: `owners` (its rows also carry onboarding and tour stamps; its settings are
-- changed on the device that shows them, which refreshes on its own), logs and sends
-- (whatsapp_sends, push_sends, link_opens, security tables) and the USDT rate. Anything left out is
-- still refreshed by the session's 30-minute ceiling (next.config.ts, staleTimes).
--
-- PL-52 (employees) exists only in dev today. `my_change_channel()` uses current_owner_id() where it
-- exists, so an employee's device hears its business; in production, until PL-52 ships, auth.uid().
-- Re-running this file after PL-52 reaches production upgrades it. Removing an employee rotates the
-- token, so a removed employee's browser stops hearing the shop.
--
-- Safe to re-run: every object is dropped or guarded first.

create table if not exists public.change_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null,
  changed_at timestamptz not null default now()
);
create index if not exists change_log_owner_id_idx on public.change_log (owner_id, id desc);
alter table public.change_log enable row level security;
revoke all on public.change_log from anon, authenticated;

create table if not exists public.change_channels (
  owner_id uuid primary key,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);
alter table public.change_channels enable row level security;
revoke all on public.change_channels from anon, authenticated;

-- 1. THE MARK.
create or replace function public.mark_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  rec jsonb;
  kind text := tg_argv[0];
  o uuid;
  flag text;
  new_id bigint;
  tok text;
  origin text;
begin
  begin
    if tg_op = 'DELETE' then rec := to_jsonb(old); else rec := to_jsonb(new); end if;
    o := case kind
      when 'owner_id' then (rec->>'owner_id')::uuid
      when 'client_id' then (select c.owner_id from public.clients c where c.id = (rec->>'client_id')::uuid)
      when 'sale_id' then (select s.owner_id from public.sales s where s.id = (rec->>'sale_id')::uuid)
      when 'product_id' then (select p.owner_id from public.products p where p.id = (rec->>'product_id')::uuid)
      when 'order_id' then (select o2.owner_id from public.catalog_orders o2 where o2.id = (rec->>'order_id')::uuid)
      when 'layaway_id' then (select l.owner_id from public.layaways l where l.id = (rec->>'layaway_id')::uuid)
      when 'global' then '00000000-0000-0000-0000-000000000000'::uuid
    end;
    -- A child row deleted by its parent's cascade finds no parent: the parent marked already.
    if o is null then return null; end if;

    flag := 'sevenz.chg_' || replace(o::text, '-', '');
    if current_setting(flag, true) = '1' then return null; end if;
    perform set_config(flag, '1', true);

    insert into public.change_log (owner_id) values (o) returning id into new_id;
    delete from public.change_log
     where id in (
       select c.id from public.change_log c
        where c.owner_id = o and c.id < new_id and c.changed_at < now() - interval '1 hour'
        for update skip locked
     );

    -- The broadcast in a block of its own: if it fails, the log row above stays and the devices
    -- find the change on their next minute check.
    begin
      if kind <> 'global' and to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
        select ch.token into tok from public.change_channels ch where ch.owner_id = o;
        -- No token yet: no device of this business has asked for one, so nobody is listening.
        if tok is not null then
          begin
            -- An empty setting is not JSON; and a header that is not ours is simply dropped.
            origin := substring(coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json->>'x-sz-origin' from '^[a-z0-9]{8,40}$');
          exception when others then
            origin := null;
          end;
          perform realtime.send(jsonb_build_object('id', new_id, 'o', origin), 'changed', 'sz:' || tok, false);
        end if;
      end if;
    exception when others then
      raise warning 'mark_change broadcast(%): %', tg_table_name, sqlerrm;
    end;
  exception when others then
    raise warning 'mark_change(%): %', tg_table_name, sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.mark_change() from public, anon, authenticated;

-- 2. THE MINUTE CHECK. Null for a token that names no business (rotated, or made up); 0 for a
-- business with nothing in the log.
drop function if exists public.change_marker(text);
create function public.change_marker(p_token text)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select case when ch.owner_id is null then null else coalesce((
    select max(c.id) from public.change_log c
     where c.owner_id in (ch.owner_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ), 0) end
  from (select (select owner_id from public.change_channels where token = p_token) as owner_id) ch;
$$;
revoke all on function public.change_marker(text) from public;
grant execute on function public.change_marker(text) to anon, authenticated;

-- 3. THE TOKEN, for the signed-in page, created on first ask; and the newest change the page
-- already includes, so the app does not refresh for something it is showing.
drop function if exists public.my_change_channel();
do $$
declare
  who text := case when to_regprocedure('public.current_owner_id()') is not null
                   then 'public.current_owner_id()' else 'auth.uid()' end;
begin
  execute format($f$
    create function public.my_change_channel()
    returns table (token text, marker bigint)
    language plpgsql
    volatile
    security definer
    set search_path = public
    as $b$
    declare
      o uuid := %s;
      tok text;
    begin
      if o is null then return; end if;
      select ch.token into tok from public.change_channels ch where ch.owner_id = o;
      if tok is null then
        insert into public.change_channels (owner_id) values (o) on conflict (owner_id) do nothing;
        select ch.token into tok from public.change_channels ch where ch.owner_id = o;
      end if;
      return query select tok, public.change_marker(tok);
    end;
    $b$;
  $f$, who);
end $$;
revoke all on function public.my_change_channel() from public, anon;
grant execute on function public.my_change_channel() to authenticated;

-- 4. THE TRIGGERS. A table that does not exist in this environment is skipped, so the same file
-- runs in dev and in production.
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('clients', 'owner_id'), ('sales', 'owner_id'), ('products', 'owner_id'),
      ('product_categories', 'owner_id'), ('catalog_orders', 'owner_id'), ('layaways', 'owner_id'),
      ('promotions', 'owner_id'), ('promotion_groups', 'owner_id'), ('promotion_group_items', 'owner_id'),
      ('client_flags', 'owner_id'), ('client_hides', 'owner_id'), ('product_hides', 'owner_id'),
      ('product_barcodes', 'owner_id'), ('stock_entries', 'owner_id'), ('stock_receipts', 'owner_id'),
      ('supplier_records', 'owner_id'), ('sale_returns', 'owner_id'), ('movement_deletions', 'owner_id'),
      ('sale_deletions', 'owner_id'), ('owner_exchange_settings', 'owner_id'),
      ('owner_payment_methods', 'owner_id'), ('stock_alerts', 'owner_id'), ('business_members', 'owner_id'),
      ('import_notifications', 'owner_id'),
      ('movements', 'client_id'),
      ('sale_lines', 'sale_id'), ('sale_payments', 'sale_id'),
      ('product_currencies', 'product_id'), ('product_photos', 'product_id'),
      ('product_price_overrides', 'product_id'),
      ('catalog_order_items', 'order_id'),
      ('layaway_lines', 'layaway_id'), ('layaway_installments', 'layaway_id'),
      ('layaway_payments', 'layaway_id'), ('layaway_retentions', 'layaway_id'),
      ('layaway_cancellations', 'layaway_id'), ('layaway_deadline_changes', 'layaway_id'),
      ('bcv_exchange_rate_fetches', 'global')
    ) as v(tbl, kind)
  loop
    if to_regclass('public.' || t.tbl) is not null then
      execute format('drop trigger if exists zz_mark_change on public.%I', t.tbl);
      execute format(
        'create trigger zz_mark_change after insert or update or delete on public.%I for each row execute function public.mark_change(%L)',
        t.tbl, t.kind);
    end if;
  end loop;
end $$;

-- 5. A REMOVED EMPLOYEE STOPS HEARING THE SHOP: a new token whenever a member leaves «active».
create or replace function public.rotate_change_channel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  leaving boolean := false;
begin
  begin
    if tg_op = 'DELETE' then
      leaving := true;
    elsif old.status = 'active' and new.status is distinct from 'active' then
      leaving := true;
    end if;
    if leaving then
      update public.change_channels
         set token = replace(gen_random_uuid()::text, '-', '')
       where owner_id = old.owner_id;
    end if;
  exception when others then
    raise warning 'rotate_change_channel: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.rotate_change_channel() from public, anon, authenticated;
do $$
begin
  if to_regclass('public.business_members') is not null then
    drop trigger if exists zz_rotate_change_channel on public.business_members;
    create trigger zz_rotate_change_channel after update or delete on public.business_members
      for each row execute function public.rotate_change_channel();
  end if;
end $$;

-- For qa:datos-en-sesion: which tables carry the trigger, read with the service role only.
drop function if exists public.change_log_coverage();
create function public.change_log_coverage()
returns table (table_name text)
language sql
stable
security definer
set search_path = public
as $$
  select c.relname::text
    from pg_trigger tr
    join pg_class c on c.oid = tr.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
   where tr.tgname = 'zz_mark_change' and n.nspname = 'public' and not tr.tgisinternal
   order by 1;
$$;
revoke all on function public.change_log_coverage() from public, anon, authenticated;
grant execute on function public.change_log_coverage() to service_role;

insert into public.schema_migrations (key, description)
values ('294_change_log_realtime', 'Aviso de cambios por negocio: canal secreto de Realtime y comprobación cada minuto, para que la app abierta vea al instante lo que cambia en otro aparato')
on conflict (key) do nothing;
