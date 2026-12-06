"use client";

// THE LAYAWAY'S DETAIL, OWNER SIDE (CT-186, stage 4) -- frames 3 (En curso), 4 (Pagado, por
// entregar), 17 (⋮ open), 18 (Vencido), 19 (Entregado en parte), 20 (Entregado), 21 (Cancelado)
// and 27b (the deadline history) of `2424:23647`. One component for every state: the frames draw
// the same blocks in the same order and switch them on and off (scratchpad spec, «Resumen»).
//
// ===========================================================================
// WHAT IS HERE AND NOT IN THE FRAMES, said so it is not taken for the frame
//
//   · Every abono and the «Abonado», «Falta para retirar» and «Retenido» rows carry their
//     percentage of the currency's total (owner's rule of 2026-12-03). The frames predate it.
//   · «Si cancela» says «Retienes $6,00 (10 %)», not «Retienes el 10 % de lo abonado»: decision B
//     of 2026-12-03 made the base the total, and the frame's phrase would be false.
//   · «Quedó como fiado» in a «Pagos» card, only when an early delivery left one (frame 9's own
//     words). Without it Total − Abonado ≠ Falta para retirar and the card would not add up.
//   · «A sus fiados» and «A su favor» in «Qué pasó con lo abonado», only when not zero: the
//     cancel sheet offers them (owner's decision of 2026-12-04) and frame 21 draws only refund
//     and retention.
//   · A delivered layaway's «Eliminar» explains why it cannot go (no frame draws that case).
//
// WHAT THE FRAMES DRAW THAT IS NOT HERE YET
//
//   · «Compartir», in every state: it opens the customer's link, which is stage 6. A button
//     that leads nowhere is worse than none (CT-92). Owner's decision of 2026-12-04.
// ===========================================================================

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Info, MoreVertical } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { NOMBRE } from "@/components/dashboard/pago-campos";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import { AbonarApartadoSheet } from "@/components/dashboard/apartado-abonar-sheet";
import { EntregarApartadoSheet } from "@/components/dashboard/apartado-entregar-sheet";
import { CancelarApartadoSheet } from "@/components/dashboard/apartado-cancelar-sheet";
import { FechaLimiteSheet } from "@/components/dashboard/apartado-fecha-sheet";
import { PreguntaDeInventario, lineasConSumado, type DecisionDeInventario } from "@/components/dashboard/apartado-inventario";
import { eliminarApartado } from "@/app/(app)/apartados/actions";
import { alDiaDelPago, formatBs } from "@/lib/exchange-rate/format";
import { dayInZone, zonaDelNegocio } from "@/lib/format";
import {
  LAYAWAY_STATUS_LABEL,
  LAYAWAY_STATUS_TONE,
  type LayawayBookRow,
  type LayawayStatus,
} from "@/lib/layaways/book";
import type { InstallmentRowStatus } from "@/lib/layaways/installment-status";
import { layawayWords } from "@/lib/layaways/naming";
import { percentLabel } from "@/lib/layaways/percent";
import { joinWithY, retentionPhrase } from "@/lib/layaways/retention-phrase";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatPriceAmount, type BolivarRates, type PriceCurrency } from "@/lib/products/price";
import { dayLabel } from "@/lib/promotions/rules";

export type LineaDelApartado = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  currency: PriceCurrency;
  tier: "retail" | "wholesale" | null;
  listPrice: number | null;
  promoPercent: number | null;
  deliveredAt: string | null;
  releasedAt: string | null;
  saleId: string | null;
  chargedAmount: number | null;
  stockAdded: number;
};

export type FiadoAbiertoDelCliente = {
  movementId: string;
  currency: PriceCurrency;
  pending: number;
  chargeAt: string;
  label: string;
};

