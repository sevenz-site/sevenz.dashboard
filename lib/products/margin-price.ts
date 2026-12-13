import {
  marginFromPrice,
  parseTypedAmount,
  type BolivarRates,
  type CostCurrency,
  type PriceCurrency,
} from "@/lib/products/price";

// Moved here from `components/dashboard/producto-flujo.tsx` on 2026-11-26, unchanged, so the
// catalogue editor and the quick sheet of a sale (which can now re-save a catalogue product)
// store the same margin. Its comment travels with it.

// A pinned currency is one whose price was typed by hand (the field holds a value, even an
// empty one being retyped); see the longer comment where it is used in the editor.
export function estaDesvinculada(
  fijos: Partial<Record<PriceCurrency, string>>,
  currency: PriceCurrency,
): boolean {
  return fijos[currency] !== undefined;
}

// ── WHICH PRICE THE MARGIN IS READ FROM, IN ONE PLACE ──────────────────────
//
// Owner's rule of 2026-11-16: «solo el margen de lo tecleado, si una moneda queda sin
// escribirse el precio de venta, no tiene por qué reportarse margen». So the margin comes
// from a TYPED price only: the base, or a pinned currency. A currency following the rate
// never gives one.
//
// Order: the COST's currency when its price was typed (owner's rule of 2026-11-16, «si ese
// dueño compró ese producto en 5 dolares y lo vende en 7 dólares y 6.5 euros, el margen seguirá
// calculándose en la moneda del costo»), then the currency typed last in this visit, then the
// base, then any pinned currency with a figure (a product whose base price is empty but whose
// euro was typed). Whichever price is picked, `marginFromPrice` measures it in the cost's
// currency. With the cost in bolívares and two typed prices in other currencies, the last
// typed one decides. Three readers use
// it, and they must agree or the review contradicts the step it re-reads: the margin of step
// 2/4, the review of 4/4, and `margin_retail_pct` / `margin_wholesale_pct`, which Reportes
// shows in «Margen por producto».
//
// Accepted edge: reopening a product starts from the base again, so re-saving it for another
// reason stores the base's margin even if the euro was the last one typed months ago.
export function precioDelMargen(
  ultima: PriceCurrency | null,
  currencies: PriceCurrency[],
  fijos: Partial<Record<PriceCurrency, string>>,
  precioBase: number | null,
  monedaDelCosto: CostCurrency,
): { moneda: PriceCurrency; precio: number } | null {
  const base = currencies[0];
  const tecleado = (c: PriceCurrency): number | null => {
    if (c === base) return precioBase;
    if (!estaDesvinculada(fijos, c)) return null;
    const n = parseTypedAmount(fijos[c] ?? "");
    return n != null && n > 0 ? n : null;
  };
  const delCosto = currencies.find((c) => c === monedaDelCosto);
  const orden = [
    ...(delCosto != null ? [delCosto] : []),
    ...(ultima != null && currencies.includes(ultima) ? [ultima] : []),
    base,
    ...currencies.filter((c) => c !== base),
  ];
  for (const moneda of orden) {
    const precio = tecleado(moneda);
    if (precio != null) return { moneda, precio };
  }
  return null;
}

// ── THE MARGIN OF EACH CURRENCY, WHEN A PRODUCT HAS TWO PRICES ──────────────
//
// Owner's request of 2026-12-10: «debe mostrar el margen en dólares y euros en caso tal que tenga
// ambos precios, y en reportes también deben mostrarse ambas monedas». Bought at $10 and sold at
// $50 cash and €55 on credit, the product reads «400 % en dólares y 450 % en euros», not only the
// 400 % of the price `precioDelMargen` picks.
//
// One function for both readers, step 2/4 of the product editor and «Margen por producto» in
// Reportes, so they cannot disagree about the same product.
//
// ONLY TYPED PRICES give a margin, the 2026-11-16 rule written on `precioDelMargen`: a currency
// that follows the rate (a product saved before 2026-12-10 that never had its euro typed) is
// left out, as it was. Each price is measured by `marginFromPrice`, so dollar and euro are the
// same number and a bolívar cost still converts.
//
// ORDER: the cost's currency first (the one the owner invests in, and the one Reportes sorts
// by, his choice of 2026-12-10), then dollar, euro, peso.
export type MargenDeMoneda = { moneda: PriceCurrency; pct: number };

