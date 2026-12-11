-- 262_business_members_foundations.sql
--
-- PL-52, phase 0 (employees and permissions): the foundations, with no change
-- an owner can see. Plan: ../docs/EMPLEADOS-PLAN.md, section 3.
--
-- What it adds:
--
--   1. business_members and business_job_titles. An employee is an auth user
--      of their own, with NO row in owners; this table ties them to the
--      business. Nothing writes here yet: phase 1 does, from the server.
--   2. current_owner_id(), is_business_owner(), member_can(key), and
--      my_session_context() with all of it in one call. For an owner
--      they answer exactly what auth.uid() answered before: their own id,
--      true, true. For an active employee: their owner's id, false, and
--      whether the key is in their permissions. For anyone else: null,
--      false, false.
--   3. handle_new_user() ties an invited employee to their waiting team row
--      instead of giving them a business (see the comment inside it).
--   4. Every policy that used auth.uid() as "the owner" is rewritten from the
--      live catalog (107 of 108 in DEV on 2026-12-11, 39 tables plus 13 on
--      Storage; the 108th, the BCV rate, never had an owner):
--        - reads use current_owner_id(), so an employee will read the
--          business they belong to;
--        - writes use current_owner_id() AND is_business_owner(), so they
--          stay the owner's alone. Phase 2 swaps that gate, table by table,
--          for member_can('<permission>'). Until then an employee can write
--          NOTHING directly: whatever phase 1 forgets fails closed.
--        - the 8 policies "for all" are split into one per command, because
--          a single ALL policy cannot let a reader read and not delete.
--      owners itself follows the same rule: an employee will read the
--      business row (its name, its logo), only the owner changes it.
--
-- What it does NOT touch, on purpose: the 33 functions that use auth.uid()
-- (31 security definer). For an employee auth.uid() is not an owner, so they
-- already return nothing and write nothing: closed. Phase 2 opens each one
-- with its permission. The person's own security (second factor, devices)
-- lives behind functions keyed on auth.uid() and stays the person's.
--
-- Why the rewrite reads the catalog instead of listing 107 policies here:
-- the policies were written across ~60 migrations and several were redefined
-- later (CLAUDE.md, "lee la ÚLTIMA"). Copying them from the repo would
-- rewrite what the repo says, not what the database has. The catalog is the
-- live list; 260's security_inventory() is how the qa suites read it back.
--
-- Why "(select ...)": a bare function call in a policy can run once per row.
-- Wrapped in a scalar subquery Postgres plans it once per query, which is
-- what auth.uid() effectively cost before.
--
-- Why anon can execute the three functions: 91 of the rewritten policies are
-- for role public, so anon evaluates them too. Without the grant anon's empty
-- answer would become a "permission denied" error. They return null/false
-- for anon and reveal only the caller's own membership.
--
-- Safe to re-run: tables and indexes "if not exists", functions "create or
-- replace" with unchanged signatures, and the rewrite only picks policies
-- that still contain auth.uid(), so a second run finds none.

begin;

-- ── 1. Tables ───────────────────────────────────────────────────────────────

create table if not exists public.business_job_titles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  -- D6: the permissions of the last employee saved with this title, offered
  -- (never imposed) when the owner picks the title again.
  suggested_permissions text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists business_job_titles_owner_name
  on public.business_job_titles (owner_id, lower(btrim(name)));

