-- 308 · THE REFERENCE OF A PAYMENT CAPTURE, KEPT WITH THE SALE (MS-58, D84, frame B14).
--
-- Owner's proposal approved on 2026-12-28: when the assistant reads a payment capture, the form
-- warns if that reference is already in another sale of the business: «La ref. 89248772 ya está
-- en la venta de Luisa Camacho del 17 dic. Revisa que no sea la misma captura.» A WARNING, never a
-- block: one transfer can pay two sales, and the shopkeeper decides.
--
-- Until this migration a sale kept no reference, so there was nothing to compare against. The
-- worst case it guards: a client forwards yesterday's capture and walks out with a second pair of
-- shoes, and nothing in the app looks wrong.
--
-- WHAT IT ADDS, and nothing else:
--   · `sale_payments.reference`, nullable. Only the assistant's form writes it (the capture it
--     read); every other sale leaves it null, as all existing rows stay.
--   · `set_my_sale_payment_reference(sale, reference)`: writes it on the sale's first payment,
--     only for a sale of `auth.uid()`. Called after the sale is saved; if it fails the sale stands.
--   · `my_sale_payment_reference_use(reference)`: the latest live sale of `auth.uid()` holding that
--     reference, with its client's name. A reference never finds another business's sales.
--
-- OWNER ONLY, like the assistant itself (D1): both check `sales.owner_id = auth.uid()`. Employees
-- come with PL-52 and will need their own check then.
--
-- Safe to re-run: `add column if not exists`, constraint dropped before it is added, and each
-- function dropped by its one signature before it is created.

alter table public.sale_payments add column if not exists reference text;

alter table public.sale_payments drop constraint if exists sale_payments_reference_check;
alter table public.sale_payments
  add constraint sale_payments_reference_check check (reference is null or length(reference) between 1 and 40);

create index if not exists sale_payments_reference_idx
  on public.sale_payments (reference)
  where reference is not null;

drop function if exists public.set_my_sale_payment_reference(uuid, text);
create function public.set_my_sale_payment_reference(p_sale uuid, p_reference text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_id uuid;
begin
  if v_ref is null or length(v_ref) > 40 then
    return false;
  end if;
  select p.id into v_id
    from public.sale_payments p
    join public.sales s on s.id = p.sale_id
   where p.sale_id = p_sale
     and s.owner_id = auth.uid()
   order by p.created_at, p.id
   limit 1;
  if v_id is null then
    return false;
  end if;
  update public.sale_payments set reference = v_ref where id = v_id;
  return true;
end;
$$;

drop function if exists public.my_sale_payment_reference_use(text);
create function public.my_sale_payment_reference_use(p_reference text)
returns table (sale_id uuid, client_name text, is_walk_in boolean, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select s.id, c.name, coalesce(c.is_walk_in, false), s.created_at
    from public.sale_payments p
    join public.sales s on s.id = p.sale_id
    join public.clients c on c.id = s.client_id
   where p.reference = nullif(btrim(coalesce(p_reference, '')), '')
     and s.owner_id = auth.uid()
     and s.deleted_at is null
   order by s.created_at desc
   limit 1;
$$;

revoke all on function public.set_my_sale_payment_reference(uuid, text) from public, anon;
grant execute on function public.set_my_sale_payment_reference(uuid, text) to authenticated;
revoke all on function public.my_sale_payment_reference_use(text) from public, anon;
grant execute on function public.my_sale_payment_reference_use(text) to authenticated;

insert into public.schema_migrations (key, description)
values (
  '308_sale_payment_reference',
  'Chat de ventas (MS-58, D84, frame B14): sale_payments.reference guarda la referencia de la captura que leyó el asistente. set_my_sale_payment_reference la escribe en el primer pago de una venta del dueño de la sesión; my_sale_payment_reference_use dice si esa referencia ya está en otra venta viva del mismo negocio, para avisar (nunca bloquea). Solo el dueño (auth.uid()).'
)
on conflict (key) do nothing;
