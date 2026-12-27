// WHERE A PRODUCT'S SHEET WAS OPENED FROM, carried as `?volver=` so its back arrow returns
// there instead of always to the catalogue.
//
// Owner's report of 2026-12-27: «dueño de negocio entra a ficha de producto desde detalle de
// una transacción y al salir de la ficha retorna al dueño al catálogo, está mal, debería
// retornarlo desde donde entró, en ese caso al detalle de la transacción».
//
// THE COMMENT IN `product-detail.tsx` PREDICTED THIS AND WAS ALREADY WRONG WHEN IT WAS WRITTEN:
// it said the catalogue card was «hoy la única puerta», so an arrow back to the catalogue and
// `router.back()` would do the same thing. There are seven doors today -- the catalogue card,
// the barcode scanner, a notification, the two Reportes sheets, the stock push, and the
// transaction detail -- and only this last one is wired here, because it is the one the owner
// reported. The rest keep the catalogue, which is what they do now.
//
// THE SAME DESIGN AS `lib/transaction-origin.ts` AND `lib/client-origin.ts`, for their reasons:
// a query parameter the server reads while rendering, so the right href is already in the HTML,
// survives a reload, and works on a shared link. Never `router.back()` -- the decision of
// 2026-10-20 in `screen-header.tsx` -- because this page is also reached from a notification or
// a push, where there is no history to walk back through.
//
// A FIXED SHAPE, NOT A PATH. `volver` arrives from the URL, so it is whatever anyone typed: a
// free path would be an open redirect waiting for a mistake. Anything unrecognised falls back
// to the catalogue.

import { transactionOriginFrom, withOrigin, type TransactionOrigin } from "@/lib/transaction-origin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The three segments of the cash-sale route. `cop` is a Colombian book, whose `currency` is null. */
const SEGMENTOS = ["usd", "eur", "cop"] as const;
export type SegmentoDeVenta = (typeof SEGMENTOS)[number];

/**
 * Where the sheet was opened from. `tx` is the transaction's OWN origin, carried along so that
 * going back to it and then back again still lands where the chain started: a fiado opened from
 * a close sheet in Reportes returns to Reportes, not to the client. Without this the second
 * arrow would quietly undo the owner's rule of 2026-12-11.
 */
export type ProductOrigin =
  | { kind: "transaccion"; movementId: string; tx: TransactionOrigin | null }
  | { kind: "venta"; saleId: string; segmento: SegmentoDeVenta; tx: TransactionOrigin | null };

/** The validated origin, or `null` (the catalogue). */
export function productOriginFrom(
  volver: string | undefined,
  volverTx: string | undefined,
): ProductOrigin | null {
  if (!volver) return null;
  const tx = transactionOriginFrom(volverTx);

  if (volver.startsWith("t-")) {
    const movementId = volver.slice(2);
    return UUID.test(movementId) ? { kind: "transaccion", movementId, tx } : null;
  }

  if (volver.startsWith("v-")) {
    // `v-<uuid>-<segmento>`: the segment is the last dash-separated piece, and a uuid carries
    // dashes of its own, so it is split from the right and not with a plain `split("-")`.
    const resto = volver.slice(2);
    const corte = resto.lastIndexOf("-");
    if (corte <= 0) return null;
    const saleId = resto.slice(0, corte);
    const segmento = resto.slice(corte + 1);
    if (!UUID.test(saleId)) return null;
    if (!(SEGMENTOS as readonly string[]).includes(segmento)) return null;
    return { kind: "venta", saleId, segmento: segmento as SegmentoDeVenta, tx };
  }

  return null;
}

/** The back arrow's destination and its label. */
export function backOfProduct(origin: ProductOrigin | null): { href: string; label: string } {
  if (!origin) return { href: "/productos", label: "Volver al catálogo" };
  const base =
    origin.kind === "transaccion"
      ? `/transacciones/${origin.movementId}`
      : `/transacciones/venta/${origin.saleId}/${origin.segmento}`;
  // `withOrigin` puts the transaction's own `?volver=` back on, so its arrow keeps working.
  return { href: withOrigin(base, origin.tx), label: "Volver a la transacción" };
}

/** `href` of a product's sheet carrying where it was opened from. */
export function productHref(productId: string, origin: ProductOrigin | null): string {
  if (!origin) return `/productos/${productId}`;
  const volver =
    origin.kind === "transaccion"
      ? `t-${origin.movementId}`
      : `v-${origin.saleId}-${origin.segmento}`;
  const tx = origin.tx ? `&volverTx=${origin.tx}` : "";
  return `/productos/${productId}?volver=${volver}${tx}`;
}
