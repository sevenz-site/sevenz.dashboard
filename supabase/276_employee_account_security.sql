-- 276 · PL-52 phase 1: the security of an employee's own account (D8).
--
-- Owner's decision of 2026-12-10: an employee gets the same security as the owner, «en su
-- propio teléfono»: the optional second factor, the new-device alert, «No fui yo» and the
-- code before a password change.
--
-- HOW. Everything in 192, 193 and 199 is already keyed by the id of the PERSON WHO SIGNS IN:
-- `owner_id` there always equals auth.users.id. Only two things tied it to shopkeepers: the
-- foreign keys pointed at `owners`, and five functions read the email and the WhatsApp from
-- `owners`. This file points the keys at auth.users and reads both from `security_account()`,
-- which knows owners and employees. For an owner every answer is the same as before.
--
-- The column keeps its name (`owner_id`): renaming it would touch every function and caller of
-- a part of the app that protects accounts, for a word. In these six tables it means «whose
-- account», and the comment on each column says so.
--
-- WHAT THAT MOVES: 229's purge found tables by their key to `owners`, so it would stop seeing
-- these. It names them now, and it also deletes the logins of the business's employees, which
-- nothing did: their rows went with the business and their access stayed behind, orphaned.
--
-- Safe to re-run: keys are dropped by catalog lookup and added again; functions keep their
-- signatures.

begin;

do $$
begin
  if to_regprocedure('public.my_membership()') is null then
    raise exception '276 necesita la 275: córrela primero.';
  end if;
end;
$$;

-- ── 1. Whose account: the person who signs in ───────────────────────────────

do $$
declare
  v_table text;
  v_con text;
begin
  foreach v_table in array array['owner_devices', 'owner_device_places', 'owner_security_tokens',
                                 'owner_security_state', 'owner_login_codes', 'owner_security_audit'] loop
    for v_con in
      select c.conname from pg_constraint c
       where c.conrelid = ('public.' || v_table)::regclass
         and c.contype = 'f'
         and c.confrelid in ('public.owners'::regclass, 'auth.users'::regclass)
    loop
      execute format('alter table public.%I drop constraint %I', v_table, v_con);
    end loop;
    execute format(
      'alter table public.%I add constraint %I foreign key (owner_id) references auth.users (id) on delete cascade',
      v_table, v_table || '_account_fkey');
    execute format(
      'comment on column public.%I.owner_id is %L',
      v_table, 'The account this row protects: auth.users.id, an owner or an employee (276).');
  end loop;
end;
$$;

-- The account behind an id, whoever it is. `business_owner_id` is whose business the message
-- and the analytics are filed under: an employee's WhatsApp goes out on the business's count.
create or replace function public.security_account(p_id uuid)
returns table (email text, whatsapp text, country text, business_owner_id uuid, is_owner boolean)
language sql
stable
security definer
set search_path = public
as $fn$
  select o.email, o.whatsapp, o.country::text, o.id, true
    from public.owners o
   where o.id = p_id
  union all
  -- Not `invited`: that person has no password yet, so there is nothing to protect. Digits
  -- only, the shape `owners.whatsapp` has and Kapso expects.
  select m.email, nullif(regexp_replace(coalesce(m.whatsapp, ''), '\D', '', 'g'), ''), b.country::text, b.id, false
    from public.business_members m
    join public.owners b on b.id = m.owner_id
   where m.user_id = p_id
     and m.status <> 'invited'
     and not exists (select 1 from public.owners o2 where o2.id = p_id)
  limit 1;
$fn$;
revoke execute on function public.security_account(uuid) from public, anon, authenticated;
grant execute on function public.security_account(uuid) to service_role;

-- ── 2. The five functions that read the account from `owners` ───────────────
-- Same bodies as their last definition (199, 192, 193), except where the account is read.

