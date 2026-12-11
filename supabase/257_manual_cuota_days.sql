-- 257_manual_cuota_days.sql
--
-- The date of each cuota can be set by hand, and everything that judges a fiado follows it.
--
-- The owner's request: «Al seleccionar las cuotas en fiado o crédito, se debe poder editar de
-- manera manual las fechas de la cuotas autogeneradas, también restablecer por defecto una vez
-- editadas manualmente». Asked on 2026-12-11 what happens when a date typed by hand falls
-- after the term (30 days, last cuota moved to day 40), he chose: «sí, y el plazo pasa a ser el
-- día 40».
--
-- WHAT IS STORED. One nullable column, `movements.cuota_days int[]`: the due day of each cuota
-- as whole days after the fiado's `created_at`. NULL is the rule of migration 118, untouched:
-- cuota k of n falls due at `created_at + plazo_dias * k / n` days. Every fiado written before
-- today is NULL, so nothing already stored is judged differently. When the column is present,
-- cuota k falls due at `created_at + cuota_days[k]` days: the same arithmetic on the same
-- instant, so nothing about time zones changes either.
--
-- THE TERM FOLLOWS THE LAST DATE, which is the owner's answer written as a constraint: the last
-- value has to equal `plazo_dias`. Whoever writes the row sets both. That keeps every reader
-- that only looks at the whole term (the credit score, the window of the WhatsApp notices, the
-- "N días" label) correct without knowing this column exists.
--
-- AMOUNTS DO NOT MOVE. The cuotas are still the equal split, so «how many whole cuotas did the
-- payments cover» is the same `floor` as before; only the date each one is held to changes.
--
-- ONE HELPER, `cuota_due_days`, answers «how many days after the fiado does cuota k fall due»,
-- and every function whose latest definition turns a cuota into a date calls it. With no manual
-- days it returns exactly the expression those functions carried, so this migration changes no
-- answer for existing data. The functions, and where each latest body was copied from:
--
--   get_open_charges_for_client                (185)  returns each open fiado's cuota_days
--   get_oldest_unpaid_charge_for_currency      (185)  client_summary's «oldest unpaid» due date
--   get_worst_unpaid_charge_by_ledger_between  (240)  the state of each book
--   whatsapp_destinatarios_plazo               (168)  the client's reminder by cuota
--   whatsapp_cuotas_candidatas                 (243)  hands the days to the notices planner
--   get_shared_open_charges                    (144)  the client's page, state of each book
--   get_shared_balance                         (232)  the client's page, its JSON
--   deliver_layaway                            (237)  the only fiado INSERTED from SQL
--
-- Each body is the latest one, copied verbatim, with only the lines this needs. The TypeScript
-- side of the same rule is `calcularCuotas` in lib/cuotas.ts, which takes the same array.
--
-- `get_shared_balance` CARRIES 249's PHOTO TOO. Migration 249 (the product's photo on the
-- client's line, owner's request of 2026-12-10) also redefines it from 232. Two copies of one
-- function cannot both win: whichever ran second used to erase what the other added, silently
-- (the client's page lost its photos, or its cuota dates). So both files now carry both
-- changes and the order no longer matters: this one adds 249's two `photo_path` lines verbatim
-- (they read `products.photo_path`, which exists without 249), and 249 reads `cuota_days` in a
-- way that gives null where this migration has not run. Resolved 2026-12-11 at the owner's
-- request («Soluciona el conflicto entre 249 y 257»). A THIRD migration that redefines this
-- function has to start from whichever of the two is higher, and keep both.
--
-- ORDER. This goes BEFORE the code that writes `cuota_days`. Code deployed before it would be
-- refused the column; old code against this schema simply never writes it. Three functions gain
-- a column at the END of what they return, which old code ignores.
--
-- Safe to run more than once. The three functions whose returned columns change are dropped and
-- created (a `create or replace` cannot change a `returns table` list); their argument lists do
-- not change, so the one `drop function if exists` names both the old and the new signature.

begin;

-- ===========================================================================
-- 1. THE COLUMN, ITS RULE AND THE ONE HELPER
-- ===========================================================================

-- The rule of a valid list, as a function so the CHECK can loop over the array. Returns true or
-- false and never NULL: a CHECK lets NULL through.
create or replace function public.cuota_days_are_valid(p_days int[], p_cuotas int, p_plazo_dias int)
returns boolean
language plpgsql
immutable
as $fn$
declare
  i int;
begin
  -- No manual dates: the formula of migration 118 applies and there is nothing to check.
  if p_days is null then
    return true;
  end if;

  -- Manual dates belong to a fiado agreed in cuotas, with a term.
  if p_cuotas is null or p_plazo_dias is null then
    return false;
  end if;

  -- One date per cuota. An empty array has no dimensions, so it is refused here too.
  if array_ndims(p_days) is distinct from 1
     or array_lower(p_days, 1) <> 1
     or array_length(p_days, 1) <> p_cuotas then
    return false;
  end if;

  for i in 1 .. p_cuotas loop
    if p_days[i] is null then
      return false;
    end if;
    -- The first cuota cannot fall due on the day of the sale or before it.
    if i = 1 and p_days[i] < 1 then
      return false;
    end if;
    -- Strictly later than the one before: two cuotas on the same day are one cuota.
    if i > 1 and p_days[i] <= p_days[i - 1] then
      return false;
    end if;
  end loop;

  -- «el plazo pasa a ser el día 40»: the term IS the last date.
  return p_days[p_cuotas] = p_plazo_dias;
end;
$fn$;

-- NOT REVOKED FROM ANYONE, on purpose. The CHECK runs with the rights of whoever writes the row,
-- so a role left without EXECUTE here would be refused EVERY insert into `movements`, including
-- the ones that never touch this column. The function reads nothing and only compares the
-- numbers it is given, so there is nothing to protect by closing it.
grant execute on function public.cuota_days_are_valid(int[], int, int) to authenticated, service_role;

-- HOW MANY DAYS AFTER THE FIADO CUOTA k OF n FALLS DUE. The manual day when there is one,
-- otherwise the expression every caller carried until today, operand for operand:
-- `plazo_dias::numeric * k / n`, with no rounding (7 days in 2 cuotas is 3,5).
-- Subscripting a NULL array, or past its end, gives NULL, so one `coalesce` covers «no manual
-- days» and «a list shorter than the cuotas», which the CHECK refuses anyway.
create or replace function public.cuota_due_days(p_cuota_days int[], p_plazo_dias int, p_k int, p_n int)
returns numeric
language sql
immutable
as $fn$
  select coalesce(p_cuota_days[p_k]::numeric, p_plazo_dias::numeric * p_k / p_n);
$fn$;

-- Not revoked either, for the same reason: `client_summary` reaches it through functions that
-- run with the caller's rights, and it is plain arithmetic on its arguments.
grant execute on function public.cuota_due_days(int[], int, int, int) to authenticated, service_role;

alter table public.movements
  add column if not exists cuota_days int[];

alter table public.movements
  drop constraint if exists movements_cuota_days_check;

alter table public.movements
  add constraint movements_cuota_days_check
  check (public.cuota_days_are_valid(cuota_days, cuotas, plazo_dias));

comment on column public.movements.cuota_days is
  'El dia en que vence cada cuota, en dias enteros despues de created_at, cuando el tendero puso las fechas a mano. NULL = las fechas de siempre (created_at + plazo_dias * k / cuotas). Si existe: una fecha por cuota, crecientes, y la ultima es igual a plazo_dias.';

-- ===========================================================================
-- 2. get_open_charges_for_client: each open fiado also returns its manual days
--
-- 185's body. `cuota_days` is added at the END of the returned columns, so every caller that
-- names its columns keeps working. The manual days travel through the loop as text because
-- plpgsql has no array of arrays of different lengths.
-- ===========================================================================
drop function if exists public.get_open_charges_for_client(uuid);

create function public.get_open_charges_for_client(p_client_id uuid)
returns table (
  movement_id uuid,
  sale_id uuid,
  charge_at timestamptz,
  currency text,
  amount numeric,
  pending numeric,
  plazo_dias int,
  cuotas int,
  description text,
  cuota_days int[]
)
language plpgsql
stable
as $$
declare
  cur record;
  m record;
  queue_id uuid[];
  queue_sale uuid[];
  queue_amount numeric[];
  queue_total numeric[];
  queue_at timestamptz[];
  queue_plazo int[];
  queue_cuotas int[];
  queue_desc text[];
  queue_days text[];
  remaining numeric;
  i int;
  dirigido boolean;
begin
  -- ONE LEDGER AT A TIME. `currency is not distinct from` keeps the NULL of a
  -- Colombian business as a ledger of its own and not as "no currency" -- the
  -- same detail the queue above has carried since migration 025.
  -- NO `as currency` ALIAS HERE: `currency` is also an OUT parameter of this
  -- function, and giving the query column the same name is exactly how plpgsql
  -- ends up reporting an ambiguous reference. Everything else in the body is
  -- qualified with `mv.` for the same reason -- `amount`, `description`,
  -- `cuotas`, `plazo_dias` and `sale_id` are all both OUT params and columns.
  for cur in
    select distinct mv.currency
    from public.movements mv
    where mv.client_id = p_client_id
      and mv.deleted_at is null
  loop
    queue_id := '{}';
    queue_sale := '{}';
    queue_amount := '{}';
    queue_total := '{}';
    queue_at := '{}';
    queue_plazo := '{}';
    queue_cuotas := '{}';
    queue_desc := '{}';
    queue_days := '{}';

    for m in
      select mv.id, mv.sale_id, mv.type, mv.amount, mv.created_at,
             mv.plazo_dias, mv.cuotas, mv.description, mv.applies_to_movement_id,
             mv.cuota_days
      from public.movements mv
      where mv.client_id = p_client_id
        and mv.currency is not distinct from cur.currency
        and mv.deleted_at is null
      order by (mv.type = 'return' and mv.applies_to_movement_id is null), mv.created_at asc, mv.id asc
    loop
      if m.type = 'charge' then
        queue_id := array_append(queue_id, m.id);
        queue_sale := array_append(queue_sale, m.sale_id);
        queue_amount := array_append(queue_amount, m.amount);
        queue_total := array_append(queue_total, m.amount);
        queue_at := array_append(queue_at, m.created_at);
        queue_plazo := array_append(queue_plazo, m.plazo_dias);
        queue_cuotas := array_append(queue_cuotas, m.cuotas);
        queue_desc := array_append(queue_desc, m.description);
        queue_days := array_append(queue_days, m.cuota_days::text);
      else
        dirigido := false;

        if m.applies_to_movement_id is not null then
          i := 1;
          while i <= coalesce(array_length(queue_id, 1), 0) loop
            if queue_id[i] = m.applies_to_movement_id then
              queue_amount[i] := greatest(queue_amount[i] - m.amount, 0);
              dirigido := true;
              exit;
            end if;
            i := i + 1;
          end loop;
        end if;

        if not dirigido then
          remaining := m.amount;
          i := 1;
          while remaining > 0 and i <= coalesce(array_length(queue_amount, 1), 0) loop
            if queue_amount[i] > 0 then
              if queue_amount[i] <= remaining then
                remaining := remaining - queue_amount[i];
                queue_amount[i] := 0;
              else
                queue_amount[i] := queue_amount[i] - remaining;
                remaining := 0;
              end if;
            end if;
            i := i + 1;
          end loop;
        end if;
      end if;
    end loop;

    -- OLDEST FIRST, which is the order the screen wants: the fiado the
    -- shopkeeper most likely wants to settle is the one that has been open
    -- longest. The screen's "Fecha" filter can reverse it.
    for i in 1 .. coalesce(array_length(queue_amount, 1), 0) loop
      if queue_amount[i] > 0 then
        movement_id := queue_id[i];
        sale_id := queue_sale[i];
        charge_at := queue_at[i];
        currency := cur.currency;
        amount := queue_total[i];
        pending := queue_amount[i];
        plazo_dias := queue_plazo[i];
        cuotas := queue_cuotas[i];
        description := queue_desc[i];
        cuota_days := queue_days[i]::int[];
        return next;
      end if;
    end loop;
  end loop;

  return;
end;
$$;

-- As in 126, the last migration that created this function.
revoke execute on function public.get_open_charges_for_client(uuid) from public;
grant execute on function public.get_open_charges_for_client(uuid) to authenticated;

-- ===========================================================================
-- 3. get_oldest_unpaid_charge_for_currency: the due date client_summary shows
--
-- 185's body. Signature unchanged.
-- ===========================================================================
create or replace function public.get_oldest_unpaid_charge_for_currency(
  p_client_id uuid,
  p_currency text
)
returns table (charge_at timestamptz, plazo_dias int, due_at timestamptz)
language plpgsql
stable
as $$
declare
  m record;
  -- `queue_id` IS THE ONLY NEW ARRAY: without the charge's own id there is no
  -- way for a directed payment to find the entry it belongs to.
  queue_id uuid[] := '{}';
  queue_amount numeric[] := '{}';  -- lo que queda por cubrir de cada cargo
  queue_total numeric[] := '{}';   -- su importe original, para contar cuotas
  queue_at timestamptz[] := '{}';
  queue_plazo int[] := '{}';
  queue_cuotas int[] := '{}';
  queue_days text[] := '{}';
  remaining numeric;
  i int;
  n int;
  cubiertas int;
  dirigido boolean;
begin
  for m in
    select mv.id, mv.type, mv.amount, mv.created_at, mv.plazo_dias, mv.cuotas,
           mv.applies_to_movement_id, mv.cuota_days
    from public.movements mv
    where mv.client_id = p_client_id
      and mv.currency is not distinct from p_currency
      and mv.deleted_at is null
    order by (mv.type = 'return' and mv.applies_to_movement_id is null), mv.created_at asc, mv.id asc
  loop
    if m.type = 'charge' then
      queue_id := array_append(queue_id, m.id);
      queue_amount := array_append(queue_amount, m.amount);
      queue_total := array_append(queue_total, m.amount);
      queue_at := array_append(queue_at, m.created_at);
      queue_plazo := array_append(queue_plazo, m.plazo_dias);
      queue_cuotas := array_append(queue_cuotas, m.cuotas);
      queue_days := array_append(queue_days, m.cuota_days::text);
    else
      dirigido := false;

      if m.applies_to_movement_id is not null then
        i := 1;
        while i <= coalesce(array_length(queue_id, 1), 0) loop
          if queue_id[i] = m.applies_to_movement_id then
            -- `greatest(..., 0)` AND NOT A PLAIN SUBTRACTION: the screen caps a
            -- directed payment at what its fiado still owes, but this function
            -- is read by code that did not necessarily go through that screen.
            -- A negative entry here would read as "this charge is more than
            -- paid" and silently pull the next one forward.
            queue_amount[i] := greatest(queue_amount[i] - m.amount, 0);
            dirigido := true;
            exit;
          end if;
          i := i + 1;
        end loop;
      end if;

      -- NO DIRECTION, OR A DIRECTION POINTING AT A CHARGE THAT IS NOT HERE:
      -- the old rule, untouched. This is the branch every historical payment
      -- takes, which is why nothing stored today changes.
      if not dirigido then
        remaining := m.amount;
        i := 1;
        while remaining > 0 and i <= coalesce(array_length(queue_amount, 1), 0) loop
          if queue_amount[i] > 0 then
            if queue_amount[i] <= remaining then
              remaining := remaining - queue_amount[i];
              queue_amount[i] := 0;
            else
              queue_amount[i] := queue_amount[i] - remaining;
              remaining := 0;
            end if;
          end if;
          i := i + 1;
        end loop;
      end if;
    end if;
  end loop;

  for i in 1 .. coalesce(array_length(queue_amount, 1), 0) loop
    if queue_amount[i] > 0 then
      charge_at := queue_at[i];
      plazo_dias := queue_plazo[i];
      due_at := null;

      -- Sin plazo no hay vencimiento que calcular, y el estado del cliente ya
      -- tiene su propia etiqueta para eso ("Sin plazo").
      if queue_plazo[i] is not null then
        n := greatest(coalesce(queue_cuotas[i], 1), 1);

        -- CUÁNTAS CUOTAS ENTERAS TAPÓ LO ABONADO. `floor` es la decisión del
        -- dueño del 2026-10-16 escrita en aritmética: media cuota no cuenta.
        if queue_total[i] > 0 then
          cubiertas := floor((queue_total[i] - queue_amount[i]) / (queue_total[i] / n));
        else
          cubiertas := 0;
        end if;

        if cubiertas > n - 1 then
          cubiertas := n - 1;
        end if;

        due_at := queue_at[i]
          + (interval '1 day' * public.cuota_due_days(queue_days[i]::int[], queue_plazo[i], cubiertas + 1, n));
      end if;

      return next;
      return;
    end if;
  end loop;

  return;
end;
$$;

grant execute on function public.get_oldest_unpaid_charge_for_currency(uuid, text) to authenticated;

-- ===========================================================================
-- 4. get_worst_unpaid_charge_by_ledger_between: the state of each book
--
-- 240's body. Signature unchanged. `get_worst_unpaid_charge_by_ledger` and
-- `get_worst_unpaid_charge` delegate to it, so they follow without being touched.
-- ===========================================================================
create or replace function public.get_worst_unpaid_charge_by_ledger_between(
  p_client_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  currency text,
  charge_at timestamptz,
  plazo_dias int,
  due_at timestamptz,
  overdue_count int,
  pending_total numeric
)
language sql
stable
as $fn$
  with open_charges as (
    select
      oc.currency   as ledger,
      oc.charge_at  as taken_at,
      oc.plazo_dias as term_days,
      oc.amount     as total,
      oc.pending    as left_to_pay,
      greatest(coalesce(oc.cuotas, 1), 1) as parts,
      oc.cuota_days as manual_days
    from public.get_open_charges_for_client(p_client_id) oc
    where (p_from is null or oc.charge_at >= p_from)
      and (p_to is null or oc.charge_at <= p_to)
  ),
  with_due as (
    -- WHOLE CUOTAS ONLY, as in `146`, `134` and `126`: half a cuota does not
    -- move the deadline.
    select
      o.*,
      case
        when o.term_days is null then null
        else o.taken_at + (interval '1 day' * public.cuota_due_days(
               o.manual_days,
               o.term_days,
               (least(
                  o.parts - 1,
                  case when o.total > 0
                       then floor((o.total - o.left_to_pay) / (o.total / o.parts))
                       else 0 end
                ) + 1)::int,
               o.parts))
      end as due
    from open_charges o
  ),
  ranked as (
    select
      w.*,
      -- A charge with no term counts as overdue from the day it was taken.
      count(*) filter (where coalesce(w.due, w.taken_at) < now())
        over (partition by w.ledger) as overdue,
      sum(w.left_to_pay) over (partition by w.ledger) as owed
    from with_due w
  )
  select distinct on (r.ledger)
    r.ledger,
    r.taken_at,
    r.term_days,
    r.due,
    r.overdue::int,
    r.owed
  from ranked r
  order by
    r.ledger,
    (case when coalesce(r.due, r.taken_at) < now() then 0 else 1 end),
    (case when coalesce(r.due, r.taken_at) < now() and r.term_days is null then 1 else 0 end),
    coalesce(r.due, r.taken_at),
    r.taken_at;
$fn$;

revoke execute on function public.get_worst_unpaid_charge_by_ledger_between(uuid, timestamptz, timestamptz) from public;
grant execute on function public.get_worst_unpaid_charge_by_ledger_between(uuid, timestamptz, timestamptz) to authenticated;

-- ===========================================================================
-- 5. whatsapp_destinatarios_plazo: the client's reminder, by cuota
--
-- 168's body. Signature unchanged. `dias_antes` (how early the reminder goes) stays a quarter
-- of the AVERAGE cuota, `plazo_dias / cuotas`, as in lib/whatsapp/installment-notices.ts.
-- ===========================================================================
create or replace function public.whatsapp_destinatarios_plazo()
returns table (
  movement_id uuid,
  client_id uuid,
  owner_id uuid,
  client_name text,
  phone text,
  business_display text,
  due_date date,
  amount_due numeric,
  currency text
)
language sql
stable
security definer
set search_path = public
as $fn$
  with cargos as (
    select
      mv.id,
      mv.client_id,
      mv.currency,
      -- THE BUSINESS'S TODAY, in its own zone. See the header.
      (now() at time zone z.tz)::date as hoy,
      -- Misma expresión que la `118` y que lib/cuotas.ts. Sin cuotas,
      -- coalesce deja n = 1 y k = 1, o sea el plazo entero: idéntico a la 101.
      (
        (mv.created_at
          + (interval '1 day'
             * public.cuota_due_days(mv.cuota_days, mv.plazo_dias, k, coalesce(mv.cuotas, 1))))
        at time zone z.tz
      )::date as vence,
      -- La ventana del dueno, 2026-10-14, aplicada al tramo que el cliente
      -- tiene delante -- que con cuotas es la cuota y no el plazo entero. La
      -- tabla de los seis casos esta en WHATSAPP-PLANTILLAS.md.
      greatest(
        1,
        least(
          7,
          round((mv.plazo_dias::numeric / coalesce(mv.cuotas, 1)) * 0.25)::int
        )
      ) as dias_antes
    from public.movements mv
    join public.clients mc on mc.id = mv.client_id
    join public.owners mo on mo.id = mc.owner_id
    -- Same rule as `zonaDelNegocio` in lib/format.ts: Venezuela is Caracas,
    -- everything else is Bogota.
    cross join lateral (
      select case when mo.country = 'VE' then 'America/Caracas' else 'America/Bogota' end as tz
    ) z
    cross join lateral generate_series(1, coalesce(mv.cuotas, 1)) as k
    where mv.type = 'charge'
      and mv.deleted_at is null
      and mv.plazo_dias is not null
      and mv.plazo_dias > 0
  ),
  -- El vencimiento mas cercano de cada cliente, de los que aun no han llegado.
  proximo as (
    select distinct on (c.client_id) c.*
    from cargos c
    where c.vence >= c.hoy
    order by c.client_id, c.vence asc, c.id asc
  )
  select
    p.id as movement_id,
    cl.client_id,
    cl.owner_id,
    cl.name as client_name,
    public.normalize_whatsapp_phone(cl.whatsapp) as phone,
    case
      when coalesce(btrim(o.first_name), '') = '' then o.business_name
      else btrim(o.first_name) || ' (' || o.business_name || ')'
    end as business_display,
    p.vence as due_date,
    case p.currency
      when 'USD' then cl.balance_usd
      when 'EUR' then cl.balance_eur
      else cl.balance
    end as amount_due,
    p.currency
  from proximo p
  join public.client_summary_all cl on cl.client_id = p.client_id
  join public.owners o on o.id = cl.owner_id
  where cl.trashed_at is null
    and cl.deleted_at is null
    -- Hoy es el dia: ni antes ni despues.
    and (p.vence - p.dias_antes) = p.hoy
    -- Sin deuda en ESE libro no hay nada que recordar.
    and (case p.currency
           when 'USD' then cl.balance_usd
           when 'EUR' then cl.balance_eur
           else cl.balance
         end) > 0
    and public.normalize_whatsapp_phone(cl.whatsapp) is not null
    and public.client_accepts_whatsapp(cl.client_id);
$fn$;

revoke execute on function public.whatsapp_destinatarios_plazo() from public, anon, authenticated;
grant execute on function public.whatsapp_destinatarios_plazo() to service_role;

-- ===========================================================================
-- 6. whatsapp_cuotas_candidatas: the planner in TypeScript needs the days
--
-- 243's body plus one returned column, at the end. The dates of each cuota are worked out in
-- `planInstallmentNotices`, so the function only has to hand the days over. The window on the
-- whole term (`plazo_dias + 16`) stays right because the term is the last manual day.
-- ===========================================================================
drop function if exists public.whatsapp_cuotas_candidatas();

create function public.whatsapp_cuotas_candidatas()
returns table (
  movement_id uuid,
  client_id uuid,
  owner_id uuid,
  created_at timestamptz,
  amount numeric,
  currency text,
  plazo_dias int,
  cuotas int,
  pendiente numeric,
  business_name text,
  country text,
  is_flagged boolean,
  balance numeric,
  balance_usd numeric,
  balance_eur numeric,
  ultimo_aviso timestamptz,
  phone text,
  cuota_days int[]
)
language sql
stable
security definer
set search_path = public
as $fn$
  select
    mv.id,
    mv.client_id,
    cl.owner_id,
    mv.created_at,
    mv.amount,
    mv.currency,
    mv.plazo_dias,
    mv.cuotas,
    coalesce(op.pending, 0) as pendiente,
    o.business_name,
    o.country,
    coalesce(c.is_flagged, false) as is_flagged,
    cl.balance,
    cl.balance_usd,
    cl.balance_eur,
    (
      select max(ws.sent_at)
      from public.whatsapp_sends ws
      where ws.owner_id = cl.owner_id
        and ws.audience = 'client'
        and ws.reminder is true
        and ws.ok is not false
        and ws.template in ('installment_due_soon', 'overdue_debt_warning', 'layaway_installment_due')
        and (
          ws.client_id = mv.client_id
          or ws.recipient = public.normalize_whatsapp_phone(c.whatsapp)
        )
    ) as ultimo_aviso,
    public.normalize_whatsapp_phone(c.whatsapp) as phone,
    mv.cuota_days
  from public.movements mv
  join public.clients c on c.id = mv.client_id
  join public.client_summary_all cl on cl.client_id = mv.client_id
  join public.owners o on o.id = cl.owner_id
  left join lateral (
    select oc.pending
    from public.get_open_charges_for_client(mv.client_id) oc
    where oc.movement_id = mv.id
  ) op on true
  where mv.type = 'charge'
    and mv.deleted_at is null
    and mv.plazo_dias is not null
    and mv.plazo_dias > 0
    and mv.created_at + (interval '1 day' * (mv.plazo_dias + 16)) >= now()
    and cl.trashed_at is null
    and cl.deleted_at is null
    and (case mv.currency
           when 'USD' then cl.balance_usd
           when 'EUR' then cl.balance_eur
           else cl.balance
         end) > 0
    and public.normalize_whatsapp_phone(c.whatsapp) is not null
    and public.client_accepts_whatsapp(mv.client_id)
    and public.owner_puede_escribir(cl.owner_id)
    and coalesce(op.pending, 0) > 0.005;
$fn$;

-- As in 223.
revoke execute on function public.whatsapp_cuotas_candidatas() from public, anon, authenticated;
grant execute on function public.whatsapp_cuotas_candidatas() to service_role;

-- ===========================================================================
-- 7. get_shared_open_charges: the client's page judges each book with the same days
--
-- 144's body plus one returned column, at the end.
-- ===========================================================================
drop function if exists public.get_shared_open_charges(text);

create function public.get_shared_open_charges(p_token text)
returns table (
  currency    text,
  charge_at   timestamptz,
  amount      numeric,
  pending     numeric,
  plazo_dias  int,
  cuotas      int,
  cuota_days  int[]
)
language sql
stable
security definer
set search_path = public
as $$
  -- `get_open_charges_for_client` is granted to `authenticated` only and is
  -- not itself a definer function, so it reads `movements` under RLS. Called
  -- from inside this definer wrapper it runs as the owner of this function
  -- instead, which is what makes the token -- and nothing else -- the
  -- authorization for this read.
  select oc.currency, oc.charge_at, oc.amount, oc.pending, oc.plazo_dias, oc.cuotas, oc.cuota_days
  from public.share_links sl
  join public.clients c on c.id = sl.client_id
  cross join lateral public.get_open_charges_for_client(c.id) oc
  where sl.token = p_token;
$$;

revoke execute on function public.get_shared_open_charges(text) from public;
grant execute on function public.get_shared_open_charges(text) to anon, authenticated;

-- ===========================================================================
-- 8. get_shared_balance: the client's JSON carries the days
--
-- 232's body. Two keys added, next to `cuotas` in both places a fiado is described: each
-- movement of the history and each entry of `fiados`. Both are built field by field, so a
-- column this function does not name does not exist for the client.
-- ===========================================================================
create or replace function public.get_shared_balance(p_token text, p_limit int default 50)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client public.clients%rowtype;
  v_business text;
  v_owner_whatsapp text;
  v_owner_logo_path text;
  v_payment_info text;
  v_movements json;
  -- LAS VENTAS PAGADAS ENTERAS y cuántas hay en total. Ver la cabecera.
  v_contado json;
  v_contado_total int;
  v_movement_total int;
  v_balance numeric(14, 4);
  v_balance_usd numeric(14, 4);
  v_balance_eur numeric(14, 4);
  v_owner_country text;
  v_settings public.owner_exchange_settings%rowtype;
  v_bcv_usd numeric;
  v_bcv_eur numeric;
  v_fiado_ids uuid[];
  v_cargo_ids uuid[];
  v_fiados json;
  v_abonos json;
begin
  select c.* into v_client
  from public.share_links sl
  join public.clients c on c.id = sl.client_id
  where sl.token = p_token;

  if not found then
    return null;
  end if;

  insert into public.link_opens (client_id, opened_date)
  values (v_client.id, current_date)
  on conflict (client_id, opened_date) do update
    set read_at = null,
        opened_at = now();

  select business_name, whatsapp, logo_path, payment_info, country
    into v_business, v_owner_whatsapp, v_owner_logo_path, v_payment_info, v_owner_country
  from public.owners where id = v_client.owner_id;

  select count(*) into v_movement_total
  from public.movements
  where client_id = v_client.id and deleted_at is null;

  select json_agg(
    json_build_object(
      'id', m.id,
      'type', m.type,
      'amount', m.amount,
      'currency', m.currency,
      'description', m.description,
      'running_balance', m.running_balance,
      'needs_review', m.needs_review,
      'transaction_code', m.transaction_code,
      'plazo_dias', m.plazo_dias,
      'cuotas', m.cuotas,
      'cuota_days', m.cuota_days,
      'is_old_debt', m.is_old_debt,
      -- MIGRATION 185. Both are built field by field here, so a column this
      -- function does not name does not exist for the client.
      'paid_with_credit', m.paid_with_credit,
      'devolucion', case when m.type = 'return' then (
        select json_build_object(
          'product_name', r.product_name,
          'quantity', r.quantity,
          'unit_price', r.unit_price,
          'amount', r.amount,
          'to_own', r.to_own,
          'to_fiados', r.to_fiados,
          'to_credit', r.to_credit,
          'to_cash', r.to_cash,
          'charge_movement_id', r.charge_movement_id,
          -- MIGRATION 214: how the cash went back, as the owner sees it.
          'refund_method', r.refund_method,
          -- MIGRATION 186: a return of a cash sale has no fiado to link back
          -- to, so its detail links to the sale.
          'sale_id', r.sale_id
        )
        from public.sale_returns r
        where r.id = m.payment_group_id
      ) end,
      'applies_to_movement_id', m.applies_to_movement_id,
      'photo_path', m.photo_path,
      -- MIGRATION 214: how an abono was paid. The client sees it as the owner does (owner's
      -- decision of 2026-11-17, «Sí, igual que el dueño»).
      'payment_method', m.payment_method,
      -- And how what was paid at the moment of the purchase came in, when every payment of this
      -- book used the same method. Two methods have no single honest answer, and null draws none.
      'abono_inicial_metodo', (
        select case when count(distinct sp.payment_method) = 1 and count(*) = count(sp.payment_method)
                    then min(sp.payment_method) end
        from public.sale_payments sp
        where sp.sale_id = m.sale_id
          and coalesce(sp.currency, 'COP') = coalesce(m.currency, 'COP')
      ),
      -- THE NEW ONE. What was paid on the spot when this fiado was registered,
      -- summed over that sale's payments. Zero when there is no sale, no
      -- payment, or the movement is itself a payment -- see the header: zero
      -- is a value here, and the screen draws it.
      -- CHANGED IN 140: ONLY THE PAYMENTS IN THIS MOVEMENT'S OWN BOOK.
      -- The `coalesce(..., 'COP')` on both sides is the same normalization
      -- this function already uses for the sale's lines: `sale_payments`
      -- writes the Colombian book as 'COP' and `movements` writes it NULL.
      'abono_inicial', coalesce(
        (
          select sum(sp.amount)
          from public.sale_payments sp
          where sp.sale_id = m.sale_id
            and coalesce(sp.currency, 'COP') = coalesce(m.currency, 'COP')
        ),
        0
      ),
      -- LOS BOLÍVARES QUE EL TENDERO TECLEÓ AL COMPRAR, cuando los tecleó así.
      --
      -- Mandan sobre `abono_inicial × la tasa`, que es una reconversión y
      -- devuelve otra cifra: Bs. 1.000 entregados al registrar la venta salían
      -- como «Bs. 1.003,02». Regla crítica del 2026-10-24 en CLAUDE.md.
      --
      -- SOLO SI TODOS LOS PAGOS DE ESE LIBRO se teclearon en bolívares: con uno
      -- en bolívares y otro en divisa no hay una cifra tecleada que describa la
      -- suma, y entonces vale más la conversión, que al menos es coherente. Es
      -- la misma regla que ya aplican la fila de contado y la pantalla del
      -- tendero.
      'abono_inicial_bs', (
        select case
                 when count(*) > 0
                  and count(*) = count(*) filter (
                        where sp.entry_currency = 'VES' and sp.entry_amount is not null
                      )
                 then round(sum(sp.entry_amount), 4)
               end
        from public.sale_payments sp
        where sp.sale_id = m.sale_id
          and coalesce(sp.currency, 'COP') = coalesce(m.currency, 'COP')
      ),
      'rate_mode_used', m.rate_mode_used,
      'exchange_rate_used', m.exchange_rate_used,
      'official_bcv_rate_at_time', m.official_bcv_rate_at_time,
      'entry_currency', m.entry_currency,
      'entry_amount', m.entry_amount,
      'rate_usd_at_time', m.rate_usd_at_time,
      'rate_eur_at_time', m.rate_eur_at_time,
      'created_at', m.created_at,
      -- THE NEW ONE IN 132. What this fiado still owes, so the client's
      -- history can keep making sense once the abonos stop being listed.
      -- Null for a payment: a payment owes nothing, and zero would read as
      -- «settled», which is a statement about a debt.
      'pending',
        case when m.type = 'charge' then coalesce(oc.pending, 0) end,
      -- QUE SE LLEVO -- migracion 139. Las lineas de la venta de la que nacio
      -- este movimiento, SOLO LAS DE SU MONEDA. El porque del filtro y los
      -- bordes estan en la cabecera.
      'productos', coalesce(
        (
          select json_agg(
            json_build_object(
              'name', sl.name,
              'quantity', sl.quantity,
              'unit_price', sl.unit_price,
              -- NEW IN 232: the promotion the line carried (migration 231), for the struck price.
              'list_price', sl.list_price,
              'promo_percent', sl.promo_percent,
              -- MIGRATION 249: the product's cover, so the client's line draws the same square
              -- the owner's does. Copied from 249 so the order of the two does not matter.
              'photo_path', (select p.photo_path from public.products p where p.id = sl.product_id),
              -- MIGRATION 185: how many units came back, so the client's card
              -- marks the same line the owner's does.
              'devuelto', coalesce((
                select sum(r.quantity)
                from public.sale_returns r
                where r.sale_line_id = sl.id and r.deleted_at is null
              ), 0)
            ) order by sl.name
          )
          from public.sale_lines sl
          where sl.sale_id = m.sale_id
            and coalesce(sl.currency, 'COP') = coalesce(m.currency, 'COP')
        ),
        '[]'::json
      )
    ) order by m.created_at asc
  )
  into v_movements
  from (
    select *
    from public.movements
    where client_id = v_client.id and deleted_at is null
    order by created_at desc
    limit p_limit
  ) m
  -- THE SAME SOURCE THE OWNER'S SCREEN USES. `get_open_charges_for_client`
  -- is the only thing that knows what each fiado still owes; the row's own
  -- `running_balance` is the client's balance in that book, which is a
  -- different number and the one that stops being explainable here.
  --
  -- LEFT JOIN, and the missing rows are the answer, not a gap: a charge that
  -- is not among the open ones is fully paid, so `coalesce(..., 0)` is what
  -- marks it settled. An inner join would drop every paid fiado from the
  -- client's history, which is the opposite of what this is for.
  left join public.get_open_charges_for_client(v_client.id) oc
    on oc.movement_id = m.id;

  -- THE SAME WINDOW, ASKED AGAIN, AND IT HAS TO BE IDENTICAL: a different
  -- `limit` here would resolve cards for movements that are not on the page
  -- and miss the ones that are.
  select
    array_agg(m.applies_to_movement_id) filter (where m.applies_to_movement_id is not null),
    array_agg(m.id) filter (where m.type = 'charge')
  into v_fiado_ids, v_cargo_ids
  from (
    select *
    from public.movements
    where client_id = v_client.id and deleted_at is null
    order by created_at desc
    limit p_limit
  ) m;

  if v_fiado_ids is not null and array_length(v_fiado_ids, 1) > 0 then
    select json_object_agg(f.id, json_build_object(
      'movement_id', f.id,
      'sale_id', f.sale_id,
      'fecha', f.created_at,
      'currency', f.currency,
      'amount', f.amount,
      'pending', coalesce(a.pending, 0),
      'transaction_code', f.transaction_code,
      'plazo_dias', f.plazo_dias,
      'cuotas', f.cuotas,
      'cuota_days', f.cuota_days,
      'description', f.description
    ))
    into v_fiados
    from public.movements f
    left join (
      select oc.movement_id, oc.pending
      from public.get_open_charges_for_client(v_client.id) oc
    ) a on a.movement_id = f.id
    where f.client_id = v_client.id
      and f.deleted_at is null
      and f.type = 'charge'
      and f.id = any(v_fiado_ids);
  end if;

  if v_cargo_ids is not null and array_length(v_cargo_ids, 1) > 0 then
    select json_object_agg(x.applies_to_movement_id, x.lista) into v_abonos
    from (
      select
        p.applies_to_movement_id,
        json_agg(json_build_object(
          'transaction_code', p.transaction_code,
          'entry_currency', p.entry_currency,
          'entry_amount', p.entry_amount,
          'movement_id', p.id,
          'fecha', p.created_at,
          'currency', p.currency,
          'amount', p.amount,
          'description', p.description,
          'payment_method', p.payment_method,
          -- THE NEW ONE IN 133: the rate this payment sealed, so the client's
          -- card can print «Bs. … al día del abono» the way the owner's does.
          -- Null for a Colombian business and for anything older than sealing,
          -- and the card simply draws no line then.
          'exchange_rate_used', p.exchange_rate_used,
          -- MIGRATION 185: a return that reached this fiado is listed with
          -- its abonos, under its own name. It is not money that came in.
          'tipo', p.type
        ) order by p.created_at desc) as lista
      from public.movements p
      where p.client_id = v_client.id
        and p.deleted_at is null
        and p.type in ('payment', 'return')
        and p.amount > 0
        and p.applies_to_movement_id = any(v_cargo_ids)
      group by p.applies_to_movement_id
    ) x;
  end if;

  -- ── LAS VENTAS DE CONTADO ────────────────────────────────────────────
  --
  -- One row per (sale, book) that has payments in that book and NO live
  -- charge in it. The same rule `filasDeContado` applies on the owner's
  -- side, written again here because this function builds its JSON field by
  -- field and a column it does not name does not exist for the client.
  --
  -- THE JOIN KEY IS THE NORMALISED BOOK, never the raw column: the sale
  -- tables spell the Colombian book 'COP' and `movements` spells it NULL.
  -- The header explains what skipping that costs.
  with pagos as (
    select
      s.id as sale_id,
      s.transaction_code,
      s.created_at,
      -- NORMALISED TO THE LEDGER'S SPELLING, see the header. Grouping by the
      -- raw `sp.currency` would put a Colombian sale in a 'COP' bucket that
      -- nothing downstream can match.
      case when sp.currency in ('USD', 'EUR') then sp.currency end as currency,
      sum(sp.amount) as amount,
      -- Only when every payment of that book was typed the same way; mixing
      -- forms has no single honest figure and the screen falls back to what
      -- was stored. Same rule as the owner's screen.
      case when count(distinct coalesce(sp.entry_currency, sp.currency)) = 1
           then min(coalesce(sp.entry_currency, sp.currency)) end as entry_currency,
      case when count(distinct coalesce(sp.entry_currency, sp.currency)) = 1
           then sum(coalesce(sp.entry_amount, sp.amount)) end as entry_amount,
      min(sp.rate_used) as rate_used,
      min(sp.description) filter (where sp.description is not null and sp.description <> '') as description,
      -- MIGRATION 214, the same rule as `abono_inicial_metodo`: one method for every payment of
      -- that book, or none.
      case when count(distinct sp.payment_method) = 1 and count(*) = count(sp.payment_method)
           then min(sp.payment_method) end as payment_method
    from public.sales s
    join public.sale_payments sp on sp.sale_id = s.id
    where s.client_id = v_client.id and s.deleted_at is null
    group by s.id, s.transaction_code, s.created_at, case when sp.currency in ('USD', 'EUR') then sp.currency end
  ),
  cargos as (
    select m.sale_id, coalesce(m.currency, '') as moneda
    from public.movements m
    where m.client_id = v_client.id
      and m.type = 'charge'
      and m.sale_id is not null
      and m.deleted_at is null
  ),
  contado as (
    select p.*
    from pagos p
    where not exists (
      select 1 from cargos c
      where c.sale_id = p.sale_id and c.moneda = coalesce(p.currency, '')
    )
  )
  select
    (select count(*) from contado),
    (
      select json_agg(x order by x.created_at desc)
      from (
        select
          c.sale_id,
          c.transaction_code,
          c.created_at,
          c.currency,
          c.amount,
          c.entry_currency,
          c.entry_amount,
          c.rate_used,
          c.description,
          c.payment_method,
          coalesce(
            (
              select json_agg(json_build_object(
                'name', sl.name,
                'quantity', sl.quantity,
                'unit_price', sl.unit_price,
              -- NEW IN 232: the promotion the line carried (migration 231), for the struck price.
              'list_price', sl.list_price,
              'promo_percent', sl.promo_percent,
                -- MIGRATION 249: the product's cover. Same as the block above.
                'photo_path', (select p.photo_path from public.products p where p.id = sl.product_id),
                -- MIGRATION 186: the same mark a fiado's lines carry.
                'devuelto', coalesce((
                  select sum(r.quantity)
                  from public.sale_returns r
                  where r.sale_line_id = sl.id and r.deleted_at is null
                ), 0)
              ) order by sl.name)
              from public.sale_lines sl
              where sl.sale_id = c.sale_id
                -- Same normalisation as the payments: `sale_lines` spells the
                -- Colombian book 'COP' and `c.currency` now holds NULL for it.
                and coalesce(case when sl.currency in ('USD', 'EUR') then sl.currency end, '')
                    = coalesce(c.currency, '')
            ),
            '[]'::json
          ) as lineas
        from contado c
        order by c.created_at desc
        limit p_limit
      ) x
    )
  into v_contado_total, v_contado;

  select coalesce(balance, 0), coalesce(balance_usd, 0), coalesce(balance_eur, 0)
    into v_balance, v_balance_usd, v_balance_eur
  from public.client_summary_all where client_id = v_client.id;

  if v_owner_country = 'VE' then
    select * into v_settings from public.owner_exchange_settings where owner_id = v_client.owner_id;
    select r.usd, r.eur into v_bcv_usd, v_bcv_eur from public.get_current_bcv_rate() r;
  end if;

  return json_build_object(
    'business_name', v_business,
    'owner_whatsapp', v_owner_whatsapp,
    'owner_logo_path', v_owner_logo_path,
    'client_name', v_client.name,
    'has_document_id', (v_client.document_id is not null and trim(v_client.document_id) <> ''),
    'whatsapp_last4', right(coalesce(v_client.whatsapp, ''), 4),
    'balance', coalesce(v_balance, 0),
    'balance_usd', coalesce(v_balance_usd, 0),
    'balance_eur', coalesce(v_balance_eur, 0),
    'movements', coalesce(v_movements, '[]'::json),
    'movement_total', coalesce(v_movement_total, 0),
    'ventas_de_contado', coalesce(v_contado, '[]'::json),
    'contado_total', coalesce(v_contado_total, 0),
    'fiados_abonados', coalesce(v_fiados, '{}'::json),
    'abonos_por_fiado', coalesce(v_abonos, '{}'::json),
    'owner_country', v_owner_country,
    'rate_mode', v_settings.rate_mode,
    'current_bcv_usd', v_bcv_usd,
    'current_bcv_eur', v_bcv_eur,
    'custom_rate_usd', v_settings.custom_rate_usd,
    'custom_rate_eur', v_settings.custom_rate_eur
  );
end;
$$;

-- As in 140: the public page calls it as `anon`.
grant execute on function public.get_shared_balance(text, int) to anon, authenticated;

-- ===========================================================================
-- 9. deliver_layaway: a layaway handed over as fiado can carry manual dates
--
-- 237's body. The fiado's terms already arrive inside `p_charges` (jsonb), so the argument
-- list does not change: each element may now carry `"cuota_days": [10, 25, 40]`. Absent, null
-- or an empty list means the dates of always. A list the CHECK refuses fails the whole
-- delivery, which is the transaction's job.
-- ===========================================================================
create or replace function public.deliver_layaway(
  p_layaway_id uuid,
  p_line_ids uuid[],
  p_charges jsonb default '[]'::jsonb
)
returns table (sale_id uuid, fully_delivered boolean, charge_ids uuid[])
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_owner uuid := auth.uid();
  v_layaway public.layaways%rowtype;
  v_sale_id uuid;
  v_currency text;
  v_book text;
  v_value numeric;
  v_available numeric;
  v_covered numeric;
  v_owed numeric;
  v_left numeric;
  v_line record;
  v_line_value numeric;
  v_line_covered numeric;
  v_charge jsonb;
  v_charge_id uuid;
  v_charge_ids uuid[] := '{}';
  v_stock numeric;
  v_open int;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  -- Owner's decision of 2026-11-30: «No se permite entregar con cuenta pausada».
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  select * into v_layaway from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is null
   for update;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;
  if v_layaway.status <> 'open' then
    raise exception 'apartado_cerrado' using errcode = 'P0001';
  end if;

  if p_line_ids is null or cardinality(p_line_ids) = 0 then
    raise exception 'sin_productos' using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_charges, '[]'::jsonb)) <> 'array' then
    raise exception 'formato' using errcode = 'P0001';
  end if;

  -- Every id is a line of THIS layaway, still set aside. Ids come from the
  -- browser: this is the lock, not the backstop.
  if (select count(*) from public.layaway_lines l
       where l.id = any(p_line_ids) and l.layaway_id = p_layaway_id
         and l.delivered_at is null and l.released_at is null)
     <> cardinality(array(select distinct unnest(p_line_ids))) then
    raise exception 'linea_no_valida' using errcode = 'P0001';
  end if;

  -- Every charge names a currency being delivered, once. Without this a
  -- charge for a currency not in the delivery would simply be skipped, and
  -- the screen would believe a fiado was written that never was.
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) c
    where not exists (
      select 1 from public.layaway_lines l
      where l.id = any(p_line_ids) and l.currency = c->>'currency'
    )
  ) or (
    select count(*) <> count(distinct c->>'currency')
    from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) c
  ) then
    raise exception 'fiado_sobra' using errcode = 'P0001';
  end if;

  -- The ledger may be written (early delivery): one writer per customer.
  perform pg_advisory_xact_lock(hashtext('movements:' || v_layaway.client_id::text));

  insert into public.sales (owner_id, client_id, created_by, layaway_id)
  values (v_owner, v_layaway.client_id, v_owner, p_layaway_id)
  returning id into v_sale_id;

  for v_currency in
    select distinct l.currency from public.layaway_lines l where l.id = any(p_line_ids)
  loop
    v_book := case when v_currency in ('USD', 'EUR') then v_currency end;

    select sum(round(l.quantity * l.unit_price, 2)) into v_value
    from public.layaway_lines l
    where l.id = any(p_line_ids) and l.currency = v_currency;

    -- `held` read BEFORE this delivery marks anything: what the customer's
    -- payments still cover in this currency.
    select greatest(coalesce(b.held, 0), 0) into v_available
    from public.layaway_book(p_layaway_id) b where b.currency = v_currency;
    v_available := coalesce(v_available, 0);

    v_covered := least(v_value, v_available);
    v_owed := v_value - v_covered;

    v_charge := null;
    select c into v_charge
    from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) c
    where c->>'currency' = v_currency
    limit 1;

    if v_owed > 0.005 and v_charge is null then
      raise exception 'falta_fiado' using errcode = 'P0001';
    end if;
    if v_owed <= 0.005 and v_charge is not null then
      -- A charge for a currency that is fully covered would create a debt
      -- nobody owes. Refused rather than ignored, so the screen and the
      -- database cannot disagree about what was delivered.
      raise exception 'fiado_sobra' using errcode = 'P0001';
    end if;

    -- Each line: give back what it reserved, then let the sale line take it
    -- (163's trigger), and split the covered money across the lines in order.
    v_left := v_covered;
    for v_line in
      select l.* from public.layaway_lines l
      where l.id = any(p_line_ids) and l.currency = v_currency
      order by l.created_at, l.id
    loop
      if v_line.product_id is not null and v_line.stock_taken is not null then
        select stock_opening into v_stock from public.products
         where id = v_line.product_id for update;
        if v_stock is not null then
          update public.products
             set stock_opening = v_stock + v_line.stock_taken, updated_at = now()
           where id = v_line.product_id;
        end if;
      end if;

      insert into public.sale_lines (
        sale_id, product_id, name, quantity, unit_price, currency, tier,
        list_price, promo_percent, unit_cost, supplier
      )
      values (
        v_sale_id, v_line.product_id, v_line.name, v_line.quantity, v_line.unit_price,
        v_line.currency, v_line.tier, v_line.list_price, v_line.promo_percent,
        v_line.unit_cost, v_line.supplier
      );

      v_line_value := round(v_line.quantity * v_line.unit_price, 2);
      v_line_covered := least(v_line_value, v_left);
      v_left := v_left - v_line_covered;

      update public.layaway_lines
         set delivered_at = now(),
             sale_id = v_sale_id,
             charged_amount = case when v_line_value - v_line_covered > 0 then v_line_value - v_line_covered end
       where id = v_line.id;
    end loop;

    if v_covered > 0 then
      insert into public.sale_payments (sale_id, currency, amount, entry_currency, entry_amount)
      values (v_sale_id, v_currency, v_covered, v_currency, v_covered);
    end if;

    if v_owed > 0.005 then
      insert into public.movements (
        client_id, created_by, type, amount, currency, description, photo_path,
        source, plazo_dias, cuotas, cuota_days, sale_id, rate_mode_used, exchange_rate_used,
        official_bcv_rate_at_time, entry_currency, entry_amount,
        rate_usd_at_time, rate_eur_at_time
      )
      values (
        v_layaway.client_id, v_owner, 'charge', v_owed, v_book,
        nullif(btrim(v_charge->>'description'), ''),
        nullif(v_charge->>'photo_path', ''),
        'manual',
        (v_charge->>'plazo_dias')::int,
        (v_charge->>'cuotas')::int,
        case when jsonb_typeof(v_charge->'cuota_days') = 'array' then (
          select array_agg(d.value::int order by d.ord)
          from jsonb_array_elements_text(v_charge->'cuota_days') with ordinality as d(value, ord)
        ) end,
        v_sale_id,
        v_charge->>'rate_mode_used',
        (v_charge->>'exchange_rate_used')::numeric,
        (v_charge->>'official_bcv_rate_at_time')::numeric,
        v_charge->>'entry_currency',
        case when v_charge->>'entry_currency' is not null then v_owed end,
        (v_charge->>'rate_usd_at_time')::numeric,
        (v_charge->>'rate_eur_at_time')::numeric
      )
      returning id into v_charge_id;
      v_charge_ids := v_charge_ids || v_charge_id;
    end if;
  end loop;

  -- CLAUDE.md: a function that writes movements recalculates the balance.
  if cardinality(v_charge_ids) > 0 then
    perform public.recalc_client_running_balance(v_layaway.client_id);
  end if;

  select count(*) into v_open from public.layaway_lines l
   where l.layaway_id = p_layaway_id and l.delivered_at is null and l.released_at is null;
  if v_open = 0 then
    update public.layaways set status = 'delivered' where id = p_layaway_id;
  end if;

  return query select v_sale_id, v_open = 0, v_charge_ids;
end;
$$;

revoke execute on function public.deliver_layaway(uuid, uuid[], jsonb) from public, anon;
grant execute on function public.deliver_layaway(uuid, uuid[], jsonb) to authenticated;

insert into public.schema_migrations (key, description)
values (
  '257_manual_cuota_days',
  'Fechas de cuotas a mano: movements.cuota_days guarda el día en que vence cada cuota (NULL = las fechas de siempre) y el plazo pasa a ser la última fecha. La cola de fiados, el estado por libro, los avisos de WhatsApp por cuota, el enlace del cliente y la entrega de un apartado como fiado leen esos días con cuota_due_days.'
)
on conflict (key) do nothing;

commit;

-- ── check, after running the above ─────────────────────────────────────────
--   select public.cuota_due_days(null, 30, 1, 3);                   -- 10.0000000000000000
--   select public.cuota_due_days(array[10, 25, 40], 40, 2, 3);      -- 25
--   select public.cuota_days_are_valid(array[10, 25, 40], 3, 40);   -- true
--   select public.cuota_days_are_valid(array[10, 25, 40], 3, 30);   -- false: the term is the last date
--   select count(*) from public.movements where cuota_days is not null;   -- 0 right after running
