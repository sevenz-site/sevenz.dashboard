-- 291 · Push: stock notices at the moment, the 3 p.m. open-orders reminder, and the Monday and
-- Thursday WhatsApp replaced by the 7 a.m. push (MS-5, NOTIFICACIONES-PUSH-PLAN.md §12).
--
-- Owner's decisions of 2026-12-22, every one asked with a named case:
--   · Out of stock and running low: one push per product, «al momento cada vez», each opening the
--     product, «solo la primera vez» (it rings again only after a restock). Its own switch per
--     phone in Mi negocio, on by default. Raising the «por agotarse» number in Reportes rings for
--     every product it newly covers («Sí, uno por producto», chosen in front of the case of 12
--     pushes in a row).
--   · Open orders: at 3 p.m. local, one a day, only if some order is still unattended.
--   · Monday and Thursday: the 7 a.m. push carries that day's WhatsApp and the WhatsApp stops,
--     «a las 7 con lo del día, WhatsApp deja de salir», only for owners with push on a phone.
--
-- THE SAME RULE AS THE BELL. What counts as «out» and «low» is `sync_stock_alert` of migration
-- 183 (null stock, trashed, or threshold 0 = nothing; 0 or less = out; up to the threshold =
-- low), so the push and the bell can never disagree about a product. What differs is WHEN: the
-- bell repeats every day while a product stays low (owner, 2026-11-03); the push rings once, on
-- the transition, so a product that stays out from Monday to Friday rings on Monday only.
--
-- A QUEUE, NOT A CALL FROM THE TRIGGER. Stock moves inside many writers (a sale, a registered
-- order, a return, an edit, an employee's sale) and each runs in its own transaction. The
-- triggers only write a row here; a clock every minute calls the app when rows are waiting, and
-- the app claims them. A sale that rolls back leaves no row, and so no push for a product that
-- never ran out. «Al momento» means within that minute.
--
-- Re-runnable: `if not exists`, `create or replace` on new signatures, triggers dropped first.

begin;

do $$
begin
  if to_regclass('public.stock_alerts') is null or to_regprocedure('public.push_morning_targets()') is null then
    raise exception '291 necesita la 183 y la 269: córrelas primero.';
  end if;
end;
$$;

-- ───────────────────────────── the switch, per phone ─────────────────────────────

-- On by default: the owner chose that every phone already receiving notices starts with the
-- stock ones on (2026-12-22, «Por teléfono, encendido»).
alter table public.push_subscriptions
  add column if not exists stock_alerts boolean not null default true;

-- ───────────────────────────── the weekly push in the send log ─────────────────────────────

-- The Monday or Thursday push carries a WhatsApp template's content and takes its weekly slot,
-- so it is logged with that template and that week's key, the two columns the WhatsApp side
-- reads (see `whatsapp_business_weekly_targets` below). Null for every other push.
alter table public.push_sends
  add column if not exists template text,
  add column if not exists period_key text;

-- ───────────────────────────── the queue ─────────────────────────────

create table if not exists public.push_stock_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  kind text not null check (kind in ('low', 'out')),
  quantity numeric(14, 3) not null,
  threshold integer not null,
  created_at timestamptz not null default now(),
  -- Taken by a run of /api/cron/push-stock. A claim older than 10 minutes with no sent_at is a
  -- run that died midway, and the next one takes the row again.
  claimed_at timestamptz,
  -- Done: sent, or dropped because it was no longer true (restocked within the minute).
  sent_at timestamptz
);

create index if not exists push_stock_events_pending_idx
  on public.push_stock_events (created_at) where sent_at is null;

alter table public.push_stock_events enable row level security;
revoke all on public.push_stock_events from anon, authenticated;
grant all on public.push_stock_events to service_role;

-- ───────────────────────────── the rule ─────────────────────────────

-- `sync_stock_alert`'s case, as a function both triggers and the claim can share.
create or replace function public.stock_notice_kind(p_qty numeric, p_trashed timestamptz, p_threshold integer)
returns text
language sql
immutable
set search_path = public
as $fn$
  select case
    when p_qty is null or p_trashed is not null or coalesce(p_threshold, 0) <= 0 then null
    when p_qty <= 0 then 'out'
    when p_qty <= p_threshold then 'low'
    else null
  end;
