"use client";

// «CANCELAR APARTADO» (CT-186, stage 4) -- frames 11 (`2424:24604`, the customer gave up, with
// the agreed retention) and 12 (`2424:24660`, the business cannot deliver, no retention).
//
// The money the business holds, per currency, goes to exactly one destination chosen here, and
// `cancel_layaway` (238) refuses any split that does not add up to it. The retention is capped by
// the agreed amount, in proportion to what was not delivered, and by what is held -- the same
// formula as the database, so the figure shown is the figure accepted.
//
// WHAT IS HERE AND NOT IN THE FRAMES
//
//   · «Abonar a sus fiados» (owner's decision of 2026-12-04): only when the customer has open
//     fiados in a currency that holds money. The shopkeeper picks which fiados and how much; what
//     is left is refunded. Needs its own Figma frame before launch.
//   · «Dejar a favor» and «Pasar a otro producto» are hidden while the customer owes fiados in a
//     currency that holds money (owner's decision of 2026-12-04): the database refuses a credit
//     next to a debt in the same book (`hay_deuda_en_esa_moneda`), so offering it would only fail.
//   · The question «¿Devolver este producto a tu inventario?» for products that were added to the
//     inventory when set aside (owner's decision of 2026-12-03).
//   · With nothing paid, the whole «¿Qué pasa con lo abonado?» block is skipped: there is nothing
//     to decide.

import { tidyMoney, moneyTolerance } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MetodoDePagoField } from "@/components/dashboard/metodo-de-pago-field";
import {
  primerNombre,
  valorDeLinea,
  type DetalleDeApartado,
} from "@/components/dashboard/apartado-detalle";
import { PreguntaDeInventario, lineasConSumado, type DecisionDeInventario } from "@/components/dashboard/apartado-inventario";
import { cancelarApartado, type RepartoAlCancelar } from "@/app/(app)/apartados/actions";
import { layawayWords } from "@/lib/layaways/naming";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import { agreedRetentionStillSetAside, r4, retentionPercentLabel } from "@/lib/layaways/percent";
import { joinWithY } from "@/lib/layaways/retention-phrase";
import type { PaymentMethod } from "@/lib/payments/methods";
import { FALTA_METODO, mostrarCampoDeMetodo } from "@/lib/payments/required-method";
import { formatPriceAmount, parseMoneyInput, type PriceCurrency } from "@/lib/products/price";

const ORDEN: PriceCurrency[] = ["USD", "EUR", "COP"];

type Destino = "devolver" | "retener" | "favor" | "otro_producto" | "fiados";

