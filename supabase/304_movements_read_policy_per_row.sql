-- 304 — An owner's balances cost the same per client, whatever the size of the business.
--
-- THE INCIDENT, 2026-12-28. «Mj» (277 clients) opened Sevenz on the phone and read «Por cobrar
-- $0,00» and «Todavía no tienes clientes». The data was intact: `client_summary` was cut by the
-- 8-second statement timeout. Measured that day in PRODUCTION, the same read took 0.24 s as an
-- administrator and 2.1 s as the owner (count included, Inicio's read is about twice that). In
-- DEV, a business of 300 invented clients (qa/cartera-grande.mjs) took 6.2 s as its owner.
--
-- WHY. `client_summary` calls `get_open_charges_for_client` and `get_oldest_unpaid_charge` once
-- per client. They are SECURITY INVOKER, so every read of `movements` inside them carries the
-- policy below. Written as `exists (select … from clients where c.id = client_id and owner …)`,
-- the planner turns it into a HASHED set of ALL the owner's clients (the production plan shows
-- «Filter: ANY (client_id = (hashed SubPlan …))» over a 282-row bitmap scan of `clients`), and
-- inside a function that set is built again on every call. 277 clients × every call × every
-- client: the cost grows with the square of the clients. A business of 600 would time out even
-- without anything else asking at the same time.
--
-- THE CHANGE. The same condition as a correlated scalar subquery: «the owner of THIS row's
-- client is me». Postgres does not hash a correlated scalar subquery; it probes `clients_pkey`
-- once per row of `movements` it reads, a few microseconds, whatever the size of the business.
--
-- THE SAME RULE, NOT A WIDER ONE. `id` is the primary key of `clients`, so the subquery returns
-- one owner or none. None (an unknown client, or one `clients`' own policy hides) gives NULL,
-- and NULL = uid is not true: the row stays hidden, exactly as `exists` hid it. The subquery
-- still runs under `clients`' own policy (its owner); nothing here is SECURITY DEFINER.
-- Only SELECT changes: insert, update and delete keep their `exists`, and their
-- `owner_puede_escribir`, as migration 061 wrote them (and 277/280 in the dev branch).
--
-- WHAT IT COSTS. A read that scans MANY movements (Reportes over a year) now probes the index
-- once per row instead of hashing the owner's clients once: a few microseconds a row, about
-- 0.1 s per 30,000 movements. The per-client reads are what time out; this is the side to pay.
--
-- `(select auth.uid())` and not `auth.uid()`: wrapped, it is computed once per statement instead of
-- once per row (Supabase's own advice for policies).
--
-- WHO "THE OWNER" IS. Since migration 262 (PL-52), every policy compares against
-- `public.current_owner_id()`, which answers the business's owner for an employee too. 262 is in
-- PRODUCTION since v0.21.0 (2026-12-20) and on the dev branch, so this file writes that form in
-- both. The `auth.uid()` branch is only for a database without 262. The first version of this file
-- wrote `auth.uid()` everywhere, and on the dev branch that quietly took the employees' read of
-- movements away (caught 2026-12-28, before the merge into dev). Its comments also said production
-- had no 262; it has (checked in production on 2026-12-28, the live policy reads current_owner_id()).
-- Measured as «Mj» (277 clients) in PRODUCTION on 2026-12-28: 2,105 ms before, 2,032 ms with this
-- form, so in production this file alone buys almost nothing. Migration 307 asks for the signed-in
-- owner first (1,347 ms) and runs right after it.
--
-- RE-RUNNABLE: drop if exists + create, inside one block. Running it again on the dev branch is how
-- the first version is corrected there.

do $$
declare
  v_owner constant text := case
    when to_regprocedure('public.current_owner_id()') is not null then '(select public.current_owner_id())'
    else '(select auth.uid())'
  end;
begin
  drop policy if exists "owners read own movements" on public.movements;
  execute format(
    'create policy "owners read own movements" on public.movements for select using ('
    '(select c.owner_id from public.clients c where c.id = client_id) = %s)',
    v_owner
  );
end $$;

insert into public.schema_migrations (key, description)
values (
  '304_movements_read_policy_per_row',
  'La política de lectura de movements compara el dueño del cliente de cada fila (subconsulta escalar por la llave primaria) en vez de un exists que Postgres convertía en el conjunto entero de clientes del dueño, reconstruido en cada llamada de las funciones por cliente de client_summary. Incidente del 2026-12-28: Mj (277 clientes) veía «Por cobrar $0,00» porque la lectura pasaba de los 8 s. Misma regla de acceso; solo cambia SELECT.'
)
on conflict (key) do nothing;
