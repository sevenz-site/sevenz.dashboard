import type { UsdEurDecimals } from "@/lib/money/decimals";
import { formatPriceAmount, type BolivarRates, type PriceCurrency } from "@/lib/products/price";
import { escalonParaCantidad, precioEnMoneda, type ProductoPublico } from "@/lib/products/public-pricing";

// WHAT CHANGED UNDER A CART WHEN A FRESH CATALOGUE ARRIVES — owner's decision of 2026-12-22,
// «Actualiza y avisa: debe hacerlo desde todos los flujos que se consulte el producto».
//
// The sale draws its products from the copy kept on the phone (`lib/products/sale-catalog.ts`)
// and asks the server for a fresh one behind it. A line already in the cart carries the product
// as it was when it went in. When the fresh copy lands, each line takes the product's new data,
// and the shopkeeper is told about every price that moved and every product that left the
// catalogue, so the figure he quoted to the customer is never replaced behind his back.
//
// The price compared is the line's unit price for its quantity and currency, before any
// promotion: the promotion is applied by the screen on top, equally to both sides.
//
// A PRICE ON THE PHONE NEVER CHARGES: `registrarVenta` reads every price again when saving, and
// refuses a trashed product («Uno de los productos ya no está disponible»). This only keeps what
// the screen SAYS equal to what the sale will save.

type Linea = { productId: string; name: string; quantity: number; currency: PriceCurrency; producto: ProductoPublico };

export type CambioDeLinea =
  | { kind: "price"; productId: string; name: string; before: number | null; after: number | null; text: string }
  | { kind: "gone"; productId: string; name: string; text: string };

function precioDeLinea(l: Linea, producto: ProductoPublico, rates: BolivarRates | null, usdEur: UsdEurDecimals) {
  const tier = escalonParaCantidad(producto, l.quantity);
  const bloque = tier === "wholesale" ? producto.wholesale : producto.retail;
  return precioEnMoneda(bloque ?? null, l.currency, rates, usdEur);
}

/**
 * The cart's lines with the fresh products, and what changed. Lines keep their quantity and
 * currency; only `producto` is replaced. A product missing from the fresh catalogue keeps its line
 * (removing it would hide the problem) and is reported as gone.
 */
export function aplicarCatalogoFresco<T extends Linea>(
  lineas: T[],
  frescos: ReadonlyMap<string, { name: string; producto: ProductoPublico }>,
  rates: BolivarRates | null,
  usdEur: UsdEurDecimals,
): { lineas: T[]; cambios: CambioDeLinea[] } {
  const cambios: CambioDeLinea[] = [];
  const nuevas = lineas.map((l) => {
    const fresco = frescos.get(l.productId);
    if (!fresco) {
      cambios.push({
        kind: "gone",
        productId: l.productId,
        name: l.name,
        text: `${l.name} ya no está en tu catálogo. Quítalo de la venta para poder guardarla.`,
      });
      return l;
    }
    const before = precioDeLinea(l, l.producto, rates, usdEur);
    const after = precioDeLinea(l, fresco.producto, rates, usdEur);
    if (before !== after) {
      cambios.push({
        kind: "price",
        productId: l.productId,
        name: fresco.name,
        before,
        after,
        text:
          after == null
            ? `${fresco.name} ya no tiene precio en esa moneda.`
            : `El precio de ${fresco.name} cambió a ${formatPriceAmount(after, l.currency, usdEur)}.`,
      });
    }
    return fresco.producto === l.producto ? l : { ...l, producto: fresco.producto };
  });
  return { lineas: nuevas, cambios };
}
