// The routes of «Proveedores» (CT-197) and where an invoice goes back to.

import { productHref, productOriginFrom } from "@/lib/product-origin";

export const SUPPLIERS_ROUTE = "/proveedores";
// `supplierKey` never writes a hyphen, so no supplier can be called this.
export const NO_SUPPLIER = "sin-proveedor";

export const supplierHref = (key: string | null) => `${SUPPLIERS_ROUTE}/${encodeURIComponent(key ?? NO_SUPPLIER)}`;

/** The invoice and its correction: screens that end in buttons, so the bar and «Registrar» step aside. */
export const isSupplierInvoiceRoute = (pathname: string) => pathname.startsWith(`${SUPPLIERS_ROUTE}/facturas/`);

// WHERE AN INVOICE WAS OPENED FROM: its supplier (null), a sheet of Reportes, or «Compras» of a
// product (2026-12-27), which brings along the product's own origin so the second arrow still lands
// where he started (CLAUDE.md, «Las puertas de una pantalla SE CUENTAN»).
export type InvoiceOrigin = null | "reportes" | { productId: string; volver?: string; volverTx?: string };
export type InvoiceSearch = { volver?: string; producto?: string; pvolver?: string; pvolverTx?: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** From the URL, so it is whatever anyone typed: anything unknown is its supplier. */
export function invoiceOriginFrom(s: InvoiceSearch): InvoiceOrigin {
  if (s.volver === "reportes") return "reportes";
  if (s.volver === "producto" && s.producto && UUID.test(s.producto)) return { productId: s.producto, volver: s.pvolver, volverTx: s.pvolverTx };
  return null;
}

function originQuery(o: InvoiceOrigin): string {
  if (!o) return "";
  if (o === "reportes") return "?volver=reportes";
  const q = new URLSearchParams({ volver: "producto", producto: o.productId });
  if (o.volver) q.set("pvolver", o.volver);
  if (o.volverTx) q.set("pvolverTx", o.volverTx);
  return `?${q}`;
}

export const invoiceHref = (id: string, origin: InvoiceOrigin = null) => `${SUPPLIERS_ROUTE}/facturas/${id}${originQuery(origin)}`;
export const editInvoiceHref = (id: string, origin: InvoiceOrigin = null) => `${SUPPLIERS_ROUTE}/facturas/${id}/editar${originQuery(origin)}`;

/** `?abrir=` of a supplier's sheet in Reportes, so coming back from an invoice reopens it. */
export const reportSheetKey = (supplierKey: string) => `proveedor-${supplierKey}`;

/** VOLVER REGRESA A DONDE SE ENTRÓ (CLAUDE.md). A fixed table: `volver` comes from the URL. */
export function invoiceBack(origin: InvoiceOrigin, supplierKey: string | null): { href: string; label: string } {
  if (origin && origin !== "reportes") {
    // Through the product's own table: an origin it does not know falls back to the catalogue there.
    return { href: productHref(origin.productId, productOriginFrom(origin.volver, origin.volverTx)), label: "Volver al producto" };
  }
  if (origin === "reportes" && supplierKey) {
    return { href: `/reportes?tab=proveedores&abrir=${encodeURIComponent(reportSheetKey(supplierKey))}`, label: "Volver a Reportes" };
  }
  return { href: supplierHref(supplierKey), label: "Volver al proveedor" };
}