create table if not exists public.business_members (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  -- Nullable and "set null": the row outlives the login. Records keep the
  -- name of who wrote them ("Registrado por", D18) even after the person is
  -- removed and their auth user deleted.
  user_id uuid unique references auth.users(id) on delete set null,
  first_name text not null check (length(btrim(first_name)) between 1 and 60),
  last_name text not null check (length(btrim(last_name)) between 1 and 60),
  email text not null,
  whatsapp text,
  job_title_id uuid references public.business_job_titles(id) on delete set null,
  -- Stored already expanded with what each permission needs (plan, section 3.5),
  -- so a check is one array lookup and never has to recompute inheritance.
  permissions text[] not null default '{}',
  -- invited: link sent, not used yet. active: can enter. suspended: kept
  -- with its permissions but cannot enter (D2, D9: the plan no longer covers
  -- them, the owner picks who stays). removed: out of the team, row kept.
  -- The proof that a new auth user is THIS invitee (see handle_new_user):
  -- random, known only to the server, sent in the invite's user_metadata,
  -- and cleared the moment it is used.
  invite_key uuid default gen_random_uuid(),
  status text not null default 'invited'
    check (status in ('invited', 'active', 'suspended', 'removed')),
  invited_at timestamptz not null default now(),
  activated_at timestamptz,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- For a database that ran the first version of this file, before invite_key.
alter table public.business_members add column if not exists invite_key uuid default gen_random_uuid();
create index if not exists business_members_owner on public.business_members (owner_id);
-- One email, one place on a team, at a time (D28 lets the owner change it).
create unique index if not exists business_members_live_email
  on public.business_members (lower(email)) where status <> 'removed';

-- An owner is never a member, of their own business or another (plan,
-- section 5: v1 rejects an email that already has a business).
create or replace function public.business_members_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.user_id is not null and exists (select 1 from public.owners where id = new.user_id) then
    raise exception 'Ese correo ya tiene un negocio en Sevenz.' using errcode = 'SZ101';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists business_members_guard on public.business_members;
create trigger business_members_guard
  before insert or update on public.business_members
  for each row execute function public.business_members_guard();

alter table public.business_members enable row level security;
alter table public.business_job_titles enable row level security;

-- Reads only. Phase 1 writes from the server; there is no write policy, so a
-- session cannot add itself to a team.
drop policy if exists "owner reads own team" on public.business_members;
create policy "owner reads own team" on public.business_members
  for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists "member reads own row" on public.business_members;
create policy "member reads own row" on public.business_members
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "owner reads own job titles" on public.business_job_titles;
create policy "owner reads own job titles" on public.business_job_titles
  for select to authenticated using (owner_id = (select auth.uid()));

revoke all on public.business_members, public.business_job_titles from anon, authenticated;
grant select on public.business_members, public.business_job_titles to authenticated;
grant all on public.business_members, public.business_job_titles to service_role;

-- ── 2. Who is this session, for the business ────────────────────────────────
-- security definer: owners' own select policy calls current_owner_id(), so
-- reading owners under RLS from inside it would recurse.

create or replace function public.is_business_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.owners where id = auth.uid());
$$;

create or replace function public.current_owner_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case
    when auth.uid() is null then null
    when exists (select 1 from public.owners where id = auth.uid()) then auth.uid()
    else (select m.owner_id
            from public.business_members m
           where m.user_id = auth.uid() and m.status = 'active')
  end;
$$;

