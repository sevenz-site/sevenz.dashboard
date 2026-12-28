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

import { roundMoney, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { TARJETA, TITULO_DE_SECCION } from "@/components/dashboard/detail-rows";
// A client component imported as a component, which a server page may render: the note above
// is about constants, which do not cross that boundary.
import { FotoDeLaLinea, type ProductoDeLaLinea } from "@/components/dashboard/foto-de-la-linea";
import { PromoChip, PromoPrice, formatPct } from "@/components/public/promo-price";
import { layawayWords } from "@/lib/layaways/naming";
import { linesWithOrderedNote, orderedUnitsFirst, promoNotApplied, type OrderedLine } from "@/lib/layaways/promo-not-applied";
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
// Amounts are rounded and compared at their currency's precision: 3 decimals for dollars and
// euros, 2 for pesos (owner's decision of 2026-12-17). It was cents for every currency until then.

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

// THE CARDS OF THE LAYAWAY'S DETAIL, frame `2424:23921` («3 · Dueño, detalle del apartado: En
// curso…»), which the owner sent on 2026-12-12 as the base so the layaway's detail lines up with
// the other transaction details: «Hace falta ajustar los estilos de los detalles de apartados
// para que están alineados con los otros detalles de transacciones». Until then «Productos»,
// «Abonos» and «Próximas cuotas» hung loose on the page under a bare title, and only the «Pagos»
// cards had a border.
//
// TWO RADII, ON PURPOSE AND AS THE FRAME DRAWS THEM: «Productos en X» is a segment of the
// transaction detail (`TARJETA`, radius 10, shared with the fiado, the abono and the sale), and
// «Pagos», «Abonos» and «Próximas cuotas» keep the 14 of the cards this file already drew. Moving
// one to the other would change either the transaction details or the frame.
const TARJETA_DEL_APARTADO = "flex flex-col gap-2.5 rounded-[14px] border p-4";

/** «Productos en Dólares» and its lines, with the chip of what happened to each one. */
export function ProductosDeLaMoneda({
  usdEur,
  currency,
  lines,
  country,
}: {
  /** Decimals for dollars and euros: the sale's, the layaway's or the business's own. */
  usdEur: UsdEurDecimals;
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
    // THE PHOTO, LEFT OF THE NAME, the same square as the transaction detail's lines (owner's
    // request of 2026-12-10, `FotoDeLaLinea`). `undefined` means «this face does not have the
    // photo» and draws no square; `null` means «the product has none» and draws the empty one.
    // The customer's face passes `undefined`: `get_shared_layaways` returns no product per line.
    photoPath?: string | null;
    // The product's card, owner's face only: the square opens it in a sheet.
    producto?: ProductoDeLaLinea | null;
    // What the customer ordered it at, when the layaway comes from a catalogue order.
    ordered?: OrderedLine | null;
  }[];
  country: string | null;
}) {
  const c = currency;
  // One note per ordered item, on the units she ordered (owner's decision of 2026-12-27).
  const notaEn = linesWithOrderedNote(lines);
  return (
    <section className={`${TARJETA} gap-2`}>
      <h2 className={TITULO_DE_SECCION}>Productos en {nombreDeMoneda(c)}</h2>
      {orderedUnitsFirst(lines).map((l) => (
        <div key={l.id} className="flex items-start justify-between gap-2">
          {l.photoPath !== undefined ? (
            <FotoDeLaLinea photoPath={l.photoPath} nombre={l.name} producto={l.producto ?? null} />
          ) : null}
          <div className={`flex min-w-0 flex-1 flex-col gap-1 ${l.photoPath !== undefined ? "pl-1" : ""}`}>
            <span className="text-sm font-medium">{l.name}</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatCantidad(l.quantity)} × {formatPriceAmount(l.unitPrice, c, usdEur)}
              {l.tier === "wholesale" ? " · al mayor" : l.tier === "retail" ? " · al detal" : ""}
            </span>
            {(() => {
              // THE DISCOUNT SHE ORDERED WITH AND THE LAYAWAY DID NOT KEEP, under the product
              // (owner's choice of 2026-12-27, «Bajo el producto»). Not a struck price: nothing was
              // discounted here, it is the other way round.
              const n = notaEn.has(l.id) ? promoNotApplied({ promoPercent: l.promoPercent, currency: c }, l.ordered) : null;
              return n ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  Lo pediste a {formatPriceAmount(n.orderedPrice, c, usdEur)} con −{formatPct(n.percent)}%. La promoción no aplica al {layawayWords(country).lower}.
                </span>
              ) : null;
            })()}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {/* THE DISCOUNT IS SEEN (CLAUDE.md, «Todo descuento se ve»), with the prices
                sealed in the line, never today's. */}
            <span className="flex flex-wrap items-center justify-end gap-1">
              {l.promoPercent ? <PromoChip percent={l.promoPercent} /> : null}
              <PromoPrice before={l.listPrice != null ? formatPriceAmount(roundMoney(l.quantity * l.listPrice, c, usdEur), c, usdEur) : null}>
                <span className="text-sm font-semibold tabular-nums">{formatPriceAmount(roundMoney(l.quantity * l.unitPrice, c, usdEur), c, usdEur)}</span>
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

export function TarjetaDePagos({ usdEur, fila }: { usdEur: UsdEurDecimals; fila: LayawayBookRow }) {
  const c = fila.currency as PriceCurrency;
  const f = (n: number) => formatPriceAmount(n, c, usdEur);
  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] border p-4">
      <TituloDeTarjeta currency={c} />
      <FilaConPorcentaje rotulo="Total" cifra={f(fila.total)} />
      <FilaConPorcentaje rotulo="Abonado" cifra={f(fila.paid)} pct={percentLabel(fila.paid, fila.total)} verde />
      {fila.charged > moneyTolerance(c) ? (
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
  usdEur,
  cancellations,
  retentions,
  totalDe,
  sinEntregarDe,
  voz,
}: {
  /** Decimals for dollars and euros: the sale's, the layaway's or the business's own. */
  usdEur: UsdEurDecimals;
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
        const f = (n: number) => formatExactAmount(n, x.currency, usdEur);
        const t = totalDe(x.currency);
        return (
          <div key={x.currency} className="flex flex-col gap-2.5 rounded-[14px] border p-4">
            <TituloDeTarjeta currency={x.currency} />
            <FilaConPorcentaje rotulo="Abonado" cifra={f(x.held)} pct={percentLabel(x.held, t)} verde />
            <FilaConPorcentaje rotulo="Devuelto" cifra={f(x.refunded)} pct={x.refunded > 0 ? percentLabel(x.refunded, t) : null} />
            {x.toFiados > moneyTolerance(x.currency) ? <FilaConPorcentaje rotulo={`A ${su}s fiados`} cifra={f(x.toFiados)} pct={percentLabel(x.toFiados, t)} /> : null}
            {x.toCredit > moneyTolerance(x.currency) ? <FilaConPorcentaje rotulo={`A ${su} favor`} cifra={f(x.toCredit)} pct={percentLabel(x.toCredit, t)} /> : null}
            <div className="h-px w-full bg-border" />
            <FilaConPorcentaje rotulo="Retenido" cifra={f(x.retained)} pct={x.retained > 0 ? retainedPercentLabel(x.retained, retentions.find((r) => r.currency === x.currency), t, sinEntregarDe(x.currency), x.currency) : null} total />
          </div>
        );
      })}
    </section>
  );
}

