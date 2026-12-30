// WHERE A TRANSACTION'S DETAIL WAS OPENED FROM, carried as `?volver=` so its back arrow returns
// there instead of always to the client's page.
//
// Owner's request of 2026-12-11: «Al acceder a un detalle de transacción desde los cierres en
// "Reportes" y seleccionar regresar desde el detalle de la transacción, el sistema está sacando
// al usuario al perfil del dueño, debe regresarlo es a donde accedió desde reporte o desde
// clientes, o inicio según sea el caso desde donde haya accedido».
//
// THE SAME DESIGN AS `lib/client-origin.ts`, and for its reasons: a query parameter the server
// reads while rendering, so the right href is in the HTML, survives a reload and works on a
// shared link. It respects the decision of 2026-10-20 (`screen-header.tsx`): an explicit
// destination, never `router.back()`, because these pages are also reached from a notification
// or a reload, with no history to go back to. A detail opened with no `volver` (the client's
// history, a WhatsApp link, a typed address) still goes to the client, as before.
//
// A FIXED TABLE, NOT A PATH. `volver` arrives from the URL, so it is whatever anyone typed: a
// free path would be an open redirect waiting for a mistake. Unknown values fall back to the
// client. The one key with a variable part, `apartado-<uuid>`, is checked against a uuid's shape.

/** The three close sheets of Reportes; the key is also the `seccion` that reopens them. */
export const CIERRES = ["cierre-del-dia", "cierre-de-la-semana", "cierre-del-mes"] as const;
export type CierreDeVuelta = (typeof CIERRES)[number];

// "asistente": «Ver venta» under the assistant's «Venta registrada» (MS-58, B7) comes back to the chat.
// "proveedor-<key>": «Ver venta» of a debt in Proveedores › Leonardo (MS-58, V9) comes back to him.
export type TransactionOrigin = CierreDeVuelta | "inicio" | "asistente" | `apartado-${string}` | `proveedor-${string}`;

// `supplierKey` only writes lowercase letters, digits and single spaces (lib/products/ai-reading.ts).
const SUPPLIER_KEY = /^[a-z0-9]+( [a-z0-9]+)*$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The validated origin, or `null` (the client's page). */
export function transactionOriginFrom(volver: string | undefined): TransactionOrigin | null {
  if (!volver) return null;
  if ((CIERRES as readonly string[]).includes(volver)) return volver as CierreDeVuelta;
  if (volver === "inicio") return "inicio";
  if (volver === "asistente") return "asistente";
  if (volver.startsWith("apartado-") && UUID.test(volver.slice("apartado-".length))) {
    return volver as TransactionOrigin;
  }
  const proveedor = volver.startsWith("proveedor-") ? volver.slice("proveedor-".length) : null;
  if (proveedor && proveedor.length <= 120 && SUPPLIER_KEY.test(proveedor)) return volver as TransactionOrigin;
  return null;
}

/**
 * The back arrow's destination and its label. `vuelta=1` tells Reportes the close sheet is being
 * reopened, not opened by the `cierre_mensual` WhatsApp, which opens the month on the last closed
 * one (`ReportesCierreDelMes`).
 */
export function backOf(
  origin: TransactionOrigin | null,
  client: { id: string; name: string },
): { href: string; label: string } {
  if (origin === "inicio") return { href: "/dashboard", label: "Volver a Inicio" };
  if (origin === "asistente") return { href: "/asistente", label: "Volver al asistente" };
  if (origin && (CIERRES as readonly string[]).includes(origin)) {
    return { href: `/reportes?tab=facturacion&seccion=${origin}&vuelta=1`, label: "Volver a Reportes" };
  }
  if (origin?.startsWith("apartado-")) {
    return { href: `/apartados/${origin.slice("apartado-".length)}`, label: "Volver al apartado" };
  }
  if (origin?.startsWith("proveedor-")) {
    return { href: `/proveedores/${encodeURIComponent(origin.slice("proveedor-".length))}`, label: "Volver al proveedor" };
  }
  return { href: `/clients/${client.id}`, label: `Volver a ${client.name}` };
}

/**
 * `href` carrying the origin. Used by the doors (Reportes, Inicio, the layaway) and by a detail's
 * links to another detail, so the second one still returns where the first was opened from.
 */
export function withOrigin(href: string, origin: TransactionOrigin | null): string {
  if (!origin) return href;
  // Encoded: a supplier's key has spaces. Every other origin is plain letters, digits and hyphens.
  return `${href}${href.includes("?") ? "&" : "?"}volver=${encodeURIComponent(origin)}`;
}
