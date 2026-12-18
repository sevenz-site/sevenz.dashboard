import type { UsdEurDecimals } from "@/lib/money/decimals";
import { marginFromPrice, type BolivarRates, type CostCurrency, type PriceCurrency } from "@/lib/products/price";
import { applyPromotion } from "@/lib/promotions/pricing";

// ── A PRICE BELOW WHAT THE PRODUCT COST ─────────────────────────────────────
//
// Owner's request of 2026-12-11: «cuando el precio de venta es menor al de costo, el sistema
// debe mostrar alerta para confirmar el agregar el producto de esa manera». Asked where, he chose
// «Hoja rápida y catálogo»: the quick sheet inside a sale and «Crear / Editar producto», so a
// price below cost is never saved without him confirming it, whichever door it comes through.
// Asked about a campaign, he chose «También con la promoción»: $2,50 against a $2 cost gains,
// but with a 30 % campaign it is charged $1,75, and that warns too.
//
// IT ASKS, IT NEVER REFUSES. Selling below cost is a real case (clearing stock about to expire,
// matching a neighbour's price), which is why step 2/4 of the editor only paints its «pierdes»
// line red. This function only says which prices lose; the dialog asks.
//
// One function for both doors (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE
// en un componente»: the decision in `lib/`, the drawing in `below-cost-dialog.tsx`).
//
// THE MARGIN IS `marginFromPrice`, the one step 2/4 and Reportes use: measured in the cost's
// currency, dollar and euro read as the same number (2026-12-10). So the dialog and the red line
// under the price cannot disagree about whether a price loses. A price it cannot measure (cost in
// «Otro», or a cross-currency price with no rates) gives no margin and no warning: it says
// nothing rather than guess.
//
// STRICTLY BELOW. Equal to the cost is 0 % and does not warn: «menor al de costo».

export type PriceTierKey = "retail" | "wholesale";

export type PriceToCheck = { tier: PriceTierKey; currency: PriceCurrency; price: number };

// A campaign the product will be in, with the % it gets in each tier. `wholesalePercent` null
// means the retail % (the promotions' own convention, `NewProductPromoGroup`).
export type PromoToCheck = { name: string; percent: number; wholesalePercent: number | null; startsOn: string | null };

export type BelowCostPrice = {
  tier: PriceTierKey;
  currency: PriceCurrency;
  // The price the client pays: the typed one, or the one after `promo`.
  price: number;
  // The loss, positive: 25 means «pierdes 25 %».
  lossPct: number;
  // Set when only the campaign takes it below cost.
  promo: { name: string; percent: number; startsOn: string | null; listPrice: number } | null;
};

export function pricesBelowCost({
  cost,
  costCurrency,
  prices,
  promos,
  rates,
}: {
  cost: number | null;
  costCurrency: CostCurrency | null;
  prices: PriceToCheck[];
  promos: PromoToCheck[];
  rates: BolivarRates | null;
}, usdEur: UsdEurDecimals): BelowCostPrice[] {
  const out: BelowCostPrice[] = [];
  for (const p of prices) {
    if (!(p.price > 0)) continue;
    const pct = marginFromPrice(cost, costCurrency, p.price, p.currency, rates);
    if (pct == null) continue;
    if (pct < 0) {
      // The list price already loses: the campaign only makes it worse, and one line says it.
      out.push({ tier: p.tier, currency: p.currency, price: p.price, lossPct: -pct, promo: null });
      continue;
    }
    for (const promo of promos) {
      const percent = p.tier === "wholesale" ? (promo.wholesalePercent ?? promo.percent) : promo.percent;
      if (!(percent > 0)) continue;
      const discounted = applyPromotion(p.price, percent, p.currency, usdEur);
      const withPromo = marginFromPrice(cost, costCurrency, discounted, p.currency, rates);
      if (withPromo != null && withPromo < 0) {
        out.push({
          tier: p.tier,
          currency: p.currency,
          price: discounted,
          lossPct: -withPromo,
          promo: { name: promo.name, percent, startsOn: promo.startsOn, listPrice: p.price },
        });
      }
    }
  }
  return out;
}
