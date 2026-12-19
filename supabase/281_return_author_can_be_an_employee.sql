-- 281 · PL-52 phase 2: the author of a return may be an employee.
--
-- `sale_returns.created_by` was the only author column tied to `owners` (migration 185, when the
-- only person in a business was its owner). With 280 the function writes who is at the counter,
-- and the key refused him: «Key (created_by)=(…) is not present in table "owners"». Found by
-- qa:permisos-registrar on 2026-12-19, calling the return with an employee's session.
--
-- NO KEY INSTEAD OF ONE TO auth.users, like sales, layaways, sale_deletions and
-- movement_deletions: a key with «set null» would erase who did it the day that account is
-- removed, and the name is read from business_members, whose rows are never deleted.
--
-- The return still belongs to a business (`owner_id` keeps its key) and goes away with it. For an
-- owner nothing changes. Safe to re-run.

begin;

alter table public.sale_returns drop constraint if exists sale_returns_created_by_fkey;

insert into public.schema_migrations (key, description)
values (
  '281_return_author_can_be_an_employee',
  'PL-52 fase 2: el autor de una devolución puede ser un empleado. La columna sale_returns.created_by exigía que fuera un dueño y rechazaba la devolución registrada por un empleado. Para el dueño no cambia nada.'
)
on conflict (key) do nothing;

commit;
