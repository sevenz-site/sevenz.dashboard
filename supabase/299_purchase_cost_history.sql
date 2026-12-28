-- 299 · THE COST AND THE PRICE MOVE WITH THE INVOICE, AND EVERY PURCHASE IS KEPT (2026-12-27)
--
-- Owner's order: «Actualiza el costo al sumar inventario desde la factura». It closes CT-194 (b),
-- which 268 had left open: until today `add_stock_entry()` RECORDED the invoice cost and never
-- copied it onto `products.cost`.
--
-- His answers of that day, with the case of Rosa's coffee ($8.000 in stock, an invoice at $9.000):
--   · the cost: «debería ser una subida independiente con una factura independiente asociada el
--     mismo proveedor [...] permitirá a Rosa ver cómo el proveedor ha variado sus precios a los
--     largo del tiempo». The product takes the cost of the latest invoice, and each purchase stays
--     as its own row with its date, invoice and supplier.
--   · the sale price when the cost goes up: «Sube con su margen». When it goes down: «No baja».
--   · where he sees it: «En los dos sitios», the product and the supplier.
--
-- THE FIGURES ARE WORKED OUT BY THE APP (`lib/products/cost-change.ts`), which shows them BEFORE the
-- tap, and written here in the same transaction as the stock: half of it (stock in, cost out) would
-- freeze the old cost into the next sale's `unit_cost`. Past sales do not move (194).
--
-- THE NEW COLUMNS OF `stock_entries`:
--   · `kept_cost` / `kept_currency`: what went into `products.cost`, in the currency he chose for
--     that invoice. `unit_cost` / `currency` stay as the invoice printed them.
--   · `invoice_id`: the kept invoice (285), to open it. `set null`: deleting an invoice does not
--     erase that he bought it, so its supplier, number and date are copied here too.
-- A product CREATED from an invoice also gets a row, written by the app: it is its first purchase,
-- and without it the history would start at the second. That row adds no stock.
--
-- `add_stock_entry()` CHANGES SIGNATURE: both are dropped. The previous code keeps working against
-- this one (its ten arguments are the first ten, and the rest default to «touch nothing»), so the
-- migration goes first and rolling the code back needs nothing here.
--
-- EMPLOYEES: `stock_entries` was readable by anyone in the business. It holds costs, so it now asks
-- for «Ver costos y ganancia», like the rest of them.

alter table public.stock_entries add column if not exists kept_cost numeric(14, 4);
alter table public.stock_entries add column if not exists kept_currency text;
alter table public.stock_entries add column if not exists invoice_id uuid references public.supplier_records (id) on delete set null;
alter table public.stock_entries add column if not exists supplier_name text;
alter table public.stock_entries add column if not exists document_number text;
alter table public.stock_entries add column if not exists document_date date;

alter table public.stock_entries drop constraint if exists stock_entries_kept_cost_check;
alter table public.stock_entries add constraint stock_entries_kept_cost_check
  check ((kept_cost is null) = (kept_currency is null)
    and (kept_cost is null or kept_cost > 0)
    and (kept_currency is null or kept_currency in ('USD', 'EUR', 'VES', 'COP')));

create index if not exists stock_entries_owner_idx on public.stock_entries (owner_id, created_at desc);
create index if not exists stock_entries_invoice_idx on public.stock_entries (invoice_id) where invoice_id is not null;

-- What was already added keeps its supplier and date, from its receipt.
update public.stock_entries e
   set supplier_name = r.supplier_name, document_number = r.document_number, document_date = r.document_date
  from public.stock_receipts r
 where r.id = e.receipt_id
   and e.supplier_name is null and e.document_number is null and e.document_date is null;

drop policy if exists "owners read own stock entries" on public.stock_entries;
create policy "owners read own stock entries" on public.stock_entries
  for select using (
    owner_id = (select public.current_owner_id())
    and (select public.member_can('catalog.costs'))
  );

drop policy if exists "owners insert own stock entries" on public.stock_entries;
create policy "owners insert own stock entries" on public.stock_entries
  for insert with check (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id()))
      and exists (select 1 from public.products p
                   where p.id = product_id and p.owner_id = (select public.current_owner_id()))
      and (invoice_id is null or exists (select 1 from public.supplier_records s
                   where s.id = invoice_id and s.owner_id = (select public.current_owner_id()))))
    and (select public.is_business_owner())
  );

