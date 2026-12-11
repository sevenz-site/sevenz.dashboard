-- ===========================================================================
-- 236 · LAYAWAYS (APARTADO / PLAN SEPARE), STAGE 1: THE DATA, THE STOCK
-- RESERVATION AND THE TWO WRITES THAT CREATE MONEY (CT-186)
--
-- The customer sets products aside, pays them in installments and takes them
-- when the whole price is paid. Plan, every owner decision and the frames:
-- ../docs/APARTADO-PLAN.md (private repo) and the Figma section
-- «Apartado / Plan separe · CT-186», approved by the owner on 2026-12-03.
--
-- ---------------------------------------------------------------------------
-- A LAYAWAY IS NOT A DEBT, AND THAT IS WHY NONE OF THIS TOUCHES `movements`
--
-- Owner's decision of 2026-11-30 (D1): its own type, not a fiado with a flag.
-- Everything that reads `movements` treats a row as debt: «Por cobrar», the
-- «Plazo vencido» and «Crítico» chips, the credit score and the WhatsApp
-- reminders. A customer who stops paying a layaway owes nothing -- he leaves
-- without the product -- so a layaway written there would label him «Crítico»
-- and message him about a debt that does not exist, silently. Same reasoning
-- as migration 124 for a paid sale.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS STAGE HOLDS, AND WHAT COMES IN 237
--
--   236 (this): the tables, the stock reservation, the owner's switch for the
--               WhatsApp notices, `create_layaway` and `add_layaway_payment`.
--   237:        delivering (whole or in part, and early as a fiado),
--               cancelling with what happens to the money, changing the
--               deadline, and the trash.
--
-- Nothing reads these tables yet, so running this changes nothing anyone sees.
--
-- ---------------------------------------------------------------------------
-- THE OWNER READS DIRECTLY AND WRITES ONLY THROUGH FUNCTIONS
--
-- Same design as `sale_returns` (185): a layaway moves stock and holds the
-- customer's money, so every write is one function that checks the owner,
-- the paused account and the amounts in a single transaction. There is no
-- insert or update grant: a write that skips the function does not exist.
-- The select grant is not optional -- migration 108 shipped a correct policy
-- with no grant and the owner's screen read zero rows (fixed in 116).
--
-- Re-runnable: `if not exists`, `drop ... if exists`, `create or replace`.
-- Owner's quotes stay in Spanish, verbatim.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. THE LAYAWAY
--
-- `status` stores only what a person decides: `open`, `delivered`,
-- `cancelled`. «En curso», «Pagado, por entregar», «Vencido» and «Entregado en
-- parte» are DERIVED from the lines, the payments and the date, by one
-- function in `lib/` that the owner's screens and the customer's link share.
-- Storing them would mean a cron to flip «Vencido» and two copies of the same
-- fact that can disagree.
create table if not exists public.layaways (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  transaction_code text,
  deadline date not null,
  installments smallint not null default 1 check (installments between 1 and 52),
  -- D7: optional, agreed when created, shown to the customer. Null = no retention.
  retention_percent numeric(5, 2)
    check (retention_percent is null or (retention_percent > 0 and retention_percent <= 100)),
  -- D14: a catalogue order registered as a layaway keeps its sealed prices.
  catalog_order_id uuid references public.catalog_orders (id) on delete set null,
  description text check (description is null or length(description) <= 500),
  photo_path text,
  status text not null default 'open' check (status in ('open', 'delivered', 'cancelled')),
  cancelled_at timestamptz,
  cancelled_by text check (cancelled_by is null or cancelled_by in ('client', 'business')),
  created_at timestamptz not null default now(),
  created_by uuid,
  -- Soft delete, the trash. Owner's decision of 2026-12-02: a layaway with
  -- payments goes to the trash only once cancelled (enforced in 237).
  deleted_at timestamptz,
  constraint layaways_cancel_shape check (
    (status = 'cancelled') = (cancelled_at is not null and cancelled_by is not null)
  )
);

create index if not exists layaways_owner_idx
  on public.layaways (owner_id, created_at desc) where deleted_at is null;
create index if not exists layaways_client_idx
  on public.layaways (client_id, created_at desc) where deleted_at is null;
create index if not exists layaways_transaction_code_idx
  on public.layaways (transaction_code);

