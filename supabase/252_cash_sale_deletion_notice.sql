-- 252 · A deleted cash sale leaves a notice in the bell, and comes back from it (CT-105)
--
-- WHAT WAS WRONG. `eliminarVenta` leaves its trace in `movement_deletions`, one row per movement
-- the sale wrote. A cash sale writes no movement at all, so deleting one left nothing: no notice
-- in the bell, no «Restaurar», and the confirmation had to say «una vez eliminada no se puede
-- recuperar desde la app». Marta deletes a $40 cash sale by mistake and has to type it again.
--
-- THE DECISION. Owner's, 2026-10-18, when the cash-sale history was approved: «la papelera
-- aprende a restaurar ventas». Asked again on 2026-12-10 while planning employees (PL-52, D26):
-- «Ajústalo para que notifique». With employees this stops being an inconvenience and becomes
-- the gap a cashier walks through: charge $30 in cash, delete the sale, and the owner never
-- hears about it. So the notice records WHO deleted it, from the first row.
--
-- WHAT THIS ADDS.
--   · `sale_deletions`: one row per deleted sale that left no movement behind. A sale that did
--     leave movements (a fiado, saldo a favor) keeps its notice in `movement_deletions`, whose
--     «Restaurar» already revives the sale; writing both would show the same deletion twice.
--   · `deleted_by` is the session, by default, and the session cannot send another value: the
--     insert grant leaves the column out. Same idea as `movements.created_by` (177).
--   · One OPEN notice per sale (`restored_at is null`): a retried delete cannot stack two.
--
-- WHAT IT DOES NOT TOUCH. Restoring a sale is an update of `sales.deleted_at`, which the owner
-- can already do; the stock trigger of 163 takes the units again on its own. No function here.
--
-- Safe to re-run: every object is created with `if not exists` or dropped first.

begin;

create table if not exists public.sale_deletions (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales (id) on delete cascade,
  owner_id uuid not null references public.owners (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  -- Who deleted it. No FK, like `sales.created_by`: the person may stop existing and the notice
  -- must stay. Never sent by the app; see the insert grant below.
  deleted_by uuid default auth.uid(),
  deleted_at timestamptz not null default now(),
  restored_at timestamptz,
  read_at timestamptz
);

create index if not exists sale_deletions_owner_idx
  on public.sale_deletions (owner_id, deleted_at desc);

create unique index if not exists sale_deletions_one_open_per_sale
  on public.sale_deletions (sale_id)
  where restored_at is null;

alter table public.sale_deletions enable row level security;

drop policy if exists "owners read own sale deletions" on public.sale_deletions;
drop policy if exists "owners insert own sale deletions" on public.sale_deletions;
drop policy if exists "owners update own sale deletions" on public.sale_deletions;

create policy "owners read own sale deletions" on public.sale_deletions
  for select using (owner_id = auth.uid());

-- A notice can only be written for a sale of this business that IS deleted, and with that
-- sale's own client: nobody can plant a «Se eliminó una venta» about a sale that is alive, or
-- one naming another business's client (the rule of 187, cross-business references).
create policy "owners insert own sale deletions" on public.sale_deletions
  for insert with check (
    owner_id = auth.uid()
    and public.owner_puede_escribir(auth.uid())
    and exists (
      select 1 from public.sales s
       where s.id = sale_id
         and s.owner_id = auth.uid()
         and s.client_id = sale_deletions.client_id
         and s.deleted_at is not null
    )
  );

-- UPDATE stays open to a paused account, as in `product_hides` (170): it is how the bell marks a
-- row read. The column grant below limits it to `read_at` and `restored_at`.
create policy "owners update own sale deletions" on public.sale_deletions
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());

revoke all on public.sale_deletions from anon, authenticated;
grant select on public.sale_deletions to authenticated;
grant insert (sale_id, owner_id, client_id) on public.sale_deletions to authenticated;
grant update (read_at, restored_at) on public.sale_deletions to authenticated;
grant all on public.sale_deletions to service_role;

insert into public.schema_migrations (key, description)
values (
  '252_cash_sale_deletion_notice',
  'CT-105: una venta de contado eliminada deja su aviso en la campana, con quién la eliminó, y se restaura desde ahí. Tabla sale_deletions; deleted_by lo pone la sesión y la app no puede mandarlo.'
)
on conflict (key) do nothing;

commit;
