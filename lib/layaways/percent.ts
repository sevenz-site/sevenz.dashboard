// AN AMOUNT AND ITS PERCENTAGE OF THE TOTAL, in every layaway screen of both sides (CT-186).
//
// Owner's rule of 2026-12-03 (CLAUDE.md, «En el apartado, todo monto va con su porcentaje»):
// «deben mostrarse siempre monto y porcentaje en los abonos del sistema de apartado», scope
// «Retención y abono». The base is the TOTAL of that currency in the layaway, the same base as
// the retention (decision B of that day, CT-187), so the two percentages read on one scale.
//
// ONE FUNCTION FOR EVERY SCREEN, on purpose: the owner's screen, the customer's link and the
// WhatsApp text must never round the same payment differently. No imports, so `qa/` can load it.

/** The retention options of «Si el cliente cancela», besides «Devolver todo» and «Otro porcentaje». */
export const RETENTION_PRESETS = [5, 10, 15, 20, 25, 30] as const;

/**
 * A PERCENTAGE THE SHOPKEEPER MAY AGREE AS RETENTION: a preset, or one he typed under «Otro
 * porcentaje» (owner's request of 2026-12-11). WHOLE, FROM 1 TO 100. Whole because the amount is
 * stored exact to four decimals (migration 250) and a whole percentage of an amount in cents
 * always fits in four (in thousandths, dollars and euros since 2026-12-17, it can need a fifth:
 * see `retentionAmountOfPercent`); 12,5 % of $1,45 is $0,18125, which would not, and «exacta» would stop
 * being true in the fifth decimal. Zero is not here: keeping nothing is «Devolver todo lo
 * abonado», its own option. The form and `crearApartado` both ask this one function.
 */
export function isRetentionPercent(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 100;
}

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
 *
 * AFTER A PARTIAL DELIVERY «the full agreed amount» is the agreed retention of what was still set
 * aside (`agreedRetentionStillSetAside`). Owner's decision of 2026-12-10, «Tras una entrega
 * parcial lo retenido debe ser lo acordado», asked with this case: María sets aside two pairs of
 * shoes of $50 at 10 % ($10), pays $60, takes one pair and cancels the other. The business keeps
 * $5; the cancel sheet said «retención acordada (10 %)… Retienes $5,00» and this row then read
 * «Retenido $5,00 · 5 %», two screens of the same cancellation naming two percentages. It reads
 * 10 % now. Known cost, named to him before he chose: «Devuelto $5,00 · 5 %» sits right above
 * «Retenido $5,00 · 10 %», the same amount with two percentages, because every other row of the
 * card is a share of the total and this one is the agreement.
 *
 * `undelivered` is the value of that currency's lines that were never delivered. Left out, it is
 * the total: nothing was delivered.
 */
export function retainedPercentLabel(
  retained: number,
  agreed: { amount: number; percent?: number | null } | null | undefined,
  total: number,
  undelivered: number = total,
  // The layaway block's currency: «the same amount» is within half of ITS smallest unit, 0.0005
  // for dollars and euros since the owner's decision of 2026-12-17 (was a flat 0.005, which with
  // three decimals would read $0,307 kept of $0,31 agreed as «10 %»).
  currency?: string,
): string {
  if (agreed && agreed.amount > 0) {
    const due = agreedRetentionStillSetAside(agreed.amount, total, undelivered);
    if (due > 0 && Math.abs(retained - due) < halfUnitOf(currency)) return retentionPercentLabel(agreed, total);
  }
  return percentLabel(retained, total);
}

/** Four decimals, what the retention columns keep (migration 250). */
export const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

// Decimals per currency, owner's decision of 2026-12-17: dollars and euros 3, pesos 2. The same
// answer as `moneyDecimals` (lib/money/decimals.ts), copied because this file has no imports.
// No currency (a `qa/` call from before that day): 2, the precision those callers were written for.
const decimalsOf = (currency: string | undefined) => (currency === "USD" || currency === "EUR" ? 3 : 2);
const halfUnitOf = (currency: string | undefined) => 0.5 / 10 ** decimalsOf(currency);