$fn$;
revoke execute on function public.stock_notice_kind(numeric, timestamptz, integer) from public, anon, authenticated;

-- ───────────────────────────── trigger 1: the stock moved ─────────────────────────────

-- Rings on: nothing -> low, nothing -> out, low -> out. Not on out -> low (a partial restock is
-- not news) and not on a product that was not being counted, or was in the trash, before this
-- write: an owner who starts counting a product by typing 0 has just told the app, and a push
-- saying so back would be noise.
create or replace function public.products_push_stock_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_threshold integer;
  v_old text;
  v_new text;
begin
  -- Never breaks the write: a sale must not fail because a notice could not be queued.
  begin
    if old.stock_opening is null or old.trashed_at is not null or new.trashed_at is not null then
      return null;
    end if;
    select o.low_stock_threshold into v_threshold from public.owners o where o.id = new.owner_id;
    v_old := public.stock_notice_kind(old.stock_opening, old.trashed_at, v_threshold);
    v_new := public.stock_notice_kind(new.stock_opening, new.trashed_at, v_threshold);
    -- `is not distinct from`, NOT `=`: with v_old null (the product was above the number) a plain
    -- `v_old = 'out'` is null, `not (null and true)` is null, and the `if` drops the event. That
    -- is how the first version of this file never enqueued a single «por agotarse» (found by
    -- qa:push-avisos-nuevos in dev on 2026-12-22, while «agotado» worked).
    if v_new is not null and v_new is distinct from v_old
       and not (v_old is not distinct from 'out' and v_new = 'low') then
      insert into public.push_stock_events (owner_id, product_id, kind, quantity, threshold)
      values (new.owner_id, new.id, v_new, new.stock_opening, v_threshold);
    end if;
  exception when others then
    raise warning 'push stock event for product % failed: %', new.id, sqlerrm;
  end;
  return null;
end;
$fn$;
revoke execute on function public.products_push_stock_event() from public, anon, authenticated;

drop trigger if exists products_push_stock on public.products;
create trigger products_push_stock
  after update of stock_opening on public.products
  for each row
  when (old.stock_opening is distinct from new.stock_opening)
  execute function public.products_push_stock_event();

-- ───────────────────────────── trigger 2: the number moved ─────────────────────────────

-- Only when it goes UP: lowering it covers fewer products, and nothing new is running low.
-- From 0 (which meant «no me avises») to any number, every counted product under it rings,
-- the ones already at 0 as «out»: under 0 the bell said nothing about them either.
create or replace function public.owners_push_stock_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  begin
    if new.low_stock_threshold > coalesce(old.low_stock_threshold, 0) then
      insert into public.push_stock_events (owner_id, product_id, kind, quantity, threshold)
      select p.owner_id, p.id,
             public.stock_notice_kind(p.stock_opening, null, new.low_stock_threshold),
             p.stock_opening, new.low_stock_threshold
        from public.products p
       where p.owner_id = new.id
         and p.trashed_at is null
         and p.stock_opening is not null
         and public.stock_notice_kind(p.stock_opening, null, old.low_stock_threshold) is null
         and public.stock_notice_kind(p.stock_opening, null, new.low_stock_threshold) is not null;
    end if;
  exception when others then
    raise warning 'push stock events for owner % failed: %', new.id, sqlerrm;
  end;
  return null;
end;
$fn$;
revoke execute on function public.owners_push_stock_events() from public, anon, authenticated;

drop trigger if exists owners_push_stock on public.owners;
create trigger owners_push_stock
  after update of low_stock_threshold on public.owners
  for each row
  when (old.low_stock_threshold is distinct from new.low_stock_threshold)
  execute function public.owners_push_stock_events();

-- ───────────────────────────── what the app reads ─────────────────────────────

-- THROUGH FUNCTIONS, NOT TABLES (the pattern of 266): production revokes SELECT from
-- service_role on owners and products. Closed to everyone but service_role.

