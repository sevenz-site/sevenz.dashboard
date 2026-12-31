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
// THE PRODUCTS, «PAGOS», «QUÉ PASÓ CON LO ABONADO» AND «PRÓXIMAS CUOTAS» BLOCKS live in
// `components/layaways/layaway-blocks.tsx` since 2026-12-08, shared with the customer's detail
// (stage 6). Moved unchanged: this screen draws exactly what it drew before.
//
// «COMPARTIR», in every state, arrived on 2026-12-08 with stage 6 (the customer's link). It
// waited on the owner's decision of 2026-12-04: a button that leads nowhere is worse than none
// (CT-92). Since 2026-12-11 it lives in the ⋮ menu, by the owner's request; it shares with
// `shareLayaway`, the same function as the success screen's button.
// ===========================================================================

import { roundMoney, tidyMoney, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Info, MoreVertical, Share2 } from "lucide-react";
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
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { DatosDelComprador, FilaDelComprador, SeparadorDeTarjeta } from "@/components/dashboard/datos-del-comprador";
import type { ProductoDeLaLinea } from "@/components/dashboard/foto-de-la-linea";
import { formatDocumentId } from "@/lib/format";
import { telefonoLegible } from "@/lib/phone";
import {
  FilaMovimiento,
  ProductosDeLaMoneda,
  SeccionDeMovimientos,
  QuePasoConLoAbonado,
  TablaDeCuotas,
  TarjetaDePagos,
} from "@/components/layaways/layaway-blocks";
import { AbonarApartadoSheet } from "@/components/dashboard/apartado-abonar-sheet";
import { EntregarApartadoSheet } from "@/components/dashboard/apartado-entregar-sheet";
import { CancelarApartadoSheet } from "@/components/dashboard/apartado-cancelar-sheet";
import { FechaLimiteSheet } from "@/components/dashboard/apartado-fecha-sheet";
import { PreguntaDeInventario, lineasConSumado, type DecisionDeInventario } from "@/components/dashboard/apartado-inventario";
import { eliminarApartado } from "@/app/(app)/apartados/actions";
import { alDiaDelPago, formatBs } from "@/lib/exchange-rate/format";
import { dayInZone, zonaDelNegocio } from "@/lib/format";
import { LAYAWAY_STATUS_LABEL, LAYAWAY_STATUS_TONE, type LayawayBookRow, type LayawayStatus } from "@/lib/layaways/book";
import type { InstallmentRowStatus } from "@/lib/layaways/installment-status";
import { layawayWords } from "@/lib/layaways/naming";
import { shareLayaway } from "@/components/dashboard/apartado-compartir";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import { percentLabel } from "@/lib/layaways/percent";
import { joinWithY, retentionPhrase } from "@/lib/layaways/retention-phrase";
import { formatPriceAmount, type BolivarRates, type PriceCurrency } from "@/lib/products/price";
import { dayLabel } from "@/lib/promotions/rules";
import { withOrigin } from "@/lib/transaction-origin";
import type { OrderedLine } from "@/lib/layaways/promo-not-applied";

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
  // The square left of the name (frame `2424:23921`), and the card it opens, as on the
  // transaction details (`FotoDeLaLinea`). Required on purpose: a builder that forgets them does
  // not compile, instead of drawing lines with no square. `producto` is null when the product was
  // deleted since (`layaway_lines.product_id` is `on delete set null`); its line keeps the empty
  // square and cannot be tapped.
  photoPath: string | null;
  producto: ProductoDeLaLinea | null;
  // What the customer ordered it at, when it comes from a catalogue order (`promo-not-applied.ts`).
  ordered: OrderedLine | null;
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
  /** Las tres filas de «Datos del comprador» en la cara del dueño (encargo del 2026-12-12). */
  clientDocumentId: string | null;
  clientDocumentType: string | null;
  clientWhatsapp: string | null;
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
  retentions: { currency: PriceCurrency; percent: number; amount: number; entryCurrency: string | null; entryAmount: number | null }[];
  deliveries: { saleId: string; createdAt: string; label: string }[];
  openFiados: FiadoAbiertoDelCliente[];
  rates: BolivarRates | null;
  prevista: { fecha: string; usd: number; eur: number } | null;
  paused: boolean;
};

