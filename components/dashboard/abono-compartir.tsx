"use client";

import { moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { track } from "@/lib/mixpanel";
import { Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { dibujarResumenDeAbono, type AbonoDelResumen } from "@/lib/sales/resumen-imagen";
import { formatBs } from "@/lib/exchange-rate/format";
import { formatPriceAmount, type BolivarRates } from "@/lib/products/price";

// Los mismos nombres que la imagen y la pantalla. Tres sitios diciendo
// «Dólares» es menos malo que uno diciendo «USD» en el recibo del cliente.
const NOMBRE: Record<string, string> = {
  USD: "Dólares",
  EUR: "Euros",
  USDT: "USDT",
  COP: "Pesos",
  VES: "Bolívares",
};

// «COMPARTIR» EN LA PANTALLA DE ÉXITO DEL ABONO.
//
// Pedido del dueño el 2026-10-19 y elegido por él entre las dos formas
// posibles: la imagen PNG, la misma que comparte el resumen de una venta, y no
// el camino corto de mandar texto.
//
// ===========================================================================
// SIN UN SOLO `await` ANTES DE `navigator.share`
//
// iOS bloquea la hoja cuando la llamada no viene de un gesto, y un `await`
// rompe esa cadena — este repo ya perdió así el `wa.me`. Por eso
// `dibujarResumenDeAbono` es síncrona de principio a fin y esta función no es
// `async`. Es la misma anatomía que `venta-resumen.tsx`, copiada a propósito.
//
// TRES CAMINOS, EN ESTE ORDEN, y cada uno por un sitio real:
//
//   1. Hoja nativa con el fichero -> el teléfono, que es donde pasa esto.
//   2. Descargar el PNG -> un escritorio sin `canShare({files})`, que es
//      Firefox y buena parte de Chrome en Windows.
//   3. El texto -> si el dibujo falla. Un canvas puede no estar disponible, y
//      quedarse sin compartir nada por eso sería peor que compartir texto.
export function AbonoCompartir({
  movementId,
  comprador,
  abono,
  rates,
  fecha,
}: {
  movementId: string;
  comprador: { nombre: string; documento: string; telefono: string };
  abono: AbonoDelResumen;
  rates: BolivarRates | null;
  // CUÁNDO PASÓ, YA FORMATEADO EN EL SERVIDOR y en la zona del negocio.
  //
  // No se formatea aquí aunque este componente tenga el ISO a mano: esto corre
  // en el teléfono del tendero, y `Intl` sin zona usaría la suya. Normalmente
  // coincide; de viaje, o con el móvil mal puesto, no. Un recibo con la fecha
  // de otro país es peor que uno sin fecha.
  fecha: string | null;
  // Para que la pantalla que lo monta pueda anclarlo al fondo. Ver allí por
  // qué hace falta y por qué el `pb` de `app-main` no bastaba.
}) {
  const usdEur = useUsdEurDecimals();
  function compartir() {
    const blob = dibujarResumenDeAbono({ comprador, abono, rates, fecha }, usdEur);

    if (blob != null) {
      const fichero = new File([blob], "abono-sevenz.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [fichero] })) {
        // Cerrar la hoja la rechaza. Eso es el tendero decidiendo no mandarlo,
        // no un fallo, así que no lleva aviso.
        // DOES THE RECEIPT EARN ITS PLACE ON THIS SCREEN? A tap, not a confirmed send.
        track("Payment Receipt Shared", { movement_id: movementId, method: "native" });
        void navigator.share({ files: [fichero] }).catch(() => {});
        return;
      }
      track("Payment Receipt Shared", { movement_id: movementId, method: "download" });
      const url = URL.createObjectURL(blob);
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = "abono-sevenz.png";
      enlace.click();
      // Revocar en el mismo tick cancela la descarga en algunos navegadores.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success("Resumen descargado");
      return;
    }

    track("Payment Receipt Shared", { movement_id: movementId, method: "text" });
    const texto = textoDelAbono(comprador.nombre, abono, fecha, usdEur);
    if (navigator.share) {
      void navigator.share({ text: texto }).catch(() => {});
      return;
    }
    void navigator.clipboard
      .writeText(texto)
      .then(() => toast.success("Resumen copiado"))
      .catch(() => toast.error("No pudimos copiar el resumen"));
  }

  return (
    <Button
      type="button"
      variant="outline"
      onClick={compartir}
      className="h-10 w-full gap-2 text-base font-semibold"
    >
      <Share2 className="size-5" aria-hidden="true" />
      Compartir
    </Button>
  );
}

// El respaldo en texto. Dice lo mismo que la imagen y en el mismo orden, para
// que quien lo reciba por este camino no lea una cuenta distinta.
function textoDelAbono(nombre: string, a: AbonoDelResumen, fecha: string | null, usdEur: UsdEurDecimals): string {
  const lineas = [`Abono de ${nombre}`];
  // LA FECHA TAMBIÉN EN EL RESPALDO DE TEXTO. Es el camino por el que se
  // comparte cuando el dibujo falla, y dejarlo sin fecha haría que el recibo
  // dijera una cosa u otra según cómo se compartiera.
  if (fecha) lineas.push(fecha);
  // EL CÓDIGO, igual que en la imagen y en el mismo sitio: es por donde
  // alguien vuelve a encontrar esta transacción.
  if (a.codigo) lineas.push(`Código de transacción: ${a.codigo}`);
  // EL BILLETE PRIMERO, igual que la imagen. Solo cuando se repartió entre
  // varios libros; con uno, la línea «Entregó» de más abajo ya lo dice.
  if (a.billeteBs != null) lineas.push(`Abonó: ${formatBs(a.billeteBs)}`);
  // UN BLOQUE POR LIBRO Y EN EL ORDEN QUE TRAE. Antes había UNO, el del libro
  // por el que se entró, así que un reparto que cruzaba monedas se compartía
  // a medias por este camino igual que por el de la imagen.
  for (const l of a.libros) {
    const moneda = NOMBRE[l.currency] ?? l.currency;
    lineas.push(
      l.abonadoBs != null
        ? `Abonó en ${moneda}: ${formatBs(l.abonadoBs)} (${formatPriceAmount(l.abonado, l.currency, usdEur)})`
        : `Abonó en ${moneda}: ${formatPriceAmount(l.abonado, l.currency, usdEur)}`,
    );
    if (a.entregadoBs != null) lineas.push(`Entregó: ${formatBs(a.entregadoBs)}`);
    lineas.push(
      l.deuda > moneyTolerance(l.currency)
        ? `Deuda total en ${moneda}: ${formatPriceAmount(l.deuda, l.currency, usdEur)}`
        : `Sin deuda en ${moneda}`,
    );
  }
  // ── Y LOS LIBROS QUE NO SE TOCARON Y SIGUEN DEBIENDO ────────────────
  //
  // LA MISMA LISTA QUE LA IMAGEN, por la misma razón que la fecha: este es el
  // camino por el que se comparte cuando el dibujo falla, y dejarlo sin esto
  // haría que el recibo dijera una cosa u otra según cómo se compartiera.
  //
  // Decisión del dueño el 2026-10-24 (`CT-135`): el cliente también tiene que
  // ver lo que debe en el otro libro.
  for (const o of a.otrosLibros ?? []) {
    const moneda = NOMBRE[o.currency] ?? o.currency;
    lineas.push(`Deuda total en ${moneda}: ${formatPriceAmount(o.deuda, o.currency, usdEur)}`);
  }
  return lineas.join("\n");
}