export function CancelarApartadoSheet({
  detalle,
  abierta,
  onAbiertaChange,
}: {
  detalle: DetalleDeApartado;
  abierta: boolean;
  onAbiertaChange: (v: boolean) => void;
}) {
  const words = layawayWords(detalle.country);
  return (
    <Sheet open={abierta} onOpenChange={onAbiertaChange}>
      <SheetContent side="bottom" className="max-h-[90svh] overflow-y-auto rounded-t-2xl">
        <SheetHeader className="px-4 pt-4 pb-0">
          <SheetTitle className="text-xl font-medium">Cancelar {words.lower}</SheetTitle>
        </SheetHeader>
        <Contenido detalle={detalle} onListo={() => onAbiertaChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function Contenido({ detalle, onListo }: { detalle: DetalleDeApartado; onListo: () => void }) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const words = layawayWords(detalle.country);
  const [trabajando, startTransition] = useTransition();
  const nombre = primerNombre(detalle.clientName);

  // What the business holds per currency: the only money this sheet decides about.
  const tenidos = ORDEN.flatMap((c) => {
    const b = detalle.book.find((x) => x.currency === c);
    // At the book's precision: 3 decimals for dollars and euros, 2 for pesos (owner's decision of
    // 2026-12-17).
    return b && b.held > moneyTolerance(c) ? [{ currency: c, held: tidyMoney(b.held, c) }] : [];
  });
  const hayDinero = tenidos.length > 0;
  const lista = (f: (c: PriceCurrency, held: number) => number) =>
    joinWithY(tenidos.flatMap((t) => {
      const v = f(t.currency, t.held);
      // The retention and its refund are exact (owner's decision of 2026-12-10): «Devuelves
      // $1,305. Retienes $0,145.». Any figure in cents reads as it did.
      // Above nothing, not above half a cent: an exact retention can be smaller than that.
      return v > 0.00005 ? [formatExactAmount(v, t.currency, usdEur)] : [];
    }));

  // The retention ceiling, as `cancel_layaway` computes it: the agreed amount in proportion to
  // what is still set aside, never more than what is held.
  const techo = (c: PriceCurrency, held: number) => {
    const acordado = detalle.retentions.find((r) => r.currency === c)?.amount ?? 0;
    const lineas = detalle.lines.filter((l) => l.currency === c);
    const total = lineas.reduce((s, l) => s + valorDeLinea(l, usdEur), 0);
    const sinEntregar = lineas.filter((l) => !l.deliveredAt).reduce((s, l) => s + valorDeLinea(l, usdEur), 0);
    // The same function the «Retenido» label uses afterwards (`retainedPercentLabel`).
    return Math.min(agreedRetentionStillSetAside(acordado, total, sinEntregar), held);
  };
  const totalDe = (c: PriceCurrency) => detalle.book.find((b) => b.currency === c)?.total ?? 0;
  const hayRetencion = tenidos.some((t) => techo(t.currency, t.held) > 0.00005);
  const pctAcordado = (() => {
    const labels = [
      ...new Set(
        detalle.retentions.filter((r) => r.amount > 0).map((r) => retentionPercentLabel(r, totalDe(r.currency))),
      ),
    ];
    return labels.length === 1 ? ` (${labels[0].replace(" ", " ")})` : "";
  })();

  const fiadosEn = (c: PriceCurrency) => detalle.openFiados.filter((f) => f.currency === c);
  const debeEnAlgunLibro = tenidos.some((t) => fiadosEn(t.currency).length > 0);

  const [quien, setQuien] = useState<"client" | "business">("client");
  const [destino, setDestino] = useState<Destino>(hayRetencion ? "retener" : "devolver");
  const destinoEfectivo: Destino = quien === "business" && destino === "retener" ? "devolver" : destino;
  const [metodo, setMetodo] = useState<PaymentMethod | null>(null);
  const [faltaMetodo, setFaltaMetodo] = useState(false);
  // «Abonar a sus fiados»: per fiado, the typed amount; empty = not chosen.
  const [aFiados, setAFiados] = useState<Record<string, string>>(() => {
    const base: Record<string, string> = {};
    for (const t of tenidos) {
      let resto = t.held;
      for (const f of fiadosEn(t.currency)) {
        const v = tidyMoney(Math.min(resto, f.pending), t.currency);
        if (v > 0) base[f.movementId] = String(v).replace(".", ",");
        resto = tidyMoney(resto - v, t.currency);
      }
    }
    return base;
  });
  const sumados = lineasConSumado(detalle.lines);
  const [inventario, setInventario] = useState<DecisionDeInventario>({});

  // THE SPLIT PER CURRENCY, from the destination chosen.
  const reparto = tenidos.map((t) => {
    const c = t.currency;
    const base = { currency: c, held: t.held, refunded: 0, retained: 0, toCredit: 0, fiados: [] as { fiadoId: string; amount: number }[] };
    if (destinoEfectivo === "devolver") return { ...base, refunded: t.held };
    if (destinoEfectivo === "retener") {
      const ret = techo(c, t.held);
      return { ...base, retained: ret, refunded: r4(t.held - ret) };
    }
    if (destinoEfectivo === "favor" || destinoEfectivo === "otro_producto") return { ...base, toCredit: t.held };
    // Read with `parseMoneyInput`: the field is prefilled «12,345» (comma decimal) and with three
    // decimals (2026-12-17) `parseAmount` would read that as twelve thousand.
    const fiados = fiadosEn(c)
      .map((f) => ({ fiadoId: f.movementId, amount: tidyMoney(parseMoneyInput(aFiados[f.movementId] ?? "") ?? 0, c) }))
      .filter((f) => f.amount > 0);
    const aplicado = tidyMoney(fiados.reduce((s, f) => s + f.amount, 0), c);
    return { ...base, fiados, refunded: tidyMoney(t.held - aplicado, c) };
  });
  const fiadoDeMas = detalle.openFiados.some((f) => {
    const v = parseMoneyInput(aFiados[f.movementId] ?? "") ?? 0;
    return v - f.pending > moneyTolerance(f.currency);
  });
  const repartoDeMas = reparto.some((x) => x.refunded < -moneyTolerance(x.currency));
  // Same threshold as the server's «refunded > 0»: a refund of half a cent still needs its method.
  const hayDevolucion = reparto.some((x) => x.refunded > 0.00005);
  const faltaDecidirInventario = sumados.some((l) => !inventario[l.id]);

  function guardar() {
    if (detalle.paused || fiadoDeMas || repartoDeMas || faltaDecidirInventario) return;
    if (hayDevolucion && !metodo) {
      setFaltaMetodo(true);
      mostrarCampoDeMetodo("apartado-cancelar-metodo");
      return;
    }
    const settlement: RepartoAlCancelar[] = reparto.map((x) => ({
      currency: x.currency as RepartoAlCancelar["currency"],
      refunded: x.refunded,
      retained: x.retained,
      toCredit: x.toCredit,
      refundMethod: x.refunded > 0 ? metodo : null,
      fiados: x.fiados,
    }));
    startTransition(async () => {
      const r = await cancelarApartado({
        layawayId: detalle.id,
        cancelledBy: quien,
        movedToOtherProduct: destinoEfectivo === "otro_producto",
        settlement,
        discardAdded: sumados.filter((l) => inventario[l.id] === "descartar").map((l) => l.id),
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(`${words.noun} cancelado`);
      onListo();
      // «Pasar a otro producto»: a new sale for this customer, where the credit pays.
      if (destinoEfectivo === "otro_producto") router.push(`/ventas/nueva?cliente=${detalle.clientId}&desde=perfil`);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-5 px-4 pt-4 pb-6">
      {detalle.paused ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-400">
          Tu cuenta está pausada. Por ahora no puedes registrar ni modificar nada.
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">¿Quién cancela?</p>
        <Opcion activa={quien === "client"} onClick={() => setQuien("client")} titulo="El cliente ya no lo quiere" />
        <Opcion
          activa={quien === "business"}
          onClick={() => setQuien("business")}
          titulo="El negocio no puede entregarlo"
          subtitulo="Dañado, perdido o vendido por error"
        />
      </div>

      {hayDinero ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">¿Qué pasa con lo abonado? ({lista((_, h) => h)})</p>
          <Opcion
            activa={destinoEfectivo === "devolver"}
            onClick={() => setDestino("devolver")}
            titulo="Devolver todo"
            subtitulo={`Devuelves ${lista((_, h) => h)}`}
          />
          {quien === "client" && hayRetencion ? (
            <Opcion
              activa={destinoEfectivo === "retener"}
              onClick={() => setDestino("retener")}
              titulo={`Devolver menos la retención acordada${pctAcordado}`}
              subtitulo={`${lista((c, h) => r4(h - techo(c, h))) ? `Devuelves ${lista((c, h) => r4(h - techo(c, h)))}. ` : ""}Retienes ${lista((c, h) => techo(c, h))}.`}
            />
          ) : null}
          {debeEnAlgunLibro ? (
            <Opcion
              activa={destinoEfectivo === "fiados"}
              onClick={() => setDestino("fiados")}
              titulo="Abonar a sus fiados"
              subtitulo={`${nombre} tiene fiados sin pagar: lo abonado los paga primero y el resto se devuelve`}
            >
              {destinoEfectivo === "fiados" ? (
                <div className="flex flex-col gap-3 pt-2">
                  {tenidos.flatMap((t) =>
                    fiadosEn(t.currency).map((f) => {
                      const v = parseMoneyInput(aFiados[f.movementId] ?? "") ?? 0;
                      const deMas = v - f.pending > moneyTolerance(f.currency);
                      return (
                        <div key={f.movementId} className="flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 text-xs">
                              {f.label} · debe {formatPriceAmount(f.pending, f.currency, usdEur)}
                            </span>
                            <Input
                              aria-label={`Abono a ${f.label}`}
                              className={`h-9 w-28 text-right ${deMas ? "border-destructive" : ""}`}
                              inputMode="decimal"
                              placeholder="0"
                              value={aFiados[f.movementId] ?? ""}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setAFiados((x) => ({ ...x, [f.movementId]: e.target.value }))}
                            />
                          </div>
                          {deMas ? <p className="text-xs text-destructive">Debe {formatPriceAmount(f.pending, f.currency, usdEur)}: escribe esa cantidad o menos.</p> : null}
                        </div>
                      );
                    }),
                  )}
                  {repartoDeMas ? (
                    <p className="text-xs text-destructive">Lo que abonas a los fiados pasa de lo abonado al {words.lower}.</p>
                  ) : hayDevolucion ? (
                    <p className="text-xs text-muted-foreground">Le devuelves {lista((c) => reparto.find((x) => x.currency === c)?.refunded ?? 0)}.</p>
                  ) : null}
                </div>
              ) : null}
            </Opcion>
          ) : null}
          {!debeEnAlgunLibro ? (
            <>
              <Opcion
                activa={destinoEfectivo === "favor"}
                onClick={() => setDestino("favor")}
                titulo="Dejar a favor del cliente"
                subtitulo={`${lista((_, h) => h)} quedan a favor de ${nombre} para otra compra`}
              />
              <Opcion
                activa={destinoEfectivo === "otro_producto"}
                onClick={() => setDestino("otro_producto")}
                titulo="Pasar a otro producto"
                subtitulo="Abre una venta nueva con lo abonado como pago"
              />
            </>
          ) : null}
        </div>
      ) : null}

      {quien === "business" && hayDinero ? (
        <Nota>Cuando el negocio no puede entregar, no hay retención: se devuelve todo o queda a favor.</Nota>
      ) : null}

      {hayDevolucion ? (
        <div className="flex flex-col gap-1.5">
          <MetodoDePagoField
            id="apartado-cancelar-metodo"
            bookCurrency={tenidos[0]?.currency ?? null}
            value={metodo}
            onValueChange={(m) => {
              setMetodo(m);
              setFaltaMetodo(false);
            }}
            error={faltaMetodo && !metodo ? FALTA_METODO : null}
            disabled={detalle.paused}
          />
          <p className="text-xs text-muted-foreground">El de lo que le devuelves.</p>
        </div>
      ) : null}

      {sumados.length > 0 ? <PreguntaDeInventario lineas={sumados} decision={inventario} onDecision={setInventario} /> : null}

      <Nota>Los productos vuelven al disponible del catálogo.</Nota>

      <Button
        type="button"
        className="h-10 w-full text-base"
        disabled={detalle.paused || trabajando || fiadoDeMas || repartoDeMas || faltaDecidirInventario}
        onClick={guardar}
      >
        {trabajando ? "Guardando…" : `Cancelar ${words.lower}`}
      </Button>
      <Button type="button" variant="outline" className="h-10 w-full text-base" disabled={trabajando} onClick={onListo}>
        Volver
      </Button>
    </div>
  );
}

function Nota({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg bg-muted p-3 text-sm text-foreground">{children}</div>;
}

function Opcion({
  activa,
  onClick,
  titulo,
  subtitulo,
  children,
}: {
  activa: boolean;
  onClick: () => void;
  titulo: string;
  subtitulo?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      role="radio"
      aria-checked={activa}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        // Only the card itself: a key typed in the fiado amounts inside it is not a choice.
        if (e.target === e.currentTarget && (e.key === " " || e.key === "Enter")) {
          e.preventDefault();
          onClick();
        }
      }}
      className={`flex cursor-pointer items-start gap-3 rounded-[10px] border p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        activa ? "border-foreground" : ""
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border ${activa ? "border-foreground" : ""}`}
      >
        {activa ? <span className="size-2 rounded-full bg-foreground" /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{titulo}</span>
        {subtitulo ? <span className="text-xs text-muted-foreground">{subtitulo}</span> : null}
        {children}
      </span>
    </div>
  );
}
