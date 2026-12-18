-- 277 · PL-52 phase 2, first block: what an employee may write about CLIENTS.
--
-- Migration 262 closed every write to employees. This opens the client ones, each with its
-- permission (plan ../docs/EMPLEADOS-PLAN.md, section 4). For an owner nothing changes:
-- member_can() and is_business_owner() both answer yes to him.
--
-- THREE LOCKS, because one is not enough for `clients`. A policy sees a row, not a column, and
-- five permissions write the same table: with the policy alone, whoever may only mark a «mala
-- paga» could also change Pedro's WhatsApp to their own and receive his receipts, which is the
-- worst case written in the plan. So the policy asks «any of these», and a trigger asks which
-- column is moving.
--
-- NOT HERE: movements other than the old debt of a new client (next block), and deleting a
-- client row, which no employee may do.
--
-- Safe to re-run: policies are altered to a full expression, not patched; the trigger is
-- dropped first; functions keep their signatures.

begin;

do $$
begin
  if to_regprocedure('public.team_cap(uuid)') is null then
    raise exception '277 necesita la 275: córrela primero.';
  end if;
end;
$$;

-- ── 1. Policies ─────────────────────────────────────────────────────────────

alter policy "owners insert own clients" on public.clients
  with check (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.member_can('clients.create'))
  );

-- `create` is in the list because registering a client stamps `whatsapp_consent_asked_at` on
-- the new row right after. The trigger below keeps it to that column.
alter policy "owners update own clients" on public.clients
  using (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.member_can('clients.edit')) or (select public.member_can('clients.bad_payer'))
      or (select public.member_can('clients.trash')) or (select public.member_can('clients.create')))
  )
  with check (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.member_can('clients.edit')) or (select public.member_can('clients.bad_payer'))
      or (select public.member_can('clients.trash')) or (select public.member_can('clients.create')))
  );

alter policy "owners insert own client flags" on public.client_flags
  with check (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.member_can('clients.bad_payer'))
  );
alter policy "owners update own client flags" on public.client_flags
  using (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.member_can('clients.bad_payer'))
  )
  with check (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.member_can('clients.bad_payer'))
  );

-- «Ocultar definitivamente» is the owner's alone, so its row in the history is too.
alter policy "owners insert own client hides" on public.client_hides
  with check (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.member_can('clients.trash'))
    and (action in ('trashed', 'restored') or (select public.is_business_owner()))
  );

-- The old debt a new client arrives with is a fiado, and needs that permission. Every other
-- movement stays the owner's until its own block.
alter policy "owners insert own movements" on public.movements
  with check (
    exists (select 1 from public.clients c
             where c.id = movements.client_id and c.owner_id = (select public.current_owner_id()))
    and public.owner_puede_escribir((select public.current_owner_id()))
    and ((select public.is_business_owner())
      or (is_old_debt and type = 'charge' and sale_id is null
          and (select public.member_can('clients.create')) and (select public.member_can('sales.credit'))))
  );

alter policy "owners upload own client photos" on storage.objects
  with check (
    bucket_id = 'client-profile-pictures'
    and (storage.foldername(name))[1] = ((select public.current_owner_id()))::text
    and (select public.member_can('clients.edit'))
  );
alter policy "owners update own client photos" on storage.objects
  using (
    bucket_id = 'client-profile-pictures'
    and (storage.foldername(name))[1] = ((select public.current_owner_id()))::text
    and (select public.member_can('clients.edit'))
  );
alter policy "owners delete own client photos" on storage.objects
  using (
    bucket_id = 'client-profile-pictures'
    and (storage.foldername(name))[1] = ((select public.current_owner_id()))::text
    and (select public.member_can('clients.edit'))
  );

-- The photo of the paper an old debt comes from. Same folder as every other attachment: the
-- business's, never the employee's.
alter policy "owners upload own attachments" on storage.objects
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = ((select public.current_owner_id()))::text
    and (select public.member_can('sales.credit'))
  );

-- ── 2. Which column ─────────────────────────────────────────────────────────

create or replace function public.clients_guard_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_missing text;
  v_allowed text[] := array['name', 'whatsapp', 'address', 'email', 'document_id', 'document_type',
    'document_country', 'document_source', 'profile_picture_path', 'is_flagged', 'trashed_at',
    'trashed_balance', 'trashed_balance_usd', 'trashed_balance_eur', 'whatsapp_consent_asked_at'];