create or replace function public.member_can(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when auth.uid() is null then false
    when exists (select 1 from public.owners where id = auth.uid()) then true
    else exists (select 1
                   from public.business_members m
                  where m.user_id = auth.uid()
                    and m.status = 'active'
                    and p_key = any (m.permissions))
  end;
$$;

-- The same answer in one round trip, for the server's getSessionContext()
-- (lib/auth/session-context.ts): every page and action needs the owner id,
-- and two RPCs per request would be two waits on every screen. No row means
-- "not part of any business right now" (no session, removed, suspended, or
-- still invited), and the server treats it like no session at all.
-- Authenticated only: anon has nothing to ask.
drop function if exists public.my_session_context();
create function public.my_session_context()
returns table (owner_id uuid, is_owner boolean, permissions text[], first_name text, last_name text)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, true, null::text[], null::text, null::text
    from public.owners o
   where o.id = auth.uid()
  union all
  select m.owner_id, false, m.permissions, m.first_name, m.last_name
    from public.business_members m
   where m.user_id = auth.uid()
     and m.status = 'active'
     and not exists (select 1 from public.owners o2 where o2.id = auth.uid())
  limit 1;
$$;
revoke execute on function public.my_session_context() from public, anon;
grant execute on function public.my_session_context() to authenticated, service_role;

revoke execute on function public.is_business_owner(), public.current_owner_id(), public.member_can(text) from public;
grant execute on function public.is_business_owner(), public.current_owner_id(), public.member_can(text)
  to anon, authenticated, service_role;
revoke execute on function public.business_members_guard() from public, anon, authenticated;

-- ── 3. A new employee gets no business of their own ─────────────────────────
-- The body below is the LIVE one, read from DEV's catalog on 2026-12-11
-- (last written by 222), plus the early return.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_texto text := new.raw_user_meta_data ->> 'whatsapp_opt_in_text';
  v_tiene_whatsapp boolean := coalesce(new.raw_user_meta_data ->> 'whatsapp', '') <> '';
begin
  -- 262 (PL-52): an employee gets no business of their own. The server
  -- writes their business_members row first (user_id still null, a random
  -- invite_key) and then invites them, sending that key in user_metadata.
  -- Here the new user is tied to the row instead of getting a business.
  --
  -- Why a key, and why it took three tries (all in DEV, 2026-12-11):
  --   * raw_app_meta_data, which only the server can write, is EMPTY when
  --     this trigger fires: Supabase inserts the user and writes app_metadata
  --     afterwards. The qa suite showed the employee still got a business.
  --   * invited_at, the same: set by an update after the insert.
  --   * raw_user_meta_data IS there at insert, but anyone can write it when
  --     signing up. So it carries a secret only the server knows: the row's
  --     invite_key. Someone who signs up with Luis's address and no key gets
  --     a business of their own, like any signup, and never joins Marta's.
  --   An email match alone would let exactly that stranger in.
  if new.raw_user_meta_data ? 'sevenz_invite_key' then
    update public.business_members
       set user_id = new.id,
           invite_key = null
     where user_id is null
       and status = 'invited'
       and invite_key::text = new.raw_user_meta_data ->> 'sevenz_invite_key'
       and lower(email) = lower(new.email);
    if found then
      return new;
    end if;
  end if;

  insert into public.owners (
    id, email, business_name, first_name, last_name, whatsapp, country,
    whatsapp_opt_in_at, whatsapp_opt_in_text,
    accepted_terms_at, referral_source
  )
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'business_name', ''),
    new.raw_user_meta_data ->> 'first_name',
    new.raw_user_meta_data ->> 'last_name',
    new.raw_user_meta_data ->> 'whatsapp',
    case
      when new.raw_user_meta_data ->> 'country' in ('CO', 'VE') then new.raw_user_meta_data ->> 'country'
      else 'CO'
    end,
    case when v_texto is not null and v_texto <> '' and v_tiene_whatsapp then now() else null end,
    case when v_texto is not null and v_texto <> '' and v_tiene_whatsapp then v_texto else null end,
    case when new.raw_user_meta_data ->> 'accepted_terms' = 'true' then now() else null end,
    case
      when new.raw_user_meta_data ->> 'referral_source' in (
        'visita_vendedor', 'recomendacion', 'redes_sociales', 'busqueda_internet', 'otro'
      ) then new.raw_user_meta_data ->> 'referral_source'
      else null
    end
  );

  begin
    insert into public.subscriptions (owner_id, plan_code, estado, demo_termina_el, limites, precio_pactado_usd)
    select o.id, o.plan, 'demo', public.fin_de_prueba(now(), o.country),
           coalesce(p.limites, '{}'::jsonb), p.precio_usd
    from public.owners o
    join public.plans p on p.code = o.plan
    where o.id = new.id
    on conflict (owner_id) do nothing;

    insert into public.subscription_events (owner_id, actor_email, desde_estado, hasta_estado, desde_plan, hasta_plan, motivo)
    select o.id, 'sistema', null, 'demo', o.plan, o.plan, 'Prueba de 3 meses al registrarse'
    from public.owners o
    where o.id = new.id;
  exception when others then
    raise warning 'handle_new_user: no se pudo abrir la prueba de %: %', new.id, sqlerrm;
  end;

  return new;
end;
$fn$;

-- ── 4. Policies: reads follow the business, writes stay with the owner ──────

do $$
declare
  p record;
  v_owner constant text := '(select public.current_owner_id())';
  v_gate constant text := '(select public.is_business_owner())';
  v_roles text;
  v_q text;
  v_c text;
  v_n int := 0;