drop function if exists public.add_stock_entry(uuid, numeric, text, text, text, text, date, text, numeric, text);
drop function if exists public.add_stock_entry(uuid, numeric, text, text, text, text, date, text, numeric, text, numeric, text, boolean, numeric, numeric, uuid);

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
  p_raw_text text default null,
  -- What this purchase cost, in the currency he keeps it.
  p_kept_cost numeric default null,
  p_kept_currency text default null,
  -- Whether the product takes that cost: not when this invoice is older than his latest purchase.
  p_update_cost boolean default false,
  -- The new prices, only when they go up; null leaves the price as it is.
  p_price_retail numeric default null,
  p_price_wholesale numeric default null,
  p_invoice_id uuid default null
)
returns numeric
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_new numeric(14, 3);
  v_receipt uuid;
  v_invoice uuid;
  -- The business of this session (262), not the session itself: the same answer as
  -- auth.uid() for the owner, and the right one for an employee once phase 2 lets them write.
  v_owner uuid := public.current_owner_id();
  v_old_retail numeric;
  v_old_wholesale numeric;
  v_cost boolean := coalesce(p_update_cost, false) and p_kept_cost is not null and p_kept_currency is not null;
begin
  if p_quantity is null or p_quantity <= 0 or p_quantity >= 100000000000 then
    raise exception 'invalid quantity' using errcode = '22023';
  end if;

  -- Locked before it is read: the prices compared below are the ones being replaced.
  select price_retail, price_wholesale into v_old_retail, v_old_wholesale
    from public.products
   where id = p_product_id and owner_id = v_owner and trashed_at is null
     for update;

  -- One statement: atomic against the sale trigger, and filtered by the caller's RLS.
  -- A PRICE NEVER GOES DOWN HERE («No baja»), and a tier with no price does not get one.
  update public.products
     set stock_opening = coalesce(stock_opening, 0) + p_quantity,
         cost = case when v_cost then p_kept_cost else cost end,
         cost_currency = case when v_cost then p_kept_currency else cost_currency end,
         cost_currency_other = case when v_cost then null else cost_currency_other end,
         price_retail = case when v_cost and p_price_retail > price_retail then p_price_retail else price_retail end,
         price_wholesale = case when v_cost and p_price_wholesale > price_wholesale then p_price_wholesale else price_wholesale end,
         updated_at = now()
   where id = p_product_id
     and owner_id = v_owner
     and trashed_at is null
  returning stock_opening into v_new;

  if v_new is null then
    raise exception 'product not found' using errcode = 'P0002';
  end if;

  -- «$10 AND €10»: the same number written in two currencies moves together. A price he typed
  -- apart from the base is never here: the app does not raise that tier.
  if v_cost and p_price_retail > v_old_retail then
    update public.product_price_overrides set amount = p_price_retail, set_at = now()
     where product_id = p_product_id and tier = 'retail' and amount = v_old_retail;
  end if;
  if v_cost and p_price_wholesale > v_old_wholesale then
    update public.product_price_overrides set amount = p_price_wholesale, set_at = now()
     where product_id = p_product_id and tier = 'wholesale' and amount = v_old_wholesale;
  end if;

  if p_receipt_key is not null and btrim(p_receipt_key) <> '' then
    insert into public.stock_receipts (owner_id, receipt_key, supplier_name, document_number, document_date, currency)
    values (v_owner, p_receipt_key, p_supplier_name, p_document_number, p_document_date, p_currency)
    on conflict (owner_id, receipt_key) do update set receipt_key = excluded.receipt_key
    returning id into v_receipt;
  end if;

  -- Another business's invoice, or one deleted meanwhile: the purchase is kept without it.
  select id into v_invoice from public.supplier_records where id = p_invoice_id and owner_id = v_owner;

  insert into public.stock_entries (owner_id, product_id, receipt_id, source, quantity, unit_cost, currency, raw_text,
    kept_cost, kept_currency, invoice_id, supplier_name, document_number, document_date)
  values (v_owner, p_product_id, v_receipt, p_source, p_quantity, p_unit_cost, p_currency, p_raw_text,
    p_kept_cost, p_kept_currency, v_invoice, p_supplier_name, p_document_number, p_document_date);

  return v_new;
end;
$$;

revoke execute on function public.add_stock_entry(uuid, numeric, text, text, text, text, date, text, numeric, text, numeric, text, boolean, numeric, numeric, uuid) from public, anon;
grant execute on function public.add_stock_entry(uuid, numeric, text, text, text, text, date, text, numeric, text, numeric, text, boolean, numeric, numeric, uuid) to authenticated, service_role;

comment on table public.stock_entries is
  'Compras de cada producto: lo sumado desde «Crear desde foto (AI)» y la primera, la que creó el producto. Con su costo, factura y proveedor. Se ve en la ficha del producto y en la del proveedor.';

insert into public.schema_migrations (key, description)
values ('299_purchase_cost_history', 'Al sumar inventario desde una factura el producto toma su costo, y el precio de venta sube con su margen si el costo subió (nunca baja). Cada compra guarda su costo, factura, proveedor y fecha. Los costos de las compras piden el permiso «Ver costos y ganancia».')
on conflict (key) do nothing;