-- The same code generator as sales and movements (147): one namespace, so a
-- code read aloud at the counter never names two things.
drop trigger if exists layaway_takes_code on public.layaways;
create trigger layaway_takes_code
  before insert on public.layaways
  for each row execute function public.asignar_codigo_de_venta();

-- ---------------------------------------------------------------------------
-- 2. ITS PRODUCTS
--
-- Every figure is FROZEN at insert, like `sale_lines` (CLAUDE.md, «UNA CIFRA
-- DEL PASADO NO SE CALCULA CON DATOS DE HOY»): name, price, promotion and
-- cost. A product edited or deleted later does not change what was agreed.
create table if not exists public.layaway_lines (
  id uuid primary key default gen_random_uuid(),
  layaway_id uuid not null references public.layaways (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  name text not null check (btrim(name) <> '' and length(name) <= 120),
  quantity numeric(14, 3) not null check (quantity > 0 and quantity <= 1e9),
  unit_price numeric(14, 4) not null check (unit_price >= 0 and unit_price <= 1e11),
  currency text not null check (currency in ('USD', 'EUR', 'COP')),
  tier text check (tier is null or tier in ('retail', 'wholesale')),
  list_price numeric(14, 4),
  promo_percent numeric(5, 2),
  unit_cost numeric(14, 4),
  supplier text,
  catalog_order_item_id uuid references public.catalog_order_items (id) on delete set null,
  -- What this line took off the shelf when it was set aside. NULL = it moved
  -- no stock (no product, or a product with no counted quantity). Same
  -- meaning as `sale_lines.stock_taken` (163), and the same reason it is not
  -- `quantity`: a clamp without memory cannot be undone exactly.
  stock_taken numeric(14, 3),
  -- Set by 237. A delivered line became a sale; a released one gave its stock back.
  delivered_at timestamptz,
  sale_id uuid references public.sales (id) on delete set null,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  constraint layaway_lines_promo_shape check (
    (promo_percent is null and list_price is null)
    or (promo_percent > 0 and promo_percent <= 90 and list_price > 0 and list_price >= unit_price)
  ),
  constraint layaway_lines_one_end check (not (delivered_at is not null and released_at is not null))
);

create index if not exists layaway_lines_layaway_idx on public.layaway_lines (layaway_id);
create index if not exists layaway_lines_product_idx
  on public.layaway_lines (product_id) where product_id is not null;

-- A product of another business on a layaway would move that business's
-- stock. Same guard as `sale_lines_producto_propio` (124).
create or replace function public.layaway_lines_own_product()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_layaway_owner uuid;
  v_product_owner uuid;
begin
  if new.product_id is null then
    return new;
  end if;
  select owner_id into v_layaway_owner from public.layaways where id = new.layaway_id;
  select owner_id into v_product_owner from public.products where id = new.product_id;
  if v_product_owner is distinct from v_layaway_owner then
    raise exception 'producto_de_otro_negocio' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists layaway_lines_own_product on public.layaway_lines;
create trigger layaway_lines_own_product
  before insert or update on public.layaway_lines
  for each row execute function public.layaway_lines_own_product();

-- ---------------------------------------------------------------------------
-- 3. THE RESERVATION
--
-- D4: setting a product aside takes it off the shelf at once, so the
-- catalogue stops offering units that are already promised. Without this the
-- same pair of shoes is sold to someone else while the first customer is
-- still paying, and nothing warns anyone.
--
-- A copy of `apply_sale_line_stock` (163), on purpose and not a shared
-- function: that one writes `sale_lines.stock_taken`, this one
-- `layaway_lines.stock_taken`. Same rules: lock the product row, never invent
-- a quantity for a product that has none (107: a 0 switches it off in the
-- public catalogue), and clamp at what is there. The screen warns BEFORE
-- saving when there is not enough (owner's decision D4); the clamp is the
-- floor, not the policy.
create or replace function public.apply_layaway_line_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_available numeric(14, 3);
  v_taken numeric(14, 3);
begin
  if new.product_id is null then
    return new;
  end if;

  select stock_opening into v_available
  from public.products
  where id = new.product_id
  for update;

  if v_available is null then
    return new;
  end if;

  v_taken := least(new.quantity, v_available);

  update public.products
     set stock_opening = v_available - v_taken,
         updated_at = now()
   where id = new.product_id;

  update public.layaway_lines
     set stock_taken = v_taken
   where id = new.id;

  return new;
end;
$$;

drop trigger if exists layaway_line_takes_stock on public.layaway_lines;
create trigger layaway_line_takes_stock
  after insert on public.layaway_lines
  for each row execute function public.apply_layaway_line_stock();

-- ---------------------------------------------------------------------------
-- 4. THE INSTALLMENT CALENDAR, STORED
--
-- Not derived from a formula like the fiado's (`lib/cuotas.ts`, creation +
-- term × k ÷ n). Changing the deadline (frame 27, owner-approved) would move
-- every date with that formula, the paid ones included. So the calendar is
-- written when it is decided, one row per installment AND per currency (D10:
-- dollars and euros in one layaway; each currency is split on its own), and a
-- change of deadline supersedes the pending rows instead of rewriting them.
-- Which ones are covered is derived from the payments, in `lib/`, like the
-- fiado's table.
create table if not exists public.layaway_installments (
  id uuid primary key default gen_random_uuid(),
  layaway_id uuid not null references public.layaways (id) on delete cascade,
  number smallint not null check (number between 1 and 52),
  due_date date not null,
  currency text not null check (currency in ('USD', 'EUR', 'COP')),
  amount numeric(14, 2) not null check (amount > 0 and amount <= 1e11),
  superseded_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists layaway_installments_live_unique
  on public.layaway_installments (layaway_id, number, currency) where superseded_at is null;
create index if not exists layaway_installments_layaway_idx
  on public.layaway_installments (layaway_id);

-- ---------------------------------------------------------------------------
-- 5. THE PAYMENTS
--
-- One currency per payment (D10b). What the shopkeeper TYPED is kept next to
-- what it converted to (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL
-- TENDERO»): `entry_currency`/`entry_amount`, and the rate sealed by the
-- server, like `sale_payments`.
create table if not exists public.layaway_payments (
  id uuid primary key default gen_random_uuid(),
  layaway_id uuid not null references public.layaways (id) on delete cascade,
  currency text not null check (currency in ('USD', 'EUR', 'COP')),
  amount numeric(14, 4) not null check (amount > 0 and amount <= 1e11),
  entry_currency text check (entry_currency is null or entry_currency in ('VES', 'USD', 'EUR', 'COP')),
  entry_amount numeric(14, 4) check (entry_amount is null or entry_amount > 0),
  rate_used numeric(18, 8) check (rate_used is null or rate_used > 0),
  payment_method text check (
    payment_method is null or payment_method in (
      'mobile_payment', 'cash', 'card', 'biopago', 'bank_transfer', 'binance_usdt',
      'zelle', 'paypal', 'zinli', 'nequi', 'qr', 'other'
    )
  ),
  photo_path text,
  description text check (description is null or length(description) <= 500),
  -- The payment made when the layaway was created («Al apartar»).
  is_initial boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid
);

create index if not exists layaway_payments_layaway_idx
  on public.layaway_payments (layaway_id, created_at);

-- NO PAYING MORE THAN WHAT IS LEFT, enforced where it is stored. Owner's
-- decision D9 (2026-11-30): «como hoy, no se deja abonar de más», with the
-- change given by the shopkeeper outside the app. The screen refuses first;
-- this is the hard stop for a stale tab or a repeated request (CLAUDE.md asks
-- for one where money is saved, not only on the screen). Per currency, since
-- dollars never pay euros. Half a cent of tolerance, the same `HOLGURA` as the
-- abono (`lib/abonos/reparto.ts`).
create or replace function public.layaway_payment_within_remaining()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_total numeric;
  v_paid numeric;
begin
  select status into v_status from public.layaways where id = new.layaway_id for update;
  if v_status is distinct from 'open' then
    raise exception 'apartado_cerrado' using errcode = 'P0001';
  end if;

  select coalesce(sum(round(quantity * unit_price, 2)), 0) into v_total
  from public.layaway_lines
  where layaway_id = new.layaway_id and currency = new.currency;

  if v_total = 0 then
    raise exception 'moneda_sin_productos' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into v_paid
  from public.layaway_payments
  where layaway_id = new.layaway_id and currency = new.currency;

  if v_paid + new.amount - v_total > 0.005 then
    raise exception 'abono_excede_lo_que_falta' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists layaway_payment_within_remaining on public.layaway_payments;
create trigger layaway_payment_within_remaining
  before insert on public.layaway_payments
  for each row execute function public.layaway_payment_within_remaining();

-- ---------------------------------------------------------------------------
-- 6. THE DEADLINE HISTORY
--
-- Frame 27b: the detail keeps the previous date and the reason. Written by 237.
create table if not exists public.layaway_deadline_changes (
  id uuid primary key default gen_random_uuid(),
  layaway_id uuid not null references public.layaways (id) on delete cascade,
  previous_deadline date not null,
  new_deadline date not null,
  installments smallint not null check (installments between 1 and 52),
  reason text check (reason is null or length(reason) <= 300),
  created_at timestamptz not null default now(),
  created_by uuid
);

create index if not exists layaway_deadline_changes_layaway_idx
  on public.layaway_deadline_changes (layaway_id, created_at);

-- ---------------------------------------------------------------------------
-- 7. THE OWNER'S SWITCH FOR THE CUSTOMER NOTICES
--
-- Owner's decision of 2026-12-02: «Debería poder apagarlas desde Mi negocio
-- con su propio botón toggle independiente al resto de las notificaciones».
-- A preference of the business, not of the plan: whether the plan includes
-- the notices is `plans.limites.layaway_whatsapp_notices` (migration 234,
-- another session), and the free trial includes them too (decision of the
-- same day), which the sending code decides from the subscription state.
-- Default on: with Max they come switched on.
alter table public.owners
  add column if not exists layaway_whatsapp_notices boolean not null default true;

comment on column public.owners.layaway_whatsapp_notices is
  'CT-186. The owner''s switch, in Mi negocio, for the WhatsApp notices of layaways to his customers. Only matters with plan Max or during the trial. Owner''s decision of 2026-12-02.';

-- ---------------------------------------------------------------------------
-- 8. READING: THE OWNER, HIS OWN ROWS, AND NOTHING FOR ANON
alter table public.layaways enable row level security;
alter table public.layaway_lines enable row level security;
alter table public.layaway_installments enable row level security;
alter table public.layaway_payments enable row level security;
alter table public.layaway_deadline_changes enable row level security;

drop policy if exists "owners read own layaways" on public.layaways;
create policy "owners read own layaways" on public.layaways
  for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists "owners read own layaway lines" on public.layaway_lines;
create policy "owners read own layaway lines" on public.layaway_lines
  for select to authenticated
  using (exists (select 1 from public.layaways l where l.id = layaway_id and l.owner_id = auth.uid()));

drop policy if exists "owners read own layaway installments" on public.layaway_installments;
create policy "owners read own layaway installments" on public.layaway_installments
  for select to authenticated
  using (exists (select 1 from public.layaways l where l.id = layaway_id and l.owner_id = auth.uid()));

drop policy if exists "owners read own layaway payments" on public.layaway_payments;
create policy "owners read own layaway payments" on public.layaway_payments
  for select to authenticated
  using (exists (select 1 from public.layaways l where l.id = layaway_id and l.owner_id = auth.uid()));

drop policy if exists "owners read own layaway deadline changes" on public.layaway_deadline_changes;
create policy "owners read own layaway deadline changes" on public.layaway_deadline_changes
  for select to authenticated
  using (exists (select 1 from public.layaways l where l.id = layaway_id and l.owner_id = auth.uid()));

grant select on public.layaways to authenticated;
grant select on public.layaway_lines to authenticated;
grant select on public.layaway_installments to authenticated;
grant select on public.layaway_payments to authenticated;
grant select on public.layaway_deadline_changes to authenticated;

revoke all on public.layaways from anon;
revoke all on public.layaway_lines from anon;
revoke all on public.layaway_installments from anon;
revoke all on public.layaway_payments from anon;
revoke all on public.layaway_deadline_changes from anon;

-- ---------------------------------------------------------------------------
-- 9. CREATING A LAYAWAY
--
-- Prices, promotions, costs and the sealed rate are worked out by the server
-- action, with the same code as the sale, and arrive here already resolved.
-- This function guards what the database can guard by itself: whose
-- customer, a paused account, the walk-in customer, the deadline, that the
-- calendar adds up to what is left, and the payment ceiling (its trigger).
--
-- `p_lines`: [{product_id, name, quantity, unit_price, currency, tier,
--   list_price, promo_percent, unit_cost, supplier, catalog_order_item_id}]
-- `p_installment_rows`: [{number, due_date, currency, amount}]
-- `p_initial_payment`: null or {currency, amount, entry_currency,
--   entry_amount, rate_used, payment_method, photo_path, description}
drop function if exists public.create_layaway(uuid, date, int, numeric, text, text, uuid, jsonb, jsonb, jsonb);
create function public.create_layaway(
  p_client_id uuid,
  p_deadline date,
  p_installments int,
  p_retention_percent numeric,
  p_description text,
  p_photo_path text,
  p_catalog_order_id uuid,
  p_lines jsonb,
  p_installment_rows jsonb,
  p_initial_payment jsonb
)
returns table (layaway_id uuid, transaction_code text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  -- The OUT names above are also column names (`layaway_lines.layaway_id`,
  -- `layaways.transaction_code`). Without the line above every query below
  -- that names them fails with «column reference is ambiguous».
  v_owner uuid := auth.uid();
  v_layaway public.layaways%rowtype;
  v_line jsonb;
  v_row jsonb;
  v_currency text;
  v_total numeric;
  v_paid numeric;
  v_planned numeric;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  -- Whose customer, explicitly: the rule of CLAUDE.md for every id that
  -- arrives from the browser. And never the walk-in customer: a layaway needs
  -- someone to remind and to give the money back to (frame 1b).
  perform 1 from public.clients
   where id = p_client_id and owner_id = v_owner and trashed_at is null and not is_walk_in;
  if not found then
    raise exception 'cliente_no_valido' using errcode = 'P0001';
  end if;

  if p_catalog_order_id is not null then
    perform 1 from public.catalog_orders where id = p_catalog_order_id and owner_id = v_owner;
    if not found then
      raise exception 'pedido_no_valido' using errcode = 'P0001';
    end if;
  end if;

  -- A loose floor on purpose: the database clock is UTC, and at 9 p.m. in
  -- Venezuela it is already tomorrow there, so «after today» is checked by
  -- the server action in the business's own zone. This only refuses a date
  -- that is in the past everywhere.
  if p_deadline is null or p_deadline < current_date then
    raise exception 'fecha_limite_no_valida' using errcode = 'P0001';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 60 then
    raise exception 'productos_no_validos' using errcode = 'P0001';
  end if;

  insert into public.layaways (
    owner_id, client_id, deadline, installments, retention_percent,
    catalog_order_id, description, photo_path, created_by
  )
  values (
    v_owner, p_client_id, p_deadline, coalesce(p_installments, 1), p_retention_percent,
    p_catalog_order_id, nullif(btrim(p_description), ''), p_photo_path, v_owner
  )
  returning * into v_layaway;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    insert into public.layaway_lines (
      layaway_id, product_id, name, quantity, unit_price, currency, tier,
      list_price, promo_percent, unit_cost, supplier, catalog_order_item_id
    )
    values (
      v_layaway.id,
      nullif(v_line->>'product_id', '')::uuid,
      v_line->>'name',
      (v_line->>'quantity')::numeric,
      (v_line->>'unit_price')::numeric,
      v_line->>'currency',
      v_line->>'tier',
      (v_line->>'list_price')::numeric,
      (v_line->>'promo_percent')::numeric,
      (v_line->>'unit_cost')::numeric,
      v_line->>'supplier',
      nullif(v_line->>'catalog_order_item_id', '')::uuid
    );
  end loop;

  if p_initial_payment is not null and jsonb_typeof(p_initial_payment) = 'object' then
    insert into public.layaway_payments (
      layaway_id, currency, amount, entry_currency, entry_amount, rate_used,
      payment_method, photo_path, description, is_initial, created_by
    )
    values (
      v_layaway.id,
      p_initial_payment->>'currency',
      (p_initial_payment->>'amount')::numeric,
      p_initial_payment->>'entry_currency',
      (p_initial_payment->>'entry_amount')::numeric,
      (p_initial_payment->>'rate_used')::numeric,
      p_initial_payment->>'payment_method',
      p_initial_payment->>'photo_path',
      p_initial_payment->>'description',
      true,
      v_owner
    );
  end if;

  if p_installment_rows is not null and jsonb_typeof(p_installment_rows) = 'array' then
    for v_row in select * from jsonb_array_elements(p_installment_rows) loop
      insert into public.layaway_installments (layaway_id, number, due_date, currency, amount)
      values (
        v_layaway.id,
        (v_row->>'number')::smallint,
        (v_row->>'due_date')::date,
        v_row->>'currency',
        (v_row->>'amount')::numeric
      );
    end loop;
  end if;

  -- THE CALENDAR ADDS UP TO WHAT IS LEFT, per currency. A calendar that sums
  -- to less would show the customer «Falta $0» on a layaway still owed; one
  -- that sums to more would remind him of money he does not need to pay.
  -- Nothing would error: the reminders would just say the wrong amount.
  for v_currency in select distinct currency from public.layaway_lines where layaway_id = v_layaway.id loop
    select coalesce(sum(round(quantity * unit_price, 2)), 0) into v_total
      from public.layaway_lines where layaway_id = v_layaway.id and currency = v_currency;
    select coalesce(sum(amount), 0) into v_paid
      from public.layaway_payments where layaway_id = v_layaway.id and currency = v_currency;
    select coalesce(sum(amount), 0) into v_planned
      from public.layaway_installments
     where layaway_id = v_layaway.id and currency = v_currency and superseded_at is null;
    if abs((v_total - v_paid) - v_planned) > 0.01 then
      raise exception 'cuotas_no_cuadran' using errcode = 'P0001';
    end if;
  end loop;

  return query select v_layaway.id, v_layaway.transaction_code;
end;
$$;

revoke execute on function public.create_layaway(uuid, date, int, numeric, text, text, uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.create_layaway(uuid, date, int, numeric, text, text, uuid, jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. A PAYMENT
--
-- Returns whether the layaway is now paid in every currency, which is what
-- decides the «Pagado, por entregar» state and the `layaway_ready_for_pickup`
-- message (T3).
drop function if exists public.add_layaway_payment(uuid, text, numeric, text, numeric, numeric, text, text, text);
create function public.add_layaway_payment(
  p_layaway_id uuid,
  p_currency text,
  p_amount numeric,
  p_entry_currency text,
  p_entry_amount numeric,
  p_rate_used numeric,
  p_payment_method text,
  p_photo_path text,
  p_description text
)
returns table (payment_id uuid, fully_paid boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_owner uuid := auth.uid();
  v_payment_id uuid;
  v_pending int;
begin
  if v_owner is null then
    raise exception 'sin_sesion' using errcode = 'P0001';
  end if;
  if not public.owner_puede_escribir(v_owner) then
    raise exception 'cuenta_pausada' using errcode = 'P0001';
  end if;

  perform 1 from public.layaways
   where id = p_layaway_id and owner_id = v_owner and deleted_at is null;
  if not found then
    raise exception 'apartado_no_encontrado' using errcode = 'P0001';
  end if;

  insert into public.layaway_payments (
    layaway_id, currency, amount, entry_currency, entry_amount, rate_used,
    payment_method, photo_path, description, created_by
  )
  values (
    p_layaway_id, p_currency, p_amount, p_entry_currency, p_entry_amount, p_rate_used,
    p_payment_method, p_photo_path, nullif(btrim(p_description), ''), v_owner
  )
  returning id into v_payment_id;

  -- Currencies with something still to pay, half a cent of tolerance.
  select count(*) into v_pending
  from (
    select l.currency,
           sum(round(l.quantity * l.unit_price, 2)) as total,
           coalesce((select sum(p.amount) from public.layaway_payments p
                     where p.layaway_id = p_layaway_id and p.currency = l.currency), 0) as paid
    from public.layaway_lines l
    where l.layaway_id = p_layaway_id
    group by l.currency
  ) t
  where t.total - t.paid > 0.005;

  return query select v_payment_id, v_pending = 0;
end;
$$;

revoke execute on function public.add_layaway_payment(uuid, text, numeric, text, numeric, numeric, text, text, text) from public, anon;
grant execute on function public.add_layaway_payment(uuid, text, numeric, text, numeric, numeric, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- The ledger. The description is read by the owner during the parity check,
-- so it stays in Spanish (CLAUDE.md).
insert into public.schema_migrations (key, description)
values (
  '236_layaways',
  'CT-186, apartado / plan separe, etapa 1: tablas layaways, layaway_lines, layaway_installments, layaway_payments y layaway_deadline_changes; la reserva de inventario al apartar; owners.layaway_whatsapp_notices (el interruptor de Mi negocio); y las funciones create_layaway y add_layaway_payment. El dueño lee sus filas y escribe solo por las funciones. Un apartado no escribe en movements: no es deuda (decisión del dueño D1, 2026-11-30). Nada lo lee todavía, así que correrla no cambia nada visible.'
)
on conflict (key) do nothing;
