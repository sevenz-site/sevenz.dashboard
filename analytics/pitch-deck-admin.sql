-- Pitch deck figures, taken from the SAME functions that draw /admin → Métricas de producto.
-- READ-ONLY. Run in PRODUCTION (rabmiyqodnvnrwiartuj), Supabase SQL editor,
-- and only AFTER migration 233 has run there: before it, the call to
-- admin_metrics_adoption fails with «function does not exist».
-- Returns ONE row with ONE json column: copy the whole cell and paste it back.
--
-- Owner's rule of 2026-12-03: every deck figure must be the one /admin shows.
-- So nothing here recomputes a metric: it only calls the admin_metrics_* functions,
-- with test businesses left out exactly as /admin does by default
-- (sinNegociosDePrueba in lib/admin/metrics.ts: the list of non-test owners).
--
-- It replaces analytics/pitch-deck-metrics.sql, which computed four of these
-- figures on its own and did not match /admin (its «active» saw cash sales,
-- /admin's «Por negocio» did not). Since 233 those four live in /admin → Negocios.
with reales as (
  select coalesce(array_agg((o->>'id')::uuid), array['00000000-0000-0000-0000-000000000000'::uuid]) as ids
  from public.admin_owner_options() o
  where not coalesce((o->>'es_prueba')::boolean, false)
),
ventana30 as (
  select (current_date - 29)::timestamptz as desde, current_date::timestamptz as hasta
)
select jsonb_build_object(
  'generated_at', now(),

  -- Transacciones tab, no date filter: counts and amounts per kind, origin and currency.
  'transacciones', (select jsonb_agg(t) from reales r,
                    public.admin_metrics_transactions(p_owners => r.ids) t),

  -- Same tab with Desde = 30 days ago and Hasta = today.
  'transacciones_30_dias', (select jsonb_agg(t) from reales r, ventana30 v,
                            public.admin_metrics_transactions(p_owners => r.ids, p_from => v.desde, p_to => v.hasta) t),

  -- The tab's chart grouped by month.
  'por_mes', (select jsonb_agg(t) from reales r,
              public.admin_metrics_transactions_trend(p_bucket => 'month', p_owners => r.ids) t),

  -- Clientes y crédito tab: «Clientes creados» and the rest of its cards.
  'clientes', (select to_jsonb(t) from reales r,
               public.admin_metrics_totals(p_owners => r.ids) t limit 1),

  -- Negocios tab, no date filter: the three cards of 233.
  --   active_30d    = «Negocios activos (30 días)», the 30 days ending today
  --   with_activity = «Con al menos un registro», out of `registered`
  --   whatsapp_sent = «Mensajes de WhatsApp», since the beginning
  'adopcion', (select to_jsonb(t) from reales r,
               public.admin_metrics_adoption(p_owners => r.ids) t limit 1),

  -- Negocios tab: «Retención por cohortes», one entry per (cohort, month since
  -- registration). `en_curso` = the month is still running, its figure can only go up.
  'cohortes', (select jsonb_agg(t order by t.cohort, t.month_n) from reales r,
               public.admin_metrics_cohorts(p_owners => r.ids) t),

  -- Negocios tab: one row per business (country, clients, fiados y abonos, last activity).
  'negocios', (select jsonb_agg(t) from reales r,
               public.admin_metrics_by_owner(p_owners => r.ids) t),

  -- Pedidos tab.
  'pedidos', (select jsonb_agg(t) from reales r,
              public.admin_metrics_orders(p_owners => r.ids) t)
) as pitch_admin;
