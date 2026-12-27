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
//   catalogLayaway a catalogue order registered as a layaway keeps it   (238, CT-186)
//   saleLayaway    a direct sale registered as a layaway gets it        (238, CT-186)
//
// The two layaway switches: owner's decision of 2026-12-03, «Al crear la promoción debería poder
// seleccionarse si también aplica para el sistema de apartado, igual que la selección de
// canales». A layaway is its own mode, neither de contado nor a fiado: what is paid when it is
// set aside decides nothing; the chip «Apartado» does.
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

import { roundMoney, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";

export type PromotionChannels = {
  catalogCash: boolean;
  catalogCredit: boolean;
  catalogLayaway: boolean;
  saleCash: boolean;
  saleCredit: boolean;
  saleLayaway: boolean;
};

export type PaymentMode = "cash" | "credit" | "layaway";
export type ChannelOrigin = "catalog" | "sale";

/**
 * A promotion saved before migration 232 applies everywhere its columns existed: the four of 232
 * default to true. The two of 238 default to FALSE: a promotion saved before 2026-12-03 never
 * considered layaways (owner's answer that day, «aprobado»).
 */
export const ALL_CHANNELS: PromotionChannels = {
  catalogCash: true,
  catalogCredit: true,
  catalogLayaway: false,
  saleCash: true,
  saleCredit: true,
  saleLayaway: false,
};

/**
 * Every channel on. Two uses: what «Crear promoción» starts with (every box ticked, the layaway
 * ones like the rest), and the channels of a catalogue order whose promotion was deleted since,
 * which keeps the discount it sealed however it is registered -- a layaway included.
 */
export const EVERY_CHANNEL: PromotionChannels = {
  catalogCash: true,
  catalogCredit: true,
  catalogLayaway: true,
  saleCash: true,
  saleCredit: true,
  saleLayaway: true,
};

/** From a `promotions` row read with `select("*")`. Absent 232 or 238: the defaults above. */
export function channelsFromRow(p: Record<string, unknown>): PromotionChannels {
  return {
    catalogCash: p.channel_catalog_cash !== false,
    catalogCredit: p.channel_catalog_credit !== false,
    catalogLayaway: p.channel_catalog_layaway === true,
    saleCash: p.channel_sale_cash !== false,
    saleCredit: p.channel_sale_credit !== false,
    saleLayaway: p.channel_sale_layaway === true,
  };
}

/** From the snake_case object `owner_promotion_percents` returns. Absent: the defaults above. */
export function channelsFromDb(raw: unknown): PromotionChannels {
  if (!raw || typeof raw !== "object") return ALL_CHANNELS;
  const r = raw as Record<string, unknown>;
  const on = (k: string) => r[k] !== false;
  const yes = (k: string) => r[k] === true;
  return {
    catalogCash: on("catalog_cash"),
    catalogCredit: on("catalog_credit"),
    catalogLayaway: yes("catalog_layaway"),
    saleCash: on("sale_cash"),
    saleCredit: on("sale_credit"),
    saleLayaway: yes("sale_layaway"),
  };
}

export function holds(c: PromotionChannels, origin: ChannelOrigin, mode: PaymentMode): boolean {
  if (origin === "catalog") return mode === "cash" ? c.catalogCash : mode === "credit" ? c.catalogCredit : c.catalogLayaway;
  return mode === "cash" ? c.saleCash : mode === "credit" ? c.saleCredit : c.saleLayaway;
}

/** Whether the promotion reaches this origin at all, with any payment. */
export function reaches(c: PromotionChannels, origin: ChannelOrigin): boolean {
  return holds(c, origin, "cash") || holds(c, origin, "credit") || holds(c, origin, "layaway");
}

/**
 * The ONE of de contado / a fiado it is limited to, or null when it holds for both (or for
 * none). The layaway is left out on purpose: this feeds the note under a sale paid de contado or
 * a fiado (frame 21b); a sale registered as a layaway asks `holds(…, "layaway")` instead.
 */
export function onlyMode(c: PromotionChannels, origin: ChannelOrigin): "cash" | "credit" | null {
  const cash = holds(c, origin, "cash");
  const credit = holds(c, origin, "credit");
  return cash === credit ? null : cash ? "cash" : "credit";
}

/**
 * The «Dónde aplica» row of the summary and the detail (frames 8 and 9, approved 2026-11-28):
 * «Pedidos del catálogo registrados de contado y ventas de contado».
 */
//
// 238: with no layaway channel on, the text is exactly the one approved on 2026-11-28, so every
// promotion saved before reads as it did. With one on, the catalogue part names each way it is
// registered («registrados de contado o como apartado») and «ventas en apartado» joins the
// sales. That wording is ours, pending its frame.
export function channelsLine(c: PromotionChannels, layawayLower = "apartado"): string {
  const parts: string[] = [];
  if (!c.catalogLayaway && !c.saleLayaway) {
    if (c.catalogCash && c.catalogCredit) parts.push("pedidos del catálogo");
    else if (c.catalogCash) parts.push("pedidos del catálogo registrados de contado");
    else if (c.catalogCredit) parts.push("pedidos del catálogo registrados a fiado");
  } else if (c.catalogCash && c.catalogCredit && c.catalogLayaway) {
    parts.push("pedidos del catálogo");
  } else {
    const ways: string[] = [];
    if (c.catalogCash) ways.push("de contado");
    if (c.catalogCredit) ways.push("a fiado");
    if (c.catalogLayaway) ways.push(`como ${layawayLower}`);
    if (ways.length) parts.push(`pedidos del catálogo registrados ${ways.join(" o ")}`);
  }
  if (c.saleCash) parts.push("ventas de contado");
  if (c.saleCredit) parts.push("ventas a fiado");
  if (c.saleLayaway) parts.push(`ventas en ${layawayLower}`);
  if (parts.length === 0) return "";
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * The line under a direct sale's total (frame 21b, owner's answer of 2026-11-28): «El 30% de
 * descuento aplica solo para pago de contado». With several % in the cart it drops the figure.
 * The fiado wording is ours (no frame drew a promotion limited to fiado), confirmed by the owner on 2026-11-28 («Sí, las 4»).
 */
export function onlyModeNote(mode: "cash" | "credit", percents: readonly number[]): string {
  const distinct = [...new Set(percents)];
  const what = distinct.length === 1 ? `El ${distinct[0]}% de descuento` : "El descuento";
  return mode === "cash" ? `${what} aplica solo para pago de contado.` : `${what} aplica solo para ventas a fiado.`;
}

/**
 * The layaway's counterpart of `onlyModeNote`: «El 50% de descuento no aplica al apartado».
 *
 * Owner's choice of 2026-12-27 («Avisar en pantalla»), after a $10 product read $5 de contado and
 * a fiado and $10 as a layaway with nothing on screen saying why: the promotion «Navidad» did not
 * reach «Ventas en apartado» (migration 238, decided 2026-12-03). The rule stays; the screen says
 * it. Wording is ours, modelled on frames 28 and 29.
 */
export function layawayExcludedNote(percents: readonly number[], layawayLower = "apartado"): string {
  const distinct = [...new Set(percents)];
  const what = distinct.length === 1 ? `El ${distinct[0]}% de descuento` : "El descuento";
  return `${what} no aplica al ${layawayLower}.`;
}

/**
 * The «−X%» chip beside a struck TOTAL, or null when no single figure is true of it.
 *
 * A total mixes lines: one at −50% and one at full price make a total that is not −50%. So the
 * chip is drawn only when every discounted line carries the same % AND the total itself comes
 * out at that % off its list total (within half a point); otherwise the struck figure goes alone.
 * Rule «Todo descuento se ve», owner, 2026-11-28, applied to the pay footers on 2026-12-27.
 */
export function totalPercentOff(total: number, listTotal: number, percents: readonly number[]): number | null {
  const distinct = [...new Set(percents.filter((p) => p > 0))];
  if (distinct.length !== 1 || listTotal <= 0 || total >= listTotal) return null;
  const off = (1 - total / listTotal) * 100;
  return Math.abs(off - distinct[0]) < 0.5 ? distinct[0] : null;
}

// At the currency's precision when the caller passes it (USD/EUR 3, COP 2, VES 4: owner's
// decision of 2026-12-17). `currency` is optional only so a caller not yet threading it keeps
// the old two-decimal behaviour instead of failing to compile; every caller that knows the
// currency should pass it.
const roundIn = (n: number, usdEur: UsdEurDecimals, currency?: string | null) => roundMoney(n, currency, usdEur);

/** A line as the channel decision sees it: its discounted price, its list price, where it holds. */
export type ChannelLine = {
  quantity: number;
  unitPrice: number; // with the promotion, when it carries one
  listPrice: number | null; // null: no promotion on this line
  cash: boolean; // the discount holds if this currency is paid de contado
  credit: boolean; // … if it is left a fiado
  layaway?: boolean; // … if it is registered as a layaway (238). Absent: it does not
};

export function lineUnitPrice(l: ChannelLine, mode: PaymentMode): number {
  if (l.listPrice == null) return l.unitPrice;
  const keeps = mode === "cash" ? l.cash : mode === "credit" ? l.credit : l.layaway === true;
  return keeps ? l.unitPrice : l.listPrice;
}

/** One currency's total if it is paid de contado, and if it is left a fiado. */
export function totalsByMode(
  lines: readonly ChannelLine[],
  usdEur: UsdEurDecimals,
  currency?: string | null,
): { cash: number; credit: number } {
  let cash = 0;
  let credit = 0;
  for (const l of lines) {
    cash += l.quantity * lineUnitPrice(l, "cash");
    credit += l.quantity * lineUnitPrice(l, "credit");
  }
  return { cash: roundIn(cash, usdEur, currency), credit: roundIn(credit, usdEur, currency) };
}

// Half a unit of the currency (was a flat 0.005, half a cent). With dollars at three decimals
// a flat half cent would call $0,004 short «paid in full». Same optional `currency` as above.
const slack = (currency?: string | null) => moneyTolerance(currency);

/** De contado when today's payment covers the de-contado total; a fiado otherwise. */
export function modeOf(paidToday: number, cashTotal: number, currency?: string | null): PaymentMode {
  return paidToday >= cashTotal - slack(currency) ? "cash" : "credit";
}

/** A fiado whose discounted total is fully paid today: see the header. */
export function creditLeavesNothing(
  paidToday: number,
  totals: { cash: number; credit: number }, currency?: string | null,
): boolean {
  return (
    modeOf(paidToday, totals.cash, currency) === "credit" &&
    totals.credit < totals.cash &&
    paidToday >= totals.credit - slack(currency)
  );
}
