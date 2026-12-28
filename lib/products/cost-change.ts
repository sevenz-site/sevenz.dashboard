import { mismoNumero, priceFromCost, priceIn, type BolivarRates, type CostCurrency, type PriceCurrency } from "@/lib/products/price";
import type { UsdEurDecimals } from "@/lib/money/decimals";

// WHAT AN INVOICE DOES TO A PRODUCT HE ALREADY HAS (owner, 2026-12-27; migration 299).
//
// «Actualiza el costo al sumar inventario desde la factura», and with Rosa's coffee in front of him:
// the product takes the cost of its LATEST invoice; the sale price «Sube con su margen» when the cost
// goes up and does not come down when it goes down.
//
// ONE FUNCTION FOR THE CARD AND FOR THE SAVE: the card says «$11.000 → $12.375» before the tap and
// the server works it out again with the product as it is then. Two calculations would one day
// promise one price and publish another.
//
// WHEN THE PRICE STAYS even though the cost went up, and the card says so:
//   · no saved margin: he typed that price, and there is no margin to keep;
//   · a price typed by hand in another currency of that tier: `recalcularDesdeCosto` in the product
//     form leaves those alone too. The same number in dollars and euros is not that, it moves along;
//   · no way to compare (no previous cost, or a currency with no rate).

export type PriceTierKey = "retail" | "wholesale";

export type PricedTier = { price: number; currency: PriceCurrency; margin: number | null; pinned: boolean };

export type PricedProduct = {
  cost: number | null;
  costCurrency: CostCurrency | null;
  retail: PricedTier | null;
  wholesale: PricedTier | null;
  // The day of his latest purchase: an older invoice does not change today's cost.
  lastPurchase: string | null;
};

export type NewCost = { amount: number; currency: PriceCurrency };

export type CostChange = {
  before: { amount: number; currency: CostCurrency } | null;
  after: NewCost;
  // `older`: this invoice is from before his latest purchase, so nothing changes.
  // `changed`: another cost, and no way to tell whether it is more.
  kind: "up" | "down" | "same" | "first" | "changed" | "older";
  prices: { tier: PriceTierKey; currency: PriceCurrency; before: number; after: number; margin: number | null; typed: boolean; belowCost: boolean }[];
};

const inCurrency = (c: NewCost, target: PriceCurrency, rates: BolivarRates | null, usdEur: UsdEurDecimals): number | null =>
  c.currency === target || mismoNumero(c.currency, target)
    ? c.amount
    : rates == null ? null : (priceIn(target, c, rates, usdEur).amount ?? null);

export function costChange(
  product: PricedProduct,
  after: NewCost,
  purchaseDay: string,
  rates: BolivarRates | null,
  usdEur: UsdEurDecimals,
): CostChange {
  const before = product.cost != null && product.cost > 0 && product.costCurrency ? { amount: product.cost, currency: product.costCurrency } : null;
  const kind = ((): CostChange["kind"] => {
    if (product.lastPurchase && purchaseDay < product.lastPurchase) return "older";
    if (!before) return "first";
    if (before.currency === after.currency && before.amount === after.amount) return "same";
    const compared = before.currency === "OTHER" ? null : inCurrency(after, before.currency, rates, usdEur);
    if (compared == null || compared === before.amount) return "changed";
    return compared > before.amount ? "up" : "down";
  })();

  const prices = (["retail", "wholesale"] as const).flatMap((tier) => {
    const t = product[tier];
    if (!t) return [];
    const raised = kind === "up" && t.margin != null && !t.pinned ? priceFromCost(after.amount, after.currency, t.margin, t.currency, rates, usdEur) : null;
    const price = raised != null && raised > t.price ? raised : t.price;
    const cost = kind === "older" ? null : inCurrency(after, t.currency, rates, usdEur);
    return [{ tier, currency: t.currency, before: t.price, after: price, margin: t.margin, typed: t.margin == null || t.pinned, belowCost: cost != null && price < cost }];
  });
  return { before, after, kind, prices };
}

/**
 * The day a purchase counts for: the one on the paper, or the one it was uploaded. NEVER A FUTURE DAY:
 * a date misread as next year would make every later invoice «older» and freeze his cost for good.
 */
export function purchaseDay(documentDate: string | null, uploadedAt: string): string {
  const uploaded = uploadedAt.slice(0, 10);
  return documentDate && documentDate < uploaded ? documentDate : uploaded;
}

/** The overrides that are his own figure and not the base's number carried to another currency. */
export const hasPinnedPrice = (base: number, overrides: readonly number[]): boolean => overrides.some((a) => a !== base);
