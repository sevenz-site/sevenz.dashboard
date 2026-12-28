-- 295 · Push: a product at or below the «por agotarse» number notifies on EVERY decrease (MS-5).
--
-- Owner's request of 2026-12-27, after seeing the first notice arrive on a real phone: «el aviso
-- debe llegar también cuando el producto se venda y la cantidad se mantenga por debajo del número
-- que pidió el usuario (…) el app debe avisar al quedar 5, 4, 3, 2, 1 y 0 con cada descuento del
-- inventario».
--
-- IT DISPLACES his decision of 2026-12-22, «solo la primera vez» (header of 291): one notice when
-- the number was crossed, and none again until a restock. The reason behind that one still stands
-- as the cost of this one: a shop with many low products rings with every sale. The stock switch
-- of each phone (push_subscriptions.stock_alerts) turns these off without losing the others.
--
-- WHAT RINGS NOW: the stock went DOWN and what is left is at or below the number.
--   · 5 → 4 → 3 rings each time; one sale of two units (5 → 3) rings once, with 3.
--   · A restock, even a small one (0 → 2), a return or a deleted sale rings nothing: it goes up.
--   · Already at 0 it does not ring again.
--   · With the number at 0 («no me avises») nothing rings, as before.
-- The bell and the notices for a raised number in Reportes do not change.
--
-- `clock_timestamp()` AND NOT `now()`: now() is the instant of the TRANSACTION, so two lines of
-- the same product in one sale left two events with the same created_at. The app keeps only the
-- newest event of each product per run; on a tie it could keep «quedan 2», find the product at 0
-- and drop it, and the «se agotó» was lost.
--
-- `current_quantity` IN THE CLAIM: the notice says what is left when it is sent. Without it, a
-- product that went to 2 and was restocked to 4 within the minute would say «Quedan 2».
--
-- Works with the code from before it, which ignores the new field. Re-runnable: both functions
-- keep their signature, so `create or replace` replaces them; triggers and grants stay.

begin;

do $$
begin
  if to_regclass('public.push_stock_events') is null then
    raise exception '295 necesita la 291: córrela primero.';
  end if;
end;
$$;

create or replace function public.products_push_stock_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_threshold integer;
  v_new text;
begin
  -- Never breaks the write: a sale must not fail because a notice could not be queued.
  begin
    if old.stock_opening is null or new.stock_opening is null
       or old.trashed_at is not null or new.trashed_at is not null then
      return null;
    end if;
    -- Only a decrease, and only from something: at 0 it was already announced.
    if new.stock_opening >= old.stock_opening or old.stock_opening <= 0 then
      return null;
    end if;
    select o.low_stock_threshold into v_threshold from public.owners o where o.id = new.owner_id;
    v_new := public.stock_notice_kind(new.stock_opening, new.trashed_at, v_threshold);
    if v_new is not null then
      insert into public.push_stock_events (owner_id, product_id, kind, quantity, threshold, created_at)
      values (new.owner_id, new.id, v_new, new.stock_opening, v_threshold, clock_timestamp());
    end if;
  exception when others then
    raise warning 'push stock event for product % failed: %', new.id, sqlerrm;
  end;
  return null;
end;
$fn$;
revoke execute on function public.products_push_stock_event() from public, anon, authenticated;

create or replace function public.push_stock_claim(p_limit integer default 200)
returns setof jsonb
language plpgsql
security definer
set search_path = public
as $fn$
begin
  return query
  with picked as (
    select e.id
      from public.push_stock_events e
     where e.sent_at is null
       -- A notice a day late says something that may no longer be true.
       and e.created_at > now() - interval '1 day'
       and (e.claimed_at is null or e.claimed_at < now() - interval '10 minutes')
     order by e.created_at
     limit greatest(1, least(coalesce(p_limit, 200), 500))
     for update skip locked
  ), taken as (
    update public.push_stock_events e
       set claimed_at = now()
      from picked
     where e.id = picked.id
    returning e.*
  )
  select jsonb_build_object(
    'id', t.id,
    'owner_id', t.owner_id,
    'product_id', t.product_id,
    'kind', t.kind,
    'quantity', t.quantity,
    'current_quantity', p.stock_opening,
    'product_name', p.name,
    'current_kind', public.stock_notice_kind(p.stock_opening, p.trashed_at, o.low_stock_threshold),
    'business_name', o.business_name,
    'country', o.country,
    'paused', not public.owner_puede_escribir(o.id)
  )
  from taken t
  join public.products p on p.id = t.product_id
  join public.owners o on o.id = t.owner_id
  order by t.created_at;
end;
$fn$;
revoke execute on function public.push_stock_claim(integer) from public, anon, authenticated;
grant execute on function public.push_stock_claim(integer) to service_role;

insert into public.schema_migrations (key, description)
values (
  '295_push_stock_every_decrease',
  'MS-5: el aviso push de inventario sale con cada descuento mientras quede en el número de «por agotarse» o por debajo (5, 4, 3, 2, 1 y 0), y ya no solo la primera vez. Decisión del dueño del 2026-12-27, que desplaza la del 2026-12-22. Necesita la 291.'
)
on conflict (key) do nothing;

commit;
