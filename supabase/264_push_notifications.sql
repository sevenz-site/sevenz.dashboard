-- ═══════════════════════════════════════════════════════════════════════
-- 264 · PUSH NOTIFICATIONS TO THE OWNER'S PHONE: the foundations (MS-5)
--
-- Plan: ../docs/NOTIFICACIONES-PUSH-PLAN.md §2 and «Cómo se activa, qué enseña y cómo se
-- apaga». Risk review of `web-push` approved by the owner on 2026-12-11; frames approved on
-- 2026-12-12 («Aprobados»), Figma section 2636:42150.
--
-- THREE PIECES:
--
--   1. `push_subscriptions`, one row per phone or browser that said yes. The push address
--      (`endpoint`) and its two keys are what `web-push` needs to reach that device. One
--      owner can have several (his phone, his computer); one device belongs to one owner
--      at a time (unique endpoint: if another account signs in on the same browser and
--      turns push on, the row moves to it, see lib/push/subscriptions.ts).
--
--   2. Three switches on `owners`, the owner's decision of 2026-12-11 («Tres grupos»):
--      summaries and closes, orders and undelivered notices, stock and notebook. They are
--      per BUSINESS, not per device: Rosa turns off the closes once and they stop on every
--      phone. On by default, so turning push on gets everything, as the frame says.
--
--   3. `push_sends`, one row per push sent to one device: the log the caps of §5 will
--      count, and where «opened» is written when the owner taps it.
--
-- WHY THE OWNER GETS NO GRANT ON THE TWO TABLES. Both are written and read only by the
-- server with the service key, after the server action has checked the session (explicit
-- ownership check in code, CLAUDE.md). The browser never queries them, so there is no RLS
-- policy to get wrong and no grant to forget -- the trap of 108/116. RLS is still ON, so a
-- future grant by mistake exposes nothing without a policy.
--
-- Safe to re-run: every statement is `if not exists` / `drop ... if exists`.
-- ═══════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  -- The push service's URL for this device (Google's FCM for Chrome and the Play app,
  -- Apple's for an installed iPhone app, Mozilla's for Firefox). It IS the device's address.
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  -- 'play' when subscribed from inside the Play Store app (TWA): its permission comes
  -- granted, and the pause notice must not say how to pay there (PLAY-STORE-PLAN.md 1.4).
  source text not null default 'web' check (source in ('web', 'play')),
  -- Only to tell the owner's devices apart if support ever needs to; never sent anywhere.
  user_agent text,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz,
  -- Consecutive failures that were not «gone». Reset on the next success.
  failure_count integer not null default 0,
  -- Set when the push service answers 404/410 (the device unsubscribed, or the browser data
  -- was wiped) or when the owner turns push off on that device. Never deleted: the log in
  -- push_sends points at it.
  disabled_at timestamptz
);

create unique index if not exists push_subscriptions_endpoint_key on public.push_subscriptions (endpoint);
create index if not exists push_subscriptions_owner_live_idx
  on public.push_subscriptions (owner_id) where disabled_at is null;

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant all on public.push_subscriptions to service_role;

alter table public.owners
  add column if not exists push_summaries boolean not null default true,
  add column if not exists push_orders boolean not null default true,
  add column if not exists push_stock boolean not null default true;

create table if not exists public.push_sends (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  subscription_id uuid references public.push_subscriptions(id) on delete set null,
  -- What it was about: 'catalog_order', 'client_notice_failed', later 'morning_summary',
  -- 'day_close', ... Values in English: they outlive the code (CLAUDE.md).
  kind text not null,
  push_group text not null check (push_group in ('summaries', 'orders', 'stock')),
  title text not null,
  body text not null,
  url text not null,
  status text not null check (status in ('sent', 'failed', 'gone')),
  error text,
  sent_at timestamptz not null default now(),
  opened_at timestamptz
);

create index if not exists push_sends_owner_sent_idx on public.push_sends (owner_id, sent_at desc);

alter table public.push_sends enable row level security;
revoke all on public.push_sends from anon, authenticated;
grant all on public.push_sends to service_role;

insert into public.schema_migrations (key, description)
values (
  '264_push_notifications',
  'MS-5: base de las notificaciones push al teléfono del dueño. Tablas push_subscriptions (un teléfono o navegador por fila) y push_sends (registro de envíos y aperturas), solo con la llave del servidor; tres interruptores en owners: push_summaries, push_orders, push_stock.'
)
on conflict (key) do nothing;

commit;