create or replace function public.register_login_device(
  p_owner_id uuid,
  p_device_hash text,
  p_browser text,
  p_country text,
  p_city text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_known_devices int;
  v_by text := null;
  v_whatsapp text;
  v_owner_country text;
  v_email text;
  v_browser text := coalesce(p_browser, 'otro');
  v_country text := coalesce(p_country, '');
  v_city text := coalesce(p_city, '');
begin
  if p_owner_id is null or p_device_hash is null or length(p_device_hash) < 16 then
    return jsonb_build_object('ok', false, 'code', 'bad_input');
  end if;

  select count(*)::int into v_known_devices from public.owner_devices where owner_id = p_owner_id;

  update public.owner_devices
     set last_seen = now(),
         browser = coalesce(p_browser, browser),
         country = coalesce(p_country, country),
         city = coalesce(p_city, city)
   where owner_id = p_owner_id and device_hash = p_device_hash;
  if found then
    v_by := 'device';
  else
    if exists (
      select 1 from public.owner_device_places p
       where p.owner_id = p_owner_id
         and p.browser = v_browser
         and p.country = v_country
         and p.city = v_city
         and p.last_seen >= now() - interval '90 days'
    ) then
      v_by := 'place';
    end if;
    insert into public.owner_devices (owner_id, device_hash, browser, country, city)
    values (p_owner_id, p_device_hash, v_browser, p_country, p_city);
  end if;

  -- AFTER the question, never before: recording the place first would make every sign-in
  -- recognise itself.
  insert into public.owner_device_places (owner_id, browser, country, city)
  values (p_owner_id, v_browser, v_country, v_city)
  on conflict (owner_id, browser, country, city) do update set last_seen = now();

  delete from public.owner_device_places
   where owner_id = p_owner_id and last_seen < now() - interval '90 days';

  select a.whatsapp, a.country, a.email into v_whatsapp, v_owner_country, v_email
    from public.security_account(p_owner_id) a;

  return jsonb_build_object(
    'ok', true,
    'known', v_by is not null,
    'by', v_by,
    'known_devices', v_known_devices,
    'first_ever', v_known_devices = 0,
    'whatsapp', v_whatsapp,
    'owner_country', v_owner_country,
    'email', v_email
  );
end;
$fn$;

create or replace function public.consume_not_me_token(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_tok public.owner_security_tokens%rowtype;
  v_email text;
begin
  select * into v_tok from public.owner_security_tokens
   where token_hash = p_token_hash and purpose = 'not_me'
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  if v_tok.used_at is not null then
    return jsonb_build_object('ok', false, 'code', 'used');
  end if;
  if v_tok.expires_at <= now() then
    return jsonb_build_object('ok', false, 'code', 'expired');
  end if;

  update public.owner_security_tokens set used_at = now() where id = v_tok.id;

  insert into public.owner_security_state (owner_id, must_reset_password, reason, set_at, cleared_at)
  values (v_tok.owner_id, true, 'not_me', now(), null)
  on conflict (owner_id) do update
    set must_reset_password = true, reason = 'not_me', set_at = now(), cleared_at = null;

  -- Every session of the account, on every device. See the header.
  delete from auth.sessions where user_id = v_tok.owner_id;

  select a.email into v_email from public.security_account(v_tok.owner_id) a;

  return jsonb_build_object('ok', true, 'owner_id', v_tok.owner_id, 'email', v_email);
end;
$fn$;

create or replace function public.second_factor_gate(p_email text, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_id uuid;
  v_acc record;
  v_state public.owner_security_state%rowtype;
  v_known boolean := false;
begin
  select id into v_id from public.owners where lower(email) = lower(trim(p_email)) limit 1;
  if v_id is null then
    -- 276: an employee. A row still on a team before one that left it.
    select user_id into v_id from public.business_members
     where lower(email) = lower(trim(p_email)) and user_id is not null and status <> 'invited'
     order by (status = 'removed'), updated_at desc
     limit 1;
  end if;
  if v_id is null then
    return jsonb_build_object('found', false);
  end if;
  select * into v_acc from public.security_account(v_id);
  if not found then
    return jsonb_build_object('found', false);
  end if;
  select * into v_state from public.owner_security_state where owner_id = v_id;
  if p_device_hash is not null and length(p_device_hash) >= 16 then
    select exists (select 1 from public.owner_devices where owner_id = v_id and device_hash = p_device_hash) into v_known;
  end if;
  return jsonb_build_object(
    'found', true,
    'owner_id', v_id,
    'email', v_acc.email,
    'whatsapp', v_acc.whatsapp,
    'owner_country', v_acc.country,
    'second_factor', coalesce(v_state.second_factor_enabled, false),
    'must_reset', coalesce(v_state.must_reset_password, false),
    'device_known', v_known
  );
end;
$fn$;

create or replace function public.owner_security_facts(p_owner_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object(
    'email', a.email,
    'whatsapp', a.whatsapp,
    'owner_country', a.country,
    'second_factor', coalesce(s.second_factor_enabled, false),
    'known_devices', (select count(*) from public.owner_devices d where d.owner_id = p_owner_id))
  from public.security_account(p_owner_id) a
  left join public.owner_security_state s on s.owner_id = p_owner_id;
$fn$;

-- ── 3. Deleting an account takes its team's logins ─────────────────────────

create or replace function public.admin_purge_account(p_request_id uuid, p_admin text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $fn$
declare
  -- THE TABLES THAT STAY. Everything else that references owners is deleted.
  v_keep text[] := array[
    'owners',                     -- the account record itself
    'subscriptions',              -- its plan
    'subscription_events',        -- its payments, with the receipt paths (bucket comprobantes)
    'account_kam_assignments',    -- its KAM
    'kam_commissions',            -- commissions; kam_commission_payments hangs from these
    'account_feedback',           -- what the account told Sevenz
    'account_commercial_events',  -- the commercial history
    'owner_security_audit'        -- the security log, this deletion included
  ];
  v_req public.account_deletion_requests;
  v_owner uuid;
  v_table text;
  v_column text;
  v_count bigint;
  v_deleted jsonb := '{}'::jsonb;
  -- 276: the logins of this business's team, read before their rows go.
  v_members uuid[];
begin
  select * into v_req from public.account_deletion_requests where id = p_request_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_req.cancelled_at is not null then
    return jsonb_build_object('ok', false, 'code', 'cancelled');
  end if;
  if v_req.deleted_at is not null then
    return jsonb_build_object('ok', false, 'code', 'already_deleted');
  end if;
  if v_req.scheduled_for > now() then
    return jsonb_build_object('ok', false, 'code', 'not_due');
  end if;
  v_owner := v_req.owner_id;
  select coalesce(array_agg(m.user_id), '{}') into v_members
    from public.business_members m
   where m.owner_id = v_owner and m.user_id is not null;

  -- Every foreign key that points at owners(id), with the referencing column. Composite keys
  -- that include owner_id are covered too: the column found is the one matching owners.id.
  for v_table, v_column in
    select distinct c.conrelid::regclass::text, a.attname::text
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      join pg_attribute fa on fa.attrelid = c.confrelid and fa.attnum = any (c.confkey)
     where c.contype = 'f'
       and c.confrelid = 'public.owners'::regclass
       and fa.attname = 'id'
       and array_position(c.confkey, fa.attnum) = array_position(c.conkey, a.attnum)
  loop
    if replace(v_table, 'public.', '') = any (v_keep) then
      continue;
    end if;
    execute format('delete from %s where %I = $1', v_table, v_column) using v_owner;
    get diagnostics v_count = row_count;
    if v_count > 0 then
      v_deleted := v_deleted || jsonb_build_object(replace(v_table, 'public.', ''), v_count);
    end if;
  end loop;

  -- `movement_rejections` points at auth.users, not owners (050), so the loop does not see it.
  if to_regclass('public.movement_rejections') is not null then
    delete from public.movement_rejections where owner_id = v_owner;
    get diagnostics v_count = row_count;
    if v_count > 0 then
      v_deleted := v_deleted || jsonb_build_object('movement_rejections', v_count);
    end if;
  end if;

  -- 276: these five point at auth.users since an employee has them too, so the loop above no
  -- longer finds them. The security log of the OWNER stays (v_keep).
  foreach v_table in array array['owner_devices', 'owner_device_places', 'owner_security_tokens',
                                 'owner_security_state', 'owner_login_codes'] loop
    execute format('delete from public.%I where owner_id = $1', v_table) using v_owner;
    get diagnostics v_count = row_count;
    if v_count > 0 then
      v_deleted := v_deleted || jsonb_build_object(v_table, v_count);
    end if;
  end loop;

  -- 276: the employees' logins go with the business (plan of PL-52, section 5). Deleting the
  -- auth user takes its sessions, devices, codes and security log by cascade. Never an owner.
  delete from auth.users u
   where u.id = any (v_members)
     and not exists (select 1 from public.owners o where o.id = u.id);
  get diagnostics v_count = row_count;
  if v_count > 0 then
    v_deleted := v_deleted || jsonb_build_object('employee_logins', v_count);
  end if;

  -- Every session, on every device: the access is already banned, this ends what was open.
  delete from auth.sessions where user_id = v_owner;

  update public.owners set account_deleted_at = now() where id = v_owner;
  update public.account_deletion_requests
     set deleted_at = now(), deleted_by = p_admin
   where id = p_request_id;
  insert into public.owner_security_audit (owner_id, action, actor, detail)
  values (v_owner, 'account_deleted', coalesce(p_admin, 'admin'), jsonb_build_object('request_id', p_request_id, 'deleted', v_deleted));

  return jsonb_build_object('ok', true, 'owner_id', v_owner, 'deleted', v_deleted);
end;
$fn$;

create or replace function public.admin_account_leftovers(p_owner_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_keep text[] := array['owners', 'subscriptions', 'subscription_events', 'account_kam_assignments',
                         'kam_commissions', 'account_feedback', 'account_commercial_events', 'owner_security_audit'];
  v_table text;
  v_column text;
  v_count bigint;
  v_left jsonb := '{}'::jsonb;
begin
  for v_table, v_column in
    select distinct c.conrelid::regclass::text, a.attname::text
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      join pg_attribute fa on fa.attrelid = c.confrelid and fa.attnum = any (c.confkey)
     where c.contype = 'f'
       and c.confrelid = 'public.owners'::regclass
       and fa.attname = 'id'
       and array_position(c.confkey, fa.attnum) = array_position(c.conkey, a.attnum)
  loop
    if replace(v_table, 'public.', '') = any (v_keep) then
      continue;
    end if;
    execute format('select count(*) from %s where %I = $1', v_table, v_column) into v_count using p_owner_id;
    if v_count > 0 then
      v_left := v_left || jsonb_build_object(replace(v_table, 'public.', ''), v_count);
    end if;
  end loop;
  -- 276: the same five the purge names by hand.
  foreach v_table in array array['owner_devices', 'owner_device_places', 'owner_security_tokens',
                                 'owner_security_state', 'owner_login_codes'] loop
    execute format('select count(*) from public.%I where owner_id = $1', v_table) into v_count using p_owner_id;
    if v_count > 0 then
      v_left := v_left || jsonb_build_object(v_table, v_count);
    end if;
  end loop;
  return v_left;
end;
$fn$;

-- Signatures did not change, so 192, 193, 199 and 229's grants stand; said again because a
-- database where one was recreated by hand would open these to everyone.
revoke execute on function public.register_login_device(uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.consume_not_me_token(text) from public, anon, authenticated;
revoke execute on function public.second_factor_gate(text, text) from public, anon, authenticated;
revoke execute on function public.owner_security_facts(uuid) from public, anon, authenticated;
revoke execute on function public.admin_purge_account(uuid, text) from public, anon, authenticated;
revoke execute on function public.admin_account_leftovers(uuid) from public, anon, authenticated;
grant execute on function public.register_login_device(uuid, text, text, text, text) to service_role;
grant execute on function public.consume_not_me_token(text) to service_role;
grant execute on function public.second_factor_gate(text, text) to service_role;
grant execute on function public.owner_security_facts(uuid) to service_role;
grant execute on function public.admin_purge_account(uuid, text) to service_role;
grant execute on function public.admin_account_leftovers(uuid) to service_role;

insert into public.schema_migrations (key, description)
values (
  '276_employee_account_security',
  'PL-52 fase 1 (D8): la seguridad de la cuenta vale también para un empleado: verificación en dos pasos, aparato nuevo y «No fui yo». Las seis tablas de seguridad apuntan a la persona que entra (auth.users) y no al dueño; security_account() dice el correo, el WhatsApp y el negocio de cualquiera de los dos. Al eliminar una cuenta se van también los accesos de sus empleados.'
)
on conflict (key) do update set description = excluded.description;

commit;