const ORDEN_DE_MONEDAS: PriceCurrency[] = ["USD", "EUR", "COP", "VES"];

export function margenesPorMoneda(
  cost: number | null,
  costCurrency: CostCurrency | null,
  precios: Partial<Record<PriceCurrency, number | null>>,
  rates: BolivarRates | null,
): MargenDeMoneda[] {
  const monedas = (Object.keys(precios) as PriceCurrency[]).sort((a, b) => {
    if (a === costCurrency) return -1;
    if (b === costCurrency) return 1;
    return ORDEN_DE_MONEDAS.indexOf(a) - ORDEN_DE_MONEDAS.indexOf(b);
  });
  const out: MargenDeMoneda[] = [];
  for (const moneda of monedas) {
    const precio = precios[moneda];
    if (precio == null || !(precio > 0)) continue;
    const pct = marginFromPrice(cost, costCurrency, precio, moneda, rates);
    if (pct != null) out.push({ moneda, pct });
  }
  return out;
}

// HOW TWO MARGINS ARE WRITTEN IN A ROW: «400 % en $ · 450 % en €», cost's currency first. One
// writer for every screen that lists them (Reportes, the editor's review, the product page and
// the order sheet), owner's request of 2026-12-10; each passes its own percent formatter, so
// the row keeps the number style of the screen it sits in. The editor's step 2/4 writes a
// sentence instead («…del 400 % en dólares y del 450 % en euros»), which is not a row.
export const SIMBOLO_DE_MONEDA: Record<string, string> = { USD: "$", EUR: "€", COP: "COP", VES: "Bs." };

export function textoDeMargenes(margenes: MargenDeMoneda[], pct: (n: number) => string): string {
  return margenes.map((m) => `${pct(m.pct)} en ${SIMBOLO_DE_MONEDA[m.moneda] ?? m.moneda}`).join(" · ");
}

// THE PRICES OF ONE TIER THAT CARRY A MARGIN: the base and the ones typed by hand, limited to the
// currencies the tier still has. A currency that follows the rate is left out on purpose: its
// price is a conversion of the base, so its «margin» would only repeat the base's, and with the
// flat dollar/euro cost (`mismoNumero`) it would even read a converted €4,59 against a $10 cost as
// a loss. Same rule as the editor's step 2/4 and Reportes.
export function preciosDelBloque(
  base: { amount: number; currency: PriceCurrency } | null,
  pinned: Partial<Record<PriceCurrency, number | null>>,
  monedas?: PriceCurrency[],
): Partial<Record<PriceCurrency, number | null>> {
  const out: Partial<Record<PriceCurrency, number | null>> = {};
  for (const c of Object.keys(pinned) as PriceCurrency[]) {
    if (!monedas || monedas.includes(c)) out[c] = pinned[c] ?? null;
  }
  if (base) out[base.currency] = base.amount;
  return out;
}

// A product row's cost as the margin functions take it, or null when there is none to compare
// against: no cost, or a cost in «otra moneda» (OTHER), which has no rate.
export function costoDeLaFicha(p: { cost: number | string | null; cost_currency: string | null }):
  | { amount: number; currency: CostCurrency }
  | null {
  if (p.cost == null || !(Number(p.cost) > 0)) return null;
  return ORDEN_DE_MONEDAS.includes(p.cost_currency as PriceCurrency)
    ? { amount: Number(p.cost), currency: p.cost_currency as CostCurrency }
    : null;
}
