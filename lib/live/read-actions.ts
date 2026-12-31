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
import { buscarEnElChat, listaDelAsistente, ventasDelProductoEnElChat } from "@/app/(app)/asistente/actions";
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
  // The assistant (MS-58). `preciosParaElAsistente` reads the catalogue's figures for a card;
  // `buscarEnElChat` reads the last 30 days of the chat (V20, D88). Neither writes business data.
  preciosParaElAsistente,
  buscarEnElChat,
  // «Ver lista completa» under an answer (2026-12-29): reads the owner's clients for its sheet.
  listaDelAsistente,
  ventasDelProductoEnElChat,
  forgetKeptScreens,
];

// The id React gives each server reference, the same the browser sends in `Next-Action`.
export function readActionIds(): string[] {
  return READS.map((fn) => (fn as unknown as { $$id?: unknown }).$$id).filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
}
