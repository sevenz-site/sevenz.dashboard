-- 307 · The movements read policy asks "is this the signed-in owner?" before "whose business is
-- this?" (PL-54, 2026-12-28).
--
-- WHY. Since migration 262 (PL-52; in PRODUCTION since v0.21.0, 2026-12-20, and on the dev branch)
-- every policy names the owner with `public.current_owner_id()`, which answers the business's owner
-- for an employee too. That lookup is not free, and the balance functions behind client_summary are
-- called once per client, each statement evaluating this policy again. Measured as «Mj» (277
-- clients) in PRODUCTION on 2026-12-28, one read of client_summary, policy swapped inside a
-- rolled-back transaction: 2,105 ms with the policy 262 left, 2,032 ms with 304's form, 1,347 ms
-- with this one. In DEV, 300 clients: 3.4 s with 304's form, 2.1 s with this one.
--
-- WHAT. The owner's own id is checked first. Postgres evaluates an uncorrelated sub-select only
-- when it is first needed, so for the owner the `OR` never reaches `current_owner_id()` (the
-- production plan shows it «never executed»).
-- SAME ROWS FOR THE SAME PEOPLE: `current_owner_id()` answers `auth.uid()` for anyone who is an
-- owner (262, its second branch), so for an owner both tests name the same id; for anyone else the
-- first test matches no client (their id owns none) and the second answers, as before.
--
-- WHERE IT RUNS. Production and dev, after 304 (it replaces the policy 304 writes). The
-- `auth.uid()`-only branch is for a database without 262, which neither is.
--
-- RE-RUNNABLE: drop if exists + create, inside one block.

do $$
declare
  v_check text;
begin
  if to_regprocedure('public.current_owner_id()') is not null then
    v_check := '(select c.owner_id from public.clients c where c.id = client_id'
            || ' and (c.owner_id = (select auth.uid()) or c.owner_id = (select public.current_owner_id())))'
            || ' is not null';
  else
    v_check := '(select c.owner_id from public.clients c where c.id = client_id) = (select auth.uid())';
  end if;
  drop policy if exists "owners read own movements" on public.movements;
  execute format('create policy "owners read own movements" on public.movements for select using (%s)', v_check);
end $$;

insert into public.schema_migrations (key, description)
values (
  '307_movements_read_owner_first',
  'La política de lectura de movements pregunta primero si quien lee es el dueño (auth.uid()) y solo si no, de quién es el negocio (current_owner_id(), lo de empleados). Medido como Mj en producción: 2.105 ms con la regla de la 262, 2.032 ms con la de la 304, 1.347 ms con esta. Mismas filas para las mismas personas. Va después de la 304.'
)
on conflict (key) do nothing;
