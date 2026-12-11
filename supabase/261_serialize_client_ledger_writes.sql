-- 261_serialize_client_ledger_writes.sql
--
-- PL-52, phase 0: two people writing on the same client at the same instant.
--
-- The bug, measured in DEV on 2026-12-10 (scratchpad race probe, 81 writes per
-- scenario through the owner's own session): a fiado and an abono at once broke
-- 18 links of the balance chain, two fiados at once 23, two abonos at once 10.
-- Writes one after another broke 0. Today it takes two phones on one account,
-- which is rare; with employees (PL-52) it is a cashier and the owner charging
-- the same client, which is ordinary.
--
-- Two causes, and the fix needs both:
--
--   1. Nobody waits. trg_set_movement_running_balance reads the client's last
--      balance and adds the new amount. Two inserts in flight both read the
--      same last balance, so one of the two amounts is lost from the chain
--      ("same parent"). movements_guard_insert (180) already locks per client,
--      but only for payments and only on direct writes from a session: the
--      security definer functions (sales, repartos, apartados) skip it.
--
--   2. The date is when the transaction STARTED. created_at defaults to now(),
--      the transaction's start. If Luis starts first and Marta commits first,
--      Luis's row waits, chains correctly onto Marta's, and still carries the
--      earlier date. Everything that reads the chain orders by created_at
--      (client_summary takes the newest row as the balance), so the newest by
--      date is Marta's, whose balance does not include Luis's amount
--      ("inverted"). A lock alone fixes cause 1 and leaves this one.
--
-- The fix:
--
--   * The running-balance trigger takes the same per-client lock the guard
--     uses (hashtext('movements:' || client_id)), for every insert, whoever
--     writes it. The lock lasts until commit, so the second writer reads the
--     first writer's row. Advisory locks are re-entrant inside one
--     transaction, so a payment that already took it in the guard, or a
--     function that inserts several rows, does not block itself.
--   * If the row it chains onto is dated LATER than the new row, the new row
--     takes clock_timestamp(): the database's clock, still the database's date
--     (rule 2 of 180 is about the caller sending a date, and this trigger runs
--     after that guard). Rows of one transaction keep their shared now() unless
--     another transaction committed in between, so the multi-insert functions
--     behave as before and still recalculate at the end.
--   * recalc_client_running_balance takes the same lock before it rewrites the
--     chain, so a delete or restore cannot interleave with a new write.
--
-- Cost, accepted: writes on ONE client queue behind each other until commit.
-- Writes on different clients do not wait for each other. A function that
-- wrote on two clients in opposite orders in two sessions could deadlock;
-- none does today (every ledger function writes on one client).
--
-- Nothing changes for an owner writing alone: the lock is free when nobody
-- else holds it, and the date only moves when another transaction got in.
-- Safe to re-run: same signatures, create or replace.

begin;

create or replace function public.set_movement_running_balance()
returns trigger
language plpgsql
as $$
declare
  v_prev numeric(14, 4);
  v_prev_at timestamptz;
begin
  -- Same key as movements_guard_insert (180), so the two never wait on each
  -- other inside one transaction.
  perform pg_advisory_xact_lock(hashtext('movements:' || new.client_id::text));

  select running_balance, created_at into v_prev, v_prev_at
  from public.movements
  where client_id = new.client_id
    and currency is not distinct from new.currency
    and deleted_at is null
  order by created_at desc, id desc
  limit 1;

  -- Another transaction that started after this one committed first: keep the
  -- date order equal to the chain order.
  if v_prev_at is not null and v_prev_at > new.created_at then
    new.created_at := clock_timestamp();
  end if;

  v_prev := coalesce(v_prev, 0);
  new.running_balance := v_prev + (case when new.type = 'charge' then new.amount else -new.amount end);

  return new;
end;
$$;

create or replace function public.recalc_client_running_balance(p_client_id uuid)
returns void
language plpgsql
as $$
declare
  cur record;
  m record;
  running numeric(14, 4);
begin
  -- 261: no new row can chain onto a balance this loop is still rewriting.
  perform pg_advisory_xact_lock(hashtext('movements:' || p_client_id::text));

  perform set_config('sevenz.recalculo', 'on', true);
  for cur in
    select distinct currency
    from public.movements
    where client_id = p_client_id and deleted_at is null
  loop
    running := 0;
    for m in
      select id, type, amount
      from public.movements
      where client_id = p_client_id
        and currency is not distinct from cur.currency
        and deleted_at is null
      order by created_at asc, id asc
    loop
      running := running + (case when m.type = 'charge' then m.amount else -m.amount end);
      update public.movements set running_balance = running where id = m.id;
    end loop;
  end loop;
  perform set_config('sevenz.recalculo', 'off', true);
end;
$$;
grant execute on function public.recalc_client_running_balance(uuid) to authenticated;

insert into public.schema_migrations (key, description)
values (
  '261_serialize_client_ledger_writes',
  'PL-52 fase 0: dos escrituras a la vez sobre el mismo cliente ya no rompen su saldo. El cálculo del saldo y el recálculo esperan a que termine la otra escritura de ese cliente, y si la otra empezó después pero terminó antes, la fila nueva toma la hora del reloj para que el orden por fecha sea el del saldo. Para un dueño que escribe solo no cambia nada.'
)
on conflict (key) do nothing;

commit;

-- ── check, after running the above ─────────────────────────────────────────
--   select position('pg_advisory_xact_lock' in prosrc) > 0
--     from pg_proc where proname in ('set_movement_running_balance', 'recalc_client_running_balance');
--   -- two rows, both true