begin
  for p in
    select schemaname, tablename, policyname, cmd, roles, permissive, qual, with_check
      from pg_policies
     where schemaname in ('public', 'storage')
       and tablename not in ('business_members', 'business_job_titles')
       and (coalesce(qual, '') like '%auth.uid()%' or coalesce(with_check, '') like '%auth.uid()%')
  loop
    v_q := replace(p.qual, 'auth.uid()', v_owner);
    v_c := replace(p.with_check, 'auth.uid()', v_owner);
    select string_agg(case when r = 'public' then 'public' else quote_ident(r) end, ', ')
      into v_roles from unnest(p.roles) r;

    if p.cmd = 'SELECT' then
      execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename, v_q);

    elsif p.cmd in ('INSERT', 'UPDATE', 'DELETE') then
      execute format('alter policy %I on %I.%I %s %s', p.policyname, p.schemaname, p.tablename,
        case when v_q is not null then format('using ((%s) and %s)', v_q, v_gate) else '' end,
        case when v_c is not null then format('with check ((%s) and %s)', v_c, v_gate) else '' end);

    elsif p.cmd = 'ALL' then
      -- An ALL policy's USING also governs SELECT and DELETE, so one gate
      -- cannot open reading and keep deleting closed: split it.
      execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
      execute format('create policy %I on %I.%I as %s for select to %s using (%s)',
        p.policyname || ' (read)', p.schemaname, p.tablename, p.permissive, v_roles, coalesce(v_q, v_c));
      execute format('create policy %I on %I.%I as %s for insert to %s with check ((%s) and %s)',
        p.policyname || ' (insert)', p.schemaname, p.tablename, p.permissive, v_roles, coalesce(v_c, v_q), v_gate);
      execute format('create policy %I on %I.%I as %s for update to %s using ((%s) and %s) with check ((%s) and %s)',
        p.policyname || ' (update)', p.schemaname, p.tablename, p.permissive, v_roles,
        coalesce(v_q, v_c), v_gate, coalesce(v_c, v_q), v_gate);
      execute format('create policy %I on %I.%I as %s for delete to %s using ((%s) and %s)',
        p.policyname || ' (delete)', p.schemaname, p.tablename, p.permissive, v_roles, coalesce(v_q, v_c), v_gate);
    else
      raise exception '262: unexpected policy command % on %.%', p.cmd, p.tablename, p.policyname;
    end if;
    v_n := v_n + 1;
  end loop;
  raise notice '262: % policies rewritten', v_n;

  if exists (select 1 from pg_policies
              where schemaname in ('public', 'storage')
                and tablename not in ('business_members', 'business_job_titles')
                and (coalesce(qual, '') like '%auth.uid()%' or coalesce(with_check, '') like '%auth.uid()%')) then
    raise exception '262: a policy still uses auth.uid() after the rewrite';
  end if;
end;
$$;

insert into public.schema_migrations (key, description)
values (
  '262_business_members_foundations',
  'PL-52 fase 0: cimientos de empleados sin cambio visible para el dueño. Tablas business_members y business_job_titles (sin escrituras todavía), funciones current_owner_id(), is_business_owner(), member_can() y my_session_context(), handle_new_user() enlaza al empleado invitado con su fila del equipo en vez de crearle un negocio, y las 107 políticas que usaban auth.uid() como dueño pasan a leer «el negocio de esta sesión» y a dejar las escrituras solo al dueño hasta la fase 2.'
)
on conflict (key) do update set description = excluded.description;

commit;

-- ── check, after running the above ─────────────────────────────────────────
--   select count(*) from pg_policies
--    where (coalesce(qual,'') || coalesce(with_check,'')) like '%auth.uid()%'
--      and tablename not in ('business_members', 'business_job_titles');
--   -- 0
--   select count(*) from pg_policies
--    where (coalesce(qual,'') || coalesce(with_check,'')) like '%current_owner_id%';
--   -- 131: 107 rewritten, minus the 8 ALL policies, plus 4 for each of them
--   select position('sevenz_invite_key' in prosrc) > 0 from pg_proc where proname = 'handle_new_user';
--   -- true
