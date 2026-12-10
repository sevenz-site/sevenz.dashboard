import { createServiceClient } from "@/lib/supabase/service";
import { computeCreditScore } from "@/lib/credit-score";
import type { Movement } from "@/lib/types";

// Server-side only: every function here uses the service-role client, which
// bypasses RLS by design because these figures span every owner. Nothing in
// this file may be imported from a client component. The gate deciding who is
// allowed to see the results lives in lib/admin/guard.ts, not here — this
// module assumes it has already run.

export type MetricFilters = {
  country?: "CO" | "VE" | null;
  currency?: "COP" | "USD" | "EUR" | null;
  // A list, not one id. Segmenting the platform — how do these four shops
  // compare — was impossible with a single owner filter without running the
  // report once per shop and adding it up by hand.
  //
  // Empty and undefined both mean "no filter", and the SQL agrees: deselecting
  // the last business is a person clearing the filter, not asking for the
  // metrics of no businesses. Answering that with zeros would look like data
  // loss.
  ownerIds?: string[] | null;
  from?: string | null;
  to?: string | null;
};

export type CurrencySummary = {
  currency: string;
  movements_total: number;
  charges_count: number;
  charge_total: number;
  charge_average: number | null;
  payments_count: number;
  payment_total: number;
  payment_average: number | null;
  plazo_average: number | null;
  charges_with_plazo: number;
};

export type Totals = {
  clients_created: number;
  clients_flagged_now: number;
  mala_paga_labelled: number;
  mala_paga_unlabelled: number;
};

// Salud de la escritura de dinero, no métrica de producto. Existe porque el
// guardarrail de moneda del 2026-09-11 cambio un fallo silencioso —el fiado
// archivado en el libro que no era, que al menos dejaba una fila buscable— por
// uno visible para el dueño y ciego para nosotros: un rechazo no deja rastro.
export type Health = {
  rejections_total: number;
  rejections_sin_moneda: number;
  rejections_pais_desconocido: number;
  // Filas perdidas, no rechazos. Un import rechazado cuenta como uno arriba y
  // como la tanda entera aquí, que es lo que de verdad costó.
  rejected_rows: number;
  // Movimientos que SÍ se escribieron, con su moneda correcta, pero sin tasa
  // sellada porque el BCV no respondió. Se permite a propósito; se vigila por
  // si deja de ser excepcional.
  movements_without_rate: number;
  // Las veces que el aviso bloqueante apareció en pantalla, antes de que nadie
  // intentara guardar nada. Aparte de los rechazos a propósito: un aviso es un
  // susto, un rechazo es un fiado que no entró.
  screen_warnings: number;
};

export type TrendPoint = {
  bucket: string;
  movements: number;
  charges: number;
  payments: number;
  charge_total: number;
  payment_total: number;
  clients_created: number;
};

export type OwnerRow = {
  owner_id: string;
  business_name: string;
  country: string;
  clients: number;
  movements: number;
  charge_total: number;
  payment_total: number;
  last_activity: string | null;
};

export type Bucket = "day" | "week" | "month";

// The RPCs take the same five arguments in the same shape, so the mapping is
// written once. Undefined and empty string both mean "no filter" — a filter bar
// submits "" for a cleared select, and passing that through as a value would
// silently match nothing.
function rpcArgs(f: MetricFilters) {
  const nullable = (v: string | null | undefined) => (v && v.length > 0 ? v : null);
  return {
    p_country: nullable(f.country),
    p_currency: nullable(f.currency),
    p_owners: f.ownerIds && f.ownerIds.length > 0 ? f.ownerIds : null,
    p_from: nullable(f.from),
    p_to: nullable(f.to),
  };
}

export async function getCurrencySummary(f: MetricFilters): Promise<CurrencySummary[]> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("admin_metrics_summary", rpcArgs(f));
  if (error) throw new Error(`admin_metrics_summary: ${error.message}`);
  return (data ?? []) as CurrencySummary[];
}

