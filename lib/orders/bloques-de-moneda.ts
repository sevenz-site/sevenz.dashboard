import type { UsdEurDecimals } from "@/lib/money/decimals";
import type { CatalogOrderItemRow } from "@/lib/orders/catalog-orders";
import {
  edicionDeLinea,
  lineasAgregadasEn,
  type BorradorDeRegistro,
  type LineaEditada,
} from "@/lib/orders/borrador-de-registro";
import type { PriceCurrency } from "@/lib/products/price";
import {
  avisoApartadoDeLasPartes,
  avisoDeLasPartes,
  partesDeLaLinea,
  totalesDeLasPartes,
  type ParteDeLinea,
  type PromoDelPedido,
} from "@/lib/orders/promo-del-pedido";

// THE ORDER, GROUPED THE WAY IT IS NOW REGISTERED: BY CURRENCY.
//
// ===========================================================================
// WHY THIS IS A MODULE AND NOT A `reduce` INSIDE THE SCREEN
//
// `CT-147` turned the currency into the unit of work, so FOUR different places
// need the same answer to «what currencies does this order have, and what is
// in each»: the `1/4 Pedido` screen that draws one card per block, the
// `2/4 Confirmar` screen that lists one block's lines, the edit form that has
// to say which blocks survive its change, and the commit that calls the
// server once per block.
//
// Four copies of this grouping is four chances for them to disagree, and the
// way they would disagree is the worst one available: a currency the screen
// does not draw is a currency nobody registers, so the shopkeeper finishes
// the flow believing the order is done with part of it never written down.
//
// ===========================================================================
// «EDITAR» DECIDES WHICH BLOCK A LINE IS IN, NOT THE CATALOGUE
//
// A line is grouped by the currency the shopkeeper CHOSE, falling back to the
// one the customer ordered in. Grouping by the sealed currency would put a
// line in a block whose sale will never contain it — the card would promise a
// total the sale does not write.
//
// A LINE WHOSE PRODUCT IS GONE STILL COUNTS HERE, and it is deliberate: the
// `2/4` screen has to show it so the shopkeeper learns why it is being left
// out. What must not count it is anything deciding whether a block is
// REGISTRABLE, which is why `tieneAlgoQueCobrar` is separate.

export type LineaDelBloque = {
  id: string;
  productId: string | null;
  nombre: string;
  // What the customer agreed to, and what is being registered. They differ
  // only when «Editar» changed the quantity, and the screens show the pair
  // only then — the owner's decision of 2026-10-24: *«el resumen final debe
  // decir "el cliente pidió 5" y lo que se está registrando cuando difiera»*.
  cantidadPedida: number;
  cantidad: number;
  precioUnitario: number;
  // The currency the customer ordered in, kept so a moved line can say so.
  monedaSellada: string;
  // CT-184: the line carried a promotion (migration 228).
  promo?: boolean;
};

export type BloqueDeMoneda = {
  moneda: PriceCurrency;
  lineas: LineaDelBloque[];
  // Only the lines that can actually become a sale. A block whose products
  // all left the catalogue totals zero and cannot be registered.
  total: number;
};