/**
 * «Abonos» (frame `2424:23921`) and «Entregas», each one card with its title over a line. The
 * frame draws only «Abonos»; «Entregas» is the same list of dated rows, so it takes the same card
 * rather than staying the one loose block on the screen.
 */
export function SeccionDeMovimientos({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className={TARJETA_DEL_APARTADO}>
      <div className="flex h-[33px] items-center border-b">
        <h2 className={`flex-1 ${TITULO_DE_SECCION}`}>{titulo}</h2>
      </div>
      {children}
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
export function MontoDeCuota({ usdEur, parts }: { usdEur: UsdEurDecimals; parts: { currency: string; amount: number; missing: number }[] }) {
  const entero = joinWithY(parts.map((p) => formatPriceAmount(p.amount, p.currency as PriceCurrency, usdEur)));
  const pendientes = parts.filter((p) => p.missing > moneyTolerance(p.currency));
  if (pendientes.length === 0) return <>{entero}</>;
  const queda = joinWithY(pendientes.map((p) => formatPriceAmount(p.missing, p.currency as PriceCurrency, usdEur)));
  if (queda === entero) return <>{entero}</>;
  return (
    <span className="flex flex-col">
      <span>{queda}</span>
      <span className="text-muted-foreground">de {entero}</span>
    </span>
  );
}

// What is left of a row, for one-line places such as «Próxima cuota» on the customer's card.
export function quedaDeCuota(parts: { currency: string; amount: number; missing: number }[], usdEur: UsdEurDecimals): string {
  const pendientes = parts.filter((p) => p.missing > moneyTolerance(p.currency));
  const lista = pendientes.length > 0 ? pendientes.map((p) => [p.missing, p.currency] as const) : parts.map((p) => [p.amount, p.currency] as const);
  return joinWithY(lista.map(([n, c]) => formatPriceAmount(n, c as PriceCurrency, usdEur)));
}

export function TablaDeCuotas({ usdEur, filas }: { usdEur: UsdEurDecimals; filas: InstallmentRowStatus[] }) {
  return (
    <section className={TARJETA_DEL_APARTADO}>
      <h2 className={`py-2 leading-6 ${TITULO_DE_SECCION}`}>Próximas cuotas</h2>
      {/* THE HEADER IN 14 AND THE TEXT COLOUR, over a line, as the frame draws it. ITS COLUMNS
          KEEP THE ROWS' WIDTHS, which the frame does not: there the header is laid out apart
          («N°» 20px, «Vence» and «Monto» flexible, «Monto» to the right) and lands over the
          wrong values — «Monto» above the chips, «Vence» above the amounts. */}
      <div className="flex items-start gap-2 border-b text-sm leading-5">
        <span className="w-7 shrink-0">N°</span>
        {/* «Vence» is 48px, not 64: its longest value is «12 sep» (no year), about 40px. The 16px
            go to «Monto» and «Estado», so «Dentro del plazo» (103px) still fits on one line at
            375px now that the pill may wrap (2026-12-12). At 64 it wrapped on every row. */}
        <span className="w-12 shrink-0">Vence</span>
        <span className="min-w-0 flex-1">Monto</span>
        <span className="min-w-0 flex-1 text-right">Estado</span>
      </div>
      {filas.map((f) => {
        // «y» is glued to the amount after it, so when the pill has to break it breaks after
        // «Falta» or before «y €7,80», never inside an amount: «Falta $1,50» / «y €7,80».
        const falta = joinWithY(
          f.parts.filter((p) => p.missing > moneyTolerance(p.currency)).map((p) => formatPriceAmount(p.missing, p.currency as PriceCurrency, usdEur)),
        ).replace(/ y /g, " y ");
        return (
          <div key={f.dueDate} className="flex items-center gap-2 text-xs">
            <span className="w-7 shrink-0 tabular-nums">{f.position}</span>
            <span className="w-12 shrink-0">{dayLabel(f.dueDate)}</span>
            <span className="min-w-0 flex-1 tabular-nums">
              <MontoDeCuota usdEur={usdEur} parts={f.parts} />
            </span>
            <span className="flex min-w-0 flex-1 justify-end">
              {/* Each pill may wrap: «Falta $1,50 y €7,80» covered «Monto» at 375px, and at 320px
                  even «Dentro del plazo» did (both measured 2026-12-12). */}
              {f.status === "paid" ? (
                <ChipConTono tono="verde" wrapWhenTight>
                  Pagado
                </ChipConTono>
              ) : f.status === "overdue" ? (
                <ChipConTono tono="ambar" wrapWhenTight>
                  Falta {falta}
                </ChipConTono>
              ) : (
                <ChipConTono tono="azul" wrapWhenTight>
                  Dentro del plazo
                </ChipConTono>
              )}
            </span>
          </div>
        );
      })}
    </section>
  );
}
