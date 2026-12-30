-- 312 · An employee with the box can mark a supplier debt paid (MS-58, V16).
--
-- Owner's decision of 2026-12-30, on reading that only the owner could: «empleado también podría
-- marcarla como pagada si tiene el permiso, constrúyele su selector en permisos». The box is
-- `catalog.supplier_debts` («Marcar pagado lo que le debes a un proveedor», lib/permissions/catalog.ts),
-- and it needs `catalog.costs`, the box that already lets an employee READ the debts (311).
--
-- Only the update policy changes. Reading stays as 311 left it. Inserting stays owner-only: a debt
-- is born in the assistant, which only the owner uses (D1 of the chat plan); if employees ever get
-- the assistant, this insert policy is the line to open, and the sale would otherwise be undone with
-- «No pudimos guardar lo que le debes al proveedor».
--
-- Re-runnable: drop + create of one policy, and the ledger row with `on conflict`.

drop policy if exists "owners update own supplier payables" on public.supplier_payables;
create policy "owners update own supplier payables" on public.supplier_payables
  for update using (
    owner_id = (select public.current_owner_id())
    and ((select public.is_business_owner()) or (select public.member_can('catalog.supplier_debts')))
  ) with check (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id())))
    and ((select public.is_business_owner()) or (select public.member_can('catalog.supplier_debts')))
  );

insert into public.schema_migrations (key, description)
values ('312_supplier_payables_employee_pay', 'MS-58 V16: un empleado con el permiso catalog.supplier_debts («Marcar pagado lo que le debes a un proveedor») puede marcar pagada una deuda con un proveedor. Solo cambia la política de update de supplier_payables; leer sigue pidiendo catalog.costs y crear sigue siendo solo del dueño.')
on conflict (key) do update set description = excluded.description;
