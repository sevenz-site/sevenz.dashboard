// The routes of «Proveedores» (CT-197) and where an invoice goes back to.

export const SUPPLIERS_ROUTE = "/proveedores";
// `supplierKey` never writes a hyphen, so no supplier can be called this.
export const NO_SUPPLIER = "sin-proveedor";

export const supplierHref = (key: string | null) => `${SUPPLIERS_ROUTE}/${encodeURIComponent(key ?? NO_SUPPLIER)}`;

/** The invoice and its correction: screens that end in buttons, so the bar and «Registrar» step aside. */
export const isSupplierInvoiceRoute = (pathname: string) => pathname.startsWith(`${SUPPLIERS_ROUTE}/facturas/`);

export const invoiceHref = (id: string, fromReports = false) =>
  `${SUPPLIERS_ROUTE}/facturas/${id}${fromReports ? "?volver=reportes" : ""}`;

/** `?abrir=` of a supplier's sheet in Reportes, so coming back from an invoice reopens it. */
export const reportSheetKey = (supplierKey: string) => `proveedor-${supplierKey}`;

/** VOLVER REGRESA A DONDE SE ENTRÓ (CLAUDE.md). A fixed table: `volver` comes from the URL. */
export function invoiceBack(volver: string | undefined, supplierKey: string | null): { href: string; label: string } {
  if (volver === "reportes" && supplierKey) {
    return { href: `/reportes?tab=proveedores&abrir=${encodeURIComponent(reportSheetKey(supplierKey))}`, label: "Volver a Reportes" };
  }
  return { href: supplierHref(supplierKey), label: "Volver al proveedor" };
}