export async function getTotals(f: MetricFilters): Promise<Totals> {
  const db = createServiceClient();
  const { p_country, p_owners, p_from, p_to } = rpcArgs(f);
  const { data, error } = await db.rpc("admin_metrics_totals", { p_country, p_owners, p_from, p_to });
  if (error) throw new Error(`admin_metrics_totals: ${error.message}`);
  // The function returns a single row; supabase-js still wraps it in an array.
  const row = (Array.isArray(data) ? data[0] : data) as Totals | undefined;
  return row ?? { clients_created: 0, clients_flagged_now: 0, mala_paga_labelled: 0, mala_paga_unlabelled: 0 };
}

export async function getHealth(f: MetricFilters): Promise<Health> {
  const db = createServiceClient();
  const { p_country, p_owners, p_from, p_to } = rpcArgs(f);
  const { data, error } = await db.rpc("admin_metrics_health", { p_country, p_owners, p_from, p_to });
  if (error) throw new Error(`admin_metrics_health: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as Health | undefined;
  return (
    row ?? {
      rejections_total: 0,
      rejections_sin_moneda: 0,
      rejections_pais_desconocido: 0,
      rejected_rows: 0,
      movements_without_rate: 0,
      screen_warnings: 0,
    }
  );
}

export async function getTrend(f: MetricFilters, bucket: Bucket = "week"): Promise<TrendPoint[]> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("admin_metrics_timeseries", { p_bucket: bucket, ...rpcArgs(f) });
  if (error) throw new Error(`admin_metrics_timeseries: ${error.message}`);
  return (data ?? []) as TrendPoint[];
}

export async function getByOwner(f: MetricFilters): Promise<OwnerRow[]> {
  const db = createServiceClient();
  // This one now takes the owner list too, which it never did before. The
  // breakdown is what a segmented view is FOR: pick three businesses and the
  // table has to be those three, not all twenty with the headline figures
  // filtered above it.
  const { p_country, p_currency, p_owners, p_from, p_to } = rpcArgs(f);
  const { data, error } = await db.rpc("admin_metrics_by_owner", {
    p_country,
    p_currency,
    p_owners,
    p_from,
    p_to,
  });
  if (error) throw new Error(`admin_metrics_by_owner: ${error.message}`);
  return (data ?? []) as OwnerRow[];
}

// ── METRICS BY FLOW (migration 169, plan of 2026-10-31) ─────────────────
//
// One row per (kind, origin, currency) and never a cross-currency sum: the
// owner's answer of 2026-10-31 was «una cifra por moneda». A COUNT may be
// added up across currencies -- it counts operations, not money -- and the
// page does that; an amount never is.

export type TransactionKind = "contado" | "fiado" | "abono";

export type TransactionRow = {
  kind: TransactionKind;
  // contado: venta · fiado: venta | deuda_antigua | libreta | manual ·
  // abono: abono | al_vender | apartado | apartado_devuelto. See the header of
  // migration 169, and 247 for the two layaway origins: `apartado_devuelto`
  // is negative and carries tx_count 0.
  origin: string;
  currency: string;
  tx_count: number;
  amount: number;
};

export type OrderRow = {
  status: "registrado" | "pendiente";
  // null for a pending order: it has not been paid either way yet.
  kind: "contado" | "fiado" | null;
  currency: string;
  orders: number;
  amount: number;
};

export type OwnerMoneyRow = {
  owner_id: string;
  currency: string;
  charges: number;
  payments: number;
  charge_total: number;
  payment_total: number;
};

export async function getTransactions(f: MetricFilters): Promise<TransactionRow[]> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("admin_metrics_transactions", rpcArgs(f));
  if (error) throw new Error(`admin_metrics_transactions: ${error.message}`);
  return (data ?? []) as TransactionRow[];
}

// The activity chart of /admin → Transacciones (migration 176): how many
// contado, fiado and abono transactions per bucket, by the SAME rule as the
// cards above it -- both read `admin_tx_rows`. Counts only: a bar that added
// dollars to euros would be the fault of 2026-10-20 again.
export type TxTrendPoint = { bucket: string; contado: number; fiado: number; abono: number };

export async function getTransactionTrend(f: MetricFilters, bucket: Bucket = "week"): Promise<TxTrendPoint[]> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("admin_metrics_transactions_trend", { p_bucket: bucket, ...rpcArgs(f) });
  if (error) throw new Error(`admin_metrics_transactions_trend: ${error.message}`);
  return ((data ?? []) as TxTrendPoint[]).map((p) => ({
    bucket: p.bucket,
    contado: Number(p.contado),
    fiado: Number(p.fiado),
    abono: Number(p.abono),
  }));
}

export async function getOrders(f: MetricFilters): Promise<OrderRow[]> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("admin_metrics_orders", rpcArgs(f));
  if (error) throw new Error(`admin_metrics_orders: ${error.message}`);
  return (data ?? []) as OrderRow[];
}

// «Por negocio» money, per currency. `admin_metrics_by_owner` still gives the
// counts and the last activity; its money columns add dollars to euros when no
// currency filter is set, so the page reads the amounts from here instead.
export async function getByOwnerMoney(f: MetricFilters): Promise<OwnerMoneyRow[]> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("admin_metrics_by_owner_money", rpcArgs(f));
  if (error) throw new Error(`admin_metrics_by_owner_money: ${error.message}`);
  return (data ?? []) as OwnerMoneyRow[];
}

// ── THE PITCH DECK FIGURES (migration 233, owner's decision of 2026-12-03) ──
//
// «Toda cifra del deck tiene que ser la misma que muestra /admin». Active means
// a contado sale, a fiado or an abono -- the rows of `admin_tx_rows`, the same
// ones the Transacciones cards count -- so the two tabs cannot disagree about
// what a transaction is.
//
// The dates follow his answers of that day: the 30-day window ENDS on «Hasta»
// (today when empty) and «Desde» does not move it; «with a record» is about the
// businesses registered up to «Hasta»; WhatsApp messages count inside the range.
export type Adoption = {
  registered: number;
  with_activity: number;
  active_30d: number;
  whatsapp_sent: number;
};

export async function getAdoption(f: MetricFilters): Promise<Adoption> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("admin_metrics_adoption", rpcArgs(f));
  if (error) throw new Error(`admin_metrics_adoption: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as Adoption | undefined;
  return {
    registered: Number(row?.registered ?? 0),
    with_activity: Number(row?.with_activity ?? 0),
    active_30d: Number(row?.active_30d ?? 0),
    whatsapp_sent: Number(row?.whatsapp_sent ?? 0),
  };
}

// One row per (cohort, month since registration), month 0 up to the month in
// course. A month with nobody active is an explicit 0; a month that has not
// happened yet has no row, so the table can tell «nobody» from «not yet».
export type CohortCell = {
  cohort: string; // 'YYYY-MM-01', the registration month in the business's zone
  cohort_size: number;
  month_n: number;
  active: number;
  en_curso: boolean;
};

export async function getCohorts(f: MetricFilters): Promise<CohortCell[]> {
  // At most (months since launch)² / 2 rows -- a few hundred for years to come,
  // far from PostgREST's 1,000 ceiling, but paged anyway: a cut-off table would
  // look like retention, not like truncation.
  const rows = await rpcAll<CohortCell>("admin_metrics_cohorts", rpcArgs(f));
  return rows.map((r) => ({
    cohort: r.cohort,
    cohort_size: Number(r.cohort_size),
    month_n: Number(r.month_n),
    active: Number(r.active),
    en_curso: Boolean(r.en_curso),
  }));
}

// Every read below goes through a SECURITY DEFINER function rather than
// touching a table directly.
//
// Not a style preference — a correctness one. Production has SELECT revoked
// from service_role on the customer tables (deliberate hardening); the dev
// branch never had it revoked. So the first version of this file read `owners`
// directly, worked in dev, and returned 500 in production with "permission
// denied for table owners". The functions run as their owner and need no table
// grants at all. See supabase/039_admin_reads_without_table_grants.sql.

// PostgREST returns at most 1,000 rows and says nothing about the ones it
// dropped — set-returning functions included, so moving behind an RPC does not
// remove the ceiling. Both unbounded reads below page through it, because a
// truncated list would not fail loudly here: it would quietly produce an
// average over an arbitrary thousand clients and look perfectly plausible.
async function rpcAll<T>(fn: string, args: Record<string, unknown>): Promise<T[]> {
  const db = createServiceClient();
  const rows: T[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await db.rpc(fn, args).range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(`${fn}: ${error.message}`);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < 1000) break;
  }
  return rows;
}