-- Claims what is waiting and returns it with what the push needs, plus the product's state NOW,
-- so a product restocked within the minute is dropped instead of announced.
create or replace function public.push_stock_claim(p_limit integer default 200)
returns setof jsonb
language plpgsql
security definer
set search_path = public
as $fn$
begin
  return query
  with picked as (
    select e.id
      from public.push_stock_events e
     where e.sent_at is null
       -- A notice a day late says something that may no longer be true.
       and e.created_at > now() - interval '1 day'
       and (e.claimed_at is null or e.claimed_at < now() - interval '10 minutes')
     order by e.created_at
     limit greatest(1, least(coalesce(p_limit, 200), 500))
     for update skip locked
  ), taken as (
    update public.push_stock_events e
       set claimed_at = now()
      from picked
     where e.id = picked.id
    returning e.*
  )
  select jsonb_build_object(
    'id', t.id,
    'owner_id', t.owner_id,
    'product_id', t.product_id,
    'kind', t.kind,
    'quantity', t.quantity,
    'product_name', p.name,
    'current_kind', public.stock_notice_kind(p.stock_opening, p.trashed_at, o.low_stock_threshold),
    'business_name', o.business_name,
    'country', o.country,
    'paused', not public.owner_puede_escribir(o.id)
  )
  from taken t
  join public.products p on p.id = t.product_id
  join public.owners o on o.id = t.owner_id
  order by t.created_at;
end;
$fn$;
revoke execute on function public.push_stock_claim(integer) from public, anon, authenticated;
grant execute on function public.push_stock_claim(integer) to service_role;

create or replace function public.push_stock_done(p_ids uuid[])
returns void
language sql
security definer
set search_path = public
as $fn$
  update public.push_stock_events set sent_at = now()
   where id = any(p_ids) and sent_at is null;
$fn$;
revoke execute on function public.push_stock_done(uuid[]) from public, anon, authenticated;
grant execute on function public.push_stock_done(uuid[]) to service_role;

-- The 3 p.m. reminder: businesses with a live device and how many orders they have unattended.
-- «Unattended» is the morning summary's own count (269), so both say the same number.
create or replace function public.push_open_orders_targets()
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object(
    'owner_id', o.id,
    'business_name', o.business_name,
    'country', o.country,
    'paused', not public.owner_puede_escribir(o.id),
    'open_orders', (
      select count(*) from public.catalog_orders co
       where co.owner_id = o.id and co.status not in ('registered', 'discarded')),
    'last_reminder_at', (
      select max(ps.sent_at) from public.push_sends ps
       where ps.owner_id = o.id and ps.kind = 'open_orders' and ps.status = 'sent')
  )
  from public.owners o
  where exists (
    select 1 from public.push_subscriptions d
     where d.owner_id = o.id and d.disabled_at is null);
$fn$;
revoke execute on function public.push_open_orders_targets() from public, anon, authenticated;
grant execute on function public.push_open_orders_targets() to service_role;

-- ───────────────────────────── the morning summary ─────────────────────────────

-- The definition of 278, word for word, but one thing: `last_summary_at` also counts the Monday
-- and Thursday push, which now goes out at the same 7 a.m. in its place. Without it, a Monday
-- with the weekly push sent would send the ordinary summary too on the next clock call.
create or replace function public.push_morning_targets()
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object(
    'owner_id', o.id,
    'business_name', o.business_name,
    'country', o.country,
    'paused', not public.owner_puede_escribir(o.id),
    'whatsapp_active', (
      o.whatsapp is not null and btrim(o.whatsapp) <> ''
      and o.whatsapp_opt_in_at is not null
      and (o.whatsapp_opt_out_at is null or o.whatsapp_opt_in_at > o.whatsapp_opt_out_at)),
    'days_since_record', (
      select floor(extract(epoch from (now() - max(x.created_at))) / 86400)::int
        from (
          select max(s.created_at) as created_at from public.sales s
           where s.owner_id = o.id and s.deleted_at is null
          union all
          select max(m.created_at) from public.movements m
            join public.clients c on c.id = m.client_id
           where c.owner_id = o.id and m.deleted_at is null
        ) x),
    'ledgers', coalesce((
      select jsonb_object_agg(x.ledger, jsonb_build_object(
               'due', x.due,
               'overdue_count', x.overdue_count,
               'overdue_amount', x.overdue_amount))
        from (
          select ls.ledger,
                 round(sum(ls.balance), public.money_decimals(ls.ledger, o.usd_eur_decimals)) as due,
                 count(*) filter (where ls.state = 'overdue') as overdue_count,
                 round(coalesce(sum(ls.balance) filter (where ls.state = 'overdue'), 0), public.money_decimals(ls.ledger, o.usd_eur_decimals)) as overdue_amount
            from public.whatsapp_ledger_states(o.id) ls
           group by ls.ledger
        ) x
    ), '{}'::jsonb),
    'open_orders', (
      select count(*) from public.catalog_orders co
       where co.owner_id = o.id and co.status not in ('registered', 'discarded')),
    'last_summary_at', (
      select max(ps.sent_at) from public.push_sends ps
       where ps.owner_id = o.id
         and ps.kind in ('morning_summary', 'weekly_monday', 'weekly_thursday')
         and ps.status = 'sent')
  )
  from public.owners o
  where exists (
    select 1 from public.push_subscriptions d
     where d.owner_id = o.id and d.disabled_at is null);
