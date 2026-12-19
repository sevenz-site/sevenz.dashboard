"use client";

// ONE PAYMENT OF A LAYAWAY, THE CARD AND ITS PHOTO (CT-186) -- shared by the owner's screen
// (`app/(app)/apartados/[id]/abonos/[paymentId]`, stage 4) and the customer's
// (`app/s/[token]/a/[layawayId]/abonos/[paymentId]`, stage 6). Moved here unchanged from the
// owner's page on 2026-12-08, when the customer's needed the same card (CLAUDE.md, «Un valor visual
// que sale en más de una pantalla NACE en un componente»).
//
// The bolívares go exactly as typed when the payment was made in bolívares (CLAUDE.md, «SIEMPRE
// MANDA EL MONTO QUE TECLEÓ EL TENDERO»), and the amount carries its % of the currency's total
// («En el apartado, todo monto va con su porcentaje»).
//
// "use client" since 2026-12-18, only to read how many decimals the business works with
// (`useUsdEurDecimals`). Both pages are server components and every prop is plain data.

import { useUsdEurDecimals } from "@/components/money-decimals";
import Image from "next/image";
import { ImageOff } from "lucide-react";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { DatosDelComprador, SeparadorDeTarjeta } from "@/components/dashboard/datos-del-comprador";
import { alDiaDelPago, formatBs } from "@/lib/exchange-rate/format";
import { formatDateTime } from "@/lib/format";
import { percentLabel } from "@/lib/layaways/percent";
import { methodLabel } from "@/lib/payments/methods";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";

export function LayawayPaymentCard({
  createdAt,
  zona,
  country,
  isInitial,
  currency,
  amount,
  entryCurrency,
  entryAmount,
  paymentMethod,
  description,
  total,
  photoUrl,
  comprador,
}: {
  createdAt: string;
  zona: string;
  country: string | null;
  isInitial: boolean;
  currency: PriceCurrency;
  amount: number;
  entryCurrency: string | null;
  entryAmount: number | null;
  paymentMethod: string | null;
  description: string | null;
  // The currency's total, the base of the percentage.
  total: number;
  photoUrl: string | null;
  /**
   * WHO PAID. Given, the rows live INSIDE the «Datos del comprador» card, under a separator,
   * which is the shape of the owner's base frame `2424:23921` -- buyer's data, a line, and the
   * screen's own rows. He pointed at that frame for this screen too on 2026-12-12: «utiliza esa
   * referencia también para el detalle de abonos».
   *
   * `documento` and `telefono` omitted draw no row, so the client's face carries the name alone.
   * Left out entirely, the card keeps the plain bordered box it had before, and no caller loses
   * anything.
   */
  comprador?: { nombre: string; documento?: string; telefono?: string };
}) {
  const usdEur = useUsdEurDecimals();
  const metodo = methodLabel(paymentMethod, currency);
  const tecleadoEnBs = entryCurrency === "VES" && entryAmount != null;
  // The rows, drawn the same whether they sit in the buyer's card or in the bare box.
  const filas = (
    <>
      <Fila rotulo="Fecha">{formatDateTime(createdAt, zona)}</Fila>
      {isInitial ? (
        <Fila rotulo="Tipo">
          <ChipConTono tono="azul">
            {country === "CO" ? "Al separar" : "Al apartar"}
          </ChipConTono>
        </Fila>
      ) : null}
      {/* LA LÍNEA QUE SEPARA CUÁNDO FUE DE CUÁNTO FUE, pedida por el dueño el 2026-12-12 con la
          pantalla delante. Arriba quedan la fecha y el tipo; debajo, el dinero. Va antes de
          «Abonó» y no después de «Tipo», porque «Tipo» solo sale en el pago del momento de
          apartar: colgada de él, en los demás abonos no habría línea. */}
      <SeparadorDeTarjeta />
      <Fila rotulo="Abonó">
        <span className="flex flex-col items-end">
          <span className="font-semibold tabular-nums">
            {tecleadoEnBs
              ? formatBs(Number(entryAmount))
              : formatPriceAmount(amount, currency, usdEur)}
          </span>
          {tecleadoEnBs ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {alDiaDelPago(formatPriceAmount(amount, currency, usdEur))}
            </span>
          ) : null}
        </span>
      </Fila>
      <Fila rotulo="Del total">
        {total > 0
          ? `${percentLabel(amount, total)} de ${formatPriceAmount(total, currency, usdEur)}`
          : "—"}
      </Fila>
      <Fila rotulo="Método de pago">{metodo ?? "Sin registrar"}</Fila>
      {description ? <Fila rotulo="Descripción">{description}</Fila> : null}
    </>
  );

  return (
    <>
      {comprador ? (
        <DatosDelComprador
          nombre={comprador.nombre}
          documento={comprador.documento}
          telefono={comprador.telefono}
        >
          {/* LA LÍNEA QUE SEPARA AL COMPRADOR DE LO QUE PAGÓ, la misma que la ficha del
              apartado usa entre el teléfono y «Fecha». Esto era una copia a mano con otra
              separación (`mt-1 mb-2`), y por eso las dos pantallas separaban distinto: ahora
              es el componente, medido contra el frame `2641:23087`. */}
          <SeparadorDeTarjeta />
          {/* SIN `gap` AQUÍ: cada fila pone su relleno, igual que las del comprador. Con una
              separación del padre, los 12px se sumaban al margen del separador por debajo y no
              por encima, y la línea quedaba a 8px de «Teléfono» y a 2px de «Fecha». */}
          <div className="flex flex-col">{filas}</div>
        </DatosDelComprador>
      ) : (
        /* SIN COMPRADOR, LA CAJA DE ANTES. Ninguna pantalla la usa hoy, pero quitarla sería
           cambiar lo que este componente hace para quien lo monte mañana sin esos datos. */
        <div className="flex flex-col rounded-[14px] border p-4">
          {filas}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">Foto</span>
        {photoUrl ? (
          <a href={photoUrl} target="_blank" rel="noopener noreferrer">
            <Image
              src={photoUrl}
              alt="Foto del abono"
              width={640}
              height={360}
              unoptimized
              className="h-[137px] w-full rounded-xl border object-cover"
            />
          </a>
        ) : (
          <div className="flex h-24 w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed bg-muted/40 text-muted-foreground">
            <ImageOff className="size-5" aria-hidden />
            <span className="text-xs">Sin foto adjunta</span>
          </div>
        )}
      </div>
    </>
  );
}

function Fila({
  rotulo,
  children,
}: {
  rotulo: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <span className="shrink-0 text-xs leading-5 text-muted-foreground">
        {rotulo}
      </span>
      <span className="text-right text-sm break-words">{children}</span>
    </div>
  );
}
