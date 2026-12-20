-- 285 · THE WHOLE INVOICE, KEPT WITH ITS PHOTO (CT-197).
--
-- Owner's request of 2026-12-20: «Hay proveedores que en su factura registran el nombre del cajero,
-- el método de pago registrado, así como el total de la compra, políticas (…), tiempos de garantías,
-- si es o no factura fiscal, IVA o excento de IVA. Toda esa información debe quedar registrada en el
-- detalle del proveedor, también debe quedar registrada la foto de cada factura con los datos
-- extraídos de cada una de ellas». What for: audit, claim a warranty, compare prices.
--
-- MORE COLUMNS ON `supplier_records` AND NOT A NEW TABLE: that table is already one row per invoice
-- (272). A second one with the same key would be two places to keep in step.
--
-- HIS THREE ANSWERS OF THAT DAY:
--   · every invoice read is kept, also when no product came out of it, and he can delete one;
--   · what was read can be corrected. THIS DISPLACES 272, which gave him no update on purpose («a
--     record of what was read is not edited by hand»). His case: the AI reads «6 meses» where the
--     paper says «6 días». `corrected_fields` says which ones he changed, and the photo never changes;
--   · they are seen in a «Proveedores» section of their own and in Reportes > Proveedores.
--
-- NULL IS «THE INVOICE DOES NOT SAY», never «no»: a missing IVA does not make a purchase exempt.
--
-- `lines` IS JSONB: the products as printed, read together with their invoice and never alone today.
-- The stock they added is in `stock_entries` (268).
--
-- PHOTOS LIVE IN `attachments` (private), under `<owner>/facturas/`, written by the server. The
-- account deletion already empties that folder with the rest.
--
-- Re-runnable. Needs 272 (and 262 for `member_can`).

alter table public.supplier_records
  add column if not exists cashier text,
  add column if not exists payment_method text,
  add column if not exists buyer_name text,
  add column if not exists buyer_tax_id text,
  add column if not exists is_fiscal boolean,
  add column if not exists tax_treatment text,
  add column if not exists tax_amount numeric(14, 4),
  add column if not exists document_subtotal numeric(14, 4),
  add column if not exists discounts text,
  add column if not exists discount_amount numeric(14, 4),
  add column if not exists warranty text,
  add column if not exists return_deadline text,
  add column if not exists policies text,
  add column if not exists lines jsonb not null default '[]'::jsonb,
  add column if not exists photo_paths text[] not null default '{}',
  add column if not exists corrected_fields text[] not null default '{}',
  add column if not exists updated_at timestamptz;

alter table public.supplier_records drop constraint if exists supplier_records_invoice_limits;
alter table public.supplier_records add constraint supplier_records_invoice_limits check (
  (cashier is null or length(cashier) <= 200)
  and (payment_method is null or length(payment_method) <= 300)
  and (buyer_name is null or length(buyer_name) <= 300)
  and (buyer_tax_id is null or length(buyer_tax_id) <= 100)
  and (tax_treatment is null or tax_treatment in ('taxed', 'exempt', 'mixed'))
  and (discounts is null or length(discounts) <= 1000)
  and (warranty is null or length(warranty) <= 1000)
  and (return_deadline is null or length(return_deadline) <= 500)
  and (policies is null or length(policies) <= 4000)
  and jsonb_typeof(lines) = 'array'
  and cardinality(photo_paths) <= 20
);

-- An invoice shows what he pays for his goods, so reading it asks for the same box as the tab of
-- Reportes it lives in. `member_can` is always true for the owner.
drop policy if exists "owners read own supplier records" on public.supplier_records;
create policy "owners read own supplier records" on public.supplier_records
  for select using (
    owner_id = (select public.current_owner_id())
    and (select public.member_can('reports.suppliers'))
  );

drop policy if exists "owners update own supplier records" on public.supplier_records;
create policy "owners update own supplier records" on public.supplier_records
  for update using (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.is_business_owner())
  )
  with check (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.is_business_owner())
  );

drop policy if exists "owners delete own supplier records" on public.supplier_records;
create policy "owners delete own supplier records" on public.supplier_records
  for delete using (
    owner_id = (select public.current_owner_id())
    and public.owner_puede_escribir((select public.current_owner_id()))
    and (select public.is_business_owner())
  );

revoke all on public.supplier_records from anon;
grant select, insert, update, delete on public.supplier_records to authenticated;
grant all on public.supplier_records to service_role;

comment on table public.supplier_records is
  'Una fila por factura leída con «Crear desde foto (AI)»: los datos del proveedor, los de la compra, sus productos y la foto (285). El dueño puede corregirla y eliminarla.';

insert into public.schema_migrations (key, description)
values ('285_supplier_invoices', 'Facturas del proveedor: cajero, método de pago, comprador, si es fiscal, IVA, descuentos, garantía, plazo de devolución, políticas, productos y foto de cada factura, con permiso del dueño para corregir y eliminar. Pedido del dueño el 2026-12-20 (CT-197).')
on conflict (key) do update set description = excluded.description;
