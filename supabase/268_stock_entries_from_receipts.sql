-- 268 · STOCK ENTRIES FROM A READ RECEIPT («Crear con AI», 2026-12-13)
--
-- WHAT THIS IS FOR. «Crear producto» gained a «Crear con AI» button: the owner photographs
-- a supplier's invoice, a delivery note, a till ticket or the product itself, Gemini reads
-- it, and each line read is offered either as a new product or -- when the catalogue already
-- has something with that name -- as «Sumar N al inventario». Owner's decision of 2026-12-13,
-- asked with the case of Harina PAN already in the catalogue: «Avisar y sumar».
--
-- THREE PIECES, AND WHY EACH ONE:
--
-- 1. `add_stock_entry()` adds to `products.stock_opening` in ONE update statement. A read in
--    the server action followed by an update would race the sale trigger of migration 163
--    (`apply_sale_line_stock`, which locks the row and subtracts): a sale landing between
--    the read and the write would be undone, and the stock would say more than the shelf.
--    SECURITY INVOKER on purpose: the caller's own RLS applies, so the products update
--    policy (170's, as rewritten by 262: the business of this session, writable only by its
--    owner and only while `owner_puede_escribir`) decides, exactly as it does for the «−»
--    and «+» of the quick sheet. A paused account is refused here
--    for the same reason it is refused everywhere else.
--
-- 2. `stock_receipts` remembers which receipt (supplier + number) was already added. The
--    worst case of «Sumar», named to the owner when he chose it: the same invoice uploaded
--    twice adds the stock twice, silently. The screen reads this table to say «Ya sumaste
--    inventario de esta factura el …» before he taps anything. A receipt with no legible
--    number has no key and cannot be recognised -- the screen says nothing then, and that
--    gap is written in CT-195.
--
-- 3. `stock_entries` is one row per addition: which product, how many, from which receipt,
--    at what cost and in which currency, plus the raw text read. It is the first piece of
--    the stock ledger that CT-54 / CT-56 describe, and only for this door: the sale trigger
--    and the quick sheet do not write here (yet). The unit cost is RECORDED, never copied
--    onto `products.cost`: what an invoice does to an existing product's cost is an open
--    owner decision (CT-194 (b)), and a cost misread by the model would otherwise freeze
--    into `sale_lines.unit_cost` on the next sale (CT-13).
--
-- A null `stock_opening` means «this product is not counted» (migration 107). Adding to it
-- starts the count at the quantity added: the screen says so before the tap («no lleva
-- cantidad: quedará en 20»).
--
-- Re-runnable: `if not exists`, `drop ... if exists` on every policy and on both
-- signatures the function has ever had (it has one).
--
-- Needs 262 (`current_owner_id()`, `is_business_owner()`) to have run first.

create table if not exists public.stock_receipts (
  id uuid primary key default gen_random_uuid(),
  -- The business, not the session (advice of the PL-52 session, 2026-12-17): the same as
  -- auth.uid() while only owners write, and already right when phase 2 lets an employee
  -- write. Older tables keep auth.uid() until phase 2 sweeps them.
  owner_id uuid not null default public.current_owner_id() references public.owners (id) on delete cascade,
  -- Normalised supplier + document number, built by `claveDeComprobante()` in
  -- lib/products/ai-reading.ts. The only thing compared.
  receipt_key text not null check (btrim(receipt_key) <> ''),
  supplier_name text,
  document_number text,
  document_date date,
  currency text check (currency is null or currency in ('USD', 'EUR', 'VES', 'COP')),
  created_at timestamptz not null default now(),
  unique (owner_id, receipt_key)
);

create table if not exists public.stock_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.current_owner_id() references public.owners (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  receipt_id uuid references public.stock_receipts (id) on delete set null,
  source text not null check (source in ('invoice', 'photo')),
  quantity numeric(14, 3) not null check (quantity > 0 and quantity < 100000000000),
  unit_cost numeric(14, 4) check (unit_cost is null or unit_cost >= 0),
  currency text check (currency is null or currency in ('USD', 'EUR', 'VES', 'COP')),
  raw_text text,
  created_at timestamptz not null default now()
);

-- `create table if not exists` does not touch a table that already exists, so the default
-- is set again here: a re-run over a copy created before 2026-12-17 ends the same way.
alter table public.stock_receipts alter column owner_id set default public.current_owner_id();
alter table public.stock_entries alter column owner_id set default public.current_owner_id();

create index if not exists stock_entries_product_idx on public.stock_entries (product_id, created_at desc);

alter table public.stock_receipts enable row level security;
alter table public.stock_entries enable row level security;

