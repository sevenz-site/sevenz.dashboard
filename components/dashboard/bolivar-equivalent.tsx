import { conHoy, formatBs } from "@/lib/exchange-rate/format";
import { DEFAULT_USD_EUR_DECIMALS } from "@/lib/money/decimals";
import { priceIn, type BolivarRates, type PriceCurrency } from "@/lib/products/price";
import { cn } from "@/lib/utils";

// «BS. … HOY» UNDER A FIGURE IN DOLLARS OR EUROS, across the sale (owner's request of 2026-12-18:
// «Los precios de los productos deben mostrar también su equivalencia en bolívares debajo del
// precio en divisa (EUR, USD)», and the same for the cart's subtotals and totals). One component
// because it is the same line on the product rows, the cart, the currency question and the footers.

/** What an amount is worth in bolívares at today's rate. Null where there is nothing to say: no
 *  rate (a Colombian business) or a figure that is not in dollars or euros. */
export function bolivarsToday(amount: number, currency: PriceCurrency, rates: BolivarRates | null): number | null {
  if (!rates || (currency !== "USD" && currency !== "EUR")) return null;
  if (!((currency === "EUR" ? rates.eur : rates.usd) > 0)) return null;
  // The decimals argument only rounds a figure in dollars or euros; this one is in bolívares, so
  // its value changes nothing. The caller passes the amount AS SHOWN: a subtotal already rounded
  // at the business's decimals, or «$0,38 · Bs. 352,79» would price two different sums.
  return priceIn("VES", { amount, currency }, rates, DEFAULT_USD_EUR_DECIMALS).amount;
}

export function BolivarEquivalent({
  amount,
  currency,
  rates,
  className,
}: {
  amount: number | null;
  currency: PriceCurrency | null;
  rates: BolivarRates | null;
  className?: string;
}) {
  const bs = amount != null && currency ? bolivarsToday(amount, currency, rates) : null;
  return bs == null ? null : (
    <span className={cn("text-xs whitespace-nowrap text-muted-foreground tabular-nums", className)}>
      {conHoy(formatBs(bs))}
    </span>
  );
}
