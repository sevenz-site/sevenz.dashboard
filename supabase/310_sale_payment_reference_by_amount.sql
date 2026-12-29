-- 310 · EACH CAPTURE'S REFERENCE ON THE PAYMENT IT PAID (MS-58, owner's decision of 2026-12-29).
--
-- The owner's ron of 2026-12-29: two payment captures for one sale. He decided that the chat asks
-- «¿Sumo los dos pagos o tomo uno?», and «Sumar los dos» saves TWO payments, each with its own
-- bolívares. Migration 308 writes one reference, on the sale's first payment, so the second
-- capture's reference was lost, and V12 («esa captura ya está en otra venta») could never warn
-- about it if the client forwarded it again for another sale.
--
-- A direct update cannot do it: migration 180 refuses any edit of a saved sale's payments made by
-- the `authenticated` role («Una venta no se puede editar»), measured in DEV on 2026-12-29. Like
-- 308, this is a security definer function that writes the reference and nothing else.
--
-- WHAT IT ADDS, and nothing else:
--   · `set_my_sale_payment_reference_by_amount(sale, entry_amount, reference)`: writes the
--     reference on the sale's payment that received those bolívares and has no reference yet. The
--     sale's payments are inserted in one transaction, so their order is not a way to find them;
--     their bolívares are. Two captures of the same amount take one payment each, because a
--     payment that already holds a reference is skipped. Never overwrites a reference.
--
-- OWNER ONLY, like 308: `sales.owner_id = auth.uid()`.
--
-- Safe to re-run: the function is dropped by its one signature before it is created.

drop function if exists public.set_my_sale_payment_reference_by_amount(uuid, numeric, text);
create function public.set_my_sale_payment_reference_by_amount(p_sale uuid, p_entry_amount numeric, p_reference text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_id uuid;
begin
  if v_ref is null or length(v_ref) > 40 or p_entry_amount is null then
    return false;
  end if;
  select p.id into v_id
    from public.sale_payments p
    join public.sales s on s.id = p.sale_id
   where p.sale_id = p_sale
     and s.owner_id = auth.uid()
     and p.entry_currency = 'VES'
     and abs(p.entry_amount - p_entry_amount) < 0.00005
     and p.reference is null
   order by p.created_at, p.id
   limit 1;
  if v_id is null then
    return false;
  end if;
  update public.sale_payments set reference = v_ref where id = v_id;
  return true;
end;
$$;

revoke all on function public.set_my_sale_payment_reference_by_amount(uuid, numeric, text) from public, anon;
grant execute on function public.set_my_sale_payment_reference_by_amount(uuid, numeric, text) to authenticated;

insert into public.schema_migrations (key, description)
values (
  '310_sale_payment_reference_by_amount',
  'Chat de ventas (MS-58, decisión del dueño del 2026-12-29, «Sumar los dos»): set_my_sale_payment_reference_by_amount escribe la referencia de cada captura en el pago de la venta que recibió esos bolívares, si todavía no tiene referencia. Así una venta con dos capturas guarda las dos referencias y el aviso de captura repetida (V12) funciona con las dos. Solo ventas del dueño de la sesión (auth.uid()); nunca reescribe una referencia.'
)
on conflict (key) do nothing;
