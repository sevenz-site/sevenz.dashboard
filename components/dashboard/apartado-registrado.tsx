"use client";

// A client component only because `NOMBRE` lives in a "use client" module (`pago-campos`): read
// from a server component it would arrive as a client reference, not the map.

// THE LAYAWAY JUST SET ASIDE (CT-186, stage 3) -- frame 2 (`2424:23829`), Venezuela, and the same
// screen with Colombia's words (frame 24's «Plan separe»).
//
// ===========================================================================
// «COMPARTIR» AND «LE ENVIAMOS A MARÍA…» ARRIVED ON 2026-12-08
//
// They waited for stages 6 (the client's link) and 7 (the T1 template); both landed that day and
// the owner asked for them («Sí, complétalo»). «Compartir» is `CompartirApartado`, the same button
// as the detail's. The WhatsApp sentence shows only when the message really goes: the rule is
// `layawayCreatedNoticeShown` in `lib/whatsapp/layaway-notices.ts`, decided on the server.
//
// WHAT IS HERE AND NOT IN THE FRAME
//
//   · Every amount of the «Abonado» and «Falta para retirar» rows carries its percentage (owner's
//     rule of 2026-12-03, «En el apartado, todo monto va con su porcentaje»). The frame predates it.
//   · «Si cancela» says «Retienes $6,00 (10 %)», not the frame's «Retienes el 10 % de lo abonado»:
//     the owner's decision B of 2026-12-03 made the base the TOTAL, not what was paid, and the
//     frame's phrase would now be false. «Devuelves todo lo abonado» when nothing is kept.
// ===========================================================================

import { roundMoney, tidyMoney } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import Link from "next/link";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CompartirApartado } from "@/components/dashboard/apartado-compartir";
import { primerNombre } from "@/components/dashboard/apartado-detalle";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { SuccessHeader } from "@/components/dashboard/success-header";
import { NOMBRE } from "@/components/dashboard/pago-campos";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import { formatBs } from "@/lib/exchange-rate/format";
import { layawayWords } from "@/lib/layaways/naming";
import { retentionPhrase } from "@/lib/layaways/retention-phrase";
import { percentLabel } from "@/lib/layaways/percent";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { dayLabel } from "@/lib/promotions/rules";

export type ApartadoResumen = {
  id: string;
  code: string | null;
  clientId: string;
  clientName: string;
  country: string | null;
  /** When it was set aside, formatted on the server in the business's zone. */
  fecha: string;
  deadline: string;
  installments: number;
  lineas: {
    id: string;
    name: string;
    quantity: number;
    unitPrice: number;
    currency: PriceCurrency;
    tier: "retail" | "wholesale" | null;
    listPrice: number | null;
    promoPercent: number | null;
  }[];
  pagos: { currency: PriceCurrency; amount: number; entryCurrency: string | null; entryAmount: number | null }[];
  retenciones: {
    currency: PriceCurrency;
    percent: number;
    amount: number;
    entryCurrency: string | null;
    entryAmount: number | null;
  }[];
};

// The way `crearApartado` adds a layaway up: each line rounded, then the sum, at the currency's
// precision (3 decimals for dollars and euros, 2 for pesos: owner's decision of 2026-12-17; it was
// cents for every currency until then).
const ORDEN: PriceCurrency[] = ["USD", "EUR", "COP"];

