-- 305 · The 8:00 sales greeting (MS-58, D58-D65 of ../docs/WHATSAPP-CHAT-VENTAS-PLAN.md).
--
-- Runs in BOTH environments: dev first, production when its release goes out. Its clock is a
-- separate file per environment (305_sales_greeting_clock_dev.sql / _production.sql).
--
-- WHAT IT ADDS
--   · `owners.sales_greeting_notice_at`: when a business that existed before the Terms named the
--     greeting was told about that change (D62, frame A3). Empty for everyone until A3 is built,
--     and the send never goes to an existing business without it.
--   · `sales_greeting_targets()`: who could get the greeting. The decision of who actually does
--     (hour, stop button, paused account, Terms) lives in `lib/sales-chat/greeting.ts`, pure, so
--     its suite can feed it every edge.
--   · `sales_greeting_runs`: one row per run of the clock, ALWAYS, sent or not. The same lesson as
--     `whatsapp_cron_runs` (071): a run that sent nothing and a clock that stopped are both zero
--     rows in `whatsapp_sends`. And it is where D63 lands: if Meta moved the template to
--     Marketing, the run sends nothing and says why, and /admin shows it.
--   · `admin_sales_greeting_health()`: the /admin card.
--
-- THE SENDS THEMSELVES go through `whatsapp_send_begin`, the one gate every WhatsApp message
-- passes, with the business's local date as the period key: the gate's unique index is what
-- makes a second run the same morning send nothing. They count against its caps (200 different
-- recipients a day, 1,600 a month), which protect Meta's limit of 250 a day for the whole
-- portfolio (MS-37). Whether the greeting should keep counting against the monthly one is an open
-- question for the owner, not decided here.
--
-- Re-runnable: `if not exists` on the column and the table, drop + create on the functions.

begin;

alter table public.owners add column if not exists sales_greeting_notice_at timestamptz;

create table if not exists public.sales_greeting_runs (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  result jsonb not null default '{}'::jsonb,
  -- Why the whole run sent nothing, when it was the template's fault and not the recipients':
  -- 'plantilla_marketing', 'plantilla_no_aprobada', 'plantilla_no_existe', 'plantilla_ilegible'.
  stopped text,
  error text
);

alter table public.sales_greeting_runs enable row level security;
revoke all on public.sales_greeting_runs from public, anon, authenticated;

-- ── Who could get it ────────────────────────────────────────────────────────
drop function if exists public.sales_greeting_targets();

create function public.sales_greeting_targets()
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object(
    'owner_id', o.id,
    'whatsapp', o.whatsapp,
    'first_name', o.first_name,
    'business_name', o.business_name,
    'country', o.country,
    'paused', not public.owner_puede_escribir(o.id),
    'accepted_terms_at', o.accepted_terms_at,
    'notice_at', o.sales_greeting_notice_at,
    'stopped_at', o.sales_greeting_stopped_at,
    -- The last greeting that reached THIS NUMBER, from any business on it. Two businesses can
    -- share a number, and the greeting names neither, so the number gets one a day.
    'last_on_phone_at', (
      select max(w.sent_at)
        from public.whatsapp_sends w
        join public.owners o2 on o2.id = w.owner_id
       where w.template = 'sales_day_start'
         and w.ok is not false
         and o2.whatsapp = o.whatsapp))
  from public.owners o
  where o.whatsapp is not null and btrim(o.whatsapp) <> '';
$fn$;

revoke execute on function public.sales_greeting_targets() from public, anon, authenticated;
grant execute on function public.sales_greeting_targets() to service_role;

-- ── The run log ─────────────────────────────────────────────────────────────
drop function if exists public.sales_greeting_run_record(jsonb, text, text);

create function public.sales_greeting_run_record(p_result jsonb, p_stopped text, p_error text)
returns void
language sql
security definer
set search_path = public
as $fn$
  insert into public.sales_greeting_runs (result, stopped, error)
  values (coalesce(p_result, '{}'::jsonb), p_stopped, p_error);
$fn$;

revoke execute on function public.sales_greeting_run_record(jsonb, text, text) from public, anon, authenticated;
grant execute on function public.sales_greeting_run_record(jsonb, text, text) to service_role;

-- ── The /admin card ─────────────────────────────────────────────────────────
drop function if exists public.admin_sales_greeting_health();

create function public.admin_sales_greeting_health()
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object(
    'last_ran_at', (select max(ran_at) from public.sales_greeting_runs),
    'last_stopped', (select r.stopped from public.sales_greeting_runs r order by r.ran_at desc limit 1),
    'last_error', (select r.error from public.sales_greeting_runs r order by r.ran_at desc limit 1),
    'sent_today', (
      select count(*) from public.whatsapp_sends w
       where w.template = 'sales_day_start' and w.ok is true and w.sent_at > now() - interval '24 hours'),
    'failed_today', (
      select count(*) from public.whatsapp_sends w
       where w.template = 'sales_day_start' and w.ok is false and w.sent_at > now() - interval '24 hours'),
    'stopped_by_owner', (select count(*) from public.owners where sales_greeting_stopped_at is not null));
$fn$;

revoke execute on function public.admin_sales_greeting_health() from public, anon, authenticated;
grant execute on function public.admin_sales_greeting_health() to service_role;

insert into public.schema_migrations (key, description)
values (
  '305_sales_greeting',
  'Chat de ventas (MS-58): el saludo de las 8:00. owners.sales_greeting_notice_at (el aviso del cambio de Términos a los negocios que ya existían, D62), sales_greeting_targets(), la bitácora sales_greeting_runs (una fila por corrida, y el motivo si Meta pasó la plantilla a Marketing, D63) y la lectura de /admin.'
)
on conflict (key) do nothing;

commit;
