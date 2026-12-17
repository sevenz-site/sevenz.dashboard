-- 270 · PL-52 phase 1: the team's cap per plan, what a plan change does to the
-- team, and the employee's own invitation link.
--
-- Plan: ../docs/EMPLEADOS-PLAN.md (D1, D2, D7, D9, D29, D31). Frames approved by
-- the owner on 2026-12-13: section «Empleados y permisos · fase 1 (PL-52)».
--
-- WHAT IT DOES
--   1. plans.limites gets `team_members`: free 0, pro 2, max 10 (D1, D9).
--   2. team_cap(owner): how many people the business may have besides the owner.
--      A trial counts as 2 (D9); a trial that ended counts as 0 (frame 9d).
--   3. A trigger refuses an invitation or a return that would pass the cap.
--   4. A plan change that leaves more people than the cap suspends ALL of them,
--      and the owner picks who stays (D2). A change that makes room again brings
--      everyone back by itself if they all fit (D29).
--   5. The session functions of 262 stop recognising an employee whose business
--      has no room for a team, without waiting for the daily cron: a trial ends
--      by the clock, not by an update.
--   6. my_membership(): what a signed-in person who is NOT an owner is, so the
--      app can show the removed or no-access screens (frames 9c and 10) instead
--      of sending them to /login, which would send them back, forever.
--   7. The invitation link is Sevenz's own, not Supabase's: D7 wants 48 hours and
--      Supabase caps its links at 24. Its token lives in a table only the server
--      reads, so the emailed link and «Copiar enlace» are the same link.
--
-- Re-runnable: every function keeps the signature it is created with here (or
-- in 262), columns use `if not exists`, triggers are dropped first.

begin;

-- 262 must be there first. Until the employees release, that also means this
-- file stops in production instead of half-running there (the 2026-12-13
-- incident: 267 was run in production by mistake and nothing stopped it).
do $$
begin
  if to_regclass('public.business_members') is null then
    raise exception '270 necesita la 262. Si estás en PRODUCCIÓN, este archivo todavía no va ahí: es de DEV.';
  end if;
end;
$$;

-- ── 1. The cap as catalogue data ────────────────────────────────────────────
update public.plans set limites = limites || '{"team_members": 0}'::jsonb  where code = 'free';
update public.plans set limites = limites || '{"team_members": 2}'::jsonb  where code = 'pro';
update public.plans set limites = limites || '{"team_members": 10}'::jsonb where code = 'max';

-- ── 2. New columns ──────────────────────────────────────────────────────────
alter table public.business_members
  -- What the person was before a plan change suspended them, so they come back
  -- as they were: an invitee who had not entered yet must not come back active.
  add column if not exists suspended_from text
    check (suspended_from is null or suspended_from in ('invited', 'active')),
  -- When the current link stops working (D7: 48 hours). The owner reads it
  -- («El enlace vence el 13 de dic, 10:15»); the token itself is not here.
  add column if not exists invite_expires_at timestamptz;

-- The first DEV run of this file stored a hash here; the token moved to its own
-- table so the emailed link and the copied one can be the same link.
drop index if exists public.business_members_invite_token;
alter table public.business_members drop column if exists invite_token_hash;

-- The live link of each invitee. No grant to anon or authenticated and no
-- policy: only the server reads it. An owner reading their own team (262's
-- policy) never gets a working link out of the table, only its expiry.
create table if not exists public.business_member_invite_links (
  member_id uuid primary key references public.business_members(id) on delete cascade,
  token text not null unique check (length(token) >= 32),
  created_at timestamptz not null default now()
);
alter table public.business_member_invite_links enable row level security;
revoke all on public.business_member_invite_links from anon, authenticated;
grant all on public.business_member_invite_links to service_role;

