// THE BOOK OF A LAYAWAY, PER CURRENCY, AND ITS STATE (CT-186, stage 4).
//
// The same sum as the database's `layaway_book()` (migration 237), computed from the rows a screen
// already read. ONE function for both faces of the app (CLAUDE.md, «Un valor visual que sale en
// más de una pantalla NACE en un componente»: the decision lives in `lib/`): the owner's detail,
// his list, the client's card and the customer's link grade a layaway with this, so they cannot
// contradict each other in front of the customer.
//
//   total      Σ round(quantity × unit_price, d) of the lines not released, d = 3 for dollars
//              and euros, 2 for pesos (owner's decision of 2026-12-17, see `layawayDecimals`)
//   delivered  the part of `total` already taken home
//   charged    the part of delivered lines that became a fiado (early delivery, D8)
//   paid       Σ payments
//   remaining  total − charged − paid      what the customer still has to pay
//   held       paid − (delivered − charged) the customer's money the business holds for what
//                                          is still on the shelf
//
// Dollars and euros are two books and are never added (D10): every figure is per currency.
//
// No imports, so `qa/` can load it.

export type LayawayLineForBook = {
  currency: string;
  quantity: number;
  unitPrice: number;
  deliveredAt: string | null;
  releasedAt: string | null;
  chargedAmount: number | null;
};

export type LayawayPaymentForBook = { currency: string; amount: number };

export type LayawayBookRow = {
  currency: string;
  total: number;
  delivered: number;
  charged: number;
  paid: number;
  remaining: number;
  held: number;
};

// DECIMALS PER CURRENCY. Owner's decision of 2026-12-17: dollars and euros are typed, stored and
// rounded with 3 decimals, pesos keep 2. The same answer as `moneyDecimals` in
// `lib/money/decimals.ts`, written out here because this file has no imports (header) and a
// layaway only ever holds USD, EUR or COP. The SQL `layaway_book()` must round the same way:
// 3 for USD/EUR, 2 for COP, or the screen and the database grade a layaway differently.
export function layawayDecimals(currency: string): number {
  return currency === "USD" || currency === "EUR" ? 3 : 2;
}
export function layawayRound(n: number, currency: string): number {
  const f = 10 ** layawayDecimals(currency);
  return Math.round(n * f) / f;
}
// Half of the currency's smallest unit: 0.0005 for dollars and euros, 0.005 for pesos. It was a
// flat half cent (0.005) until 2026-12-17, which with three decimals would call $0,004 «paid».
export function layawayTolerance(currency: string): number {
  return 0.5 / 10 ** layawayDecimals(currency);
}
// For a caller with no currency at hand: the smallest half-unit of the three, 0.0005. Correct for
// pesos too, since their figures are rounded to whole cents and never fall between 0 and 0.005.
export const LAYAWAY_TOLERANCE = 0.0005;

export function layawayBook(lines: LayawayLineForBook[], payments: LayawayPaymentForBook[]): LayawayBookRow[] {
  const order: string[] = [];
  const by = new Map<string, LayawayBookRow>();
  const row = (c: string) => {
    let r = by.get(c);
    if (!r) {
      r = { currency: c, total: 0, delivered: 0, charged: 0, paid: 0, remaining: 0, held: 0 };
      by.set(c, r);
      order.push(c);
    }
    return r;
  };
  for (const l of lines) {
    if (l.releasedAt) continue;
    const r = row(l.currency);
    const rd = (n: number) => layawayRound(n, l.currency);
    const value = rd(l.quantity * l.unitPrice);
    r.total = rd(r.total + value);
    if (l.deliveredAt) {
      r.delivered = rd(r.delivered + value);
      r.charged = rd(r.charged + (l.chargedAmount ?? 0));
    }
  }
  for (const p of payments) {
    const r = row(p.currency);
    r.paid = layawayRound(r.paid + p.amount, p.currency);
  }
  for (const r of by.values()) {
    r.remaining = layawayRound(r.total - r.charged - r.paid, r.currency);
    r.held = layawayRound(r.paid - (r.delivered - r.charged), r.currency);
  }
  return order.map((c) => by.get(c) as LayawayBookRow);
}

// ── THE STATE OF THE WHOLE LAYAWAY ─────────────────────────────────────────
//
// Stored is only what a person decides: open, delivered or cancelled (APARTADO-PLAN, «Decisiones
// técnicas de la etapa 1»). The rest is derived here, so «Vencido» needs no cron.
export type LayawayStatus = "in_progress" | "paid_to_deliver" | "overdue" | "partly_delivered" | "delivered" | "cancelled";

export function layawayStatus({
  stored,
  deadline,
  today,
  lines,
  book,
}: {
  stored: "open" | "delivered" | "cancelled";
  // `YYYY-MM-DD`, compared as text with the business's today (`businessToday`).
  deadline: string;
  today: string;
  lines: Pick<LayawayLineForBook, "deliveredAt" | "releasedAt">[];
  book: LayawayBookRow[];
}): LayawayStatus {
  if (stored === "cancelled") return "cancelled";
  if (stored === "delivered") return "delivered";
  const paidInFull = book.every((b) => b.remaining <= layawayTolerance(b.currency));
  const someDelivered = lines.some((l) => l.deliveredAt && !l.releasedAt);
  // ORDER OF PRECEDENCE, when two apply at once: see PRECEDENCE below.
  for (const s of PRECEDENCE) {
    if (s === "paid_to_deliver" && paidInFull) return s;
    if (s === "overdue" && !paidInFull && deadline < today) return s;
    if (s === "partly_delivered" && someDelivered) return s;
  }
  return "in_progress";
}

// «Pagado, por entregar» first: the shop owes the customer a product, the one state where the
// shopkeeper is the one who has to act (edge 4 of the plan). Then «Vencido», then «Entregado en
// parte». A layaway can be overdue AND partly delivered at once, and the frames draw each state
// alone: owner's decision of 2026-12-04, «Vencido», because the late money is what the
// shopkeeper has to chase; the delivered product still shows its own «Entregado» chip.
const PRECEDENCE = ["paid_to_deliver", "overdue", "partly_delivered"] as const;

// THE STATE'S WORDS AND TONE, owner's decision of 2026-12-04 (colors), one place for every screen.
export const LAYAWAY_STATUS_LABEL: Record<LayawayStatus, string> = {
  in_progress: "En curso",
  paid_to_deliver: "Pagado, por entregar",
  overdue: "Vencido",
  partly_delivered: "Entregado en parte",
  delivered: "Entregado",
  cancelled: "Cancelado",
};

export const LAYAWAY_STATUS_TONE: Record<LayawayStatus, "azul" | "verde" | "ambar" | "gris"> = {
  in_progress: "azul",
  paid_to_deliver: "verde",
  overdue: "ambar",
  partly_delivered: "azul",
  delivered: "verde",
  cancelled: "gris",
};