export type DetalleDeApartado = {
  id: string;
  ownerId: string;
  code: string | null;
  country: string | null;
  // The business's day, `YYYY-MM-DD`.
  today: string;
  clientId: string;
  clientName: string;
  createdAt: string;
  deadline: string;
  status: LayawayStatus;
  cancelledAt: string | null;
  cancelledBy: "client" | "business" | null;
  movedToOtherProduct: boolean;
  lines: LineaDelApartado[];
  book: LayawayBookRow[];
  payments: {
    id: string;
    currency: PriceCurrency;
    amount: number;
    entryCurrency: string | null;
    entryAmount: number | null;
    isInitial: boolean;
    createdAt: string;
  }[];
  installmentRows: InstallmentRowStatus[];
  deadlineChanges: { previous: string; next: string; reason: string | null; createdAt: string }[];
  cancellations: {
    currency: PriceCurrency;
    held: number;
    refunded: number;
    retained: number;
    toFiados: number;
    toCredit: number;
  }[];
  retentions: { currency: PriceCurrency; amount: number; entryCurrency: string | null; entryAmount: number | null }[];
  deliveries: { saleId: string; createdAt: string; label: string }[];
  openFiados: FiadoAbiertoDelCliente[];
  rates: BolivarRates | null;
  prevista: { fecha: string; usd: number; eur: number } | null;
  paused: boolean;
};

const ORDEN: PriceCurrency[] = ["USD", "EUR", "COP"];
const r2 = (n: number) => Math.round(n * 100) / 100;
const nombre = (c: PriceCurrency) => NOMBRE[c] ?? c;
const MESES_LARGOS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/** The line's value as the database adds it: each line rounded, then the sum. */
export const valorDeLinea = (l: { quantity: number; unitPrice: number }) => r2(l.quantity * l.unitPrice);

/** The total of a currency, released lines included: the base of every percentage. */
export function totalDeMoneda(lines: LineaDelApartado[], c: PriceCurrency): number {
  return r2(lines.filter((l) => l.currency === c && !l.releasedAt).reduce((s, l) => s + valorDeLinea(l), 0));
}

/** «María», for the notices. */
export const primerNombre = (n: string) => n.trim().split(/\s+/)[0] ?? n;

type Hoja = null | "abonar" | "entregar" | "cancelar" | "fecha";