$fn$;

revoke execute on function public.push_morning_targets() from public, anon, authenticated;
grant execute on function public.push_morning_targets() to service_role;

-- ───────────────────────────── the WhatsApp side ─────────────────────────────

-- The definition of 278, unchanged but for the three marks «291»: the weekly log reads both
-- channels, and two flags say which slot went as a push. `create or replace` keeps its grants.
create or replace function public.whatsapp_business_weekly_targets(p_period text, p_prev_period text)
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  with recipients as (
    select o.id,
           o.whatsapp,
           o.first_name,
           o.business_name,
           o.country,
           o.created_at,
           o.usd_eur_decimals,
           coalesce(o.low_stock_threshold, 5) as threshold,
           -- `owner_puede_escribir` is STABLE: evaluated once per owner.
           not public.owner_puede_escribir(o.id) as paused,
           coalesce(s.is_test_account, false) as is_test
      from public.owners o
      left join public.subscriptions s on s.owner_id = o.id
     -- The consent rule of every owner message (119), written once more on purpose: this is
     -- the one that decides who is actually written to.
     where o.whatsapp is not null
       and btrim(o.whatsapp) <> ''
       and o.whatsapp_opt_in_at is not null
       and (o.whatsapp_opt_out_at is null or o.whatsapp_opt_in_at > o.whatsapp_opt_out_at)
  ),
  slots as (
    select array['cartera_summary', 'cartera_summary_v2', 'cartera_pausada', 'cartera_pausada_v2',
                 'negocio_resumen', 'ventas_resumen', 'primera_semana', 'negocio_estado'] as monday,
           array['cartera_attention', 'atencion_cobros', 'atencion_negocio', 'atencion_productos',
                 'cierre_mensual'] as thursday
  ),
  -- 291: THE WEEKLY LOG IS BOTH CHANNELS. Since 2026-12-22 the Monday or Thursday message of an
  -- owner with push goes as a push at 7 a.m. instead of a WhatsApp (owner, «a las 7 con lo del
  -- día, WhatsApp deja de salir»). Everything that asks «did that slot go out» -- the slot itself,
  -- last Thursday's comparison, the first week, the three-Monday streak -- has to count it, or
  -- `negocio_estado` would go out every Monday forever and every Thursday item would read as
  -- new. One row per push and template and week (a push has a row per device).
  -- NOT the per-number cap (`phone_slots_used`, below): that cap is about WhatsApp messages
  -- reaching one number, and a push is not one.
  weekly_log as (
    select w.owner_id, w.template, w.period_key, w.sent_at, w.ok
      from public.whatsapp_sends w, slots
     where w.template = any (slots.monday) or w.template = any (slots.thursday)
    union all
    select ps.owner_id, ps.template, ps.period_key, min(ps.sent_at), bool_or(ps.status = 'sent')
      from public.push_sends ps
     where ps.template is not null and ps.period_key is not null
     group by ps.owner_id, ps.template, ps.period_key
  )
  select jsonb_build_object(
    'owner_id', r.id,
    'whatsapp', r.whatsapp,
    'first_name', r.first_name,
    'business_name', r.business_name,
    'country', r.country,
    'paused', r.paused,
    'is_test', r.is_test,
    'ledgers', coalesce((
      select jsonb_object_agg(x.ledger, jsonb_build_object(
               'due', x.due,
               'overdue_count', x.overdue_count,
               'overdue_amount', x.overdue_amount,
               'soon_count', x.soon_count,
               'soon_amount', x.soon_amount))
        from (
          select ls.ledger,
                 round(sum(ls.balance), public.money_decimals(ls.ledger, r.usd_eur_decimals)) as due,
                 count(*) filter (where ls.state = 'overdue') as overdue_count,
                 round(coalesce(sum(ls.balance) filter (where ls.state = 'overdue'), 0), public.money_decimals(ls.ledger, r.usd_eur_decimals)) as overdue_amount,
                 count(*) filter (where ls.state = 'due_soon') as soon_count,
                 round(coalesce(sum(ls.balance) filter (where ls.state = 'due_soon'), 0), public.money_decimals(ls.ledger, r.usd_eur_decimals)) as soon_amount
            from public.whatsapp_ledger_states(r.id) ls
           group by ls.ledger
        ) x
    ), '{}'::jsonb),
    -- Distinct CLIENTS with an overdue book, for the two templates that predate the family
    -- (`cartera_summary_v2`, `cartera_pausada`) and say «Clientes con plazo vencido: N». A
    -- client late in both books is one client there.
    'overdue_clients', (
      select count(distinct ls.client_id)
        from public.whatsapp_ledger_states(r.id) ls
       where ls.state = 'overdue'),
    -- What was SOLD, line by line, in the last 7 days: Σ quantity × unit price per book. Not
    -- what came in at the till (that is Reportes' «Ventas», which nets returns and counts
    -- payments). The message says «Ventas registradas», and that is what this counts.
    'sales', coalesce((
      select jsonb_object_agg(y.ledger, jsonb_build_object('count', y.n, 'amount', y.amount))
        from (
          select sl.currency as ledger,
                 count(distinct sa.id) as n,
                 round(sum(sl.quantity * sl.unit_price), public.money_decimals(sl.currency, r.usd_eur_decimals)) as amount
            from public.sales sa
            join public.sale_lines sl on sl.sale_id = sa.id
           where sa.owner_id = r.id
             and sa.deleted_at is null
             and sa.created_at > now() - interval '7 days'
             and case when r.country = 'VE' then sl.currency in ('USD', 'EUR') else sl.currency = 'COP' end
           group by sl.currency
        ) y
    ), '{}'::jsonb),
    -- `stockState` in lib/products/availability.ts, the rule both faces of the app share:
    -- out at zero or below; low above zero and at or under the threshold, only when the
    -- threshold is above zero («0» is «no me avises»). Uncounted products are neither.
    'out_of_stock', (
      select count(*) from public.products p
       where p.owner_id = r.id and p.trashed_at is null
         and p.stock_opening is not null and p.stock_opening <= 0),
    'low_stock', (
      select count(*) from public.products p
       where p.owner_id = r.id and p.trashed_at is null
         and r.threshold > 0
         and p.stock_opening is not null and p.stock_opening > 0 and p.stock_opening <= r.threshold),
    -- Not registered and not discarded: `isUnregistered` in lib/orders/catalog-orders.ts.
    'open_orders', (
      select count(*) from public.catalog_orders co
       where co.owner_id = r.id and co.status not in ('registered', 'discarded')),
    -- NULL, not zero, when there is nothing to compare against: no Thursday message went out
    -- last week. «0 nuevos» would claim a comparison that never happened.
    'new_overdue_clients', case
      when exists (
        select 1 from weekly_log w
         where w.owner_id = r.id and w.period_key = p_prev_period and w.ok is true
           and w.template in ('atencion_cobros', 'atencion_negocio', 'atencion_productos'))
      then (
        select count(distinct ls.client_id)
          from public.whatsapp_ledger_states(r.id) ls
         where ls.state = 'overdue'
           and not exists (
             select 1 from public.whatsapp_attention_memory m
              where m.owner_id = r.id and m.period_key = p_prev_period and m.client_id = ls.client_id))
    end,
    -- HOW MANY OF TODAY'S ITEMS ARE NEW SINCE LAST THURSDAY. Only last week's memory counts,
    -- the same «jueves anterior» as `new_overdue_clients`; with no Thursday sent last week,
    -- every item counts as new. A product that went from low to out IS new (it got worse);
    -- one that went from out to low is NOT (it was restocked, and was already on last week's
    -- list as out).
    'new_attention_items', (
      select count(*)
        from public.whatsapp_attention_items(r.id) it
       where not exists (
         select 1 from weekly_log w
          where w.owner_id = r.id and w.period_key = p_prev_period and w.ok is true
            and w.template in ('atencion_cobros', 'atencion_negocio', 'atencion_productos'))
          or not exists (
         select 1 from public.whatsapp_attention_item_memory m
          where m.owner_id = r.id and m.period_key = p_prev_period and m.item_id = it.item_id
            and (m.kind = it.kind or (it.kind = 'low' and m.kind = 'out')))),
    'monday_used', exists (
      select 1 from weekly_log w, slots
       where w.owner_id = r.id and w.period_key = p_period and w.ok is not false
         and w.template = any (slots.monday)),
    'thursday_used', exists (
      select 1 from weekly_log w, slots
       where w.owner_id = r.id and w.period_key = p_period and w.ok is not false
         and w.template = any (slots.thursday)),
    -- 207: WHAT THE THREE MONDAY TEMPLATES APPROVED ON 2026-11-15 NEED TO CHOOSE.
    -- Whole days since the account was created, to find its first Monday with 5 or more.
    'account_age_days', floor(extract(epoch from (now() - r.created_at)) / 86400)::int,
    -- «Clientes registrados»: the client list the shopkeeper sees, so neither the bin nor
    -- the counter client the app creates for walk-in sales.
    'clients_count', (
      select count(*) from public.clients c
       where c.owner_id = r.id and c.trashed_at is null and c.deleted_at is null
         and not coalesce(c.is_walk_in, false)),
    'products_count', (
      select count(*) from public.products p
       where p.owner_id = r.id and p.trashed_at is null),
    -- «Si registró algo»: a client, a product or a sale. An account that only signed up
    -- gets no first-week summary, which would be all zeros.
    'has_records', (
      exists (select 1 from public.clients c
               where c.owner_id = r.id and not coalesce(c.is_walk_in, false))
      or exists (select 1 from public.products p where p.owner_id = r.id)
      or exists (select 1 from public.sales sa where sa.owner_id = r.id and sa.deleted_at is null)),
    -- `primera_semana` goes once in the life of an account. A failed send (ok false) does
    -- not count, so the next Monday inside the window can still deliver it.
    'first_week_sent', exists (
      select 1 from weekly_log w
       where w.owner_id = r.id and w.template = 'primera_semana' and w.ok is not false),
    -- «Máximo tres lunes seguidos, y se detiene». Three Mondays fit in 22 days and no more,
    -- so three delivered `negocio_estado` in that window are three in a row. Any other
    -- Monday template in between leaves fewer than three there and the count starts over.
    'status_streak', (
      select count(*) from weekly_log w
       where w.owner_id = r.id and w.template = 'negocio_estado' and w.ok is true
         and w.sent_at > now() - interval '22 days'),
    -- 291: the slot went as a push. The plans answer «cede_push» instead of «cita_usada», and a
    -- Thursday given to the push counts as a quiet one for `cierre_mensual`: no WhatsApp used it.
    'monday_by_push', exists (
      select 1 from public.push_sends ps
       where ps.owner_id = r.id and ps.period_key = p_period and ps.kind = 'weekly_monday' and ps.status = 'sent'),
    'thursday_by_push', exists (
      select 1 from public.push_sends ps
       where ps.owner_id = r.id and ps.period_key = p_period and ps.kind = 'weekly_thursday' and ps.status = 'sent'),
    'phone_slots_used', (
      select count(*) from public.whatsapp_sends w
        join public.owners o2 on o2.id = w.owner_id, slots
       where o2.whatsapp = r.whatsapp and w.period_key = p_period and w.ok is not false
         and (w.template = any (slots.monday) or w.template = any (slots.thursday)))
  )
  from recipients r;
$fn$;

insert into public.schema_migrations (key, description)
values (
  '291_push_stock_orders_weekly',
  'MS-5: avisos push de producto agotado y por agotarse al momento (cola push_stock_events, disparadores en products y owners, interruptor push_subscriptions.stock_alerts), recordatorio de pedidos por atender a las 3 p. m. y el push del lunes y jueves que sustituye al WhatsApp (push_sends guarda plantilla y semana; whatsapp_business_weekly_targets cuenta los dos canales salvo en el tope por número). Decisiones del dueño del 2026-12-22. El reloj va aparte, un archivo por entorno.'
)
on conflict (key) do nothing;

commit;
