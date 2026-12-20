-- 272 · SUPPLIER RECORDS: everything an invoice says about the supplier, kept apart.
--
-- Owner's request of 2026-12-17: «Para la creación del producto con AI, la extracción de la
-- información del proveedor, de momento en esta versión extráela en un texto plano y guárdala en
-- una base de datos aparte para irla nutriendo con el objetivo de crear nuestro market place
-- propio, debes guardar toda la información del proveedor que pueda existir en la factura».
-- Asked how to store it, he chose «Tabla aparte, misma base con sus respectivas columnas por cada
-- dato organizado listo para consumir»: one column per field AND the plain text, in this project.
--
-- WHY A TABLE OF ITS OWN and not more columns on `products.supplier`: a product keeps a name to
-- group reports by; this keeps what one document said on one day. The same supplier read from
-- three invoices is three rows, and the newest is the one the owner's card shows (Reportes >
-- Proveedores). Nothing here is edited by hand: it is a record of what was read.
--
-- WHEN A ROW IS WRITTEN: by `/api/extract-productos`, right after the model reads a receipt
-- that names a supplier, with the session of the business (never the browser's word for the
-- owner). A failed insert never costs the owner his reading: the route logs it and answers.
--
-- THE SAME INVOICE UPLOADED TWICE is one row: a unique index on the supplier key and the
-- document number, which the route writes with `ignoreDuplicates`. Without a number every upload
-- is a new row, as `receiptKeyOf` already decides for the stock (two tickets from one shop are
-- not the same receipt).
--
-- POLICIES in 262's shape, as 268 explains: reads by `current_owner_id()`, the write gated by
-- `is_business_owner()` until phase 2 of PL-52 opens it by permission. An employee's reading
-- therefore stores nothing for now, and the route says so in its log.
--
-- Re-runnable: `if not exists` on the table and indexes, `drop ... if exists` on every policy.

create table if not exists public.supplier_records (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners (id) on delete cascade,
  -- The person whose upload produced it (an owner today; an employee once phase 2 allows it).
  created_by uuid references auth.users (id) on delete set null,
  -- Where the row came from. Only the AI product reading writes it today.
  source text not null default 'ai_product_reading' check (source in ('ai_product_reading')),

  -- The supplier, one field per column, as printed. Null when the invoice does not show it.
  supplier_name text check (supplier_name is null or length(supplier_name) <= 300),
  -- `supplierKey(supplier_name)` (lib/products/ai-reading.ts): case, accents, punctuation and the
  -- company suffix go, so «Éxito, C.A.» and «Exito» are one key. It is how the owner's card finds
  -- this row from a product's supplier name.
  supplier_key text check (supplier_key is null or length(supplier_key) <= 300),
  tax_id text check (tax_id is null or length(tax_id) <= 100),
  phone text check (phone is null or length(phone) <= 200),
  email text check (email is null or length(email) <= 200),
  address text check (address is null or length(address) <= 500),
  city text check (city is null or length(city) <= 120),
  state_region text check (state_region is null or length(state_region) <= 120),
  country text check (country is null or length(country) <= 120),
  website text check (website is null or length(website) <= 300),
  social_media text check (social_media is null or length(social_media) <= 500),
  salesperson text check (salesperson is null or length(salesperson) <= 200),
  bank_details text check (bank_details is null or length(bank_details) <= 1000),
  payment_terms text check (payment_terms is null or length(payment_terms) <= 500),
  -- Anything else about the supplier the model saw (a slogan, a second branch, a licence number).
  other_details text check (other_details is null or length(other_details) <= 2000),
  -- EVERYTHING the document says about the supplier, verbatim, as plain text. The owner's «en un
  -- texto plano»: the columns above are what could be sorted out, this is what was there.
  raw_text text check (raw_text is null or length(raw_text) <= 8000),

  -- The document it came from.
  document_kind text check (document_kind is null or document_kind in ('factura', 'nota_entrega', 'ticket')),
  document_number text check (document_number is null or length(document_number) <= 100),
  -- `receiptKeyOf`'s number part, normalised, so «N° 00123» and «00123» are one invoice.
  document_key text check (document_key is null or length(document_key) <= 100),
  document_date date,
  document_currency text check (document_currency is null or document_currency in ('USD', 'EUR', 'VES', 'COP')),
  document_total numeric(14, 4),

  created_at timestamptz not null default now()
);

create index if not exists supplier_records_owner_key_idx
  on public.supplier_records (owner_id, supplier_key, created_at desc);

-- NOT PARTIAL, on purpose: `on conflict (owner_id, supplier_key, document_key)` cannot infer a
-- partial index, and PostgREST's upsert sends exactly that. A plain one does the same job because
-- nulls never collide in a unique index: a row with no name or no number is always a new row.
drop index if exists public.supplier_records_one_per_document;
create unique index supplier_records_one_per_document
  on public.supplier_records (owner_id, supplier_key, document_key);

alter table public.supplier_records enable row level security;

drop policy if exists "owners read own supplier records" on public.supplier_records;
drop policy if exists "owners insert own supplier records" on public.supplier_records;
create policy "owners read own supplier records" on public.supplier_records
  for select using (owner_id = (select public.current_owner_id()));
create policy "owners insert own supplier records" on public.supplier_records
  for insert with check (
    (owner_id = (select public.current_owner_id())
      and public.owner_puede_escribir((select public.current_owner_id())))
    and (select public.is_business_owner())
  );

-- No update or delete for the owner: a record of what was read is not edited by hand.
grant select, insert on public.supplier_records to authenticated;
grant all on public.supplier_records to service_role;

comment on table public.supplier_records is
  'Datos del proveedor leídos de cada factura con Crear con AI: un campo por columna y el texto completo. Base para el marketplace propio (pedido del dueño el 2026-12-17).';

insert into public.schema_migrations (key, description)
values ('272_supplier_records', 'Crear con AI: guardar aparte todo lo que la factura dice del proveedor (un campo por columna y el texto plano completo), una fila por factura, para la ficha del proveedor en Reportes y el futuro marketplace. Políticas con current_owner_id() e is_business_owner(), como la 268.')
on conflict (key) do update set description = excluded.description;