export type OwnerOption = { id: string; business_name: string; country: string; es_prueba?: boolean };

// Owners, for the filter bar's select. Small enough not to need paging, and it
// would stop being a filter bar long before it needed one.
export async function getOwnerOptions(): Promise<OwnerOption[]> {
  const db = createServiceClient();
  const { data, error } = await db.rpc("admin_owner_options");
  if (error) throw new Error(`admin_owner_options: ${error.message}`);
  return (data ?? []) as OwnerOption[];
}

// TEST BUSINESSES OUT BY DEFAULT -- the owner's decision of 2026-10-31
// («excluirlos por defecto»), with the mark set in /admin → Cuentas
// (migration 171).
//
// DONE HERE, NOT IN SQL: when no business is picked, the filter becomes the
// list of businesses that are NOT test ones. Every metric function already
// takes that list, so none of their signatures changes.
//
// Three edges, each decided:
//   - businesses picked by hand are respected, test ones included: choosing
//     one is asking for it;
//   - if every business were a test one, an empty list would mean «no filter»
//     -- every business, tests included. A list holding an impossible id makes
//     the answer «nothing», which is the truth;
//   - `incluir` (the «incluir pruebas» switch) turns all of this off.
const NINGUNO = "00000000-0000-0000-0000-000000000000";
export function sinNegociosDePrueba(f: MetricFilters, owners: OwnerOption[], incluir: boolean): MetricFilters {
  if (incluir || (f.ownerIds && f.ownerIds.length > 0)) return f;
  if (!owners.some((o) => o.es_prueba)) return f;
  const reales = owners.filter((o) => !o.es_prueba).map((o) => o.id);
  return { ...f, ownerIds: reales.length > 0 ? reales : [NINGUNO] };
}

