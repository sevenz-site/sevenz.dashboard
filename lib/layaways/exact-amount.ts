// A RETENTION IS WRITTEN WITH THE DECIMALS IT HAS (CT-186).
//
// Owner's decision of 2026-12-10 («Exacta, $0,145»): a retention is the agreed percentage of the
// total, exact, not rounded to cents. The arithmetic and the whole case are in
// `retentionAmountOfPercent` (`lib/layaways/percent.ts`); this file is only how the figure is
// written, on both faces and in the WhatsApp text.
//
// ONLY FOR THE LAYAWAY'S RETENTION AND WHAT IT LEAVES TO REFUND. Every other amount of the app is
// in cents and keeps `formatPriceAmount`. For an amount in cents the two return the same string,
// so a caller that formats «Abonado», «Devuelto» and «Retenido» with one function may use this one
// for the three.

import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";

/**
 * «$6,00», «$0,145», «$0,2175»: two decimals always, a third and a fourth only when they are not
 * zero. Never more than four: that is what the columns keep (migration 250).
 */
export function formatExactAmount(amount: number, currency: PriceCurrency): string {
  const tenThousandths = Math.round(amount * 10_000);
  const extra = Math.abs(tenThousandths) % 100;
  if (extra === 0) return formatPriceAmount(amount, currency);
  // The cents part, cut and not rounded: «$0,14» for 0,145, and the rest is appended to it.
  const base = formatPriceAmount(Math.trunc(tenThousandths / 100) / 100, currency);
  // Every currency a layaway uses ends in its cents. Anything that does not keeps the rounded
  // figure rather than digits stuck after a currency code.
  if (!/\d$/.test(base)) return formatPriceAmount(amount, currency);
  return base + String(extra).padStart(2, "0").replace(/0+$/, "");
}
