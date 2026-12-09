-- ENVIRONMENT: run in DEV first (vzqppwrwnmlbrxizskdh). Production (rabmiyqodnvnrwiartuj)
-- comes later, with its own green light. Needs 234 (the Max plan) to have run first.
-- Re-runnable: functions are `create or replace` with unchanged signatures, the trigger is
-- dropped and recreated, every check on `position` is dropped by lookup before the new one
-- is added, `on conflict` on the ledger.
--
-- ===========================================================================
-- 235: HOW MANY PHOTOS A PRODUCT TAKES DEPENDS ON THE PLAN
--
-- Owner's decision of 2026-12-02: Max takes up to 5 photos per product, Pro 1. On
-- 2026-12-03: the free trial and the Free plan take 1 as well («1, como Pro»).
-- Until now every plan took 2 (migration 208, `check (position = 1)`).
--
-- The cover lives in `products.photo_path`, so the cap on THIS table is the plan's cap
-- minus one: Max writes positions 1 to 4, Pro writes nothing here at all.
--
-- WHY A TRIGGER AND NOT A CHECK. A check cannot read the plan. And the database has to
-- know, not only the server action: the shopkeeper's own session can insert into this
-- table directly (204 grants it, under RLS), so a cap that lives only in the action is one
-- request to the Data API away from being ignored -- the exact hole 208 closed.
--
-- ONE FUNCTION DECIDES THE CAP, FOR BOTH SIDES. `product_photo_cap(owner)` is what the
-- trigger reads, and `my_product_photo_cap()` hands the same number to the server action
-- (`lib/products/photos.ts`). They cannot disagree about a plan.
--
-- WHAT COUNTS AS MAX: the subscription is `activa` and its limits say 5. A trial (`demo`),
-- a blocked or a cancelled subscription gets 1, whatever its plan_code. The limit is read
-- from the subscription's own copy first (057: limits are copied when contracted, so a
-- later catalogue change does not move a paying business mid-period), then from the
-- catalogue row of its plan, then 1. A business with no subscription row gets 1.
--
-- NOBODY'S PHOTOS ARE DELETED, including a business going down from Max to Pro: only
-- INSERT (and an UPDATE that moves a row) is checked, never the rows already there, and a
-- DELETE is never refused. Owner's decision of 2026-12-02, the same as 2026-11-15
-- («dejárselas»): what was uploaded stays; the business just cannot add another photo
-- until the product is under its cap. The save in `app/(app)/productos/actions.ts` never
-- rewrites the rows of a product over its cap, so keeping them never meets this trigger.
--
-- ---------------------------------------------------------------------------
-- ORDER IN PRODUCTION: THIS MIGRATION GOES AFTER THE CODE, NOT BEFORE IT -- the same
-- departure from deploy step 1 as 208, for the same reason: pick the mild failure.
--
--   - MIGRATION FIRST, OLD CODE STILL LIVE: the old save rewrites the photo rows of any
--     product within the old cap of two (delete, then insert at position 1). A Pro product
--     with 2 photos is within that old cap, so its next save deletes its second photo and
--     this trigger refuses to put it back. It loses the photo on a save that only changed
--     a price.
--   - CODE FIRST, 208 STILL LIVE: nothing is lost. The new code asks
--     `my_product_photo_cap()`, which does not exist yet; it falls back to 1, which 208
--     also allows, and it never rewrites a product over its cap. Max simply cannot add a
--     third photo for those minutes -- and nobody has Max before /admin gives it.
--
-- So: code to `main`, then this file, in the same window. To be proposed to the owner at
-- launch, like 208's.
-- ===========================================================================

begin;

-- ── The cap, for any business ─────────────────────────────────────────────
create or replace function public.product_photo_cap(p_owner uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  -- 1 to 5: the table holds at most 4 extras besides the cover, whatever a limit says.
  select least(5, greatest(1, coalesce(
    (
      select case
        when s.estado = 'activa' then coalesce(
          (s.limites ->> 'photos_per_product')::integer,
          (p.limites ->> 'photos_per_product')::integer
        )
      end
      from public.subscriptions s
      left join public.plans p on p.code = s.plan_code
      where s.owner_id = p_owner
    ),
    1
  )));
$$;

-- Not for the browser: it answers for any owner id, so it would tell anybody which plan
-- another business has. The trigger and `my_product_photo_cap` reach it as its owner.
revoke all on function public.product_photo_cap(uuid) from public, anon, authenticated;

comment on function public.product_photo_cap(uuid) is
  'How many photos (cover included) a product of this business may have: photos_per_product of an active subscription (its own copy, then the catalogue), 1 otherwise. Max 5, Pro / Free / trial 1. Migration 235.';

-- ── The same cap, for the signed-in shopkeeper ────────────────────────────
create or replace function public.my_product_photo_cap()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select public.product_photo_cap(auth.uid());
$$;

revoke all on function public.my_product_photo_cap() from public, anon;
grant execute on function public.my_product_photo_cap() to authenticated;

comment on function public.my_product_photo_cap() is
  'product_photo_cap for auth.uid(): what the product form and the save action read. Migration 235.';

-- ── The trigger ────────────────────────────────────────────────────────────
create or replace function public.product_photos_enforce_plan_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_cap integer;
begin
  select p.owner_id into v_owner from public.products p where p.id = new.product_id;
  v_cap := public.product_photo_cap(v_owner);
  -- Position 0 is the cover (products.photo_path), so positions 1 .. cap-1 fit here.
  if new.position >= v_cap then
    raise exception 'product_photos: position % is over the plan cap of % photos', new.position, v_cap
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists product_photos_enforce_plan_cap on public.product_photos;
create trigger product_photos_enforce_plan_cap
  before insert or update of position, product_id on public.product_photos
  for each row
  execute function public.product_photos_enforce_plan_cap();

-- ── The fixed range, back from 204 ─────────────────────────────────────────
-- 208's `position = 1` would refuse Max's positions 2 to 4, so it goes; what stays fixed
-- is what the table can ever hold, 1 to 4. VALID this time: every row ever written is in
-- that range (204's check held from the first insert, 208's was narrower).
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.product_photos'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%position%'
  loop
    execute format('alter table public.product_photos drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.product_photos
  add constraint product_photos_position_range check (position between 1 and 4);

comment on table public.product_photos is
  'Photos 2 to 5 of a product (positions 1-4); the cover stays in products.photo_path. How many a business may add depends on its plan since 2026-12-03 (migration 235): Max up to 5 photos, Pro / Free / trial 1, so none here. Rows above the cap are kept, never deleted.';

insert into public.schema_migrations (key, description)
values (
  '235_product_photos_cap_by_plan',
  'El tope de fotos por producto depende del plan (decisión del dueño del 2026-12-02): Max hasta 5, Pro, Free y la prueba 1. Un disparador en product_photos lo hace cumplir también ante una petición directa, y my_product_photo_cap() le da la misma cifra al servidor. No borra fotos de nadie, tampoco al bajar de Max a Pro. En producción va DESPUÉS del código, no antes.'
)
on conflict (key) do nothing;

commit;
