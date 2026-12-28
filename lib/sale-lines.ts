// WHAT THE CLIENT TOOK — the shape, and the one sum.
//
// IT LIVES IN `lib/` AND NOT IN THE FIELD COMPONENT because three sides need
// it and only one of them is a screen: the picker builds these lines, the
// server action validates and stores them, and the movement's card adds them
// up to show the difference against the amount. A type exported from a
// `"use client"` file and imported by a server action works -- types are
// erased -- but it points the dependency the wrong way, and the next person
// importing something that is NOT a type from there gets a client module
// pulled into a server bundle.
//
// ===========================================================================
// ESTE ARCHIVO SE LLAMABA `movement-products.ts` HASTA EL 2026-10-17
//
// Las líneas colgaban del MOVIMIENTO (`movement_products`, migración `122`).
// Dejaron de hacerlo al llegar la venta: una venta pagada al contado **no
// escribe nada en `movements`** —el recálculo del saldo no tiene fila neutra,
// ver la migración `124`— así que sus productos no tenían movimiento del que
// colgar.
//
// Ahora cuelgan de la VENTA, y un fiado manual es «una venta sin pago». Una
// sola tabla contesta «qué se llevó el cliente», que era la alternativa a
// tener dos y que cada pantalla mirara en una o se quedara a medias.
//
// Se renombró el archivo y no solo su contenido a propósito: el nombre
// anterior nombraba una tabla que ya no existe, y un módulo que miente sobre
// dónde vive el dato es la clase de pista falsa que cuesta una tarde.

import { roundMoney, type UsdEurDecimals } from "@/lib/money/decimals";

export type LineaDeProducto = {
  // null = a product the shopkeeper typed on the spot and that does not exist
  // yet. The server creates it when the movement is saved.
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
};

// THE SUM LIVES ONCE. The form needs it to fill in the amount, and the card
// needs it to show the difference when the shopkeeper overrode that amount --
// two copies would eventually disagree by a rounding step, and the screen
// would be arguing with itself about money.
//
// Two decimals, ordinary rounding: the same `redondear` the rest of the
// pricing code uses.
//
// IT TAKES THE MINIMUM IT NEEDS -- quantity and price -- rather than a named
// type, so the same function serves the line being typed into the form and the
// line already stored. Two functions adding up the same thing is exactly the
// duplication this one exists to prevent.
//
// THE CURRENCY DECIDES THE PRECISION since the owner's decision of 2026-12-17: dollars and euros
// keep three decimals, pesos two (`roundMoney`). Optional because its only caller,
// `movement-products-field.tsx`, receives a formatter and not the currency; without one it
// rounds to two, as it always did, rather than guess.
export function totalDeLineas(
  lineas: { quantity: number; unitPrice: number }[],
  usdEur: UsdEurDecimals, currency?: string | null,
): number {
  const total = lineas.reduce((acc, l) => acc + l.quantity * l.unitPrice, 0);
  return currency === undefined ? Math.round(total * 100) / 100 : roundMoney(total, currency, usdEur);
}

