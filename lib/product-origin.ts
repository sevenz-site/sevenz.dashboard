// WHERE A PRODUCT'S SHEET WAS OPENED FROM, carried as `?volver=` so its back arrow returns
// there instead of always to the catalogue.
//
// Owner's report of 2026-12-27: «dueño de negocio entra a ficha de producto desde detalle de
// una transacción y al salir de la ficha retorna al dueño al catálogo, está mal, debería
// retornarlo desde donde entró, en ese caso al detalle de la transacción».
//
// THE COMMENT IN `product-detail.tsx` PREDICTED THIS AND WAS ALREADY WRONG WHEN IT WAS WRITTEN:
// it said the catalogue card was «hoy la única puerta», so an arrow back to the catalogue and
// `router.back()` would do the same thing. There are seven doors, and the owner asked for all of
// them on 2026-12-27 («arregla las otras seis puertas»):
//
//   1. The catalogue card -- already right: its screen IS the catalogue.
//   2. The transaction detail, the one he reported, through `ProductosDelMovimiento`.
//   3. The notifications screen, and 4. the bell's popover.
//   5. The two Reportes sheets, back to the block they were opened from.
//   6. The barcode scanner, back to the screen the scan started on.
//   7. The stock push, back to Notificaciones. It is opened from outside the app, so there is no
//      screen it came from: the owner chose the destination on 2026-12-27, «vuelve a
//      notificaciones cuando entra desde la notificación push». Its URL is stored in the row that
//      was sent, so notices already delivered keep the old one and fall back to the catalogue.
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
import { hrefDeSeccion, SECCIONES, type Seccion } from "@/lib/reports/secciones";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * THE PLAIN SCREENS A PRODUCT'S SHEET IS OPENED FROM. Same shape as `CLIENT_ORIGINS`: a fixed
 * table, so an unknown key cannot become a link to nowhere.
 *
 * `catalogo` is listed even though it is also the fallback: the scanner and the notifications
 * popover map whatever screen they sit on through this table, and a key that resolves to the
 * default is clearer at the call site than a `null` that means the same thing.
 */
const PANTALLAS = {
  inicio: { href: "/dashboard", label: "Volver a Inicio" },
  catalogo: { href: "/productos", label: "Volver al catálogo" },
  notificaciones: { href: "/notificaciones", label: "Volver a Notificaciones" },
  reportes: { href: "/reportes", label: "Volver a Reportes" },
  // The eighth door, 2026-12-29: «Ver ficha» on a product the assistant offers (MS-58, V5).
  asistente: { href: "/asistente", label: "Volver al asistente" },
} as const;

export type PantallaDeVuelta = keyof typeof PANTALLAS;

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
  | { kind: "venta"; saleId: string; segmento: SegmentoDeVenta; tx: TransactionOrigin | null }
  | { kind: "pantalla"; key: PantallaDeVuelta }
  // A block of Reportes, by its own anchor (`lib/reports/secciones.ts`), so the arrow lands on
  // the block the sheet was opened from and not at the top of the screen.
  | { kind: "reportes"; seccion: Seccion };

/**
 * The origin for a door that floats over whatever screen the shopkeeper is on -- the barcode
 * scanner and the notifications popover, which are mounted once for the whole app.
 *
 * A PATHNAME IS NOT A DESTINATION: it arrives from wherever the overlay happens to be, so it is
 * mapped through the fixed table and anything else falls back to the catalogue, which is what
 * those doors did before any of this existed.
 */
export function origenDeLaPantalla(pathname: string | null | undefined): ProductOrigin {
  if (pathname === "/dashboard") return { kind: "pantalla", key: "inicio" };
  if (pathname === "/notificaciones") return { kind: "pantalla", key: "notificaciones" };
  if (pathname === "/reportes") return { kind: "pantalla", key: "reportes" };
  return { kind: "pantalla", key: "catalogo" };
}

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

  if (volver.startsWith("p-")) {
    const key = volver.slice(2);
    return key in PANTALLAS ? { kind: "pantalla", key: key as PantallaDeVuelta } : null;
  }

  if (volver.startsWith("r-")) {
    const seccion = volver.slice(2);
    return seccion in SECCIONES ? { kind: "reportes", seccion: seccion as Seccion } : null;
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
  if (origin.kind === "pantalla") return PANTALLAS[origin.key];
  if (origin.kind === "reportes") {
    return { href: hrefDeSeccion(origin.seccion), label: "Volver a Reportes" };
  }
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
  if (origin.kind === "pantalla") return `/productos/${productId}?volver=p-${origin.key}`;
  if (origin.kind === "reportes") return `/productos/${productId}?volver=r-${origin.seccion}`;
  const volver =
    origin.kind === "transaccion"
      ? `t-${origin.movementId}`
      : `v-${origin.saleId}-${origin.segmento}`;
  const tx = origin.tx ? `&volverTx=${encodeURIComponent(origin.tx)}` : "";
  return `/productos/${productId}?volver=${volver}${tx}`;
}
