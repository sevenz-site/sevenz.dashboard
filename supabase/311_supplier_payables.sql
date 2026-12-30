-- 311 · A PRODUCT BROUGHT FROM A COLLEAGUE, AND WHAT IS OWED TO HIM (MS-58, V9 and V16, D86).
--
-- Owner's case, frame V9 «Lo trajo de un colega» (2026-12-28): «no tenía las vans 38, se las busqué
-- a Leonardo en 40 y las vendí en 55 efectivo». Two things that did not exist:
--
--   1. A SALE LINE THAT DOES NOT TOUCH THE STOCK. The shoes were never on his shelf, so the sale
--      must not take one off it (owner's decision of 2026-12-29, «Pregunta cuál es»: the sale is
--      tied to the inventory product he names, without discounting it). `sale_lines.from_elsewhere`
--      marks it, and `apply_sale_line_stock` (163, its only definition) skips it. `stock_taken`
--      stays null, so deleting or restoring the sale, and a return, give nothing back to a shelf
--      it never left: every one of those already reads `stock_taken`.
--
--   2. WHAT HE OWES THE COLLEAGUE: an account payable, «función nueva con su tabla» (D86). One row
--      per sale line he said he still owes («Le debo $40,00»), seen in Proveedores › Leonardo with
--      «Marcar pagado» (frames of section «Cuentas por pagar al proveedor · V9 y V16», approved by
--      the owner on 2026-12-30: «Aprobados, construye»), and answered by the assistant (V16).
--
-- A DELETED SALE TAKES ITS DEBT OUT OF THE LIST by being read through `sales.deleted_at`, not by
-- deleting the row here: a restored sale brings it back, as its stock does. The row only goes
-- when the sale row itself goes (`on delete cascade`).
--
-- THE AMOUNT IS IN THE SALE'S BOOK (USD, EUR or COP), never summed across books: «$80,00 y
-- €20,00». `supplier_key` is `supplierKey(supplier_name)` (lib/products/ai-reading.ts), the key
-- that groups Proveedores, so «Leonardo» here is the same supplier as on a product or an invoice.
--
-- POLICIES in 285's shape: read by `current_owner_id()` with «Ver costos y ganancia» (a debt is a
-- cost); writes by the business owner only, while
-- the account can write. The assistant that writes it is owner-only today. «Marcar pagado» is the
-- only update, and the server action that does it checks ownership in code too (CLAUDE.md).
--
-- Re-runnable: `if not exists` on column, table and index; `create or replace` on the function;
-- `drop ... if exists` on every policy and trigger.

-- 1. THE SALE LINE FROM ELSEWHERE.
alter table public.sale_lines
  add column if not exists from_elsewhere boolean not null default false;

comment on column public.sale_lines.from_elsewhere is
  'MS-58 V9, migración 311: el producto no salió de su inventario (lo trajo de un colega). La línea no descuenta inventario y stock_taken queda null.';

-- 163's body, with the one early return added. Everything else is unchanged on purpose.
create or replace function public.apply_sale_line_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_disponible numeric(14, 3);
  v_tomado numeric(14, 3);
begin
  if new.product_id is null or new.from_elsewhere then
    return new;
  end if;

  select stock_opening into v_disponible
  from public.products
  where id = new.product_id
  for update;

  if v_disponible is null then
    return new;
  end if;

  v_tomado := least(new.quantity, v_disponible);

  update public.products
     set stock_opening = v_disponible - v_tomado,
         updated_at = now()
   where id = new.product_id;

  update public.sale_lines
     set stock_taken = v_tomado
   where id = new.id;

  return new;
end;
$$;

comment on function public.apply_sale_line_stock() is
  'Descuenta del inventario lo que se lleva una línea de venta, y anota en stock_taken cuánto se llevó de verdad. Un producto sin cantidad contada no se toca NUNCA: ver 107, donde un 0 inventado apaga el producto en el catálogo público. Desde la 311, una línea from_elsewhere (lo trajo de un colega) tampoco.';

-- 2. WHAT IS OWED TO A SUPPLIER.
create table if not exists public.supplier_payables (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  sale_id uuid not null references public.sales (id) on delete cascade,
  sale_line_id uuid references public.sale_lines (id) on delete cascade,
  supplier_name text not null check (length(btrim(supplier_name)) between 1 and 80),
  supplier_key text not null check (length(supplier_key) between 1 and 120),
  product_name text check (product_name is null or length(product_name) <= 200),
  currency text not null check (currency in ('USD', 'EUR', 'COP')),
  amount numeric(14, 4) not null check (amount > 0 and amount < 1000000000),
  paid_at timestamptz,
  paid_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists supplier_payables_owner_key_idx
  on public.supplier_payables (owner_id, supplier_key, created_at desc);
create index if not exists supplier_payables_sale_idx
  on public.supplier_payables (sale_id);

alter table public.supplier_payables enable row level security;

drop policy if exists "owners read own supplier payables" on public.supplier_payables;
drop policy if exists "owners insert own supplier payables" on public.supplier_payables;
drop policy if exists "owners update own supplier payables" on public.supplier_payables;
-- Read with the costs box: a debt to a colleague is what the product cost (285's pattern, with the
-- permission Proveedores' «Le debes» and the assistant's V16 ask for).
create policy "owners read own supplier payables" on public.supplier_payables
  for select using (
    owner_id = (select public.current_owner_id())
    and (select public.member_can('catalog.costs'))
  );
create policy "owners insert own supplier payables" on public.supplier_payables
  for insert with check (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id())))
    and (select public.is_business_owner())
  );
create policy "owners update own supplier payables" on public.supplier_payables
  for update using (
    owner_id = (select public.current_owner_id()) and (select public.is_business_owner())
  ) with check (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id())))
    and (select public.is_business_owner())
  );

-- No delete for the owner: a debt goes by being paid, or with its sale.
grant select, insert, update on public.supplier_payables to authenticated;
grant all on public.supplier_payables to service_role;

comment on table public.supplier_payables is
  'Cuentas por pagar al proveedor (MS-58, V9 y V16, D86): lo que el dueño dijo deber al colega que le pasó un producto. Una fila por línea de venta; se marca pagada en Proveedores. Se lee junto a sales.deleted_at.';

-- 3. THE OTHER DEVICES HEAR IT (CLAUDE.md, «Una tabla nueva que el dueño ve en pantalla entra en
-- la lista de la 294»): the same trigger as every other table of the shop.
drop trigger if exists zz_mark_change on public.supplier_payables;
create trigger zz_mark_change after insert or update or delete on public.supplier_payables
  for each row execute function public.mark_change('owner_id');

insert into public.schema_migrations (key, description)
values ('311_supplier_payables', 'MS-58 V9 y V16: sale_lines.from_elsewhere (la línea de algo traído de un colega no descuenta inventario; apply_sale_line_stock lo salta) y la tabla supplier_payables, cuentas por pagar al proveedor con «Marcar pagado». Políticas con current_owner_id(), member_can(catalog.costs) para leer e is_business_owner() para escribir, y su disparador zz_mark_change de la 294.')
on conflict (key) do update set description = excluded.description;
