-- ENVIRONMENT: run in DEV first (vzqppwrwnmlbrxizskdh). Production (rabmiyqodnvnrwiartuj)
-- comes later, with its own green light, BEFORE any code that offers Max (CLAUDE.md, deploy
-- step 1): this file changes nobody's plan, so running it early is harmless.
-- Re-runnable: the plan check is dropped by lookup and re-added, the catalogue rows are
-- upserted and their limits merged, `on conflict` on the ledger.
--
-- ===========================================================================
-- 234: THE MAX PLAN EXISTS
--
-- Owner's decision of 2026-12-02 («Opción B»): a plan above Pro, at US$29.50 a month today
-- and US$39 once the WhatsApp sales agent ships; whoever contracts it before keeps 29.50.
-- Nothing has to be built for that last part: `subscriptions.precio_pactado_usd` already
-- holds each business's own price and is never read back from the catalogue.
-- Full decision: ../docs/PLANES-Y-CUENTAS-PLAN.md, «2026-12-02 — El plan Max».
--
-- What Max carries, as catalogue limits (`plans.limites`, migration 057: plans are data,
-- and every limit is read with a default so a missing key never breaks anything):
--
--   photos_per_product        5 in Max, 1 in Pro and Free. Owner's decision of 2026-12-02
--                             («plan max también permitirá subir hasta 5 fotos por producto
--                             en el catálogo, mientras que el plan pro solo permitira subir
--                             1 foto por producto»), and 2026-12-03 for Free («1, como
--                             Pro»). Enforced by migration 235.
--   layaway_whatsapp_notices  true only in Max: the layaway (apartado / plan separe)
--                             WhatsApp notices to the shopkeeper's customers, v0.16.0. Read
--                             by the layaway code, which also lets them run during the free
--                             trial (owner's decision) by looking at the subscription state,
--                             not at this key.
--
-- ONE MIGRATION FOR BOTH, agreed on 2026-12-03 between the session building the photo cap
-- and the one building the layaway notices, so Max is registered once.
--
-- WHAT THIS DOES NOT DO: move anybody to Max. That stays an /admin action
-- (`admin_cambiar_plan`, which already accepts any code in the catalogue and copies its
-- limits into the subscription).
--
-- Keys in English from the start: they are stored values (CLAUDE.md, «Values stored in the
-- database outlive the code»). The Spanish `fotos_al_mes` from 057 is left as it is.
-- ===========================================================================

begin;

-- `owners.plan` is the mirror of `subscriptions.plan_code` (057). Without 'max' here the
-- mirror trigger would fail the moment /admin moves someone to Max, and the whole plan
-- change would roll back with it.
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.owners'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%plan%'
      and pg_get_constraintdef(oid) ilike '%free%'
  loop
    execute format('alter table public.owners drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.owners
  add constraint owners_plan_check check (plan in ('free', 'pro', 'max'));

-- The catalogue row. `orden` 3 puts it after Free (1) and Pro (2).
insert into public.plans (code, nombre, precio_usd, limites, orden)
values (
  'max',
  'Max',
  29.50,
  '{"photos_per_product": 5, "layaway_whatsapp_notices": true}'::jsonb,
  3
)
on conflict (code) do update set
  nombre = excluded.nombre,
  precio_usd = excluded.precio_usd,
  limites = public.plans.limites || excluded.limites,
  orden = excluded.orden;

-- The same two keys on the plans below it, written out instead of left to a default, so
-- the catalogue says on its own what each plan includes. Merged, never replaced: Free
-- keeps its old `fotos_al_mes`.
update public.plans
set limites = limites || '{"photos_per_product": 1, "layaway_whatsapp_notices": false}'::jsonb
where code in ('free', 'pro');

insert into public.schema_migrations (key, description)
values (
  '234_plan_max',
  'Registra el plan Max (decisión del dueño del 2026-12-02): owners.plan admite ''max'', y el catálogo plans tiene Max a 29,50 USD al mes con photos_per_product = 5 y layaway_whatsapp_notices = true; Free y Pro llevan 1 y false. No le cambia el plan a nadie.'
)
on conflict (key) do nothing;

commit;
