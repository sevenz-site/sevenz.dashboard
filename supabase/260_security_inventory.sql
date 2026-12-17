-- 260_security_inventory.sql
--
-- PL-52, phase 0 (employees and permissions), step 1 of the foundations.
--
-- What it does: one read-only function, public.security_inventory(), that lists
-- every row-level policy (public and storage), every function in public, and
-- every trigger, straight from the catalog. Callable by service_role only.
--
-- Why it exists: phase 0 has to swap "auth.uid() is the owner" for "the owner
-- this session belongs to" in about a hundred policies and thirty functions.
-- Those are redefined across many migrations (CLAUDE.md, "Una función puede
-- estar redefinida más abajo: lee la ÚLTIMA"), so an inventory read from the
-- repo would be a reconstruction. The catalog is the only list that is the live
-- one. The qa suites read it too: a future qa:permissions-coverage fails when a
-- policy or function still uses auth.uid() as the owner and is not classified.
--
-- Changes nothing the owner sees. No table, no policy, no data is touched.
-- Safe to re-run: drop + create of the same signature.

begin;

drop function if exists public.security_inventory();

create function public.security_inventory()
returns table (
  kind text,          -- 'policy' | 'function' | 'trigger'
  schema_name text,
  object_name text,   -- table for policy/trigger, function name for function
  item_name text,     -- policy name, function signature, trigger name
  command text,       -- policy: SELECT/INSERT/UPDATE/DELETE/ALL; function: volatility; trigger: timing+events
  detail text,        -- policy: roles; function: 'definer'/'invoker'; trigger: function called
  using_expr text,    -- policy USING; function source; trigger: null
  check_expr text     -- policy WITH CHECK
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select 'policy'::text, p.schemaname::text, p.tablename::text, p.policyname::text,
         p.cmd::text, array_to_string(p.roles, ','), p.qual::text, p.with_check::text
    from pg_policies p
   where p.schemaname in ('public', 'storage')
  union all
  select 'function', n.nspname::text, pr.proname::text,
         pr.proname || '(' || pg_get_function_identity_arguments(pr.oid) || ')',
         case pr.provolatile when 'v' then 'volatile' when 's' then 'stable' else 'immutable' end,
         case when pr.prosecdef then 'definer' else 'invoker' end,
         pr.prosrc, null
    from pg_proc pr
    join pg_namespace n on n.oid = pr.pronamespace
   where n.nspname = 'public' and pr.prokind = 'f'
  union all
  select 'trigger', n.nspname::text, c.relname::text, t.tgname::text,
         pg_get_triggerdef(t.oid), tp.proname::text, null, null
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc tp on tp.oid = t.tgfoid
   where not t.tgisinternal and n.nspname in ('public', 'auth', 'storage');
$$;

revoke execute on function public.security_inventory() from public, anon, authenticated;
grant execute on function public.security_inventory() to service_role;

insert into public.schema_migrations (key, description)
values (
  '260_security_inventory',
  'PL-52 fase 0: función de solo lectura security_inventory() que lista políticas, funciones y disparadores desde el catálogo, solo para service_role. Sirve para inventariar qué usa auth.uid() como dueño antes de abrir la app a empleados. No cambia nada de lo que ve el dueño.'
)
on conflict (key) do nothing;

commit;

-- ── check, after running the above ─────────────────────────────────────────
--   select kind, count(*) from public.security_inventory() group by 1;
--   -- three rows: policy, function, trigger, each with a count above zero