export function ApartadoRegistrado({
  resumen,
  ventaId = null,
  avisoWhatsapp = false,
}: {
  resumen: ApartadoResumen;
  // Whether T1 went (or is going) to the client: decided on the server, never assumed here.
  avisoWhatsapp?: boolean;
  // The sale written in the same wizard run, when some currencies were sold and the rest set
  // aside (owner's decision of 2026-12-04: this screen at the end, with «Ver venta»). No frame
  // draws that button yet.
  ventaId?: string | null;
}) {
  const usdEur = useUsdEurDecimals();
  const words = layawayWords(resumen.country);
  const monedas = ORDEN.filter((c) => resumen.lineas.some((l) => l.currency === c));

  // «Retienes $6,00 (10 %) y €1,50 (10 %)», one function for this screen and the detail.
  // Just set aside: nothing is delivered yet, so what is undelivered is the total.
  const totalDe = (c: PriceCurrency) =>
    tidyMoney(resumen.lineas.filter((l) => l.currency === c).reduce((s, l) => s + roundMoney(l.quantity * l.unitPrice, c, usdEur), 0), c);
  const siCancela = retentionPhrase(resumen.retenciones, totalDe, totalDe, usdEur);

  const cuotas = resumen.installments > 1 ? `${resumen.installments} cuotas` : "pago único";

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 pb-8">
      {/* Back to Inicio: the sale flow behind this screen is finished, and going back into it
          would offer to set the same cart aside twice. Not in the frame's words; the frame only
          draws the arrow. `soloEnTelefono={false}`: under `/ventas` there is no app bar at any
          width, so without it a desktop would have no way out. */}
      <ScreenBackRow href="/dashboard" soloEnTelefono={false} />

      {/* THE SAME HEAD AS «¡Transacción registrada con éxito!» (owner's request of 2026-12-11:
          «se debe ver el ícono de success verde con el check igual al registro de transacción»).
          It was a plain `ScreenTitle`, as frame 2 draws it. `-mt-2`: the back row above already
          gives the screen its top, and the column's gap would add to it. */}
      <SuccessHeader
        className="-mt-2 justify-center gap-3.5 pb-2"
        title={`¡${words.noun} registrado con éxito!`}
        when={resumen.fecha}
        code={resumen.code}
      />

      {monedas.map((c) => {
        const lineas = resumen.lineas.filter((l) => l.currency === c);
        const total = tidyMoney(lineas.reduce((s, l) => s + roundMoney(l.quantity * l.unitPrice, c, usdEur), 0), c);
        const pagosDe = resumen.pagos.filter((p) => p.currency === c);
        const abonado = tidyMoney(pagosDe.reduce((s, p) => s + p.amount, 0), c);
        const falta = tidyMoney(total - abonado, c);
        // The typed bolívares, when the only payment of this currency was typed in bolívares.
        const tecleadoBs =
          pagosDe.length === 1 && pagosDe[0].entryCurrency === "VES" && pagosDe[0].entryAmount != null
            ? pagosDe[0].entryAmount
            : null;
        return (
          <section key={c} className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">
              Resumen del {words.lower} en {NOMBRE[c] ?? c}
            </h2>

            <div className="flex flex-col gap-3 rounded-[14px] border p-4">
              {lineas.map((l) => (
                <div key={l.id} className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-sm font-medium">{l.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatCantidad(l.quantity)} × {formatPriceAmount(l.unitPrice, c, usdEur)}
                      {l.tier === "wholesale" ? " · al mayor" : l.tier === "retail" ? " · al detal" : ""}
                    </span>
                  </div>
                  {/* THE DISCOUNT IS SEEN (CLAUDE.md, «Todo descuento se ve»): its chip, the line
                      total and the total before it, struck -- the prices sealed in the row, never
                      today's. */}
                  <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    {l.promoPercent ? <PromoChip percent={l.promoPercent} /> : null}
                    <PromoPrice
                      before={l.listPrice != null ? formatPriceAmount(roundMoney(l.quantity * l.listPrice, c, usdEur), c, usdEur) : null}
                    >
                      <span className="text-sm font-semibold tabular-nums">
                        {formatPriceAmount(roundMoney(l.quantity * l.unitPrice, c, usdEur), c, usdEur)}
                      </span>
                    </PromoPrice>
                  </span>
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-2.5 rounded-[14px] border p-4">
              <span className="flex items-center gap-1.5 text-sm font-medium">
                Total en {NOMBRE[c] ?? c}
                <CurrencyFlagIcon currency={c} className="size-4 shrink-0" />
              </span>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">Total</span>
                <span className="text-sm tabular-nums">{formatPriceAmount(total, c, usdEur)}</span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs text-muted-foreground">Abonado</span>
                <span className="flex flex-col items-end gap-0.5">
                  <span className="flex items-center gap-1 text-sm tabular-nums text-money-in">
                    {tecleadoBs != null ? formatBs(tecleadoBs) : formatPriceAmount(abonado, c, usdEur)}
                    {tecleadoBs != null ? <CurrencyFlagIcon currency="VES" className="size-4 shrink-0" /> : null}
                  </span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {tecleadoBs != null ? `${formatPriceAmount(abonado, c, usdEur)} · ` : ""}
                    {percentLabel(abonado, total)}
                  </span>
                </span>
              </div>
              <div className="h-px w-full bg-border" />
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-medium">Falta para retirar</span>
                <span className="flex flex-col items-end gap-0.5">
                  <span className="text-base font-semibold tabular-nums">{formatPriceAmount(falta, c, usdEur)}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{percentLabel(falta, total)}</span>
                </span>
              </div>
            </div>
          </section>
        );
      })}

      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">Fecha límite</span>
          <span className="text-right text-sm">
            {dayLabel(resumen.deadline, true)} · {cuotas}
          </span>
        </div>
        <div className="flex items-start justify-between gap-3">
          <span className="shrink-0 text-xs text-muted-foreground">Si cancela</span>
          <span className="text-right text-sm">{siCancela}</span>
        </div>
      </div>

      {/* Frame 2's grey note with the info icon, under the dates and above the buttons. */}
      {avisoWhatsapp ? (
        <div className="flex items-start gap-2 rounded-lg bg-muted p-3 text-xs text-foreground/85">
          <Info className="mt-px size-4 shrink-0" aria-hidden />
          <p>
            Le enviamos a {primerNombre(resumen.clientName)} el resumen por WhatsApp, con lo que pasa si cancela.
          </p>
        </div>
      ) : null}

      {/* THE TRANSACTION SUCCESS SCREEN'S TWO BUTTONS, IN ITS ORDER AND WITH ITS CLASSES: an
          outlined «Compartir» and, under it, «Ver ‹nombre›» to the client's account (owner's
          request of 2026-12-11: «incluyendo mismos botones que transacción exitosa para ver el
          perfil del cliente y compartir»). «Ver ‹nombre›» is new here.

          «VER VENTA» AND «VER APARTADO» STAY, below them: they were here before and the request
          did not ask them out (CLAUDE.md, «NUNCA SE ELIMINA UNA FUNCIÓN QUE YA EXISTE»). Frame 2
          (`2424:23920`) drew «Compartir» over the dark «Ver apartado»; «Ver venta» (frame 2b)
          shows when a sale was saved in the same run. The four share one height so the stack
          reads as one group. */}
      <div className="flex flex-col gap-4">
        <CompartirApartado
          layawayId={resumen.id}
          code={resumen.code}
          clientId={resumen.clientId}
          clientName={resumen.clientName}
          country={resumen.country}
          className="w-full gap-2 text-base font-semibold"
          iconClassName="size-5"
        />
        <Button asChild variant="outline" className="w-full text-base font-semibold">
          <Link href={`/clients/${resumen.clientId}`}>Ver {resumen.clientName}</Link>
        </Button>
        {ventaId ? (
          <Button asChild variant="outline" className="w-full text-base font-semibold">
            <Link href={`/ventas/${ventaId}`}>Ver venta</Link>
          </Button>
        ) : null}
        <Button asChild className="w-full text-base font-semibold">
          <Link href={`/apartados/${resumen.id}`}>Ver {words.lower}</Link>
        </Button>
      </div>
    </div>
  );
}
