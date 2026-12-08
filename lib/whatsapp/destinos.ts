import { SECCIONES, type Seccion } from "@/lib/reports/secciones";

// WHERE EACH TEMPLATE'S BUTTON GOES. Owner's decision of 2026-11-06: to the section of Reportes
// that backs the figure, not to the home page. With several figures in one message the first
// one wins, and the order of the lines is the order he validated: por cobrar, plazos vencidos,
// por vencer.
//
// THESE ADDRESSES ARE APPROVED BY META AND CANNOT BE EDITED. Rename a section and the button
// keeps opening the tab without reaching it, with no error anywhere; the fix is a new template
// and its wait. `qa:destinos-plantillas` fails if a destination stops existing, and CLAUDE.md
// asks every change to Reportes to come through here first.
//
// `seccion` AND NOT `#seccion`: a fragment does not survive signing in, because the browser
// never sends it to the server. `ReportesAncla` reads either.
//
// WHEN A BLOCK MOVES, THE ADDRESS HERE STAYS AS META HAS IT and the Reportes page sends it on
// (`ALIAS_DE_SECCION` in `lib/reports/secciones.ts`). Since 2026-11-17: `margen` (cierre_mensual)
// lands on Facturación's «Cierre de …», and `transacciones` (ventas_resumen) on «Ventas de
// contado». `qa:destinos-plantillas` 9 checks the aliases.
//
// `periodo=7d` because the message says «últimos 7 días» and Reportes opens on 30 by default:
// otherwise the owner taps a figure and reads a different one.
//
// SINCE 2026-12-08 REPORTES OPENS ON THE WHOLE HISTORY, and Por cobrar, Pedidos, Plazos and
// Mejores pagadores follow a date chosen in the filter. `periodo=7d` still cuts only the
// sales and transactions: the state metrics ignore it, so «Plazos vencidos» in
// `negocio_resumen` and the Plazos block it scrolls past stay the same count.
// `qa:metricas-por-rango` 1g and the page's `estadoEnRango` hold it.

export const APP_URL = "https://app.sevenz.site";

export const DESTINO_DE_PLANTILLA: Record<string, { seccion: Seccion; periodo?: "7d" } | "inicio"> = {
  negocio_resumen: { seccion: "cartera", periodo: "7d" },
  ventas_resumen: { seccion: "transacciones", periodo: "7d" },
  atencion_cobros: { seccion: "plazos" },
  atencion_negocio: { seccion: "plazos" },
  atencion_productos: { seccion: "metricas-inventario" },
  cierre_mensual: { seccion: "margen" },
  cuenta_lista: "inicio",
  account_ready: "inicio",
  primera_semana: "inicio",
  negocio_estado: "inicio",
  prueba_por_vencer: "inicio",
};

export function urlDelBoton(plantilla: string): string | null {
  const destino = DESTINO_DE_PLANTILLA[plantilla];
  if (!destino) return null;
  if (destino === "inicio") return APP_URL;
  const q = new URLSearchParams({ tab: SECCIONES[destino.seccion].tab, seccion: destino.seccion });
  if (destino.periodo) q.set("periodo", destino.periodo);
  return `${APP_URL}/reportes?${q.toString()}`;
}
