-- 267 -- A movement written with an earlier date keeps that date (fixes 261). PL-52, phase 0.
--
-- What 261 broke, found by the «Release» session on 2026-12-12 and confirmed reading the file:
-- set_movement_running_balance moved a new row to clock_timestamp() whenever the row it chains
-- onto was dated the same or later (`v_prev_at >= new.created_at`). That condition cannot tell
-- the two cases apart:
--
--   * a row dated by its own transaction (now()) that lost a race or a tie -- what 261 is for;
--   * a row written WITH AN EARLIER DATE on purpose: import_libreta loading an old page of the
--     notebook onto a client who already has newer movements, or a test fixture with `hace()`.
--
-- The second kind came out dated today. Measured in DEV: `qa:import` 18/19 («un movimiento con
-- fecha de libreta se guarda CON ella -- 2026-12-13, esperado 2026-08-30») and
-- `qa:lecturas-completas` 14/17 («Por cobrar al cierre del periodo» $10.000 instead of $5.500).
-- The balance itself stayed right (import_libreta recalculates); the date, and every report by
-- period, did not. Production never had 261, so it never had this.
--
-- The fix: only a row dated by its own transaction is moved. "Its own transaction" is a date no
-- more than 60 seconds before now(), the same window guard 180 allows a direct write from a
-- session (`abs(created_at - now()) > 60` is rejected there). So:
--
--   * a row with the default now(), or any date inside that window, behaves exactly as in 261:
--     moved to the clock when the chain's last row is the same or newer;
--   * a row dated more than 60 seconds back keeps its date, as before 261. Its running balance
--     is chained from the newest row, which is wrong for a row in the past, and that is the
--     writer's job to fix with recalc_client_running_balance -- import_libreta does since 075
--     (CLAUDE.md, «Quien escribe varios movimientos de golpe, recalcula el saldo»).
--
-- Considered and rejected: comparing with `= now()` exactly. A security definer function that
-- stamps `now() - interval '1 second'` to order two rows would then skip the fix and could
-- chain backwards; the 60-second window covers it and matches the rule guard 180 already uses.
--
-- recalc_client_running_balance is untouched (261's version stands). Same signature, create or
-- replace: safe to re-run.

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

  -- The row this one chains onto must sort before it. A later date means a
  -- transaction that started after this one committed first; an equal date
  -- is a tie the random id would break, sometimes backwards (261). Only for a
  -- row dated by its own transaction: one written further back on purpose
  -- keeps its date, and its writer recalculates (267).
  if v_prev_at is not null
     and v_prev_at >= new.created_at
     and new.created_at >= now() - interval '60 seconds' then
    new.created_at := clock_timestamp();
  end if;

  v_prev := coalesce(v_prev, 0);
  new.running_balance := v_prev + (case when new.type = 'charge' then new.amount else -new.amount end);

  return new;
end;
$$;

insert into public.schema_migrations (key, description)
values (
  '267_keep_backdated_movement_dates',
  'PL-52 fase 0, corrige la 261: un movimiento guardado con fecha hacia atrás (una página vieja de la libreta, por ejemplo) conserva su fecha. Solo se le cambia la hora al reloj a una fila con la fecha de su propia transacción (60 segundos o menos), que es el caso de dos escrituras a la vez para el que existe la 261.'
)
on conflict (key) do update set description = excluded.description;

commit;

-- ── check, after running the above ─────────────────────────────────────────
--   select position('interval ''60 seconds''' in prosrc) > 0
--     from pg_proc where proname = 'set_movement_running_balance';
--   -- true
--   select key from public.schema_migrations where key = '267_keep_backdated_movement_dates';
--   -- one row