-- ── 3. How many people fit ──────────────────────────────────────────────────
create or replace function public.team_cap(p_owner uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when s.owner_id is null then 0
    -- The trial ended (by the cron or only by the clock): plan gratis, no team (frame 9d).
    when public.motivo_de_bloqueo_de(p_owner) = 'prueba_vencida' then 0
    when s.estado = 'demo' then 2
    -- A blocked paid account keeps its team: they read and cannot write, like
    -- the owner (plan, section 5). Writes are refused elsewhere (puedeEscribir).
    when s.estado in ('activa', 'bloqueada') then
      greatest(0, coalesce((s.limites ->> 'team_members')::int, (p.limites ->> 'team_members')::int, 0))
    else 0
  end
  from (select p_owner as id) o
  left join public.subscriptions s on s.owner_id = o.id
  left join public.plans p on p.code = s.plan_code;
$$;
revoke execute on function public.team_cap(uuid) from public, anon, authenticated;
grant execute on function public.team_cap(uuid) to service_role;

-- The owner's own cap, for the screens.
create or replace function public.my_team_cap()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case when exists (select 1 from public.owners where id = auth.uid())
              then public.team_cap(auth.uid()) else 0 end;
$$;
revoke execute on function public.my_team_cap() from public, anon;
grant execute on function public.my_team_cap() to authenticated, service_role;

-- ── 4. Nobody enters past the cap ───────────────────────────────────────────
-- Counts invited and active: an invitee holds a place (frame 3, «2 de 2» with
-- Ana still invited). Suspended and removed do not.
create or replace function public.business_members_enforce_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_live integer;
  v_cap integer;
begin
  if new.status not in ('invited', 'active') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status in ('invited', 'active') then
    return new;
  end if;
  -- Two invitations at the same moment must not both see one free place.
  perform pg_advisory_xact_lock(hashtext('team:' || new.owner_id::text));
  select count(*) into v_live
    from public.business_members
   where owner_id = new.owner_id
     and status in ('invited', 'active')
     and id <> new.id;
  v_cap := public.team_cap(new.owner_id);
  if v_live + 1 > v_cap then
    raise exception 'Tu equipo está completo: % de % personas en tu plan.', v_live, v_cap
      using errcode = 'SZ102';
  end if;
  return new;
end;
$$;
revoke execute on function public.business_members_enforce_cap() from public, anon, authenticated;
drop trigger if exists business_members_enforce_cap on public.business_members;
create trigger business_members_enforce_cap
  before insert or update of status on public.business_members
  for each row execute function public.business_members_enforce_cap();

-- ── 5. A plan change, applied to the team ───────────────────────────────────
create or replace function public.sync_team_to_plan(p_owner uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cap integer;
  v_live integer;
  v_waiting integer;
begin
  perform pg_advisory_xact_lock(hashtext('team:' || p_owner::text));
  v_cap := public.team_cap(p_owner);
  select count(*) filter (where status in ('invited', 'active')),
         count(*) filter (where status = 'suspended')
    into v_live, v_waiting
    from public.business_members
   where owner_id = p_owner;

  if v_live > v_cap then
    -- D2: everybody loses access and the owner picks who stays (frame 9).
    update public.business_members
       set suspended_from = status, status = 'suspended'
     where owner_id = p_owner and status in ('invited', 'active');
  elsif v_waiting > 0 and v_live + v_waiting <= v_cap then
    -- D29: everybody fits again, so everybody comes back as they were. The
    -- cap trigger sees each return; they all fit by the check above.
    update public.business_members
       set status = coalesce(suspended_from, 'active'), suspended_from = null
     where owner_id = p_owner and status = 'suspended';
  end if;
  -- Otherwise: some are waiting and not all fit. They stay suspended until the
  -- owner picks (frame 9); the ones still in are not touched.
end;
$$;
revoke execute on function public.sync_team_to_plan(uuid) from public, anon, authenticated;
grant execute on function public.sync_team_to_plan(uuid) to service_role;

create or replace function public.subscriptions_sync_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.sync_team_to_plan(new.owner_id);
  return null;
end;
$$;
revoke execute on function public.subscriptions_sync_team() from public, anon, authenticated;
drop trigger if exists subscriptions_sync_team on public.subscriptions;
create trigger subscriptions_sync_team
  after insert or update of plan_code, estado, limites, demo_termina_el on public.subscriptions
  for each row execute function public.subscriptions_sync_team();

-- The owner picks who stays (frame 9). Everyone listed comes back as they were;
-- everyone else stays suspended. Refused as a whole if they do not fit.
create or replace function public.choose_team_after_plan_change(p_owner uuid, p_members uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cap integer;
  v_live integer;
  v_asked integer;
begin
  perform pg_advisory_xact_lock(hashtext('team:' || p_owner::text));
  v_cap := public.team_cap(p_owner);
  select count(*) into v_live from public.business_members
   where owner_id = p_owner and status in ('invited', 'active');
  select count(*) into v_asked from public.business_members
   where owner_id = p_owner and status = 'suspended' and id = any (p_members);
  if v_asked <> coalesce(array_length(p_members, 1), 0) then
    raise exception 'Esa persona ya no está esperando.' using errcode = 'SZ103';
  end if;
  if v_live + v_asked > v_cap then
    raise exception 'Solo caben % personas en tu plan.', v_cap using errcode = 'SZ102';
  end if;
  update public.business_members
     set status = coalesce(suspended_from, 'active'), suspended_from = null
   where owner_id = p_owner and status = 'suspended' and id = any (p_members);
end;
$$;
revoke execute on function public.choose_team_after_plan_change(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.choose_team_after_plan_change(uuid, uuid[]) to service_role;

-- ── 6. The session functions of 262, with the cap ───────────────────────────
-- Same bodies, plus `team_cap(...) > 0` on the employee's branch. Only that
-- branch pays for the extra lookup; an owner's path is unchanged.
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
           where m.user_id = auth.uid() and m.status = 'active'
             and public.team_cap(m.owner_id) > 0)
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
                    and p_key = any (m.permissions)
                    and public.team_cap(m.owner_id) > 0)
  end;
$$;

create or replace function public.my_session_context()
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
     and public.team_cap(m.owner_id) > 0
     and not exists (select 1 from public.owners o2 where o2.id = auth.uid())
  limit 1;
$$;

-- ── 7. What a non-owner is, for the screens they can still see ──────────────
-- One row for a signed-in employee in any state; none for an owner or a
-- stranger. `access` is the one word the app branches on:
--   active     can enter (phase 1: welcome and profile; phase 2: their screens)
--   no_plan    suspended by a plan change, or the business has no room (frame 9c)
--   removed    taken out of the team (frame 10)
--   invited    has not set a password yet
drop function if exists public.my_membership();
create function public.my_membership()
returns table (member_id uuid, owner_id uuid, access text, first_name text, last_name text,
               job_title text, business_name text, owner_first_name text, owner_last_name text)
language sql
stable
security definer
set search_path = public
as $$
  select m.id, m.owner_id,
         case
           when m.status = 'removed' then 'removed'
           when m.status = 'invited' then 'invited'
           when m.status = 'suspended' or public.team_cap(m.owner_id) = 0 then 'no_plan'
           else 'active'
         end,
         m.first_name, m.last_name, t.name, o.business_name, o.first_name, o.last_name
    from public.business_members m
    join public.owners o on o.id = m.owner_id
    left join public.business_job_titles t on t.id = m.job_title_id
   where m.user_id = auth.uid()
     and not exists (select 1 from public.owners o2 where o2.id = auth.uid())
   order by (m.status = 'removed'), m.updated_at desc
   limit 1;
$$;
revoke execute on function public.my_membership() from public, anon;
grant execute on function public.my_membership() to authenticated, service_role;

-- ── 8. Ending an employee's sessions ────────────────────────────────────────
-- The same statement «No fui yo» uses (192). Removing someone must take effect
-- on the phone already in their hand, not when their token expires.
create or replace function public.end_member_sessions(p_user uuid)
returns void
language sql
security definer
set search_path = public, auth
as $$
  delete from auth.sessions
   where user_id = p_user
     and not exists (select 1 from public.owners where id = p_user);
$$;
revoke execute on function public.end_member_sessions(uuid) from public, anon, authenticated;
grant execute on function public.end_member_sessions(uuid) to service_role;

-- ── 9. Who already has an account with this address ────────────────────────
-- Inviting a person who was removed (theirs or another business's) finds an
-- auth user that Supabase will not invite again; the server links it itself.
create or replace function public.auth_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select id from auth.users where lower(email) = lower(btrim(p_email)) limit 1;
$$;
revoke execute on function public.auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_id_by_email(text) to service_role;

insert into public.schema_migrations (key, description)
values (
  '270_team_cap_and_invitations',
  'PL-52 fase 1: tope del equipo por plan (gratis 0, prueba 2, Pro 2, Max 10; prueba vencida 0), disparador que no deja pasar del tope, cambio de plan que suspende a todos si no caben y los devuelve solos si caben (D2, D29), elegir quién sigue, funciones de sesión que respetan el tope, my_membership() para las pantallas del empleado quitado o sin acceso, enlace de invitación propio de 48 h (en una tabla que solo lee el servidor) y cierre de sesiones del empleado.'
)
on conflict (key) do update set description = excluded.description;

commit;
