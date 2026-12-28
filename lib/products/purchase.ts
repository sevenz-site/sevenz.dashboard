import type { PriceCurrency } from "@/lib/products/price";

// ONE PURCHASE of one product, as «Compras» shows it in the product and in the supplier.
export type Purchase = {
  id: string;
  productId: string;
  productName: string;
  /** The invoice's day; the day it was uploaded when the paper shows none. */
  day: string;
  createdAt: string;
  supplierName: string | null;
  documentNumber: string | null;
  invoiceId: string | null;
  quantity: number;
  cost: number;
  currency: PriceCurrency;
};

/**
 * How much the cost moved since the PREVIOUS purchase, in percent; `list` goes newest first. Null for
 * the first one, and when the currency changed: a percentage across currencies would be the rate's
 * movement and not the supplier's.
 */
export function movedSincePrevious(list: readonly Purchase[], index: number): number | null {
  const now = list[index], before = list[index + 1];
  if (!now || !before || now.currency !== before.currency) return null;
  const pct = ((now.cost - before.cost) / before.cost) * 100;
  return Math.abs(pct) < 0.005 ? 0 : pct;
}
