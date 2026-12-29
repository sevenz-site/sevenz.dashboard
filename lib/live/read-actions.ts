import "server-only";

import { getUnreadNotificationCount } from "@/app/(app)/actions";
import { getAssistantNoteUnread, cargarCierreDeMes } from "@/app/(app)/reportes/actions";
import {
  catalogoParaVenta,
  contextoParaMonto,
  cuentaDelCliente,
  datosDelCliente,
  monedasDelNegocio,
  preciosParaElAsistente,
  productoParaVentaPorId,
  resolverMostrador,
} from "@/app/(app)/ventas/actions";
import { borradorDelFormulario, clientesDelFormulario, leerFotosDelFormularioAccion, referenciaDelPagoUsada } from "@/app/(app)/asistente/actions";
import {
  buscarProductos,
  codigosDelProducto,
  productoParaEdicionRapida,
  productoPorCodigo,
  promocionesParaProductoNuevo,
} from "@/app/(app)/productos/actions";
import { clientMenuData } from "@/app/(app)/clients/[id]/actions";
import { permisoDelNumero, validarCliente } from "@/app/(app)/clients/nuevo/actions";
import { readPushSettings } from "@/app/(app)/profile/push-actions";
import { leerAvisosDeApartado } from "@/app/(app)/apartados/actions";
import { catalogueForReadings } from "@/app/(app)/productos/crear-con-ai/actions";
import { forgetKeptScreens } from "@/app/(app)/live/actions";

// SERVER ACTIONS THAT ONLY READ. LiveSync makes the device forget its kept screens after any other
// action, so a read that is missing here costs a refetch of the tabs, never a stale figure: the list
// errs on the safe side. Those that run on their own matter most: the notifications count every
// minute and the sale's catalogue on every return to the app would otherwise empty the kept tabs
// all session long. Checked 2026-12-27: none of these writes but resolverMostrador, explained at its
// line (getNotifications does write, and is left
// out). A NEW READ-ONLY ACTION THAT RUNS BY ITSELF belongs here.
const READS = [
  getUnreadNotificationCount,
  getAssistantNoteUnread,
  cargarCierreDeMes,
  catalogoParaVenta,
  contextoParaMonto,
  cuentaDelCliente,
  datosDelCliente,
  monedasDelNegocio,
  productoParaVentaPorId,
  // Writes once in a business's life (it creates «Mostrador» the first time), and always inside a
  // sale whose registrarVenta revalidates everything right after. Listed so that every walk-in sale
  // does not empty the kept tabs twice (measured 2026-12-27: the next sale opened with its loading
  // screen).
  resolverMostrador,
  buscarProductos,
  productoParaEdicionRapida,
  productoPorCodigo,
  codigosDelProducto,
  promocionesParaProductoNuevo,
  clientMenuData,
  validarCliente,
  permisoDelNumero,
  readPushSettings,
  leerAvisosDeApartado,
  catalogueForReadings,
  // The assistant's short sale form (MS-58). They write no business data: the draft's
  // `opened_at` and the hourly quota of the photo reading are the assistant's own bookkeeping,
  // shown on no kept screen. Without them every price lookup emptied the kept tabs and refreshed
  // the page, and that refresh erased the form's back-button marks (measured 2026-12-28).
  preciosParaElAsistente,
  borradorDelFormulario,
  clientesDelFormulario,
  leerFotosDelFormularioAccion,
  // D84: whether a capture's reference is already in a sale. A read, asked when a capture is read.
  referenciaDelPagoUsada,
  forgetKeptScreens,
];

// The id React gives each server reference, the same the browser sends in `Next-Action`.
export function readActionIds(): string[] {
  return READS.map((fn) => (fn as unknown as { $$id?: unknown }).$$id).filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
}
