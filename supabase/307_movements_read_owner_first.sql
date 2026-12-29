-- 307 · The movements read policy asks "is this the signed-in owner?" before "whose business is
-- this?" (PL-54, 2026-12-28).
--
-- WHY. Migration 304 made the policy compare the row's client owner once per row, which fixed the
-- production incident of 2026-12-28 («Mj», 277 clients, «Por cobrar $0,00»). On the dev branch the
-- policy has to name the owner the way every policy does since migration 262 (PL-52, employees):
-- `public.current_owner_id()`. Measured that day in DEV, as the owner of 300 clients:
-- 2.1 s with `auth.uid()`, 3.4 s with `current_owner_id()`. The balance functions behind
-- client_summary are called once per client and each of their statements evaluates the policy
-- again, so the function's lookup (owners, then business_members) is paid hundreds of times.
--
-- WHAT. The owner's own id is checked first. Postgres evaluates an uncorrelated sub-select only
-- when it is first needed, so for the owner the `OR` never reaches `current_owner_id()`.
-- SAME ROWS FOR THE SAME PEOPLE: `current_owner_id()` answers `auth.uid()` for anyone who is an
-- owner (262, its second branch), so for an owner both tests name the same id; for anyone else the
-- first test matches no client (their id owns none) and the second answers, as before.
--
-- WHERE IT RUNS. Written for each database, like 304:
--   · with `current_owner_id()` (dev today; production once 262 ships): the two-step form;
--   · without it (production today): `auth.uid()` alone, identical to 304.
-- IF THIS RUNS IN PRODUCTION BEFORE 262, run it again after 262: 262's loop rewrites every
-- `auth.uid()` in every policy, and would turn this one back into the slow form.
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
  'La política de lectura de movements pregunta primero si quien lee es el dueño (auth.uid()) y solo si no, de quién es el negocio (current_owner_id(), lo de empleados). Con 300 clientes en DEV, el dueño pasaba de 2,1 s a 3,4 s con la forma de empleados. Mismas filas para las mismas personas. Sin current_owner_id() (producción hoy) deja la forma de la 304. Si corre en producción antes que la 262, se vuelve a correr después.'
)
on conflict (key) do nothing;
