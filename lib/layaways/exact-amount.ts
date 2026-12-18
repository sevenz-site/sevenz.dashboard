// A RETENTION IS WRITTEN WITH THE DECIMALS IT HAS (CT-186).
//
// Owner's decision of 2026-12-10 («Exacta, $0,145»): a retention is the agreed percentage of the
// total, exact, not rounded to cents. The arithmetic and the whole case are in
// `retentionAmountOfPercent` (`lib/layaways/percent.ts`); this file is only how the figure is
// written, on both faces and in the WhatsApp text.
//
// ONLY FOR THE LAYAWAY'S RETENTION AND WHAT IT LEAVES TO REFUND. Every other amount of the app
// keeps its currency's precision and `formatPriceAmount`. For an amount at that precision the two
// return the same string, so a caller that formats «Abonado», «Devuelto» and «Retenido» with one
// function may use this one for the three.
//
// Since the owner's decision of 2026-12-17 dollars and euros carry 3 decimals everywhere
// (`lib/money/decimals.ts`), so `formatPriceAmount` already writes «$0,145» and the only digit
// this file still adds for them is the fourth («$0,2175»). Pesos keep 2 and get the third and
// fourth appended, as before. Until that day the base was always cents, for every currency.

import { moneyDecimals, type UsdEurDecimals } from "@/lib/money/decimals";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";

/**
 * «$6,000», «$0,145», «$0,2175», «$ 188,3325»: the currency's own decimals always (3 for dollars
 * and euros, 2 for pesos), the digits after them up to the fourth only when they are not zero.
 * Never more than four: that is what the columns keep (migration 250).
 */
export function formatExactAmount(amount: number, currency: PriceCurrency, usdEur: UsdEurDecimals): string {
  const decimals = moneyDecimals(currency, usdEur);
  // Bolívares already print four; nothing to append.
  if (decimals >= 4) return formatPriceAmount(amount, currency, usdEur);
  const tenThousandths = Math.round(amount * 10_000);
  // How many ten-thousandths make one unit of the currency's precision: 10 for dollars and
  // euros, 100 for pesos.
  const perUnit = 10 ** (4 - decimals);
  const extra = Math.abs(tenThousandths) % perUnit;
  if (extra === 0) return formatPriceAmount(amount, currency, usdEur);
  // The part at the currency's precision, cut and not rounded: «$0,217» for 0,2175, and the rest
  // is appended to it.
  const base = formatPriceAmount(Math.trunc(tenThousandths / perUnit) / 10 ** decimals, currency, usdEur);
  // Every currency a layaway uses ends in its last decimal. Anything that does not keeps the
  // rounded figure rather than digits stuck after a currency code.
  if (!/\d$/.test(base)) return formatPriceAmount(amount, currency, usdEur);
  return base + String(extra).padStart(4 - decimals, "0").replace(/0+$/, "");
}