// The one metric that cannot be aggregated in SQL.
//
// computeCreditScore is ~200 lines of weighted TypeScript evaluated at render
// and never stored. Reimplementing it in PL/pgSQL would leave two versions free
// to drift, and the average shown to an investor would stop matching the number
// an owner sees on their own screen — so this reuses the real implementation.
//
// Known ceiling, stated rather than hidden: it needs every movement for every
// client in scope, so unlike the aggregates above it grows with the data. Fine
// at current volume. When it stops being fine the answer is persisting the
// score on write, not rewriting it in SQL.
export async function getAverageCreditScore(
  f: MetricFilters,
): Promise<{ average: number | null; clients: number }> {
  // Currency is deliberately not passed: a credit score is a property of a
  // client, not of one currency's movements, so filtering by it would produce
  // a score computed from a partial ledger.
  const { p_country, p_owners, p_from, p_to } = rpcArgs(f);
  const args = { p_country, p_owners, p_from, p_to };

  const scoped = await rpcAll<Record<string, unknown>>("admin_credit_inputs", args);
  if (scoped.length === 0) return { average: null, clients: 0 };

  // The same four filters, so the two functions cannot disagree about which
  // clients are in scope. Any movement belonging to a client outside `scoped`
  // is simply never looked up below.
  const movements = await rpcAll<Movement>("admin_credit_movements", args);

  const byClient = new Map<string, Movement[]>();
  for (const m of movements) {
    const list = byClient.get(m.client_id) ?? [];
    list.push(m);
    byClient.set(m.client_id, list);
  }

  const scores = scoped.map(
    (r) =>
      computeCreditScore({
        movements: byClient.get(r.client_id as string) ?? [],
        balance: Number(r.balance ?? 0),
        daysSincePayment: Number(r.days_since_payment ?? 0),
        worstChargeAt: (r.worst_unpaid_charge_at as string | null) ?? null,
        worstChargePlazoDias: (r.worst_unpaid_charge_plazo_dias as number | null) ?? null,
        worstChargeDueAt: (r.worst_unpaid_charge_due_at as string | null) ?? null,
        isFlagged: Boolean(r.is_flagged),
        mostRecentUnflaggedAt: (r.most_recent_unflagged_at as string | null) ?? null,
      }).score,
  );

  return {
    average: Math.round(scores.reduce((s, n) => s + n, 0) / scores.length),
    clients: scores.length,
  };
}
