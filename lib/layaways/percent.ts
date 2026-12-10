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
 * NOT for money that actually moved («Qué pasó con lo abonado», a payment): those percentages
 * add up to each other on the screen, and each one is its own amount over the total.
 */
export function retentionPercentLabel(r: { amount: number; percent?: number | null }, total: number): string {
  if (!(r.amount > 0)) return "0 %";
  if (typeof r.percent === "number" && Number.isFinite(r.percent) && r.percent > 0) return formatPercent(r.percent);
  return percentLabel(r.amount, total);
}