-- THE BUSINESS, NOT THE SESSION (fixed 2026-12-17, owner's order «Que la corrija su
-- sesión»). Migration 262 (PL-52 phase 0) rewrote every policy that existed then so that
-- a signed-in employee reads as their business and writes stay with the owner; it could
-- not rewrite policies born after it. A new policy written with auth.uid() would show an
-- employee these tables empty, or refuse their write, without an error. So these use 262's
-- exact shape: reads by `current_owner_id()`, writes additionally gated by
-- `is_business_owner()` until phase 2 opens them by permission.
drop policy if exists "owners read own stock receipts" on public.stock_receipts;
drop policy if exists "owners insert own stock receipts" on public.stock_receipts;
drop policy if exists "owners update own stock receipts" on public.stock_receipts;
create policy "owners read own stock receipts" on public.stock_receipts
  for select using (owner_id = (select public.current_owner_id()));
create policy "owners insert own stock receipts" on public.stock_receipts
  for insert with check (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id())))
    and (select public.is_business_owner())
  );
-- The upsert below touches an existing row to get its id back.
create policy "owners update own stock receipts" on public.stock_receipts
  for update using (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id())))
    and (select public.is_business_owner())
  )
  with check (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id())))
    and (select public.is_business_owner())
  );

drop policy if exists "owners read own stock entries" on public.stock_entries;
drop policy if exists "owners insert own stock entries" on public.stock_entries;
create policy "owners read own stock entries" on public.stock_entries
  for select using (owner_id = (select public.current_owner_id()));
create policy "owners insert own stock entries" on public.stock_entries
  for insert with check (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id()))
      and exists (select 1 from public.products p
                   where p.id = product_id and p.owner_id = (select public.current_owner_id())))
    and (select public.is_business_owner())
  );

-- THE GRANTS, which migration 108 forgot for `catalog_orders` and cost a screen that said
-- «no orders» over three real ones (fixed in 116). No delete: an entry is history.
revoke all on public.stock_receipts from anon;
revoke all on public.stock_entries from anon;
grant select, insert, update on public.stock_receipts to authenticated;
grant select, insert on public.stock_entries to authenticated;
grant all on public.stock_receipts to service_role;
grant all on public.stock_entries to service_role;

drop function if exists public.add_stock_entry(uuid, numeric, text, text, text, text, date, text, numeric, text);

create function public.add_stock_entry(
  p_product_id uuid,
  p_quantity numeric,
  p_source text,
  p_receipt_key text default null,
  p_supplier_name text default null,
  p_document_number text default null,
  p_document_date date default null,
  p_currency text default null,
  p_unit_cost numeric default null,
  p_raw_text text default null
)
returns numeric
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_new numeric(14, 3);
  v_receipt uuid;
  -- The business of this session (262), not the session itself: the same answer as
  -- auth.uid() for the owner, and the right one for an employee once phase 2 lets them write.
  v_owner uuid := public.current_owner_id();
begin
  if p_quantity is null or p_quantity <= 0 or p_quantity >= 100000000000 then
    raise exception 'invalid quantity' using errcode = '22023';
  end if;

  -- One statement: atomic against the sale trigger, and filtered by the caller's RLS.
  update public.products
     set stock_opening = coalesce(stock_opening, 0) + p_quantity,
         updated_at = now()
   where id = p_product_id
     and owner_id = v_owner
     and trashed_at is null
  returning stock_opening into v_new;

  if v_new is null then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  if p_receipt_key is not null and btrim(p_receipt_key) <> '' then
    insert into public.stock_receipts (owner_id, receipt_key, supplier_name, document_number, document_date, currency)
    values (v_owner, p_receipt_key, p_supplier_name, p_document_number, p_document_date, p_currency)
    on conflict (owner_id, receipt_key) do update set receipt_key = excluded.receipt_key
    returning id into v_receipt;
  end if;

  insert into public.stock_entries (owner_id, product_id, receipt_id, source, quantity, unit_cost, currency, raw_text)
  values (v_owner, p_product_id, v_receipt, p_source, p_quantity, p_unit_cost, p_currency, p_raw_text);

  return v_new;
end;
$$;

revoke execute on function public.add_stock_entry(uuid, numeric, text, text, text, text, date, text, numeric, text) from public, anon;
grant execute on function public.add_stock_entry(uuid, numeric, text, text, text, text, date, text, numeric, text) to authenticated, service_role;

comment on table public.stock_entries is
  'Entradas de inventario sumadas desde «Crear con AI» (factura, nota de entrega, ticket o foto del producto). Primera pieza del historial de inventario de CT-54/CT-56, solo para esta puerta. El costo se guarda como registro y NO se copia a products.cost.';
comment on table public.stock_receipts is
  'Comprobantes cuyo inventario ya se sumó, por proveedor y número normalizados. Existe para avisar antes de sumar la misma factura dos veces.';

insert into public.schema_migrations (key, description)
values ('268_stock_entries_from_receipts', 'Crear con AI: sumar inventario de un producto existente desde una factura leída, sin carreras con la venta, y recordar qué facturas ya se sumaron. Políticas con current_owner_id() e is_business_owner(), como las reescritas por la 262.')
on conflict (key) do update set description = excluded.description;