const ORDEN: PriceCurrency[] = ["USD", "EUR", "COP"];
const MESES_LARGOS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/**
 * The line's value as the database adds it: each line rounded, then the sum. Rounded at the
 * line's currency precision, 3 decimals for dollars and euros and 2 for pesos (owner's decision
 * of 2026-12-17), the same as `layawayBook`.
 */
export const valorDeLinea = (l: { quantity: number; unitPrice: number; currency: string }, usdEur: UsdEurDecimals) =>
  roundMoney(l.quantity * l.unitPrice, l.currency, usdEur);

/** The total of a currency, released lines included: the base of every percentage. */
export function totalDeMoneda(lines: LineaDelApartado[], c: PriceCurrency, usdEur: UsdEurDecimals): number {
  return tidyMoney(lines.filter((l) => l.currency === c && !l.releasedAt).reduce((s, l) => s + valorDeLinea(l, usdEur), 0), c);
}

/** «María», for the notices. */
export const primerNombre = (n: string) => n.trim().split(/\s+/)[0] ?? n;

type Hoja = null | "abonar" | "entregar" | "cancelar" | "fecha";

export function ApartadoDetalle({
  detalle,
  abrirEntregar = false,
  desde = null,
}: {
  detalle: DetalleDeApartado;
  // «Entregar» tapped on a card of the profile or the list (stage 5): the sheet opens on arrival,
  // only if there is still something to deliver -- a stale link on a delivered layaway opens
  // nothing, it just shows the detail.
  abrirEntregar?: boolean;
  // Arrived from `/apartados` («lista») or from the assistant's chat («asistente», V17): the back
  // arrow returns there, not to the client.
  desde?: "lista" | "asistente" | null;
}) {
  const usdEur = useUsdEurDecimals();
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
    router.replace(`/apartados/${detalle.id}${desde ? `?desde=${desde}` : ""}`, { scroll: false });
  }, [abrirEntregar, desde, detalle.id, router]);

  const s = detalle.status;
  const abierto = s !== "delivered" && s !== "cancelled";
  const cancelado = s === "cancelled";
  const monedas = ORDEN.filter((c) => detalle.lines.some((l) => l.currency === c));
  // A cancelled layaway's lines are all released, so its totals come from every line.
  const totalDe = (c: PriceCurrency) =>
    cancelado
      ? tidyMoney(detalle.lines.filter((l) => l.currency === c).reduce((sum, l) => sum + valorDeLinea(l, usdEur), 0), c)
      : totalDeMoneda(detalle.lines, c, usdEur);
  // What was never delivered, per currency: the part an agreed retention still applies to.
  const sinEntregarDe = (c: PriceCurrency) =>
    tidyMoney(detalle.lines.filter((l) => l.currency === c && !l.deliveredAt).reduce((sum, l) => sum + valorDeLinea(l, usdEur), 0), c);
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
    aviso = { tono: "gris", texto: textoDeCancelacion(detalle, dia, usdEur) };
  }

  // ── ACTIONS PER STATE (frames 3, 4, 18, 19; 20 and 21 have only «Compartir») ──
  const quedanPorEntregar = detalle.lines.some((l) => !l.deliveredAt && !l.releasedAt);
  const faltaPagar = detalle.book.some((b) => b.remaining > moneyTolerance(b.currency));

  return (
    <div className="flex flex-1 flex-col">
      <ScreenBackRow
        href={desde === "lista" ? "/apartados" : desde === "asistente" ? "/asistente" : `/clients/${detalle.clientId}`}
        label={desde === "lista" ? `Volver a ${words.plural.toLowerCase()}` : desde === "asistente" ? "Volver al asistente" : "Volver al cliente"}
        soloEnTelefono={false}
        acciones={<MenuDelApartado detalle={detalle} abierto={abierto} onHoja={setHoja} />}
      />

      <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col gap-6 pt-2 pb-8">
        <div className="flex flex-col gap-1">
          <ScreenTitle>Detalle del {words.lower}</ScreenTitle>
          {detalle.code ? <p className="text-xs text-muted-foreground">Código: {detalle.code}</p> : null}
        </div>

        {aviso ? <Aviso tono={aviso.tono}>{aviso.texto}</Aviso> : null}

        {/* QUIÉN APARTÓ. Encargo del dueño el 2026-12-12: «Pantallas de apartado también deben
            llevar datos del comprador». Las tres filas en SU cara; la del cliente lleva solo el
            nombre, y el porqué está en `datos-del-comprador.tsx`.

            UN APARTADO NUNCA ES DE MOSTRADOR: `crear_apartado` rechaza al cliente de mostrador
            (`and not is_walk_in`) y `layaways.client_id` es obligatorio, así que no existe aquí
            el caso sin comprador de la ficha de una venta.

            LA FILA SUELTA «Cliente» SE FUE CON ESTA TARJETA. Dibujaba el mismo nombre justo
            debajo, y el frame base del dueño (`2424:23921`, leído el 2026-12-12) no la tiene. */}
        {/* THE LAYAWAY'S OWN ROWS LIVE INSIDE THE BUYER'S CARD, two groups under a line each, as
            frame `2424:23921` draws them (node `2641:23087`); until 2026-12-12 they hung loose
            under the title. The transaction details did the same with their Fecha and Tipo on
            2026-12-11, into their summary card.

            THEY USE THE CARD'S OWN ROW, `FilaDelComprador`, so the card reads as one list. The
            frame draws every row with a 12px label; this card's built-in rows are 14px since the
            owner picked the order's look on 2026-12-11, and that card is shared by five screens.
            Mixing 12 and 14 inside one card was the worse of the two.

            «Aviso» STAYS ABOVE THE CARD, right under the title, where frames 4, 18 and 21 put it. */}
        <DatosDelComprador
          nombre={detalle.clientName}
          documento={formatDocumentId(detalle.clientDocumentId, detalle.clientDocumentType)}
          telefono={detalle.clientWhatsapp ? telefonoLegible(detalle.clientWhatsapp) : "—"}
        >
          <SeparadorDeTarjeta />
          <FilaDelComprador nombre="Fecha">{dia(detalle.createdAt)}</FilaDelComprador>
          <FilaDelComprador nombre="Tipo">{words.noun}</FilaDelComprador>
          <FilaDelComprador nombre="Estado">
            <ChipConTono tono={LAYAWAY_STATUS_TONE[s]}>{LAYAWAY_STATUS_LABEL[s]}</ChipConTono>
          </FilaDelComprador>
          <SeparadorDeTarjeta />
          <FilaDelComprador nombre="Fecha límite">{dayLabel(detalle.deadline, true)}</FilaDelComprador>
          {/* 27b: every earlier deadline stays written, newest first. */}
          {detalle.deadlineChanges.length > 0 ? (
            <div className="my-1 flex flex-col gap-2 rounded-lg bg-muted p-3">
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
          <FilaDelComprador nombre="Si cancela">
            {retentionPhrase(detalle.retentions, totalDe, sinEntregarDe, usdEur)}
          </FilaDelComprador>
        </DatosDelComprador>

        {monedas.map((c) => (
          <ProductosDeLaMoneda usdEur={usdEur}
            key={c}
            currency={c}
            lines={detalle.lines.filter((l) => l.currency === c)}
            country={detalle.country}
          />
        ))}

        {cancelado ? (
          <QuePasoConLoAbonado usdEur={usdEur}
            cancellations={detalle.cancellations}
            retentions={detalle.retentions}
            totalDe={totalDe}
            sinEntregarDe={sinEntregarDe}
            voz="dueno"
          />
        ) : (
          <section className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">Pagos</h2>
            {detalle.book
              .filter((b) => monedas.includes(b.currency as PriceCurrency))
              .map((b) => (
                <TarjetaDePagos usdEur={usdEur} key={b.currency} fila={b} />
              ))}
          </section>
        )}

        {detalle.deliveries.length > 0 ? (
          <SeccionDeMovimientos titulo="Entregas">
            {detalle.deliveries.map((e) => {
              const moneda = detalle.lines.find((l) => l.saleId === e.saleId)?.currency ?? "COP";
              return (
                <FilaMovimiento
                  key={e.saleId}
                  // Its back arrow returns to this layaway (2026-12-11, `lib/transaction-origin.ts`).
                  href={withOrigin(`/transacciones/venta/${e.saleId}/${moneda.toLowerCase()}`, `apartado-${detalle.id}`)}
                  fecha={dia(e.createdAt)}
                  chip="Venta"
                  arriba={<span className="text-sm font-semibold">{e.label}</span>}
                  abajo="Ver la venta"
                />
              );
            })}
          </SeccionDeMovimientos>
        ) : null}

        {detalle.payments.length > 0 ? (
          <SeccionDeMovimientos titulo="Abonos">
            {detalle.payments.map((p) => {
              const pct = percentLabel(p.amount, totalDe(p.currency));
              return (
                <FilaMovimiento
                  key={p.id}
                  href={`/apartados/${detalle.id}/abonos/${p.id}${desde ? `?desde=${desde}` : ""}`}
                  fecha={dia(p.createdAt)}
                  chip={p.isInitial ? (detalle.country === "CO" ? "Al separar" : "Al apartar") : null}
                  arriba={
                    <span className="text-sm font-semibold tabular-nums text-money-in">
                      +{formatPriceAmount(p.amount, p.currency, usdEur)}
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
          </SeccionDeMovimientos>
        ) : null}

        {/* «Próximas cuotas»: frames 3, 18 and 19. Gone once paid (4), delivered (20) or
            cancelled (21): there is nothing left to collect on a calendar. */}
        {abierto && s !== "paid_to_deliver" && detalle.installmentRows.length > 0 ? (
          <TablaDeCuotas usdEur={usdEur} filas={detalle.installmentRows} />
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

        {/* «Compartir» WAS HERE, last and in every state (frames 3, 4 and 18 to 21), until
            2026-12-11. It is now the first item of the ⋮ menu: see `MenuDelApartado`. */}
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
function textoDeCancelacion(d: DetalleDeApartado, dia: (iso: string) => string, usdEur: UsdEurDecimals): string {
  const quien = d.cancelledBy === "business" ? "el negocio no pudo entregarlo" : "el cliente desistió";
  const cuando = d.cancelledAt ? ` el ${dia(d.cancelledAt)}` : "";
  const de = (campo: "refunded" | "retained" | "toFiados" | "toCredit") =>
    joinWithY(
      ORDEN.flatMap((c) => {
        const x = d.cancellations.find((k) => k.currency === c);
        return x && x[campo] > 0.00005 ? [formatExactAmount(x[campo], c, usdEur)] : [];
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
  const usdEur = useUsdEurDecimals();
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
      return b && b.paid > moneyTolerance(c) ? [formatPriceAmount(b.paid, c, usdEur)] : [];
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
          {/* «COMPARTIR», FIRST AND IN EVERY STATE. Owner's request of 2026-12-11: «El botón
              "Compartir" dentro del detalle de un apartado, debe ir dentro de botón "more"». It
              displaces the frames' outlined button at the foot of the screen (3, 4, 18 to 21).
              With the icon and at the top, as the transaction detail's menu draws its own. It
              is outside `abierto` because a delivered or cancelled layaway is shared too: there
              it was the only action on the screen. */}
          <DropdownMenuItem
            onSelect={() =>
              void shareLayaway({
                layawayId: detalle.id,
                code: detalle.code,
                clientId: detalle.clientId,
                clientName: detalle.clientName,
                country: detalle.country,
              })
            }
          >
            <Share2 className="size-4" aria-hidden="true" />
            Compartir
          </DropdownMenuItem>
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
