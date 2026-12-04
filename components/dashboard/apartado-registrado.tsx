"use client";

// A client component only because `NOMBRE` lives in a "use client" module (`pago-campos`): read
// from a server component it would arrive as a client reference, not the map.

// THE LAYAWAY JUST SET ASIDE (CT-186, stage 3) -- frame 2 (`2424:23829`), Venezuela, and the same
// screen with Colombia's words (frame 24's «Plan separe»).
//
// ===========================================================================
// WHAT FRAME 2 DRAWS THAT IS NOT HERE YET, said so it is not assumed
//
//   · «Compartir»: the share link is stage 6. A button that leads nowhere is worse than none (the
//     lesson of CT-92), so it waits. «Ver apartado» arrived with stage 4 (2026-12-04): it opens
//     the layaway's detail, `/apartados/<id>`.
//   · The note «Le enviamos a María el resumen por WhatsApp…»: stage 7, it needs the T1 template.
//
// WHAT IS HERE AND NOT IN THE FRAME
//
//   · Every amount of the «Abonado» and «Falta para retirar» rows carries its percentage (owner's
//     rule of 2026-12-03, «En el apartado, todo monto va con su porcentaje»). The frame predates it.
//   · «Si cancela» says «Retienes $6,00 (10 %)», not the frame's «Retienes el 10 % de lo abonado»:
//     the owner's decision B of 2026-12-03 made the base the TOTAL, not what was paid, and the
//     frame's phrase would now be false. «Devuelves todo lo abonado» when nothing is kept.
// ===========================================================================

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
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
  clientName: string;
  country: string | null;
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

// Cents, the way `crearApartado` adds a layaway up: each line rounded, then the sum.
const r2 = (n: number) => Math.round(n * 100) / 100;
const ORDEN: PriceCurrency[] = ["USD", "EUR", "COP"];

export function ApartadoRegistrado({
  resumen,
  ventaId = null,
}: {
  resumen: ApartadoResumen;
  // The sale written in the same wizard run, when some currencies were sold and the rest set
  // aside (owner's decision of 2026-12-04: this screen at the end, with «Ver venta»). No frame
  // draws that button yet.
  ventaId?: string | null;
}) {
  const words = layawayWords(resumen.country);
  const monedas = ORDEN.filter((c) => resumen.lineas.some((l) => l.currency === c));

  // «Retienes $6,00 (10 %) y €1,50 (10 %)», one function for this screen and the detail.
  const siCancela = retentionPhrase(resumen.retenciones, (c) =>
    r2(resumen.lineas.filter((l) => l.currency === c).reduce((s, l) => s + r2(l.quantity * l.unitPrice), 0)),
  );

  const cuotas = resumen.installments > 1 ? `${resumen.installments} cuotas` : "pago único";

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 pb-8">
      {/* Back to Inicio: the sale flow behind this screen is finished, and going back into it
          would offer to set the same cart aside twice. Not in the frame's words; the frame only
          draws the arrow. `soloEnTelefono={false}`: under `/ventas` there is no app bar at any
          width, so without it a desktop would have no way out. */}
      <ScreenBackRow href="/dashboard" soloEnTelefono={false} />

      <ScreenTitle>¡{words.noun} registrado con éxito!</ScreenTitle>

      {monedas.map((c) => {
        const lineas = resumen.lineas.filter((l) => l.currency === c);
        const total = r2(lineas.reduce((s, l) => s + r2(l.quantity * l.unitPrice), 0));
        const pagosDe = resumen.pagos.filter((p) => p.currency === c);
        const abonado = r2(pagosDe.reduce((s, p) => s + p.amount, 0));
        const falta = r2(total - abonado);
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
                      {formatCantidad(l.quantity)} × {formatPriceAmount(l.unitPrice, c)}
                      {l.tier === "wholesale" ? " · al mayor" : l.tier === "retail" ? " · al detal" : ""}
                    </span>
                  </div>
                  {/* THE DISCOUNT IS SEEN (CLAUDE.md, «Todo descuento se ve»): its chip, the line
                      total and the total before it, struck -- the prices sealed in the row, never
                      today's. */}
                  <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    {l.promoPercent ? <PromoChip percent={l.promoPercent} /> : null}
                    <PromoPrice
                      before={l.listPrice != null ? formatPriceAmount(r2(l.quantity * l.listPrice), c) : null}
                    >
                      <span className="text-sm font-semibold tabular-nums">
                        {formatPriceAmount(r2(l.quantity * l.unitPrice), c)}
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
                <span className="text-sm tabular-nums">{formatPriceAmount(total, c)}</span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs text-muted-foreground">Abonado</span>
                <span className="flex flex-col items-end gap-0.5">
                  <span className="flex items-center gap-1 text-sm tabular-nums text-money-in">
                    {tecleadoBs != null ? formatBs(tecleadoBs) : formatPriceAmount(abonado, c)}
                    {tecleadoBs != null ? <CurrencyFlagIcon currency="VES" className="size-4 shrink-0" /> : null}
                  </span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {tecleadoBs != null ? `${formatPriceAmount(abonado, c)} · ` : ""}
                    {percentLabel(abonado, total)}
                  </span>
                </span>
              </div>
              <div className="h-px w-full bg-border" />
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-medium">Falta para retirar</span>
                <span className="flex flex-col items-end gap-0.5">
                  <span className="text-base font-semibold tabular-nums">{formatPriceAmount(falta, c)}</span>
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

      {/* Frame 2 (`2424:23920`) draws it as the dark, primary button under an outlined «Compartir».
          With «Compartir» still waiting for stage 6, it is the screen's only action. */}
      <div className="flex flex-col gap-3">
        {ventaId ? (
          <Button asChild variant="outline" className="h-10 w-full text-base">
            <Link href={`/ventas/${ventaId}`}>Ver venta</Link>
          </Button>
        ) : null}
        <Button asChild className="h-10 w-full text-base">
          <Link href={`/apartados/${resumen.id}`}>Ver {words.lower}</Link>
        </Button>
      </div>
    </div>
  );
}