export function bloquesDeMoneda(
  lineas: readonly CatalogOrderItemRow[],
  editadas: Record<string, LineaEditada> | undefined,
): BloqueDeMoneda[] {
  const porMoneda = new Map<string, LineaDelBloque[]>();
  for (const l of lineas) {
    const edicion = editadas?.[l.id];
    const moneda = String(edicion?.currency ?? l.currency ?? "");
    if (moneda === "") continue;
    const lista = porMoneda.get(moneda) ?? [];
    lista.push({
      id: l.id,
      productId: l.product_id,
      nombre: l.product_name,
      cantidadPedida: Number(l.quantity),
      cantidad: Number(edicion?.quantity ?? l.quantity),
      precioUnitario: Number(l.unit_price),
      monedaSellada: String(l.currency ?? ""),
      promo: l.promo_percent != null,
    });
    porMoneda.set(moneda, lista);
  }

  // ORDERED, AND NOT BY `Map` INSERTION. The screen draws these as a list the
  // shopkeeper works through top to bottom, and a list that reshuffles because
  // a line moved is one where the block you were about to tap is somewhere
  // else. Dollars first because it is the ledger most of these shops quote in.
  const orden = ["USD", "EUR", "COP"];
  return [...porMoneda.entries()]
    .map(([moneda, lineasDelBloque]) => ({
      moneda: moneda as PriceCurrency,
      lineas: lineasDelBloque,
      total: lineasDelBloque.reduce(
        (suma, l) => suma + (l.productId ? l.precioUnitario * l.cantidad : 0),
        0,
      ),
    }))
    .sort((a, b) => {
      const ia = orden.indexOf(a.moneda);
      const ib = orden.indexOf(b.moneda);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
}

// ── WHAT ONE BLOCK CHARGES, WITH THE DRAFT APPLIED ───────────────────
//
// The order lines as the server drew them, corrected by «Editar» / «−» «+»
// (`editadas`), minus the ones moved to another currency, plus the products
// added on step 1/3 that now sit in this currency (2026-11-19).
//
// ONE FUNCTION BECAUSE FOUR PLACES ASK: «Total a pagar» on steps 1/3 and 2/3,
// the ceiling of what the payment form lets the shopkeeper charge, the block
// card on `1/x Pedido`, and the «mala paga» check. Until this day the first two
// carried the same `reduce` twice; an added product counted in one and not the
// other would be a screen promising one figure and a ceiling allowing another.
//
// AN ADDED LINE WITH NO PRICE (no rate to convert with when it was added) adds
// nothing here; the server refuses that sale with its own message rather than
// this inventing a number.
export type LineaSelladaDelBloque = {
  id: string;
  productId: string | null;
  cantidad: number;
  precioUnitario: number;
  // CT-184: for a line that carried a promotion, what the customer ordered and in which
  // currency, so a changed quantity is priced like `registrarVenta` prices it.
  cantidadPedida?: number;
  monedaSellada?: string;
  promo?: boolean;
  // For the pay step's warning, which names the products whose discount depends on the payment.
  nombre?: string;
};

// WHAT ONE ORDER LINE COSTS ON THE REGISTRATION SCREENS, unrounded.
//
// CT-184, owner's decision of 2026-11-27 («2 rebajados y 1 normal»): a promotion line whose
// quantity changed keeps the sealed price for what the customer ordered and charges the rest at
// the edited (today's) price. THE SAME RULE AS `registrarVenta`, or the screen promises one
// figure and the sale writes another -- the failure of 2026-10-26.
//
// One function for the three places that price a line -- the block total, the line's own
// amount (`ImporteDeLinea`) and the summary card -- because on 2026-11-28 the line still said
// $195,00 (3 × $65) under a total of $159,60 that had the split right.
export function importeDeLaLinea({
  cantidad,
  cantidadPedida,
  precioSellado,
  precioEditado,
  promo,
}: {
  cantidad: number;
  cantidadPedida: number | null | undefined;
  precioSellado: number;
  // The edit's unit price, when the line was edited; it wins over the sealed one otherwise.
  precioEditado: number | null | undefined;
  promo: boolean | null | undefined;
}): number {
  const precioNuevo = precioEditado ?? precioSellado;
  if (promo && cantidadPedida != null && cantidad !== cantidadPedida) {
    const sellada = Math.min(cantidad, cantidadPedida);
    return sellada * precioSellado + (cantidad - sellada) * precioNuevo;
  }
  return cantidad * precioNuevo;
}

export function totalDelBloque(
  lineas: readonly LineaSelladaDelBloque[],
  moneda: string,
  borrador: BorradorDeRegistro | null,
  usdEur: UsdEurDecimals, promo: PromoDelPedido | null = null,
): number {
  return totalesDelBloque(lineas, moneda, borrador, usdEur, promo).cash;
}

// ── THE SAME BLOCK, WITH ITS PROMOTIONS (CT-184, migration 232) ──────
//
// Every line split into its priced parts by `partesDeLaLinea` -- the rules `registrarVenta`
// charges by -- and added up three ways: de contado (`cash`, what the screens show until the
// payment says otherwise), a fiado (`credit`; it differs when a promotion holds for one
// payment kind only) and before any discount (`list`, struck on the total card).
//
// WITHOUT `promo` (outside the registrar layout, or the promotion unreadable) it is the old
// sum: sealed prices, edited and added lines at their `unitPrice`.
export function totalesDelBloque(
  lineas: readonly LineaSelladaDelBloque[],
  moneda: string,
  borrador: BorradorDeRegistro | null,
  usdEur: UsdEurDecimals, promo: PromoDelPedido | null = null,
): {
  cash: number;
  credit: number;
  // CT-186, frame 14: the block set aside as a layaway. See `totalesDeLasPartes`.
  layaway: number;
  list: number;
  aviso: { pcts: number[]; nombres: string[] } | null;
  // 2026-12-27: the lines that lose their discount as a layaway, and every discounted part's %.
  avisoApartado: { pcts: number[]; nombres: string[] } | null;
  pcts: number[];
} {
  const porLinea: { nombre: string; partes: ParteDeLinea[] }[] = [];
  for (const l of lineas) {
    if (l.productId == null) continue;
    const edicion = edicionDeLinea(borrador, l.id);
    if (edicion && String(edicion.currency) !== String(moneda)) continue;
    porLinea.push({
      nombre: l.nombre ?? "",
      partes: partesDeLaLinea({
        lineaId: l.id,
        productId: l.productId,
        cantidad: edicion?.quantity ?? l.cantidad,
        cantidadPedida: l.cantidadPedida ?? l.cantidad,
        moneda,
        monedaSellada: l.monedaSellada ?? moneda,
        precioSellado: l.precioUnitario,
        precioDeHoy: edicion?.unitPrice,
        tier: edicion?.tier,
        promo,
      }, usdEur),
    });
  }
  for (const a of lineasAgregadasEn(borrador, moneda)) {
    porLinea.push({
      nombre: a.nombre,
      partes: partesDeLaLinea({
        lineaId: a.id,
        productId: a.productId,
        cantidad: a.quantity,
        cantidadPedida: null,
        moneda,
        monedaSellada: null,
        precioSellado: null,
        precioDeHoy: a.unitPrice ?? 0,
        tier: a.tier,
        promo,
      }, usdEur),
    });
  }
  const t = totalesDeLasPartes(porLinea.flatMap((x) => x.partes), usdEur, moneda);
  const pcts = porLinea.flatMap((x) => x.partes.flatMap((p) => (p.percent ? [p.percent] : [])));
  return { ...t, aviso: avisoDeLasPartes(porLinea), avisoApartado: avisoApartadoDeLasPartes(porLinea), pcts };
}

// A BLOCK WITH NOTHING LEFT TO SELL. Every one of its products has gone from
// the catalogue, so `registrarPedidoComoVenta` would refuse it — and the
// screen must not offer «Registrar» on something that cannot be registered.
export function tieneAlgoQueCobrar(bloque: BloqueDeMoneda): boolean {
  return bloque.lineas.some((l) => l.productId != null);
}

// THE CURRENCIES THIS ORDER STILL HAS, which is what `fijarLineaEditada`
// demands before it will store an edit. Computed from the blocks so it cannot
// drift from what the screen drew.
export function monedasVivas(bloques: readonly BloqueDeMoneda[]): string[] {
  return bloques.map((b) => b.moneda);
}
