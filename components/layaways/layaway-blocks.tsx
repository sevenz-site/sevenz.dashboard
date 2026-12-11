// THE BLOCKS OF A LAYAWAY'S DETAIL, SHARED BY BOTH FACES (CT-186, stage 6).
//
// Moved here on 2026-12-08 from `components/dashboard/apartado-detalle.tsx`, unchanged for the
// owner, so the customer's detail (frame 26 of `2424:23647`, «El detalle repite el del dueño
// (frame 3) sin botones») draws the same products, «Pagos» cards and «Próximas cuotas» from the
// same code (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en un componente»).
//
// NO "use client" AND NO IMPORT FROM A CLIENT MODULE: the customer's page is a server component,
// and a constant imported from a "use client" file arrives there as a reference, not a value. So
// the currency names are written here instead of taken from `pago-campos.tsx`.
//
// WHERE THE TWO FACES DIFFER, it is a `voz` prop: the owner reads «A sus fiados», the customer
// «A tus fiados». Nothing else changes between them.

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import type { LayawayBookRow } from "@/lib/layaways/book";
import type { InstallmentRowStatus } from "@/lib/layaways/installment-status";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import { percentLabel, retainedPercentLabel } from "@/lib/layaways/percent";
import { joinWithY } from "@/lib/layaways/retention-phrase";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { dayLabel } from "@/lib/promotions/rules";

export type Voz = "dueno" | "cliente";

export const ORDEN_DE_MONEDAS: PriceCurrency[] = ["USD", "EUR", "COP"];
const NOMBRE_DE_MONEDA: Partial<Record<PriceCurrency, string>> = { USD: "Dólares", EUR: "Euros", COP: "Pesos" };
export const nombreDeMoneda = (c: PriceCurrency) => NOMBRE_DE_MONEDA[c] ?? c;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function FilaDato({
  rotulo,
  children,
  alinearArriba = false,
}: {
  rotulo: string;
  children: React.ReactNode;
  alinearArriba?: boolean;
}) {
  return (
    <div className={`flex justify-between gap-3 ${alinearArriba ? "items-start" : "items-center"}`}>
      <span className="shrink-0 text-xs text-muted-foreground">{rotulo}</span>
      <span className="text-right text-sm">{children}</span>
    </div>
  );
}

function FilaConPorcentaje({
  rotulo,
  cifra,
  pct,
  verde = false,
  total = false,
}: {
  rotulo: string;
  cifra: string;
  pct?: string | null;
  verde?: boolean;
  total?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <span className={total ? "text-sm font-medium" : "text-xs text-muted-foreground"}>{rotulo}</span>
      <span className="flex flex-col items-end gap-0.5">
        <span
          className={`tabular-nums ${total ? "text-base font-semibold" : "text-sm"} ${verde ? "text-money-in" : ""}`}
        >
          {cifra}
        </span>
        {pct ? <span className="text-xs tabular-nums text-muted-foreground">{pct}</span> : null}
      </span>
    </div>
  );
}

function TituloDeTarjeta({ currency }: { currency: PriceCurrency }) {
  return (
    <span className="flex items-center gap-1.5 text-sm font-medium">
      En {nombreDeMoneda(currency)}
      <CurrencyFlagIcon currency={currency} className="size-4 shrink-0" />
    </span>
  );
}

