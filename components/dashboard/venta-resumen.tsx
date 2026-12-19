"use client";

import { moneyTolerance } from "@/lib/money/decimals";
import { track } from "@/lib/mixpanel";
import Link from "next/link";
import { Share2 } from "lucide-react";
import { DatosDelComprador } from "@/components/dashboard/datos-del-comprador";
import { SuccessHeader } from "@/components/dashboard/success-header";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { dibujarResumenDeVenta } from "@/lib/sales/resumen-imagen";
import { formatBs, formatBsDeLaVenta, formatBsHoy } from "@/lib/exchange-rate/format";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatPriceAmount, priceIn, type BolivarRates } from "@/lib/products/price";
import type { BloqueDelResumen, CompradorDelResumen } from "@/app/(app)/ventas/actions";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";

// LO QUE LA VENTA DEJÓ -- frame `1389:8595`.
//
// Encargo del dueño, 2026-10-18: «Al completar el pago se debe mostrar
// resumen de la compra».
//
// ===========================================================================
// ES UNA PANTALLA CON URL, NO EL QUINTO PASO DEL ASISTENTE
//
// Dibujarlo dentro de `NuevaVenta` habría sido menos código: las cifras ya
// están en memoria al terminar de guardar. Se descartó por lo que pasa
// después de ese instante -- el tendero recarga, le dan al botón de atrás, o
// vuelve media hora más tarde a enseñárselo al cliente. Un resumen que vive
// en el estado de React se queda en blanco en los tres casos, y este es justo
// el que se enseña.
//
// Por eso también se vuelve a leer de la base en vez de recibir el resultado
// de `registrarVenta`: ver el comentario de `resumenDeVenta`.
//
// ===========================================================================
// LA BARRA DE ABAJO SÍ SALE AQUÍ, Y EN EL ASISTENTE NO
//
// El frame la dibuja, y tiene sentido: el asistente es un flujo a medias del
// que no se sale sin tirar el carrito, y esto es el final -- el tendero ya
// terminó y lo siguiente que hace es irse a otro sitio. `mobile-nav.tsx`
// distingue las dos con `/ventas/nueva`, y el botón flotante «Registrar»
// sigue escondido: empezar otra venta encima del resumen de la anterior no es
// lo que el frame ofrece.
export function VentaResumen({
  saleId,
  comprador,
  bloques,
  rates,
  fecha,
  codigo,
}: {
  saleId: string;
  comprador: CompradorDelResumen | null;
  bloques: BloqueDelResumen[];
  rates: BolivarRates | null;
  // CUÁNDO SE HIZO, YA FORMATEADA EN EL SERVIDOR y en la zona del negocio.
  // No se formatea aquí aunque fuera fácil: esto corre en el teléfono del
  // tendero y `Intl` sin zona usaría la suya.
  fecha: string;
  // EL CÓDIGO DE ESTA TRANSACCIÓN. `null` en una venta anterior a la
  // migración `147`: entonces no se dibuja nada. Ver `resumenDeVenta`.
  codigo: string | null;
}) {
  // SIN UN SOLO `await` ANTES DE `navigator.share`, y es deliberado: iOS
  // bloquea la hoja cuando la llamada no viene de un gesto, y un `await`
  // rompe esa cadena -- este repo ya perdió así el `wa.me`. Por eso
  // `dibujarResumenDeVenta` es síncrona de principio a fin y esta función no
  // es `async`.
  //
  // TRES CAMINOS, EN ESTE ORDEN, los mismos que el recibo del carrito y cada
  // uno por un sitio real:
  //
  //   1. Hoja nativa con el fichero -> el teléfono, que es donde pasa esto.
  //   2. Descargar el PNG -> un escritorio sin `canShare({files})`, que es
  //      Firefox y buena parte de Chrome en Windows.
  //   3. El texto -> si el dibujo falla. Un canvas puede no estar disponible,
  //      y quedarse sin compartir nada por eso sería peor que compartir texto.
  function compartir() {
    const blob = dibujarResumenDeVenta({ comprador, bloques, rates, fecha, codigo });

    if (blob != null) {
      const fichero = new File([blob], "venta-sevenz.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [fichero] })) {
        // Cerrar la hoja la rechaza. Eso es el tendero decidiendo no mandarlo,
        // no un fallo, así que no lleva aviso.
        // IS THE RECEIPT WORTH ITS PLACE? A tap, not a confirmed send: the sheet can be
        // closed and the file never leaves. Filed under the owner.
        track("Sale Receipt Shared", { sale_id: saleId, method: "native" });
        void navigator.share({ files: [fichero] }).catch(() => {});
        return;
      }
      track("Sale Receipt Shared", { sale_id: saleId, method: "download" });
      const url = URL.createObjectURL(blob);
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = "venta-sevenz.png";
      enlace.click();
      // Revocar en el mismo tick cancela la descarga en algunos navegadores.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success("Resumen descargado");
      return;
    }

    track("Sale Receipt Shared", { sale_id: saleId, method: "text" });
    const texto = textoDelResumen(comprador, bloques, codigo);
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
    <div className="mx-auto flex w-full max-w-md flex-col">
      {/* The check, the title, the date and the code: `SuccessHeader`, shared with the abono's
          and the layaway's success screens since 2026-12-11. Why each piece is the way it is
          --20px regular, the date under the title as in the shared PNG, the code with the date
          and not inside a card, no copy button here-- is written there. */}
      <SuccessHeader
        className="justify-center gap-3.5 pt-10 pb-2"
        title="¡Transacción registrada con éxito!"
        when={fecha}
        code={codigo}
      />

      {/* NI `p-4` NI `py-4`: los 16px laterales y los 40 de abajo los pone
          `AppMain`. Poner los laterales otra vez dejaba el flujo con 32, y el
          de abajo converti­a los 40 en 56. */}
      <div className="flex flex-col gap-4 pt-4">
        <div className="flex flex-col gap-4">
          {/* DATOS DEL COMPRADOR, primero de todo — frame `1414:12447`.
              Añadida el 2026-10-18, el día después de la primera versión.

              POR QUÉ ARRIBA Y NO AL FINAL: esta pantalla se le enseña al
              cliente, y lo primero que comprueba cualquiera cuando le ponen
              una cuenta delante es que sea la suya. Las cifras solo importan
              después de eso.

              NO SALE EN UNA VENTA DE MOSTRADOR, porque ahí no hay a quién
              nombrar. Una tarjeta con tres rayas sería peor que ninguna: dice
              que faltan datos de alguien, cuando lo cierto es que no hay
              alguien. */}
          {comprador ? (
            <DatosDelComprador nombre={comprador.nombre} documento={comprador.documento} telefono={comprador.telefono} />
          ) : null}

          {bloques.map((b) => (
            <TarjetaDeMoneda key={b.currency} bloque={b} rates={rates} />
          ))}
        </div>

        {/* «COMPARTIR» SITS HALF UNDER THE BOTTOM BAR ON A CONTADO SALE WITH A BUYER, AND THAT
            IS DECIDED. Measured at 375x812 on 2026-12-17 (v0.20.0 checklist): the button is at
            y 703-744 and the bar starts at 723, so only its top half takes the tap; the lower
            half opens whatever section of the bar is under the finger. Until v0.19.0 it was
            at 667-707, clear: the two bolívares lines added on 2026-12-17 («al día de la
            venta» and the one under the payment) push it down 36 px. A fiado sale puts it
            below the fold (reachable by scrolling) and a mostrador sale leaves it clear.
            Owner's decision of 2026-12-18, asked with that case: «Sale así». Same family as
            «Ver ‹nombre›» below (CT-148, «se queda como está», 2026-10-25) and as the bar
            itself staying on success screens (2026-10-24). Do not «fix» it without asking. */}
        <Button
          type="button"
          variant="outline"
          onClick={compartir}
          className="w-full gap-2 text-base font-semibold"
        >
          <Share2 className="size-5" aria-hidden="true" /> Compartir
        </Button>

        {/* «VER ‹NOMBRE›», DEBAJO DE «COMPARTIR». Pedido por el dueño el
            2026-10-19.

            AQUÍ SÍ NAVEGA, y en el paso 4 del asistente el botón del mismo
            nombre abre una hoja. No es una incoherencia: allí hay una venta a
            medias en memoria y salir la tira entera. Aquí la venta YA está
            guardada, así que no hay nada que perder — y es justo lo que el
            tendero quiere hacer después de cobrar: ver cómo quedó la cuenta.

            NO SALE EN UNA VENTA DE MOSTRADOR, por la misma condición que la
            tarjeta «Datos del comprador»: `comprador` es `null` y no hay
            cuenta que abrir. Por eso el id vive DENTRO de `comprador` y no
            suelto — así las dos cosas aparecen y desaparecen juntas sin que
            haya que repetir la condición en dos sitios.

            MISMO `variant="outline"` QUE «COMPARTIR», sin inventar una
            jerarquía que el dueño no pidió: lo que lo lee como secundario es
            el orden, no un peso distinto. Sin icono, porque el de «Compartir»
            está ahí para la acción nativa y dos iconos seguidos compiten. */}
        {comprador ? (
          <Button asChild variant="outline" className="w-full text-base font-semibold">
            <Link href={`/clients/${comprador.id}`}>Ver {comprador.nombre}</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}


function TarjetaDeMoneda({ bloque, rates }: { bloque: BloqueDelResumen; rates: BolivarRates | null }) {
  // The sale's own decimals, not today's: see `BloqueDelResumen.usdEur`.
  const { usdEur } = bloque;
  const nombre = NOMBRE_MONEDA[bloque.currency] ?? bloque.currency;
  // Half a unit of the block's currency: $0,0005 since the owner's decision of 2026-12-17.
  const hayDeuda = bloque.debe > moneyTolerance(bloque.currency);
  const totalDeuda = bloque.debe + (bloque.deudaAntigua ?? 0);
  // «Deuda total» is what the client owes now, so it goes at TODAY's rate and says «hoy» (owner's
  // request of 2026-12-19). The totals above it are the sale's and keep «al día de la venta».
  const enBs =
    rates && hayDeuda
      ? priceIn("VES", { amount: totalDeuda, currency: bloque.currency }, rates, usdEur).amount
      : null;

  return (
    <section className="flex flex-col rounded-[10px] border p-4">
      <div className="flex items-center justify-between gap-2 pt-2 pb-4">
        <h2 className="text-base font-semibold">Resumen de compra en {nombre}</h2>
        <CurrencyFlagIcon currency={bloque.currency} className="size-6 shrink-0" />
      </div>

      <table className="w-full text-xs">
        <thead>
          <tr>
            <th className="w-[124px] pb-2 text-left font-normal">Producto</th>
            <th className="pb-2 text-right font-normal">Cantidad</th>
            <th className="pb-2 text-right font-normal">Por pagar</th>
          </tr>
        </thead>
        <tbody>
          {bloque.lineas.map((l, i) => (
            <tr key={`${l.name}-${i}`}>
              {/* `break-words` Y NO `truncate`: el nombre completo es lo que
                  el cliente reconoce de lo que se llevó, y una fila de dos
                  líneas se lee bien. La imagen sí recorta, porque allí la
                  cantidad y el monto van en la misma línea obligatoriamente. */}
              <td className="w-[124px] py-1 pr-2 break-words">{l.name}</td>
              <td className="py-1 text-right tabular-nums">{formatCantidad(l.quantity)}</td>
              <td className="py-1 text-right tabular-nums">
                {/* CT-184: the % and the amount before it, struck (frame 22), as the sale froze them. */}
                <span className="inline-flex flex-wrap items-center justify-end gap-1">
                  {l.promoPercent ? <PromoChip percent={l.promoPercent} /> : null}
                  <PromoPrice
                    before={l.promoPercent && l.listTotal != null ? formatPriceAmount(l.listTotal, bloque.currency, usdEur) : null}
                  >
                    {formatPriceAmount(l.total, bloque.currency, usdEur)}
                  </PromoPrice>
                </span>
                {/* Typed in bolívares (migration 271): as typed, without «hoy». */}
                {l.entryBs != null ? (
                  <span className="block text-xs text-muted-foreground">{formatBs(l.entryBs)}</span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Fila
        etiqueta={`Total en ${nombre}`}
        valor={formatPriceAmount(bloque.total, bloque.currency, usdEur)}
        bolivares={bloque.totalBs ? formatBsDeLaVenta(bloque.totalBs) : null}
      />

      {bloque.cobrado > 0 ? (
        <Fila
          // «Pago de contado» cuando la venta queda saldada y «Abonó en X»
          // cuando además queda debiendo. Son las dos tarjetas del frame: la
          // primera cierra la cuenta, la segunda es un abono a una deuda que
          // sigue viva, y llamarlas igual borraría esa diferencia justo donde
          // el cliente la mira.
          etiqueta={hayDeuda ? `Abonó en ${nombre}` : "Pago de contado"}
          valor={formatPriceAmount(bloque.cobrado, bloque.currency, usdEur)}
          bolivares={bloque.cobradoBs ? formatBsDeLaVenta(bloque.cobradoBs) : null}
        />
      ) : null}

      {bloque.saldoUsado > moneyTolerance(bloque.currency) ? (
        <Fila etiqueta="Saldo a favor" valor={formatPriceAmount(bloque.saldoUsado, bloque.currency, usdEur)} />
      ) : null}

      {hayDeuda ? (
        <div className="flex flex-col gap-2 border-t pt-3">
          <div className="flex items-center justify-between gap-1 text-xs">
            <span>Debe (esta venta)</span>
            <span className="tabular-nums">{formatPriceAmount(bloque.debe, bloque.currency, usdEur)}</span>
          </div>

          {/* SOLO CUANDO HAY CUENTA QUE MIRAR. En una venta de mostrador no
              hay cliente, así que no hay deuda anterior ni forma de saberla —
              y una fila que dijera «Deuda antigua: $0,00» afirmaría algo que
              nadie ha comprobado. */}
          {bloque.deudaAntigua != null ? (
            <div className="flex items-center justify-between gap-1 text-xs">
              <span>Deuda antigua</span>
              <span className="tabular-nums">
                {formatPriceAmount(bloque.deudaAntigua, bloque.currency, usdEur)}
              </span>
            </div>
          ) : null}

          <div className="flex items-start justify-between gap-1">
            <span className="text-base font-semibold">Deuda total</span>
            <span className="flex flex-col items-end gap-1">
              <span className="text-base font-semibold tabular-nums">
                {formatPriceAmount(totalDeuda, bloque.currency, usdEur)}
              </span>
              {enBs != null ? (
                <span className="text-xs tabular-nums text-muted-foreground">{formatBsHoy(enBs)}</span>
              ) : null}
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
}

// Cada total del frame va en su propia franja, separada por una línea que
// cruza la tarjeta entera.
//
// `bolivares`, under the figure, since 2026-12-17: the total's equivalence «al día de la
// venta», or the bolívares as typed (owner's request; see `totalBs` in the summary).
function Fila({ etiqueta, valor, bolivares }: { etiqueta: string; valor: string; bolivares?: string | null }) {
  return (
    <div className="flex items-start justify-between gap-1 border-t py-3 text-xs">
      <span>{etiqueta}</span>
      <span className="flex flex-col items-end gap-1">
        <span className="tabular-nums">{valor}</span>
        {bolivares ? <span className="tabular-nums text-muted-foreground">{bolivares}</span> : null}
      </span>
    </div>
  );
}

const NOMBRE_MONEDA: Record<string, string> = {
  USD: "Dólares",
  EUR: "Euros",
  USDT: "USDT",
  COP: "Pesos",
  VES: "Bolívares",
};

// EL RESPALDO DE TEXTO, para cuando el canvas no está disponible. No es el
// camino bueno —el dueño pidió imagen «para evitar que se edite el texto»—
// pero quedarse sin compartir nada sería peor que compartir algo editable.
function textoDelResumen(
  comprador: CompradorDelResumen | null,
  bloques: BloqueDelResumen[],
  codigo: string | null,
): string {
  const lineas = ["Transacción registrada"];
  // También en el respaldo de texto: es el camino que se usa cuando el canvas
  // falla, y un recibo sin código deja al cliente sin nada que citar.
  if (codigo) lineas.push(`Código de transacción: ${codigo}`);
  if (comprador) {
    lineas.push(
      comprador.nombre,
      `Documento: ${comprador.documento}`,
      `Teléfono: ${comprador.telefono}`,
    );
  }
  for (const b of bloques) {
    const { usdEur } = b;
    const nombre = NOMBRE_MONEDA[b.currency] ?? b.currency;
    lineas.push("", `Resumen de compra en ${nombre}`);
    for (const l of b.lineas) {
      lineas.push(
        `· ${l.name} x${formatCantidad(l.quantity)} — ${formatPriceAmount(l.total, b.currency, usdEur)}` +
          // CT-184: WhatsApp's `~struck~` and the % (frame 26, approved 2026-11-28).
          (l.promoPercent && l.listTotal != null
            ? ` ~${formatPriceAmount(l.listTotal, b.currency, usdEur)}~ (−${String(l.promoPercent).replace(".", ",")}%)`
            : "") +
          // Typed in bolívares (migration 271): the figure as typed.
          (l.entryBs != null ? ` (${formatBs(l.entryBs)})` : ""),
      );
    }
    lineas.push(
      `Total en ${nombre}: ${formatPriceAmount(b.total, b.currency, usdEur)}` +
        (b.totalBs ? ` (${formatBsDeLaVenta(b.totalBs)})` : ""),
    );
    if (b.cobrado > 0) {
      lineas.push(
        `${b.debe > moneyTolerance(b.currency) ? `Abonó en ${nombre}` : "Pago de contado"}: ${formatPriceAmount(b.cobrado, b.currency, usdEur)}` +
          (b.cobradoBs ? ` (${formatBsDeLaVenta(b.cobradoBs)})` : ""),
      );
    }
    if (b.saldoUsado > moneyTolerance(b.currency)) {
      lineas.push(`Saldo a favor: ${formatPriceAmount(b.saldoUsado, b.currency, usdEur)}`);
    }
    if (b.debe > moneyTolerance(b.currency)) {
      lineas.push(`Debe (esta venta): ${formatPriceAmount(b.debe, b.currency, usdEur)}`);
      if (b.deudaAntigua != null) {
        lineas.push(`Deuda antigua: ${formatPriceAmount(b.deudaAntigua, b.currency, usdEur)}`);
      }
      lineas.push(
        `Deuda total: ${formatPriceAmount(b.debe + (b.deudaAntigua ?? 0), b.currency, usdEur)}`,
      );
    }
  }
  lineas.push(
    "",
    "Sevenz no pide códigos ni pagos vía WhatsApp ni a través de llamadas. Pagos y abonos deben hacerse directamente con el dueño del comercio.",
  );
  return lineas.join("\n");
}