begin
  -- The server, an owner, and a client's own link (where the session, if any, is of another
  -- business) are not an employee of this shop.
  if auth.uid() is null or public.is_business_owner()
     or old.owner_id is distinct from public.current_owner_id() then
    return new;
  end if;

  -- What is not listed is the owner's: a column added next year is born closed, like a new
  -- permission is. `deleted_at`, `owner_id` and `is_walk_in` are out on purpose.
  if (to_jsonb(new) - v_allowed) is distinct from (to_jsonb(old) - v_allowed) then
    v_missing := 'owner';
  elsif (new.name, new.whatsapp, new.address, new.email, new.document_id, new.document_type,
         new.document_country, new.document_source, new.profile_picture_path)
        is distinct from
        (old.name, old.whatsapp, old.address, old.email, old.document_id, old.document_type,
         old.document_country, old.document_source, old.profile_picture_path)
        and not public.member_can('clients.edit') then
    v_missing := 'clients.edit';
  elsif new.is_flagged is distinct from old.is_flagged and not public.member_can('clients.bad_payer') then
    v_missing := 'clients.bad_payer';
  elsif (new.trashed_at, new.trashed_balance, new.trashed_balance_usd, new.trashed_balance_eur)
        is distinct from
        (old.trashed_at, old.trashed_balance, old.trashed_balance_usd, old.trashed_balance_eur)
        and not public.member_can('clients.trash') then
    v_missing := 'clients.trash';
  end if;

  if v_missing is not null then
    raise exception 'No tienes permiso para hacer ese cambio en el cliente.'
      using errcode = '42501', detail = v_missing;
  end if;
  return new;
end;
$fn$;
revoke execute on function public.clients_guard_member() from public, anon, authenticated;

drop trigger if exists clients_guard_member on public.clients;
create trigger clients_guard_member
  before update on public.clients
  for each row execute function public.clients_guard_member();

-- ── 3. The functions these screens call, which knew only the owner ──────────

-- Bodies read from DEV's catalog on 2026-12-18 (their last versions), not from the repo.

create or replace function public.record_owner_declared_whatsapp_consent(p_client_id uuid, p_owner_id uuid, p_consent_text text, p_source text)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_sesion uuid := auth.uid();
  v_phone text;
  v_latest public.client_whatsapp_consents%rowtype;
begin
  if v_sesion is not null
     and (public.current_owner_id() is distinct from p_owner_id or not public.member_can('clients.whatsapp_on')) then
    return false;
  end if;

  if p_owner_id is null or p_client_id is null then
    return false;
  end if;

  if p_source is null
     or p_source not in ('owner_movement_form', 'owner_import', 'owner_client_profile') then
    return false;
  end if;

  if p_consent_text is null or btrim(p_consent_text) = '' then
    return false;
  end if;

  select public.normalize_whatsapp_phone(c.whatsapp)
    into v_phone
  from public.clients c
  where c.id = p_client_id
    and c.owner_id = p_owner_id
    and c.trashed_at is null;

  if not found or v_phone is null then
    return false;
  end if;

  select * into v_latest
  from public.client_whatsapp_consents
  where phone = v_phone
  order by occurred_at desc, id desc
  limit 1;

  if found
     and v_latest.event = 'granted'
     and v_latest.consent_text = p_consent_text then
    return true;
  end if;

  insert into public.client_whatsapp_consents (phone, event, consent_text, via_client_id, source)
  values (v_phone, 'granted', p_consent_text, p_client_id, p_source);

  return true;
end;
$fn$;

