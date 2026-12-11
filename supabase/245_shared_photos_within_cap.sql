-- ENVIRONMENT: run in DEV first (vzqppwrwnmlbrxizskdh). Production (rabmiyqodnvnrwiartuj)
-- comes later, with its own green light. Needs 235 (`product_photo_cap`) to have run first.
-- Re-runnable: one function, `create or replace` with its signature and return type
-- unchanged, grants re-applied, `on conflict` on the ledger.
--
-- ===========================================================================
-- 245: THE CUSTOMER SEES ONLY THE PHOTOS THE PLAN ALLOWS
--
-- Owner's decision of 2026-12-09, in the layaway session: «Se desactiva lo que habilita max,
-- dejan de salir avisos, si subió más de una foto por producto, el resto de fotos se ven
-- blurred y el cliente solo puede ver 1 foto». And for products that kept two photos from
-- before the plans (migration 208, every plan took 2 until 2026-12-02): «También borrosa».
-- One rule for everybody: without Max, the customer sees the cover and nothing else.
--
-- NOTHING IS DELETED. 235 keeps every uploaded photo; this only stops handing the ones over
-- the cap to the customer. Back on Max, they come back by themselves, because nothing about
-- them changed.
--
-- THE SERVER DECIDES, NOT THE PAGE. Blurring or hiding them in the public page would still
-- send their paths to the browser. This function is the only door through which the
-- customer gets the extra photos (`app/c/[token]/[productId]/page.tsx`; the catalogue and
-- `get_shared_product` only return the cover), so cutting them here is enough.
--
-- THE RULE, AND THE OWNER'S SIDE USES THE SAME ONE. Counting the cover as 0 and the extras
-- in position order as 1, 2, ..., a photo is visible while that number is below
-- `product_photo_cap(owner)` -- the same function the upload trigger reads. With Max (5) all
-- of them; with anything else (1) only the cover. The owner's form blurs exactly the ones
-- this function leaves out: `isPhotoHiddenFromCustomer` in `lib/products/photos.ts`, fed by
-- `my_product_photo_cap()`, which calls the same function. Counted by ORDER and not by the
-- stored `position` on purpose: removing a cover leaves a gap (positions 2, 3, 4, no 1), and
-- counting by order is what the owner's list does.
--
-- WHAT IT DOES NOT COVER, said so nobody takes it for a guarantee: the photo bucket is public
-- (084: «despublicar quita la foto del catálogo, no de internet»), so a customer who already
-- opened a hidden photo's URL can open it again. The path has a random UUID in it; it cannot
-- be guessed, only remembered.
--
-- ORDER IN PRODUCTION: either way. The signature does not change, so the live code calls it
-- the same before and after. Run it in the same window as the code that blurs the photos on
-- the owner's side, so the customer does not lose photos the owner still sees as normal.
-- ===========================================================================

begin;

create or replace function public.get_shared_product_photos(p_token text, p_product_id uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_cap integer;
begin
  -- Same door as the product page, so the same visibility: wrong token, another
  -- business's product, trashed or unpublished -> nothing. Unchanged from 204.
  if public.get_shared_product(p_token, p_product_id) is null then
    return '[]'::json;
  end if;

  select p.owner_id into v_owner from public.products p where p.id = p_product_id;
  v_cap := public.product_photo_cap(v_owner);

  -- The cover is photo 0 of the cap, so the extras that fit are `cap - 1`.
  return coalesce(
    (select json_agg(x.path order by x.position)
       from (
         select pp.path,
                pp.position,
                row_number() over (order by pp.position) as n
           from public.product_photos pp
          where pp.product_id = p_product_id
       ) x
      where x.n < v_cap),
    '[]'::json
  );
end;
$$;
revoke execute on function public.get_shared_product_photos(text, uuid) from public;
grant execute on function public.get_shared_product_photos(text, uuid) to anon, authenticated;

comment on function public.get_shared_product_photos(text, uuid) is
  'Extra photos of a product in the public catalogue, in order, cut to the owner''s plan: up to 4 with Max, none without it (product_photo_cap, migration 245). Empty unless get_shared_product would show the product. CT-171.';

insert into public.schema_migrations (key, description)
values (
  '245_shared_photos_within_cap',
  'El cliente solo ve las fotos que el plan permite (decisión del dueño del 2026-12-09): get_shared_product_photos devuelve las extra hasta el tope de product_photo_cap, así que sin Max el cliente ve solo la portada, también en productos que guardaron 2 fotos antes de los planes. No borra ninguna foto: al volver a Max se ven otra vez. Va en la misma ventana que el código que las difumina en la app del dueño.'
)
on conflict (key) do nothing;

commit;
