// WHERE A PROMOTION APPLIES (CT-184, migration 232).
//
// Owner's request of 2026-11-28: «que el dueño pueda elegir los canales por donde aplica el
// descuento (…) puede haber un dueño que solo quiera hacer una promo a través de un canal o tipo
// de transacción específica». Four switches:
//
//   catalogCash    a catalogue order registered de contado keeps the discount
//   catalogCredit  a catalogue order registered a fiado keeps it
//   saleCash       a direct sale (Nueva venta) paid in full gets it
//   saleCredit     a direct sale left a fiado gets it
//
// HOW «DE CONTADO» IS DECIDED, and it is one rule for the screens and for `registrarVenta`:
// per currency, what is paid today covers the total at the de-contado price. Anything less is a
// fiado -- «un fiado con abono parcial cuenta como fiado», owner's answer of 2026-11-28. It is
// the same test `PagoCampos` already uses for its chips («De contado» / «Fiado o crédito»), so
// the chip the owner sees and the price the server charges can never disagree.
//
// THE CASE THAT HAS NO GOOD ANSWER, said so nobody rediscovers it: a promotion only a fiado,
// and the customer pays today exactly the discounted total. Paying in full makes it de contado,
// so the discount does not hold; without the discount it is not paid in full, so it is a fiado
// and the discount holds. It is refused (`creditLeavesNothing`): a discount for fiado has to
// leave something owed. The frames never drew it: the rule and its wording are ours, confirmed by the owner on 2026-11-28 («Sí, las 4»).

export type PromotionChannels = {
  catalogCash: boolean;
  catalogCredit: boolean;
  saleCash: boolean;
  saleCredit: boolean;
};

export type PaymentMode = "cash" | "credit";
export type ChannelOrigin = "catalog" | "sale";

/** A promotion saved before migration 232 applies everywhere: the columns default to true. */
export const ALL_CHANNELS: PromotionChannels = { catalogCash: true, catalogCredit: true, saleCash: true, saleCredit: true };

/** From the snake_case object `owner_promotion_percents` returns. Absent (no 232): everywhere. */
export function channelsFromDb(raw: unknown): PromotionChannels {
  if (!raw || typeof raw !== "object") return ALL_CHANNELS;
  const r = raw as Record<string, unknown>;
  const on = (k: string) => r[k] !== false;
  return { catalogCash: on("catalog_cash"), catalogCredit: on("catalog_credit"), saleCash: on("sale_cash"), saleCredit: on("sale_credit") };
}

export function holds(c: PromotionChannels, origin: ChannelOrigin, mode: PaymentMode): boolean {
  if (origin === "catalog") return mode === "cash" ? c.catalogCash : c.catalogCredit;
  return mode === "cash" ? c.saleCash : c.saleCredit;
}

/** Whether the promotion reaches this origin at all, with either payment. */
export function reaches(c: PromotionChannels, origin: ChannelOrigin): boolean {
  return holds(c, origin, "cash") || holds(c, origin, "credit");
}

/** The ONE payment mode it is limited to, or null when it holds for both (or for none). */
export function onlyMode(c: PromotionChannels, origin: ChannelOrigin): PaymentMode | null {
  const cash = holds(c, origin, "cash");
  const credit = holds(c, origin, "credit");
  return cash === credit ? null : cash ? "cash" : "credit";
}

/**
 * The «Dónde aplica» row of the summary and the detail (frames 8 and 9, approved 2026-11-28):
 * «Pedidos del catálogo registrados de contado y ventas de contado».
 */
export function channelsLine(c: PromotionChannels): string {
  const parts: string[] = [];
  if (c.catalogCash && c.catalogCredit) parts.push("pedidos del catálogo");
  else if (c.catalogCash) parts.push("pedidos del catálogo registrados de contado");
  else if (c.catalogCredit) parts.push("pedidos del catálogo registrados a fiado");
  if (c.saleCash) parts.push("ventas de contado");
  if (c.saleCredit) parts.push("ventas a fiado");
  if (parts.length === 0) return "";
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * The line under a direct sale's total (frame 21b, owner's answer of 2026-11-28): «El 30% de
 * descuento aplica solo para pago de contado». With several % in the cart it drops the figure.
 * The fiado wording is ours (no frame drew a promotion limited to fiado), confirmed by the owner on 2026-11-28 («Sí, las 4»).
 */
export function onlyModeNote(mode: PaymentMode, percents: readonly number[]): string {
  const distinct = [...new Set(percents)];
  const what = distinct.length === 1 ? `El ${distinct[0]}% de descuento` : "El descuento";
  return mode === "cash" ? `${what} aplica solo para pago de contado.` : `${what} aplica solo para ventas a fiado.`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A line as the channel decision sees it: its discounted price, its list price, where it holds. */
export type ChannelLine = {
  quantity: number;
  unitPrice: number; // with the promotion, when it carries one
  listPrice: number | null; // null: no promotion on this line
  cash: boolean; // the discount holds if this currency is paid de contado
  credit: boolean; // … if it is left a fiado
};

export function lineUnitPrice(l: ChannelLine, mode: PaymentMode): number {
  if (l.listPrice == null) return l.unitPrice;
  return (mode === "cash" ? l.cash : l.credit) ? l.unitPrice : l.listPrice;
}

/** One currency's total if it is paid de contado, and if it is left a fiado. */
export function totalsByMode(lines: readonly ChannelLine[]): { cash: number; credit: number } {
  let cash = 0;
  let credit = 0;
  for (const l of lines) {
    cash += l.quantity * lineUnitPrice(l, "cash");
    credit += l.quantity * lineUnitPrice(l, "credit");
  }
  return { cash: round2(cash), credit: round2(credit) };
}

const SLACK = 0.005;

/** De contado when today's payment covers the de-contado total; a fiado otherwise. */
export function modeOf(paidToday: number, cashTotal: number): PaymentMode {
  return paidToday >= cashTotal - SLACK ? "cash" : "credit";
}

/** A fiado whose discounted total is fully paid today: see the header. */
export function creditLeavesNothing(paidToday: number, totals: { cash: number; credit: number }): boolean {
  return modeOf(paidToday, totals.cash) === "credit" && totals.credit < totals.cash && paidToday >= totals.credit - SLACK;
}