/**
 * A PRESET RETENTION IS THE PERCENTAGE OF THE TOTAL, EXACT, not rounded to cents.
 *
 * Owner's decision of 2026-12-10 («Exacta, $0,145»), asked with this case: Ana sets aside rice of
 * $1,45 at 10 %. 10 % of $1,45 is $0,145. The app kept $0,14 -- `1.45 * 10 / 100` is
 * 0.14500000000000002 in floating point and the rounding to cents that followed fell on the low
 * side -- so the business retained 9,7 % of a layaway it had agreed at 10 %. Three options were
 * put to him: leave $0,14, round to the cent ($0,15, the recommendation) or keep $0,145. He
 * chose the exact figure, told its cost: it is the only dollar amount of the app with a third or
 * fourth decimal, and cash cannot pay «Devuelves $1,305» to the last digit.
 *
 * FOUR DECIMALS WERE ENOUGH AND EXACT while a total had cents: cents × percent is an integer and
 * dividing it by 10.000 needs no fifth decimal. Integer arithmetic on purpose, for the float above.
 * Since 2026-12-17 a dollar or euro total has thousandths, and the result is rounded to the
 * fourth (see the body). `currency` is required: the precision of the total depends on it.
 *
 * ONE FUNCTION FOR THE FORM AND THE SERVER (`layaway-payment-fields.tsx`, `crearApartado`), so the
 * «Retienes …» the shopkeeper reads before saving is the figure that gets stored.
 *
 * WHAT STAYS IN CENTS: «Otro monto», which the shopkeeper types (bolívares convert to cents as a
 * payment does), and what the business holds. A layaway agreed before migration 250 keeps the
 * rounded amount it was agreed with: the past is not recomputed.
 */
export function retentionAmountOfPercent(total: number, percent: number, currency: string): number {
  if (!(total > 0) || !(percent > 0)) return 0;
  // The total in its currency's smallest unit (thousandths of a dollar or euro since the owner's
  // decision of 2026-12-17, cents of a peso), times a whole percentage, is an integer of
  // hundred-thousandths (dollars, euros) or ten-thousandths (pesos). Pesos fit the four decimals
  // the columns keep, exact. Dollars and euros can need a FIFTH ($1,455 at 15 % is $0,21825):
  // rounded half-up to the fourth here, the precision of `layaway_retentions.amount`. Exact
  // whenever the total's third decimal is zero or the percentage is a multiple of 10.
  const d = decimalsOf(currency);
  const units = Math.round(total * 10 ** d);
  return Math.round((units * percent) / 10 ** (d - 2)) / 10_000;
}

/**
 * THE AGREED RETENTION OF WHAT IS STILL SET ASIDE: the agreed amount, in proportion to the lines
 * not delivered (edge 20 of the plan, «la retención se calcula solo sobre lo que queda»), to four
 * decimals since 2026-12-10 (`retentionAmountOfPercent`): 15 % of $3,05 is $0,4575, and with the
 * $1,45 of rice still set aside it is $0,2175, which is 15 % of $1,45 to the last digit. With
 * nothing delivered it is the agreed amount itself.
 *
 * One function for the cancel sheet's ceiling and for the «Retenido» label, so the figure the
 * shopkeeper confirms and the percentage written afterwards cannot come from two formulas.
 * `cancel_layaway` (migration 250) computes the same ceiling in SQL and is the one that refuses a
 * retention above it; neither caller applies the other half of that ceiling here (never more
 * than what the business holds), which is the caller's to apply.
 */
export function agreedRetentionStillSetAside(agreedAmount: number, total: number, undelivered: number): number {
  if (!(total > 0) || !(agreedAmount > 0) || !(undelivered > 0)) return 0;
  return r4((agreedAmount * Math.min(undelivered, total)) / total);
}
