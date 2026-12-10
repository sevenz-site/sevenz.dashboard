// AN AMOUNT AND ITS PERCENTAGE OF THE TOTAL, in every layaway screen of both sides (CT-186).
//
// Owner's rule of 2026-12-03 (CLAUDE.md, «En el apartado, todo monto va con su porcentaje»):
// «deben mostrarse siempre monto y porcentaje en los abonos del sistema de apartado», scope
// «Retención y abono». The base is the TOTAL of that currency in the layaway, the same base as
// the retention (decision B of that day, CT-187), so the two percentages read on one scale.
//
// ONE FUNCTION FOR EVERY SCREEN, on purpose: the owner's screen, the customer's link and the
// WhatsApp text must never round the same payment differently. No imports, so `qa/` can load it.

/** The retention options of «Si el cliente cancela», besides «Devolver todo» and «Otro monto». */
export const RETENTION_PRESETS = [5, 10, 15, 20, 25, 30] as const;

/**
 * The percentage STORED next to an amount: four decimals, the column's own
 * (`layaway_retentions.percent numeric(7,4)`). Zero total: zero.
 */
export function percentOfTotal(amount: number, total: number): number {
  if (!(total > 0) || !(amount > 0)) return 0;
  return Math.round((amount / total) * 100 * 10_000) / 10_000;
}

/**
 * The percentage as people read it: «10 %», «33,3 %». A whole number when it is one, otherwise
 * one decimal with a comma. Never «0 %» for money that exists: an amount too small to reach
 * 0,1 % reads «<0,1 %», because «0 %» next to «$0,05» says the money is not there.
 */
export function percentLabel(amount: number, total: number): string {
  return formatPercent(percentOfTotal(amount, total));
}

function formatPercent(p: number): string {
  if (p === 0) return "0 %";
  const one = Math.round(p * 10) / 10;
  if (one === 0) return "<0,1 %";
  return `${Number.isInteger(one) ? one : one.toFixed(1).replace(".", ",")} %`;
}

/**
 * THE PERCENTAGE OF AN AGREED RETENTION IS THE ONE THAT WAS AGREED, not one worked back from its
 * amount. Owner's correction of 2026-12-10: a layaway of $3,05 with a 10 % retention read
 * «Retienes $0,31 (10,2 %)», because 10 % of $3,05 is $0,305, the book keeps cents, and
 * $0,31 / $3,05 is 10,16 %. The shopkeeper chose 10 % and the screen has to say 10 %.
 *
 * `layaway_retentions.percent` stores it since migration 238: the preset as chosen, or, for
 * «Otro monto», the typed amount over the total -- so for a typed amount this returns exactly
 * what `percentLabel` did. The fallback to the amount covers a caller that does not have the
 * stored figure: `layaway_as_json` hands it over only from migration 248 on.
 *
 * NOT for money that actually moved (a payment, «Devuelto»): each of those is its own amount
 * over the total. «Retenido» in a cancelled layaway has its own function below.
 */
export function retentionPercentLabel(r: { amount: number; percent?: number | null }, total: number): string {
  if (!(r.amount > 0)) return "0 %";
  if (typeof r.percent === "number" && Number.isFinite(r.percent) && r.percent > 0) return formatPercent(r.percent);
  return percentLabel(r.amount, total);
}

/**
 * «RETENIDO» IN A CANCELLED LAYAWAY: the agreed percentage when what was kept IS the agreed
 * amount, otherwise its own amount over the total.
 *
 * Owner's decision of 2026-12-10 («Sí, ponlo en 10 %»), asked with this case: Gustavo sets aside
 * $3,05 at 10 %, pays $1,07 and cancels. The card read «Abonado $1,07 (35,1 %) · Devuelto $0,76
 * (24,9 %) · Retenido $0,31 (10,2 %)». The customer agreed to 10 % and was reading 10,2 %.
 *
 * WHAT IT DISPLACES, and both stay written: until that day this row was left on its own amount
 * on purpose, because then the card's percentages add up (24,9 + 10,2 = 35,1). They no longer
 * do by a tenth or two (24,9 + 10 = 34,9); the AMOUNTS still add up to the cent, and the owner
 * chose the agreed figure knowing it.
 *
 * ONLY WHEN THE FULL AGREED AMOUNT WAS KEPT. A customer who had paid $0,20 of a $0,31 retention
 * loses $0,20, which is 6,6 % of the total: writing «10 %» there would claim more than was kept.
 * No agreed retention for that currency (an old row, «Devolver todo»): the amount's own figure.
 */
export function retainedPercentLabel(
  retained: number,
  agreed: { amount: number; percent?: number | null } | null | undefined,
  total: number,
): string {
  if (agreed && agreed.amount > 0 && Math.abs(retained - agreed.amount) < 0.005) return retentionPercentLabel(agreed, total);
  return percentLabel(retained, total);
}