create or replace function public.revoke_owner_declared_whatsapp_consent(p_client_id uuid, p_owner_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_sesion uuid := auth.uid();
  v_phone text;
  v_latest public.client_whatsapp_consents%rowtype;
begin
  if v_sesion is not null
     and (public.current_owner_id() is distinct from p_owner_id or not public.member_can('clients.whatsapp_off')) then
    return false;
  end if;

  if p_owner_id is null or p_client_id is null then
    return false;
  end if;

  select public.normalize_whatsapp_phone(c.whatsapp)
    into v_phone
  from public.clients c
  where c.id = p_client_id
    and c.owner_id = p_owner_id
    and c.trashed_at is null;

  if not found or v_phone is null then
    return false;
  end if;

  select * into v_latest
  from public.client_whatsapp_consents
  where phone = v_phone
  order by occurred_at desc, id desc
  limit 1;

  if not found or v_latest.event = 'revoked' then
    return true;
  end if;

  insert into public.client_whatsapp_consents (phone, event, via_client_id, source)
  values (v_phone, 'revoked', p_client_id, 'owner_client_profile');

  return true;
end;
$fn$;

create or replace function public.client_accepts_whatsapp(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select coalesce(
    (
      select cc.event = 'granted'
      from public.clients c
      join public.client_whatsapp_consents cc
        on cc.phone = public.normalize_whatsapp_phone(c.whatsapp)
      where c.id = p_client_id
        and c.trashed_at is null
        and (auth.uid() is null or c.owner_id = public.current_owner_id())
      order by cc.occurred_at desc, cc.id desc
      limit 1
    ),
    false
  );
$fn$;

create or replace function public.whatsapp_consent_for_phone(p_phone text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_phone text;
  v_granted boolean;
  v_name text;
begin
  -- NO SESSION, NO ANSWER. This is reached from the owner's own screens; an
  -- anonymous caller asking «does this number accept» would be a way to probe
  -- the ledger phone by phone.
  if auth.uid() is null then
    return json_build_object('granted', false, 'client_name', null);
  end if;

  v_phone := public.normalize_whatsapp_phone(p_phone);
  if v_phone is null then
    return json_build_object('granted', false, 'client_name', null);
  end if;

  select cc.event = 'granted' into v_granted
  from public.client_whatsapp_consents cc
  where cc.phone = v_phone
  order by cc.occurred_at desc, cc.id desc
  limit 1;

  -- THE NAME, ONLY FROM THE CALLER'S OWN LIVE RECORDS. See the header: the
  -- same number in another shop must not travel with a name attached.
  --
  -- The oldest one when there are several -- the shopkeeper most likely means
  -- the account he has been using, and a stable answer beats an arbitrary one
  -- that changes between two keystrokes.
  select c.name into v_name
  from public.clients c
  where c.owner_id = public.current_owner_id()
    and public.member_can('clients.view')
    and c.trashed_at is null
    and c.deleted_at is null
    and public.normalize_whatsapp_phone(c.whatsapp) = v_phone
  order by c.created_at asc
  limit 1;

  return json_build_object(
    'granted', coalesce(v_granted, false),
    'client_name', v_name
  );
end;
$fn$;

create or replace function public.mi_motivo_de_bloqueo()
returns text
language sql
stable
security definer
set search_path = public
as $$
  -- 277: an employee asks about the business he works for.
  select public.motivo_de_bloqueo_de(public.current_owner_id());
$$;

revoke execute on function public.record_owner_declared_whatsapp_consent(uuid, uuid, text, text) from public, anon;
grant execute on function public.record_owner_declared_whatsapp_consent(uuid, uuid, text, text) to authenticated, service_role;
revoke execute on function public.revoke_owner_declared_whatsapp_consent(uuid, uuid) from public, anon;
grant execute on function public.revoke_owner_declared_whatsapp_consent(uuid, uuid) to authenticated, service_role;
revoke execute on function public.whatsapp_consent_for_phone(text) from public, anon;
grant execute on function public.whatsapp_consent_for_phone(text) to authenticated;
revoke execute on function public.mi_motivo_de_bloqueo() from public, anon;
grant execute on function public.mi_motivo_de_bloqueo() to authenticated;

insert into public.schema_migrations (key, description)
values (
  '277_employee_permissions_clients',
  'PL-52 fase 2, primer bloque: lo que un empleado puede guardar de los clientes, cada cosa con su permiso (registrar, editar, mala paga, papelera, avisos por WhatsApp y la deuda antigua, que pide también «Fiados»). Un disparador mira qué columna cambia, para que quien solo marca mala paga no pueda cambiar el WhatsApp de un cliente. Para el dueño no cambia nada.'
)
on conflict (key) do update set description = excluded.description;

commit;