// UNA LÍNEA YA GUARDADA, tal como la pinta la ficha del movimiento. Es la
// misma forma que `LineaDeProducto` sin `productId`: la ficha enseña qué se
// llevó, no a qué producto del inventario apunta -- y el día que ese producto
// se borre, la línea tiene que seguir leyéndose igual.
export type SaleLineRow = {
  name: string;
  quantity: number;
  unitPrice: number;
  // Migration 185. `id` only where a return can be registered: the owner's
  // detail of a fiado. `devuelto` is how many units came back, on both faces.
  // `stockCounted` says whether the shelf moves, so the modal can tell.
  id?: string;
  devuelto?: number;
  // What those units were worth. The next return is worked out from it.
  devueltoValor?: number;
  stockCounted?: boolean;
  // CT-184 (migration 231): the unit price before the promotion and its %, frozen with the
  // sale. Absent or null on a line without one, and on every sale before 231.
  listPrice?: number | null;
  promoPercent?: number | null;
  // ── LO QUE SE AÑADIÓ EL 2026-12-10, Y POR QUÉ DOS SON OPCIONALES ─────
  //
  // El dueño pidió ese día que su ficha de transacción enseñe «costo del
  // producto y ganancia por producto y ganancia total», y que la línea lleve
  // la foto del producto a la izquierda del nombre.
  //
  // `ProductosDelMovimiento` LO DIBUJAN LAS DOS CARAS -- la del tendero y la
  // del cliente (`/s/[token]/v/...` y `/s/[token]/t/...`) -- así que el costo
  // no puede vivir en una fila que el cliente reciba. No se esconde con un
  // `if` en el componente: SIMPLEMENTE NO VIAJA. Las páginas del dueño lo
  // piden (`lineasDe(..., { conCosto: true })`) y las del cliente no, así que
  // del lado del cliente el campo no existe ni en la carga RSC.
  //
  // El peor caso si esto se relaja: el cliente abre su enlace y lee cuánto le
  // gana el tendero en cada cosa que compró. No da error, no se ve raro, y
  // sólo se descubre mirando el enlace de un cliente.
  /** `sale_lines.product_id`: para la foto y para abrir la hoja del producto. */
  productId?: string | null;
  /**
   * `sale_lines.currency`: el LIBRO de esta línea.
   *
   * Hacía falta y no estaba, y su ausencia no daba error: quien la necesitaba
   * caía a `"COP"`, que `libroDeVenta` convierte en `null`, y entonces el
   * importe se formatea sin libro --«$ 1,15» en vez de «$1,15»-- y, peor, la
   * ganancia de una venta mixta se agrupaba entera bajo una sola moneda
   * inventada en vez de una fila por libro. Encontrado el 2026-12-10 probando
   * la pantalla, no leyendo el código: las cifras por línea salían correctas
   * porque la clave equivocada era la misma al escribir y al leer.
   */
  currency?: string | null;
  /** `products.photo_path`. LAS DOS CARAS: el dueño y el cliente (decisión del dueño, 2026-12-10). */
  photoPath?: string | null;
  /**
   * `sale_lines.unit_cost`: lo que costó UNA unidad el día que se vendió.
   *
   * SOLO LA CARA DEL DUEÑO. `undefined` donde no se pidió; `null` donde la
   * venta es anterior a las migraciones `194`/`195` y no congeló nada.
   */
  unitCost?: number | null;
  /**
   * `sale_lines.entry_amount` when `entry_currency` is `'VES'` (migration 271): the bolívares the
   * shopkeeper typed for a sale with no product (2026-12-17). Shown as typed, without «hoy», next
   * to the ledger figure. BOTH FACES: the owner's and the client's link (owner's answer that day).
   */
  entryBs?: number | null;
  /**
   * A sale registered from the assistant (MS-58, migration 303). OWNER'S FACE ONLY, like
   * `unitCost`: `lineasDe` fills them with `conCosto` and the client's pages never ask (D36, D76).
   * `undefined` where not asked, `null` where the line has none.
   *   · `commission`: «Comisiones e impuestos» of the whole line, in its currency (D66, D76).
   *   · `catalogPrice` / `catalogCost`: what the catalogue said, when this sale used another
   *     figure (D74, D75). `unitPrice` and `unitCost` are always what this sale used.
   */
  commission?: number | null;
  catalogPrice?: number | null;
  catalogCost?: number | null;
};

/** The typed bolívares of a line row, from either face's JSON; null when it has none. */
export function bolivaresTecleadosDe(l: {
  entry_currency?: string | null;
  entry_amount?: number | string | null;
}): number | null {
  if (l.entry_currency !== "VES" || l.entry_amount == null) return null;
  const n = Number(l.entry_amount);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// WHICH LINES OF A SALE BELONG TO ONE BOOK. A sale can be paid in two currencies: the
// dollar lines cash, the euro lines on credit. A fiado is one book of that sale, so it is
// named after ITS lines only. Found in production on 2026-11-13 during the money-path
// checklist: a mixed sale (Malta $0,80 cash, Camiseta €17,61 on credit) showed the euro
// fiado as «Fiado • Malta • Camiseta» in the shopkeeper's history -- the malta listed as
// owed when it had been paid. The amount was right; the label said something false.
//
// The client's view already filtered this way since migration 139 (`get_shared_balance`)
// and so did the transaction detail (`lineasDe`); three owner screens did not, so the two
// faces of the same fiado disagreed. This is the one rule, for every screen.
//
// NORMALISED: `sale_lines` spells the Colombian book 'COP' and `movements` spells it
// NULL. Comparing the raw columns matches no Colombian line at all.
export function libroDeLinea(currency: string | null | undefined): string {
  return !currency || currency === "COP" ? "COP" : currency;
}

export function lineaDelLibro(
  lineCurrency: string | null | undefined,
  movementCurrency: string | null | undefined,
): boolean {
  return libroDeLinea(lineCurrency) === libroDeLinea(movementCurrency);
}

// The key of «this sale, this book», for maps of product names built once per page.
export function claveDeLibro(saleId: string, currency: string | null | undefined): string {
  return `${saleId}|${libroDeLinea(currency)}`;
}
