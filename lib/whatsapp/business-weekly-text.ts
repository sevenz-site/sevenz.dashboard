import type { UsdEurDecimals } from "@/lib/money/decimals";
import { formatCurrency } from "@/lib/format";
import { formatDisplayCurrency } from "@/lib/exchange-rate/format";
import { templateSafe } from "@/lib/security/device-text";
import type { CierreDelMes } from "@/lib/reports/cierre-del-mes";

// WHAT THE MONDAY AND THURSDAY MESSAGES SAY, AND WHICH ONE GOES. Pure: no database, no
// network, so `qa:negocio-semanal` can feed it every edge without sending anything.
//
// The spec is `../docs/WHATSAPP-PLANTILLAS.md`, «La familia del negocio». The rules that
// shape the text are the owner's, all in CLAUDE.md:
//   - «Las plantillas dicen cada cifra por moneda» (2026-11-06): every count sits next to its
//     own currency, «3 clientes por $120,00 y 1 cliente por €30,00». Never one total count
//     next to two amounts. A currency at zero is not written.
//   - «Un tendero recibe dos mensajes a la semana» (2026-11-06): one template per slot, two
//     slots a week per PHONE, and the Thursday one never stays quiet if someone owes.
//   - And his four answers of 2026-11-13, written in migration 205: both currencies, the whole
//     book balance, «por vencer» only within 7 days.
//
// The bullets, the full stops and the fixed wording live in the approved template; what
// travels here is only the variable part, so none of it ends in a full stop.

export type Ledger = "COP" | "USD" | "EUR";

export type LedgerFigures = {
  due: number;
  overdue_count: number;
  overdue_amount: number;
  soon_count: number;
  soon_amount: number;
};

/** One row of `whatsapp_business_weekly_targets` (migration 205). */
export type WeeklyTarget = {
  owner_id: string;
  whatsapp: string;
  first_name: string | null;
  business_name: string | null;
  country: string | null;
  paused: boolean;
  is_test: boolean;
  ledgers: Partial<Record<Ledger, LedgerFigures>>;
  overdue_clients: number;
  sales: Partial<Record<Ledger, { count: number; amount: number }>>;
  out_of_stock: number;
  low_stock: number;
  open_orders: number;
  // Null when last Thursday nothing went out: there is nothing to compare against.
  new_overdue_clients: number | null;
  // How many of today's products and orders were not on last Thursday's list (migration
  // 206). With no Thursday sent last week, all of them.
  new_attention_items: number;
  monday_used: boolean;
  thursday_used: boolean;
  // Migration 291: that slot went this week as the 7 a.m. push instead of a WhatsApp.
  monday_by_push?: boolean;
  thursday_by_push?: boolean;
  phone_slots_used: number;
  // Migration 207, for the three Monday templates approved on 2026-11-15. Optional: until
  // 207 runs they are absent, and Monday falls back to what it sent before (see mondayPlan).
  account_age_days?: number;
  clients_count?: number;
  products_count?: number;
  has_records?: boolean;
  first_week_sent?: boolean;
  status_streak?: number;
};

export type Parametro = { nombre: string; texto: string };

export type Plan =
  | { template: string; params: Parametro[] }
  | { skip: SkipReason };

export type SkipReason =
  | "cita_usada"
  | "tope_telefono"
  | "pausado"
  | "cuenta_de_prueba"
  | "sin_cobros"
  // No debts, and products or orders to attend, but none of them new since last Thursday:
  // «Solo productos y pedidos esperan a que haya novedad» (owner, 2026-11-06).
  | "sin_novedad"
  // `negocio_estado` already went out three Mondays in a row: it stops (207).
  | "estado_detenido"
  // Nothing owed, nothing sold, no clients and no products: a message would be all zeros.
  | "cuenta_vacia"
  // 291: the slot went as the 7 a.m. push (owner, 2026-12-22, «a las 7 con lo del día, WhatsApp
  // deja de salir»). Not «cita_usada»: no WhatsApp used it, so a Thursday given to the push is a
  // quiet one for `cierre_mensual`.
  | "cede_push";

// Two slots a week, counted by phone (CLAUDE.md, point 4). `prueba_por_vencer` and the
// security notices do not count and do not go through here.
export const PHONE_WEEKLY_CAP = 2;