export function ApartadoDetalle({
  detalle,
  abrirEntregar = false,
  desdeLista = false,
}: {
  detalle: DetalleDeApartado;
  // «Entregar» tapped on a card of the profile or the list (stage 5): the sheet opens on arrival,
  // only if there is still something to deliver -- a stale link on a delivered layaway opens
  // nothing, it just shows the detail.
  abrirEntregar?: boolean;
  // Arrived from `/apartados`: the back arrow returns there, not to the client.
  desdeLista?: boolean;
}) {
  const words = layawayWords(detalle.country);
  const zona = zonaDelNegocio(detalle.country);
  const dia = (iso: string) => dayLabel(dayInZone(iso, zona), true);
  const router = useRouter();
  const sePuedeEntregar =
    detalle.status !== "delivered" &&
    detalle.status !== "cancelled" &&
    detalle.lines.some((l) => !l.deliveredAt && !l.releasedAt);
  const [hoja, setHoja] = useState<Hoja>(abrirEntregar && sePuedeEntregar ? "entregar" : null);
  // THE MARKER IS CLEARED ONCE READ, so a reload after closing the sheet (or after delivering)
  // does not open it again. `desde` stays: the back arrow still needs it.
  useEffect(() => {
    if (!abrirEntregar) return;
    router.replace(`/apartados/${detalle.id}${desdeLista ? "?desde=lista" : ""}`, { scroll: false });
  }, [abrirEntregar, desdeLista, detalle.id, router]);

  const s = detalle.status;
  const abierto = s !== "delivered" && s !== "cancelled";
  const cancelado = s === "cancelled";
  const monedas = ORDEN.filter((c) => detalle.lines.some((l) => l.currency === c));
  // A cancelled layaway's lines are all released, so its totals come from every line.
  const totalDe = (c: PriceCurrency) =>
    cancelado
      ? r2(detalle.lines.filter((l) => l.currency === c).reduce((sum, l) => sum + valorDeLinea(l), 0))
      : totalDeMoneda(detalle.lines, c);
  const nombreCorto = primerNombre(detalle.clientName);

  // ── THE NOTICE (frames 4, 18 and 21) ──────────────────────────────────
  let aviso: { tono: "verde" | "ambar" | "gris"; texto: string } | null = null;
  if (s === "paid_to_deliver") {
    aviso = { tono: "verde", texto: `${nombreCorto} terminó de pagar. Sus productos están listos para entregar.` };
  } else if (s === "overdue") {
    const [, m, d] = detalle.deadline.split("-").map(Number);
    aviso = {
      tono: "ambar",
      texto: `La fecha límite fue el ${d} de ${MESES_LARGOS[m - 1]}. Habla con ${nombreCorto}: puedes darle más plazo, recibir lo que falta o cancelar el ${words.lower}.`,
    };
  } else if (cancelado) {
    aviso = { tono: "gris", texto: textoDeCancelacion(detalle, dia) };
  }

  // ── ACTIONS PER STATE (frames 3, 4, 18, 19; 20 and 21 have none until «Compartir») ──
  const quedanPorEntregar = detalle.lines.some((l) => !l.deliveredAt && !l.releasedAt);
  const faltaPagar = detalle.book.some((b) => b.remaining > 0.005);

  return (
    <div className="flex flex-1 flex-col">
      <ScreenBackRow
        href={desdeLista ? "/apartados" : `/clients/${detalle.clientId}`}
        label={desdeLista ? `Volver a ${words.plural.toLowerCase()}` : "Volver al cliente"}
        soloEnTelefono={false}
        acciones={<MenuDelApartado detalle={detalle} abierto={abierto} onHoja={setHoja} />}
      />

      <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col gap-6 pt-2 pb-8">
        <div className="flex flex-col gap-1">
          <ScreenTitle>Detalle del {words.lower}</ScreenTitle>
          {detalle.code ? <p className="text-xs text-muted-foreground">Código: {detalle.code}</p> : null}
        </div>

        {aviso ? <Aviso tono={aviso.tono}>{aviso.texto}</Aviso> : null}

        <div className="flex flex-col gap-3">
          <FilaDato rotulo="Cliente">{detalle.clientName}</FilaDato>
          <FilaDato rotulo="Fecha">{dia(detalle.createdAt)}</FilaDato>
          <FilaDato rotulo="Tipo">{words.noun}</FilaDato>
          <FilaDato rotulo="Estado">
            <ChipConTono tono={LAYAWAY_STATUS_TONE[s]}>{LAYAWAY_STATUS_LABEL[s]}</ChipConTono>
          </FilaDato>
          <div className="flex flex-col gap-2">
            <FilaDato rotulo="Fecha límite">{dayLabel(detalle.deadline, true)}</FilaDato>
            {/* 27b: every earlier deadline stays written, newest first. */}
            {detalle.deadlineChanges.length > 0 ? (
              <div className="flex flex-col gap-2 rounded-lg bg-muted p-3">
                {[...detalle.deadlineChanges].reverse().map((c) => (
                  <div key={c.createdAt} className="flex flex-col gap-0.5">
                    <span className="text-xs font-medium">Fecha límite cambiada el {dia(c.createdAt)}</span>
                    <span className="text-xs text-muted-foreground">
                      Antes: {dayLabel(c.previous, true)}
                      {c.reason ? ` · «${c.reason}»` : ""}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <FilaDato rotulo="Si cancela" alinearArriba>
            {retentionPhrase(detalle.retentions, totalDe)}
          </FilaDato>
        </div>

        <div className="h-px w-full bg-border" />

        {monedas.map((c) => (
          <section key={c} className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">Productos en {nombre(c)}</h2>
            {detalle.lines
              .filter((l) => l.currency === c)
              .map((l) => (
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
                        <span className="text-sm font-semibold tabular-nums">{formatPriceAmount(valorDeLinea(l), c)}</span>
                      </PromoPrice>
                    </span>
                    {l.deliveredAt ? (
                      <ChipConTono tono="verde">Entregado</ChipConTono>
                    ) : l.releasedAt ? (
                      <ChipConTono tono="gris">Liberado</ChipConTono>
                    ) : (
                      <ChipConTono tono="azul">{detalle.country === "CO" ? "Separado" : "Apartado"}</ChipConTono>
                    )}
                  </div>
                </div>
              ))}
          </section>
        ))}

        {cancelado ? (
          <QuePasoConLoAbonado detalle={detalle} totalDe={totalDe} />
        ) : (
          <section className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">Pagos</h2>
            {detalle.book
              .filter((b) => monedas.includes(b.currency as PriceCurrency))
              .map((b) => (
                <TarjetaDePagos key={b.currency} fila={b} />
              ))}
          </section>
        )}

        {detalle.deliveries.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">Entregas</h2>
            {detalle.deliveries.map((e) => {
              const moneda = detalle.lines.find((l) => l.saleId === e.saleId)?.currency ?? "COP";
              return (
                <FilaMovimiento
                  key={e.saleId}
                  href={`/transacciones/venta/${e.saleId}/${moneda.toLowerCase()}`}
                  fecha={dia(e.createdAt)}
                  chip="Venta"
                  arriba={<span className="text-sm font-semibold">{e.label}</span>}
                  abajo="Ver la venta"
                />
              );
            })}
          </section>
        ) : null}

        {detalle.payments.length > 0 ? (
          <section className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">Abonos</h2>
            {detalle.payments.map((p) => {
              const pct = percentLabel(p.amount, totalDe(p.currency));
              return (
                <FilaMovimiento
                  key={p.id}
                  href={`/apartados/${detalle.id}/abonos/${p.id}`}
                  fecha={dia(p.createdAt)}
                  chip={p.isInitial ? (detalle.country === "CO" ? "Al separar" : "Al apartar") : null}
                  arriba={
                    <span className="text-sm font-semibold tabular-nums text-money-in">
                      +{formatPriceAmount(p.amount, p.currency)}
                    </span>
                  }
                  abajo={
                    p.entryCurrency === "VES" && p.entryAmount != null
                      ? `${alDiaDelPago(formatBs(p.entryAmount))} · ${pct}`
                      : `${pct} del total`
                  }
                />
              );
            })}
          </section>
        ) : null}

        {/* «Próximas cuotas»: frames 3, 18 and 19. Gone once paid (4), delivered (20) or
            cancelled (21): there is nothing left to collect on a calendar. */}
        {abierto && s !== "paid_to_deliver" && detalle.installmentRows.length > 0 ? (
          <TablaDeCuotas filas={detalle.installmentRows} />
        ) : null}

        {s === "partly_delivered" ? (
          <p className="text-xs text-muted-foreground">Cada entrega es una venta: cuenta en Reportes el día que se entrega.</p>
        ) : null}
        {cancelado ? (
          <p className="text-xs text-muted-foreground">«Liberado»: los productos volvieron al disponible del catálogo.</p>
        ) : null}

        {abierto ? (
          <div className="flex flex-col gap-3">
            {faltaPagar ? (
              <Button type="button" className="h-10 w-full text-base" onClick={() => setHoja("abonar")}>
                Abonar
              </Button>
            ) : null}
            {s === "overdue" ? (
              <Button type="button" variant="outline" className="h-10 w-full text-base" onClick={() => setHoja("fecha")}>
                Cambiar fecha límite
              </Button>
            ) : null}
            {quedanPorEntregar ? (
              <Button
                type="button"
                variant={faltaPagar ? "outline" : "default"}
                className="h-10 w-full text-base"
                onClick={() => setHoja("entregar")}
              >
                Entregar
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* The sheets mount only while open (Radix), so each opens from the layaway as it is now. */}
      <AbonarApartadoSheet detalle={detalle} abierta={hoja === "abonar"} onAbiertaChange={(v) => setHoja(v ? "abonar" : null)} />
      <EntregarApartadoSheet detalle={detalle} abierta={hoja === "entregar"} onAbiertaChange={(v) => setHoja(v ? "entregar" : null)} />
      <CancelarApartadoSheet detalle={detalle} abierta={hoja === "cancelar"} onAbiertaChange={(v) => setHoja(v ? "cancelar" : null)} />
      <FechaLimiteSheet detalle={detalle} abierta={hoja === "fecha"} onAbiertaChange={(v) => setHoja(v ? "fecha" : null)} />
    </div>
  );
}

// «Cancelado el 5 ene 2027: el cliente desistió. Devolviste $27,00 y €6,75, y retuviste $3,00 y
// €0,75, según lo acordado.» (frame 21), extended to the two destinations frame 21 does not draw.
function textoDeCancelacion(d: DetalleDeApartado, dia: (iso: string) => string): string {
  const quien = d.cancelledBy === "business" ? "el negocio no pudo entregarlo" : "el cliente desistió";
  const cuando = d.cancelledAt ? ` el ${dia(d.cancelledAt)}` : "";
  const de = (campo: "refunded" | "retained" | "toFiados" | "toCredit") =>
    joinWithY(
      ORDEN.flatMap((c) => {
        const x = d.cancellations.find((k) => k.currency === c);
        return x && x[campo] > 0.005 ? [formatPriceAmount(x[campo], c)] : [];
      }),
    );
  const partes: string[] = [];
  const devuelto = de("refunded");
  const retenido = de("retained");
  const aFiados = de("toFiados");
  const aFavor = de("toCredit");
  if (devuelto) partes.push(`devolviste ${devuelto}`);
  if (retenido) partes.push(`retuviste ${retenido}, según lo acordado`);
  if (aFiados) partes.push(`abonaste ${aFiados} a sus fiados`);
  if (aFavor) partes.push(`${aFavor} ${d.movedToOtherProduct ? "quedó a su favor para otro producto" : "quedó a su favor"}`);
  if (partes.length === 0) return `Cancelado${cuando}: ${quien}.`;
  const frase = joinWithY(partes);
  return `Cancelado${cuando}: ${quien}. ${frase.charAt(0).toUpperCase()}${frase.slice(1)}.`;
}

function Aviso({ tono, children }: { tono: "verde" | "ambar" | "gris"; children: React.ReactNode }) {
  const clase =
    tono === "verde"
      ? "border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-400"
      : tono === "ambar"
        ? "border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-400"
        : "bg-muted text-foreground";
  return (
    <div className={`flex items-start gap-2 rounded-lg p-3 ${clase}`}>
      {tono === "verde" ? <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : null}
      <p className="flex-1 text-sm">{children}</p>
    </div>
  );
}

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
      En {nombre(currency)}
      <CurrencyFlagIcon currency={currency} className="size-4 shrink-0" />
    </span>
  );
}

function TarjetaDePagos({ fila }: { fila: LayawayBookRow }) {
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
function QuePasoConLoAbonado({
  detalle,
  totalDe,
}: {
  detalle: DetalleDeApartado;
  totalDe: (c: PriceCurrency) => number;
}) {
  const filas = ORDEN.flatMap((c) => detalle.cancellations.filter((x) => x.currency === c));
  if (filas.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Qué pasó con lo abonado</h2>
      {filas.map((x) => {
        const f = (n: number) => formatPriceAmount(n, x.currency);
        const t = totalDe(x.currency);
        return (
          <div key={x.currency} className="flex flex-col gap-2.5 rounded-[14px] border p-4">
            <TituloDeTarjeta currency={x.currency} />
            <FilaConPorcentaje rotulo="Abonado" cifra={f(x.held)} pct={percentLabel(x.held, t)} verde />
            <FilaConPorcentaje rotulo="Devuelto" cifra={f(x.refunded)} pct={x.refunded > 0 ? percentLabel(x.refunded, t) : null} />
            {x.toFiados > 0.005 ? <FilaConPorcentaje rotulo="A sus fiados" cifra={f(x.toFiados)} pct={percentLabel(x.toFiados, t)} /> : null}
            {x.toCredit > 0.005 ? <FilaConPorcentaje rotulo="A su favor" cifra={f(x.toCredit)} pct={percentLabel(x.toCredit, t)} /> : null}
            <div className="h-px w-full bg-border" />
            <FilaConPorcentaje rotulo="Retenido" cifra={f(x.retained)} pct={x.retained > 0 ? percentLabel(x.retained, t) : null} total />
          </div>
        );
      })}
    </section>
  );
}

function FilaMovimiento({
  href,
  fecha,
  chip,
  arriba,
  abajo,
}: {
  href: string;
  fecha: string;
  chip: string | null;
  arriba: React.ReactNode;
  abajo: string;
}) {
  return (
    <Link href={href} className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1 transition-colors hover:bg-muted/60">
      <span className={`flex min-w-0 flex-1 flex-col ${chip ? "items-start gap-1" : ""}`}>
        <span className="text-sm">{fecha}</span>
        {chip ? <ChipConTono tono="gris">{chip}</ChipConTono> : null}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
        {arriba}
        <span className="text-xs tabular-nums text-muted-foreground">{abajo}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}

function TablaDeCuotas({ filas }: { filas: InstallmentRowStatus[] }) {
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
        const monto = joinWithY(f.parts.map((p) => formatPriceAmount(p.amount, p.currency as PriceCurrency)));
        const falta = joinWithY(
          f.parts.filter((p) => p.missing > 0.005).map((p) => formatPriceAmount(p.missing, p.currency as PriceCurrency)),
        );
        return (
          <div key={f.dueDate} className="flex items-center gap-2 text-xs">
            <span className="w-7 shrink-0 tabular-nums">{f.position}</span>
            <span className="w-16 shrink-0">{dayLabel(f.dueDate)}</span>
            <span className="min-w-0 flex-1 tabular-nums">{monto}</span>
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

// ── THE ⋮ MENU (frame 17) AND «ELIMINAR» (17b, 17c) ────────────────────────
function MenuDelApartado({
  detalle,
  abierto,
  onHoja,
}: {
  detalle: DetalleDeApartado;
  abierto: boolean;
  onHoja: (h: Hoja) => void;
}) {
  const router = useRouter();
  const words = layawayWords(detalle.country);
  const [dialogo, setDialogo] = useState<null | "confirmar" | "con_abonos" | "con_entregas">(null);
  const [trabajando, startTransition] = useTransition();
  const [inventario, setInventario] = useState<DecisionDeInventario>({});

  const conAbonos = detalle.payments.length > 0;
  const conEntregas = detalle.lines.some((l) => l.deliveredAt);
  const cancelado = detalle.status === "cancelled";
  // Trashing an open layaway releases its lines: the same stock question as cancelling.
  const sumados = abierto ? lineasConSumado(detalle.lines) : [];
  const faltaDecidir = sumados.some((l) => !inventario[l.id]);

  function pedirEliminar() {
    if (!cancelado && conEntregas) setDialogo("con_entregas");
    else if (!cancelado && conAbonos) setDialogo("con_abonos");
    else setDialogo("confirmar");
  }

  const abonado = joinWithY(
    ORDEN.flatMap((c) => {
      const b = detalle.book.find((x) => x.currency === c);
      return b && b.paid > 0.005 ? [formatPriceAmount(b.paid, c)] : [];
    }),
  );

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" aria-label={`Más opciones del ${words.lower}`} disabled={trabajando}>
            <MoreVertical className="size-5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[220px]">
          {abierto ? (
            <>
              <DropdownMenuItem onSelect={() => onHoja("fecha")}>Cambiar fecha límite</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onHoja("cancelar")}>Cancelar {words.lower}</DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuItem variant="destructive" onSelect={pedirEliminar}>
            Eliminar
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* 17b: with payments, the money has to be decided first, and that is «Cancelar». */}
      <AlertDialog open={dialogo === "con_abonos"} onOpenChange={(v) => !v && setDialogo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>No se puede eliminar este {words.lower}</AlertDialogTitle>
            <AlertDialogDescription>
              Tiene abonos por {abonado}. Para eliminarlo, primero cancélalo y elige qué pasa con lo abonado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Volver</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDialogo(null);
                onHoja("cancelar");
              }}
            >
              Cancelar {words.lower}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Not in any frame: a delivered product is a sale, and a sale is not deleted from here. */}
      <AlertDialog open={dialogo === "con_entregas"} onOpenChange={(v) => !v && setDialogo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>No se puede eliminar este {words.lower}</AlertDialogTitle>
            <AlertDialogDescription>
              Ya entregó productos, y cada entrega es una venta que cuenta en Reportes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Volver</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 17c */}
      <AlertDialog open={dialogo === "confirmar"} onOpenChange={(v) => !v && setDialogo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar este {words.lower}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2">
                <p>Va a la papelera, desde donde puedes restaurarlo.</p>
                {cancelado ? (
                  <p>Lo que pasó con el dinero no cambia: lo devuelto, lo retenido y el saldo a favor se quedan como están.</p>
                ) : null}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {sumados.length > 0 ? (
            <PreguntaDeInventario lineas={sumados} decision={inventario} onDecision={setInventario} />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={trabajando}>Volver</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={trabajando || faltaDecidir}
              onClick={(e) => {
                e.preventDefault();
                startTransition(async () => {
                  const r = await eliminarApartado({
                    layawayId: detalle.id,
                    discardAdded: sumados.filter((l) => inventario[l.id] === "descartar").map((l) => l.id),
                  });
                  if (!r.ok) {
                    toast.error(r.error);
                    setDialogo(null);
                    return;
                  }
                  setDialogo(null);
                  toast.success(`${words.noun} enviado a la papelera`);
                  router.push(`/clients/${detalle.clientId}`);
                  router.refresh();
                });
              }}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