/** «Productos en Dólares» and its lines, with the chip of what happened to each one. */
export function ProductosDeLaMoneda({
  currency,
  lines,
  country,
}: {
  currency: PriceCurrency;
  lines: {
    id: string;
    name: string;
    quantity: number;
    unitPrice: number;
    tier: "retail" | "wholesale" | null;
    listPrice: number | null;
    promoPercent: number | null;
    deliveredAt: string | null;
    releasedAt: string | null;
  }[];
  country: string | null;
}) {
  const c = currency;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Productos en {nombreDeMoneda(c)}</h2>
      {lines.map((l) => (
        <div key={l.id} className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-medium">{l.name}</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatCantidad(l.quantity)} × {formatPriceAmount(l.unitPrice, c)}
              {l.tier === "wholesale" ? " · al mayor" : l.tier === "retail" ? " · al detal" : ""}
            </span>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {/* THE DISCOUNT IS SEEN (CLAUDE.md, «Todo descuento se ve»), with the prices
                sealed in the line, never today's. */}
            <span className="flex flex-wrap items-center justify-end gap-1">
              {l.promoPercent ? <PromoChip percent={l.promoPercent} /> : null}
              <PromoPrice before={l.listPrice != null ? formatPriceAmount(r2(l.quantity * l.listPrice), c) : null}>
                <span className="text-sm font-semibold tabular-nums">{formatPriceAmount(r2(l.quantity * l.unitPrice), c)}</span>
              </PromoPrice>
            </span>
            {l.deliveredAt ? (
              <ChipConTono tono="verde">Entregado</ChipConTono>
            ) : l.releasedAt ? (
              <ChipConTono tono="gris">Liberado</ChipConTono>
            ) : (
              <ChipConTono tono="azul">{country === "CO" ? "Separado" : "Apartado"}</ChipConTono>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

export function TarjetaDePagos({ fila }: { fila: LayawayBookRow }) {
  const c = fila.currency as PriceCurrency;
  const f = (n: number) => formatPriceAmount(n, c);
  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] border p-4">
      <TituloDeTarjeta currency={c} />
      <FilaConPorcentaje rotulo="Total" cifra={f(fila.total)} />
      <FilaConPorcentaje rotulo="Abonado" cifra={f(fila.paid)} pct={percentLabel(fila.paid, fila.total)} verde />
      {fila.charged > 0.005 ? (
        <FilaConPorcentaje rotulo="Quedó como fiado" cifra={f(fila.charged)} pct={percentLabel(fila.charged, fila.total)} />
      ) : null}
      <div className="h-px w-full bg-border" />
      <FilaConPorcentaje
        rotulo="Falta para retirar"
        cifra={f(Math.max(fila.remaining, 0))}
        pct={percentLabel(Math.max(fila.remaining, 0), fila.total)}
        total
      />
    </div>
  );
}

// Frame 21: «Qué pasó con lo abonado», one card per currency that held money when cancelled.
export function QuePasoConLoAbonado({
  cancellations,
  retentions,
  totalDe,
  sinEntregarDe,
  voz,
}: {
  cancellations: {
    currency: PriceCurrency;
    held: number;
    refunded: number;
    retained: number;
    toFiados: number;
    toCredit: number;
  }[];
  // What was agreed when the layaway was made. Required, so a new screen cannot leave it out and
  // go back to «10,2 %» without anything failing (see `retainedPercentLabel`).
  retentions: { currency: PriceCurrency; amount: number; percent?: number | null }[];
  totalDe: (c: PriceCurrency) => number;
  // The value of that currency's lines that were never delivered: after a partial delivery the
  // agreed retention applies to that part only (owner's decision of 2026-12-10, see
  // `retainedPercentLabel`). Required for the same reason as `retentions`.
  sinEntregarDe: (c: PriceCurrency) => number;
  voz: Voz;
}) {
  const filas = ORDEN_DE_MONEDAS.flatMap((c) => cancellations.filter((x) => x.currency === c));
  if (filas.length === 0) return null;
  const su = voz === "cliente" ? "tu" : "su";
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Qué pasó con lo abonado</h2>
      {filas.map((x) => {
        // «Devuelto» and «Retenido» are exact (owner's decision of 2026-12-10): $1,305 and $0,145.
        const f = (n: number) => formatExactAmount(n, x.currency);
        const t = totalDe(x.currency);
        return (
          <div key={x.currency} className="flex flex-col gap-2.5 rounded-[14px] border p-4">
            <TituloDeTarjeta currency={x.currency} />
            <FilaConPorcentaje rotulo="Abonado" cifra={f(x.held)} pct={percentLabel(x.held, t)} verde />
            <FilaConPorcentaje rotulo="Devuelto" cifra={f(x.refunded)} pct={x.refunded > 0 ? percentLabel(x.refunded, t) : null} />
            {x.toFiados > 0.005 ? <FilaConPorcentaje rotulo={`A ${su}s fiados`} cifra={f(x.toFiados)} pct={percentLabel(x.toFiados, t)} /> : null}
            {x.toCredit > 0.005 ? <FilaConPorcentaje rotulo={`A ${su} favor`} cifra={f(x.toCredit)} pct={percentLabel(x.toCredit, t)} /> : null}
            <div className="h-px w-full bg-border" />
            <FilaConPorcentaje rotulo="Retenido" cifra={f(x.retained)} pct={x.retained > 0 ? retainedPercentLabel(x.retained, retentions.find((r) => r.currency === x.currency), t, sinEntregarDe(x.currency)) : null} total />
          </div>
        );
      })}
    </section>
  );
}

/**
 * A dated row of «Abonos» or «Entregas». With `href` it is a link with its chevron; without one it
 * is a plain row: the customer's payments have no screen of their own to open yet, and a chevron
 * that leads nowhere promises a tap that does nothing.
 */
export function FilaMovimiento({
  href,
  fecha,
  chip,
  arriba,
  abajo,
}: {
  href?: string;
  fecha: string;
  chip: string | null;
  arriba: React.ReactNode;
  abajo: string;
}) {
  const contenido = (
    <>
      <span className={`flex min-w-0 flex-1 flex-col ${chip ? "items-start gap-1" : ""}`}>
        <span className="text-sm">{fecha}</span>
        {chip ? <ChipConTono tono="gris">{chip}</ChipConTono> : null}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
        {arriba}
        <span className="text-xs tabular-nums text-muted-foreground">{abajo}</span>
      </span>
    </>
  );
  if (!href) return <div className="flex items-center gap-2 py-1">{contenido}</div>;
  return (
    <Link href={href} className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1 transition-colors hover:bg-muted/60">
      {contenido}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}

// THE «MONTO» OF AN INSTALLMENT ROW: what is left of it, and its whole amount underneath once
// something has been paid on it («$1,50» over «de $4,50»). Owner's decision of 2026-12-09,
// «Mostrar lo que queda de la cuota». A paid row keeps its whole amount next to «Pagado». The
// «de …» line is not in frames 3, 18 or 19, which only draw untouched installments. Shared by
// «Próximas cuotas» on both faces and by the deadline sheet's preview, so the three agree.
export function MontoDeCuota({ parts }: { parts: { currency: string; amount: number; missing: number }[] }) {
  const entero = joinWithY(parts.map((p) => formatPriceAmount(p.amount, p.currency as PriceCurrency)));
  const pendientes = parts.filter((p) => p.missing > 0.005);
  if (pendientes.length === 0) return <>{entero}</>;
  const queda = joinWithY(pendientes.map((p) => formatPriceAmount(p.missing, p.currency as PriceCurrency)));
  if (queda === entero) return <>{entero}</>;
  return (
    <span className="flex flex-col">
      <span>{queda}</span>
      <span className="text-muted-foreground">de {entero}</span>
    </span>
  );
}

// What is left of a row, for one-line places such as «Próxima cuota» on the customer's card.
export function quedaDeCuota(parts: { currency: string; amount: number; missing: number }[]): string {
  const pendientes = parts.filter((p) => p.missing > 0.005);
  const lista = pendientes.length > 0 ? pendientes.map((p) => [p.missing, p.currency] as const) : parts.map((p) => [p.amount, p.currency] as const);
  return joinWithY(lista.map(([n, c]) => formatPriceAmount(n, c as PriceCurrency)));
}

export function TablaDeCuotas({ filas }: { filas: InstallmentRowStatus[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Próximas cuotas</h2>
      <div className="flex items-start gap-2 text-xs text-muted-foreground">
        <span className="w-7 shrink-0">N°</span>
        <span className="w-16 shrink-0">Vence</span>
        <span className="min-w-0 flex-1">Monto</span>
        <span className="min-w-0 flex-1 text-right">Estado</span>
      </div>
      {filas.map((f) => {
        const falta = joinWithY(
          f.parts.filter((p) => p.missing > 0.005).map((p) => formatPriceAmount(p.missing, p.currency as PriceCurrency)),
        );
        return (
          <div key={f.dueDate} className="flex items-center gap-2 text-xs">
            <span className="w-7 shrink-0 tabular-nums">{f.position}</span>
            <span className="w-16 shrink-0">{dayLabel(f.dueDate)}</span>
            <span className="min-w-0 flex-1 tabular-nums">
              <MontoDeCuota parts={f.parts} />
            </span>
            <span className="flex min-w-0 flex-1 justify-end">
              {f.status === "paid" ? (
                <ChipConTono tono="verde">Pagado</ChipConTono>
              ) : f.status === "overdue" ? (
                <ChipConTono tono="ambar">Falta {falta}</ChipConTono>
              ) : (
                <ChipConTono tono="azul">Dentro del plazo</ChipConTono>
              )}
            </span>
          </div>
        );
      })}
    </section>
  );
}