// THE TEMPLATE AND THE NAME OF ITS OWNER PARAMETER, TOGETHER. `cartera_summary_v2` calls it
// `customer_name` -- Kapso's first proposal, kept when the v1 was approved -- and everything
// after calls it `owner_name`. Kapso sends parameters by name and Meta rejects the whole
// message on an unknown one, so the name is part of choosing the template, not a detail.
export const TEMPLATES = {
  businessSummary: "negocio_resumen",
  salesSummary: "ventas_resumen",
  businessStatus: "negocio_estado",
  firstWeek: "primera_semana",
  legacySummary: "cartera_summary_v2",
  paused: "cartera_pausada",
  attentionDebts: "atencion_cobros",
  attentionBusiness: "atencion_negocio",
  attentionProducts: "atencion_productos",
  monthlyClose: "cierre_mensual",
} as const;

/** The books a business keeps, in the order they are written: dollars before euros. */
export function ledgersOf(country: string | null): Ledger[] {
  return country === "VE" ? ["USD", "EUR"] : ["COP"];
}

export function money(amount: number, ledger: Ledger, usdEur: UsdEurDecimals): string {
  return ledger === "COP" ? formatCurrency(amount) : formatDisplayCurrency(amount, ledger, usdEur);
}

/** «1 cliente», «3 clientes». */
export function countOf(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

// «3 clientes por $120,00 y 1 cliente por €30,00», or «0 clientes» when every book is empty.
// Never an empty string: Meta rejects an empty parameter, and the whole message with it.
function perLedger(
  t: WeeklyTarget,
  pick: (l: Ledger) => { count: number; amount: number } | null,
  singular: string,
  plural: string, usdEur: UsdEurDecimals,
): string {
  const parts: string[] = [];
  for (const l of ledgersOf(t.country)) {
    const v = pick(l);
    if (!v || v.count <= 0) continue;
    parts.push(`${countOf(v.count, singular, plural)} por ${money(v.amount, l, usdEur)}`);
  }
  return parts.length ? parts.join(" y ") : `0 ${plural}`;
}

/** «Por cobrar: …». Each book on its own, «$50,00 y €20,00»; adding them would invent a figure. */
export function amountDue(t: WeeklyTarget, usdEur: UsdEurDecimals): string {
  const parts = ledgersOf(t.country)
    .filter((l) => Number(t.ledgers[l]?.due ?? 0) > 0)
    .map((l) => money(Number(t.ledgers[l]!.due), l, usdEur));
  // «$0,00» tells the truth and Meta does not take an empty parameter.
  return parts.length ? parts.join(" y ") : money(0, ledgersOf(t.country)[0], usdEur);
}

export function hasDebt(t: WeeklyTarget): boolean {
  return ledgersOf(t.country).some((l) => Number(t.ledgers[l]?.due ?? 0) > 0);
}

export function overdueSummary(t: WeeklyTarget, withNew: boolean, usdEur: UsdEurDecimals): string {
  const base = perLedger(
    t,
    (l) => {
      const f = t.ledgers[l];
      return f ? { count: Number(f.overdue_count), amount: Number(f.overdue_amount) } : null;
    },
    "cliente",
    "clientes", usdEur,
  );
  // THURSDAY ONLY, and only when last Thursday went out: «nuevo» needs something to be new
  // against. A client is new if they are overdue now and were not on last week's list.
  const n = Number(t.new_overdue_clients ?? 0);
  if (!withNew || t.new_overdue_clients == null || n <= 0) return base;
  return `${base} (${countOf(n, "cliente nuevo", "clientes nuevos")} esta semana)`;
}

export function dueSoonSummary(t: WeeklyTarget, usdEur: UsdEurDecimals): string {
  return perLedger(
    t,
    (l) => {
      const f = t.ledgers[l];
      return f ? { count: Number(f.soon_count), amount: Number(f.soon_amount) } : null;
    },
    "cliente",
    "clientes", usdEur,
  );
}

// A sale with lines in two currencies counts in both (CLAUDE.md): it is two books.
export function salesSummary(t: WeeklyTarget, usdEur: UsdEurDecimals): string {
  return perLedger(
    t,
    (l) => {
      const s = t.sales[l];
      return s ? { count: Number(s.count), amount: Number(s.amount) } : null;
    },
    "venta",
    "ventas", usdEur,
  );
}

export function ownerName(t: WeeklyTarget): string {
  return templateSafe(t.first_name?.trim() || t.business_name?.trim() || "");
}

/**
 * Monday. `sentOnPhone` is what this same run already sent to that number: the database
 * count is read once at the start and does not see the run's own sends.
 */
export function mondayPlan(t: WeeklyTarget, usdEur: UsdEurDecimals, sentOnPhone = 0): Plan {
  if (t.monday_by_push) return { skip: "cede_push" };
  if (t.monday_used) return { skip: "cita_usada" };
  if (t.phone_slots_used + sentOnPhone >= PHONE_WEEKLY_CAP) return { skip: "tope_telefono" };

  // A row older than the rule that made `first_name` required can have it empty. «hola» is
  // the greeting these messages always fell back to, and it beats both skipping the Monday
  // and «Hola , este es…».
  const name = ownerName(t) || "hola";

  // THE PAUSED OWNER GETS `cartera_pausada` AND NOTHING ELSE, on Monday and on Thursday.
  // Unchanged from 072, with the owner's 2026-10-31 decision behind it («Cada semana, sin
  // fin»): an expired trial that accepted the notices hears from Sevenz every Monday, even
  // with «Por cobrar: $0,00». The 4-week cap is the first thing to reopen if Meta's bill or
  // the number's quality rating moves.
  if (t.paused) {
    return {
      template: TEMPLATES.paused,
      params: [
        { nombre: "owner_name", texto: name },
        { nombre: "amount_due", texto: amountDue(t, usdEur) },
        { nombre: "overdue_clients", texto: String(t.overdue_clients) },
      ],
    };
  }

  // 207 RAN: the three Monday templates approved on 2026-11-15 can be chosen. Without it the
  // new fields are absent and every account keeps what it got before (owner's decision of
  // 2026-11-12, below), so the code can ship before or after the migration without either
  // order sending a wrong message.
  const family = !t.is_test && typeof t.account_age_days === "number";

  // `primera_semana` REPLACES THE MONDAY IT FALLS ON («sustituye a su lunes»): the first
  // Monday with at least 5 days of account, once, if something was registered. «El primer
  // lunes» is a window of one week, days 5 to 11: an account created on a Thursday is 4 days
  // old on its first Monday and 11 on the next. Older accounts never get it.
  if (
    family &&
    !t.first_week_sent &&
    t.has_records &&
    t.account_age_days! >= 5 &&
    t.account_age_days! < 12
  ) {
    return {
      template: TEMPLATES.firstWeek,
      params: [
        { nombre: "owner_name", texto: name },
        { nombre: "sales_summary", texto: salesSummary(t, usdEur) },
        { nombre: "amount_due", texto: amountDue(t, usdEur) },
      ],
    };
  }

  // `negocio_resumen` needs something owed: its first line is «Por cobrar». A real account
  // only (the spec's «cuenta real, no de prueba»).
  if (!t.is_test && hasDebt(t)) {
    return {
      template: TEMPLATES.businessSummary,
      params: [
        { nombre: "owner_name", texto: name },
        { nombre: "amount_due", texto: amountDue(t, usdEur) },
        { nombre: "overdue_summary", texto: overdueSummary(t, false, usdEur) },
        { nombre: "sales_summary", texto: salesSummary(t, usdEur) },
      ],
    };
  }

  // NOTHING OWED, ON A REAL ACCOUNT, ONCE 207 RAN: the family's own Mondays.
  if (family) {
    // Sold in the last 7 days: `ventas_resumen`, the sales line on its own.
    if (ledgersOf(t.country).some((l) => Number(t.sales[l]?.count ?? 0) > 0)) {
      return {
        template: TEMPLATES.salesSummary,
        params: [
          { nombre: "owner_name", texto: name },
          { nombre: "sales_summary", texto: salesSummary(t, usdEur) },
        ],
      };
    }
    // No sales and nothing owed, but clients or products loaded: `negocio_estado`, three
    // Mondays in a row at most and then it stops («Máximo tres lunes seguidos, y se
    // detiene»). It is the one most likely to be read as marketing: nothing happened.
    const clients = Number(t.clients_count ?? 0);
    const products = Number(t.products_count ?? 0);
    if (clients + products > 0) {
      if (Number(t.status_streak ?? 0) >= 3) return { skip: "estado_detenido" };
      return {
        template: TEMPLATES.businessStatus,
        params: [
          { nombre: "owner_name", texto: name },
          { nombre: "clients_count", texto: String(clients) },
          { nombre: "products_count", texto: String(products) },
        ],
      };
    }
    // An empty account gets nothing: «Una cuenta vacía no la recibe, porque solo diría
    // ceros», and two messages a week is the ceiling, not the goal.
    return { skip: "cuenta_vacia" };
  }

  // A TEST ACCOUNT, OR 207 NOT RUN YET: the Monday message it got before the family.
  // OWNER'S DECISION OF 2026-11-12 (MS-51, point 1): whoever has nothing to collect keeps
  // getting `cartera_summary_v2`, with «$0,00», until `negocio_estado` and `primera_semana`
  // are approved. They were on 2026-11-15, so from 207 on this only reaches test accounts,
  // which the family never writes to. That is why the Monday slot also counts the old
  // template: both families share the day.
  return {
    template: TEMPLATES.legacySummary,
    params: [
      { nombre: "customer_name", texto: name },
      { nombre: "amount_due", texto: amountDue(t, usdEur) },
      { nombre: "overdue_clients", texto: String(t.overdue_clients) },
    ],
  };
}

/** Thursday. Same `sentOnPhone` as Monday. */
export function thursdayPlan(t: WeeklyTarget, usdEur: UsdEurDecimals, sentOnPhone = 0): Plan {
  // The paused owner already got `cartera_pausada`, which stands for both days.
  if (t.paused) return { skip: "pausado" };
  // `cartera_attention` used to reach test accounts too. The family is for real accounts
  // only, and there is no older Thursday template left to fall back on.
  if (t.is_test) return { skip: "cuenta_de_prueba" };
  if (t.thursday_by_push) return { skip: "cede_push" };
  if (t.thursday_used) return { skip: "cita_usada" };

  const books = ledgersOf(t.country).map((l) => t.ledgers[l]);
  const debts = books.some((f) => f && (Number(f.overdue_count) > 0 || Number(f.soon_count) > 0));
  const items = t.out_of_stock + t.low_stock + t.open_orders > 0;
  // PRODUCTS AND ORDERS ONLY WHEN SOMETHING IS NEW. Owner's decision of 2026-11-14 («Solo lo
  // que cambió», «Bloque solo si hay algo nuevo»): a product ran out or started running low,
  // or an order arrived, since last Thursday.
  const somethingNew = items && Number(t.new_attention_items ?? 0) > 0;

  // «Con deudores, el jueves sale siempre» (owner, 2026-11-06). Without them, only something
  // new about products or orders sends a message: `atencion_productos`, below.
  if (!debts && !somethingNew) return { skip: items ? "sin_novedad" : "sin_cobros" };

  if (t.phone_slots_used + sentOnPhone >= PHONE_WEEKLY_CAP) return { skip: "tope_telefono" };

  const name = ownerName(t) || "hola";

  // NO DEBTS, SOMETHING NEW ABOUT PRODUCTS OR ORDERS: `atencion_productos`, approved by Meta on
  // 2026-11-16. «Debts» here are the two lines the Thursday reports, overdue and due within 7
  // days: an owner who is owed only on fiados WITHOUT a deadline gets it too, owner's decision
  // of 2026-11-16 («Sí, que salga»). The message speaks of products and orders only, so it is
  // true whatever is owed. The three figures are today's totals, as in `atencion_negocio`.
  if (!debts) {
    return {
      template: TEMPLATES.attentionProducts,
      params: [
        { nombre: "owner_name", texto: name },
        { nombre: "out_of_stock", texto: String(t.out_of_stock) },
        { nombre: "low_stock", texto: String(t.low_stock) },
        { nombre: "open_orders", texto: String(t.open_orders) },
      ],
    };
  }

  const common = [
    { nombre: "owner_name", texto: name },
    { nombre: "overdue_summary", texto: overdueSummary(t, true, usdEur) },
    { nombre: "due_summary", texto: dueSoonSummary(t, usdEur) },
  ];

  // With debts, the products and orders lines come back only when something is new (see
  // `somethingNew`). When they do, they carry TODAY'S TOTALS, the figures Reportes shows; a
  // count of only the new ones would say «1 agotado» with 4 out in the app. With nothing new,
  // `atencion_cobros`.
  if (somethingNew) {
    return {
      template: TEMPLATES.attentionBusiness,
      params: [
        ...common,
        { nombre: "out_of_stock", texto: String(t.out_of_stock) },
        { nombre: "low_stock", texto: String(t.low_stock) },
        { nombre: "open_orders", texto: String(t.open_orders) },
      ],
    };
  }
  return { template: TEMPLATES.attentionDebts, params: common };
}

// ═══════════════════════════════════════════════════════════════════════════
// `cierre_mensual`: THE CLOSE OF LAST MONTH, ON A THURSDAY BEFORE THE 15TH
//
// Approved by Meta on 2026-11-16. The figures come from `lib/reports/cierre-del-mes.ts`, the
// same computation the «Cierre de …» card in Reportes draws, so the button lands on the
// figure the message said.
//
// WHICH THURSDAY, from the spec and the owner's answer of 2026-11-16:
//   - «Toma un jueves que iba a salir callado»: a Thursday with nothing else to say takes it,
//     inside the Thursday slot and under the phone cap.
//   - Only the Thursdays from the 1st to the 14th («si no hay ninguno antes del día 15»).
//     Every month has exactly two of them.
//   - If neither was quiet, the second one sends it AS A THIRD MESSAGE, next to the debts
//     notice and outside the cap: «Sale como tercer mensaje». The owner declared it
//     extraordinary that day so the close never costs him his debts notice («el jueves nunca
//     se calla si hay deudores»). Written in CLAUDE.md, «Un tendero recibe dos mensajes».
//   - Once per month: a close that went out (or is on its way) is not sent again.
//   - Never with less than 80 % of the lines carrying a frozen cost (spec), never with no
//     sales in the month (it would say «0 ventas»), never to a paused or test account.
// ═══════════════════════════════════════════════════════════════════════════

export type MonthlyCloseContext = {
  /** Day of the month of this week's Thursday, at the business. */
  thursdayDay: number;
  /** A `cierre_mensual` already went out, or is on its way, since this month started. */
  alreadySent: boolean;
  /** The month's close; null when it was not loaded because nothing could be sent. */
  cierre: CierreDelMes | null;
};

export type MonthlyCloseSkip =
  | "pausado"
  | "cuenta_de_prueba"
  | "fuera_de_ventana"
  | "cierre_enviado"
  | "sin_ventas_mes"
  | "costos_incompletos"
  | "esperando_jueves_callado";

export type MonthlyClosePlan =
  | { template: string; params: Parametro[]; extraordinary: boolean }
  | { skip: MonthlyCloseSkip };

// The Thursday plan's reasons for staying quiet: nothing to tell him that week.
const QUIET: readonly SkipReason[] = ["sin_cobros", "sin_novedad", "cede_push"];

/**
 * «$120,00 y €15,00». A loss keeps its sign: «-$12,50». A book with no sales is not written,
 * and neither is one with no line carrying a cost: its profit is unknown, and «€0,00» would
 * invent it (`LibroDelCierre.conCosto`). The 80 % rule guarantees at least one book is left.
 */
export function profitSummary(t: WeeklyTarget, c: CierreDelMes, usdEur: UsdEurDecimals): string {
  const parts = ledgersOf(t.country)
    .filter((l) => Number(c.libros[l]?.ventas ?? 0) > 0 && Number(c.libros[l]?.conCosto ?? 0) > 0)
    .map((l) => money(c.libros[l]!.ganancia, l, usdEur));
  return parts.length ? parts.join(" y ") : money(0, ledgersOf(t.country)[0], usdEur);
}

/** «5 ventas por $340,00 y 3 ventas por €50,00», net of the month's returns. */
export function monthlySalesSummary(t: WeeklyTarget, c: CierreDelMes, usdEur: UsdEurDecimals): string {
  return perLedger(
    t,
    (l) => {
      const b = c.libros[l];
      return b ? { count: b.ventas, amount: b.vendido } : null;
    },
    "venta",
    "ventas", usdEur,
  );
}

/**
 * Whether the close goes this run, and how. `thursday` is what `thursdayPlan` decided for the
 * same owner; `sentOnPhone` what this run already sent to that number.
 */
export function monthlyClosePlan(
  t: WeeklyTarget,
  thursday: Plan,
  ctx: MonthlyCloseContext,
  usdEur: UsdEurDecimals, sentOnPhone = 0,
): MonthlyClosePlan {
  if (t.paused) return { skip: "pausado" };
  if (t.is_test) return { skip: "cuenta_de_prueba" };
  if (ctx.thursdayDay > 14) return { skip: "fuera_de_ventana" };
  if (ctx.alreadySent) return { skip: "cierre_enviado" };
  const c = ctx.cierre;
  if (!c || c.lineas === 0) return { skip: "sin_ventas_mes" };
  if (!c.completo) return { skip: "costos_incompletos" };

  const quiet = "skip" in thursday && QUIET.includes(thursday.skip);
  const capFree = t.phone_slots_used + sentOnPhone < PHONE_WEEKLY_CAP;
  const secondThursday = ctx.thursdayDay >= 8;
  let extraordinary: boolean;
  if (quiet && capFree) extraordinary = false;
  else if (secondThursday) extraordinary = true;
  else return { skip: "esperando_jueves_callado" };

  return {
    template: TEMPLATES.monthlyClose,
    extraordinary,
    params: [
      { nombre: "owner_name", texto: ownerName(t) || "hola" },
      { nombre: "month_name", texto: c.mes.monthName },
      { nombre: "sales_summary", texto: monthlySalesSummary(t, c, usdEur) },
      { nombre: "profit_summary", texto: profitSummary(t, c, usdEur) },
      { nombre: "lines_without_cost", texto: String(c.lineasSinCosto) },
    ],
  };
}
