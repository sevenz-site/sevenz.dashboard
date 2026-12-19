"use client";

// «ENTREGAR PRODUCTOS» (CT-186, stage 4) -- frames 8 (`2424:24517`), 9 (`2424:24544`) and 10
// (`2424:24580`).
//
// A delivery takes home only what the payments of its currency cover (D8). A product that is not
// covered can still go, but «sin completar el pago»: what is missing becomes a fiado of the
// customer from today, with its own term (frame 9). `deliver_layaway` (237) holds the rule; the
// server action sends a fiado exactly for the currencies the database will ask one for.
//
// COVERAGE IS PER CURRENCY, NOT PER PRODUCT: the money held in dollars covers the dollar products
// together. A product is drawn «Cubierto» when the dollars held reach its own value; if the
// shopkeeper ticks several covered ones whose sum passes what is held, the primary button leads
// to frame 9 instead of failing.
//
// WHAT IS HERE AND NOT IN THE FRAMES
//
//   · Frame 8 draws one uncovered product and one secondary button («Entregar las medias sin
//     completar el pago»). Since 2026-12-11 it reads «Entregar sin completar pago», the owner's
//     words. With several, there is one button per product, named by the product («Entregar
//     Medias sin completar pago»): identical buttons could not be told apart.
//   · Frame 9's notice says «Las medias se entregan sin estar pagadas», agreeing with the noun;
//     here it is «Esto se entrega sin estar pagado: Medias (3)», for the same reason.

import { tidyMoney, moneyTolerance } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CuotasSelect } from "@/components/dashboard/cuotas-select";
import { CuotasCalendario } from "@/components/dashboard/cuotas-calendario";
import { cuotaDaysError } from "@/lib/cuotas-dates";
import {
  primerNombre,
  valorDeLinea,
  type DetalleDeApartado,
  type LineaDelApartado,
} from "@/components/dashboard/apartado-detalle";
import { entregarApartado, type FiadoDeEntrega } from "@/app/(app)/apartados/actions";
import { formatCantidad } from "@/lib/products/cantidad";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { PLAZO_PAGO_OPTIONS } from "@/lib/types";

const PLAZOS = PLAZO_PAGO_OPTIONS.filter((o) => o.days != null);
const nombreDe = (l: LineaDelApartado) => `${l.name} (${formatCantidad(l.quantity)})`;
const productos = (n: number) => `${n} ${n === 1 ? "producto" : "productos"}`;

export function EntregarApartadoSheet({
  detalle,
  abierta,
  onAbiertaChange,
}: {
  detalle: DetalleDeApartado;
  abierta: boolean;
  onAbiertaChange: (v: boolean) => void;
}) {
  const [paso, setPaso] = useState<"elegir" | "fiado">("elegir");
  return (
    <Sheet
      open={abierta}
      onOpenChange={(v) => {
        onAbiertaChange(v);
        if (!v) setPaso("elegir");
      }}
    >
      <SheetContent side="bottom" className="max-h-[90svh] overflow-y-auto rounded-t-2xl">
        <SheetHeader className="px-4 pt-4 pb-0">
          <SheetTitle className="text-xl font-medium">
            {paso === "fiado" ? "Entregar sin completar el pago" : "Entregar productos"}
          </SheetTitle>
        </SheetHeader>
        <Contenido detalle={detalle} paso={paso} setPaso={setPaso} onListo={() => onAbiertaChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function Contenido({
  detalle,
  paso,
  setPaso,
  onListo,
}: {
  detalle: DetalleDeApartado;
  paso: "elegir" | "fiado";
  setPaso: (p: "elegir" | "fiado") => void;
  onListo: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const [trabajando, startTransition] = useTransition();
  const abiertas = detalle.lines.filter((l) => !l.deliveredAt && !l.releasedAt);
  const heldDe = (c: PriceCurrency) => Math.max(detalle.book.find((b) => b.currency === c)?.held ?? 0, 0);
  // Half of the currency's smallest unit (owner's decision of 2026-12-17: 0.0005 for dollars and
  // euros, 0.005 for pesos), the tolerance of `deliver_layaway`.
  const cubierta = (l: LineaDelApartado) => valorDeLinea(l, usdEur) - heldDe(l.currency) <= moneyTolerance(l.currency);

  const [marcadas, setMarcadas] = useState<string[]>(() => abiertas.filter(cubierta).map((l) => l.id));
  // The lines going in the fiado step: the ticked ones, or the one product of a secondary button.
  const [enCamino, setEnCamino] = useState<string[]>([]);
  const [plazos, setPlazos] = useState<Record<string, string>>({});
  const [cuotas, setCuotas] = useState<Record<string, string>>({});
  // Dates typed by hand, per currency (owner's request of 2026-12-11: «al entregar un producto de
  // un apartado como fiado se debe mostrar tabla de cuotas con fechas y montos igual que el
  // fiado»). Changing the term or the number of cuotas drops them, as in `PagoCampos`.
  const [diasACuotas, setDiasACuotas] = useState<Record<string, number[] | null>>({});

  // What the selected lines owe per currency, as `deliver_layaway` will compute it.
  function deudaPorMoneda(ids: string[]) {
    const valor = new Map<PriceCurrency, number>();
    for (const l of abiertas.filter((x) => ids.includes(x.id))) valor.set(l.currency, tidyMoney((valor.get(l.currency) ?? 0) + valorDeLinea(l, usdEur), l.currency));
    return [...valor].map(([currency, v]) => {
      const cubre = Math.min(v, heldDe(currency));
      return { currency, valor: v, cubre: tidyMoney(cubre, currency), debe: tidyMoney(v - cubre, currency) };
    });
  }

  function entregar(ids: string[]) {
    const deudas = deudaPorMoneda(ids).filter((d) => d.debe > moneyTolerance(d.currency));
    const fiados: FiadoDeEntrega[] = deudas.map((d) => {
      const n = Number(cuotas[d.currency] ?? "1");
      const dias = n > 1 ? (diasACuotas[d.currency] ?? null) : null;
      return {
        currency: d.currency as FiadoDeEntrega["currency"],
        // With dates typed by hand the term is the last one («el plazo pasa a ser el día 40»).
        plazoDias: dias ? dias[dias.length - 1] : Number(plazos[d.currency] ?? "15"),
        cuotas: n,
        cuotaDays: dias,
      };
    });
    startTransition(async () => {
      const r = await entregarApartado({ layawayId: detalle.id, lineIds: ids, fiados });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(r.entregadoCompleto ? "Entregado completo" : "Entrega registrada");
      onListo();
      router.refresh();
    });
  }

  if (paso === "fiado") {
    const deudas = deudaPorMoneda(enCamino);
    // Dates that cannot be saved hold the button; each table says why.
    const fechasMal = deudas.some((d) => {
      const n = Number(cuotas[d.currency] ?? "1");
      return n > 1 && cuotaDaysError(diasACuotas[d.currency] ?? null, n) != null;
    });
    const etiqueta = abiertas.filter((l) => enCamino.includes(l.id)).map(nombreDe).join(", ");
    return (
      <div className="flex flex-col gap-5 px-4 pt-4 pb-6">
        {deudas
          .filter((d) => d.debe > moneyTolerance(d.currency))
          .map((d) => {
            const plazo = plazos[d.currency] ?? "15";
            return (
              <div key={d.currency} className="flex flex-col gap-5">
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-400">
                  Esto se entrega sin estar pagado: {etiqueta}. Lo que falta, {formatPriceAmount(d.debe, d.currency, usdEur)}, pasa a ser un
                  fiado de {primerNombre(detalle.clientName)}: desde hoy te lo debe.
                </div>
                <div className="flex flex-col gap-3 rounded-[14px] border p-4">
                  <Fila rotulo="Entregas" valor={etiqueta} />
                  <Fila rotulo="Abonado" valor={formatPriceAmount(d.cubre, d.currency, usdEur)} verde />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">Queda como fiado</span>
                    <span className="text-base font-semibold tabular-nums">{formatPriceAmount(d.debe, d.currency, usdEur)}</span>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`entrega-plazo-${d.currency}`}>Plazo de pago</Label>
                  <Select
                    value={plazo}
                    onValueChange={(v) => {
                      setPlazos((x) => ({ ...x, [d.currency]: v }));
                      setDiasACuotas((x) => ({ ...x, [d.currency]: null }));
                    }}
                  >
                    <SelectTrigger id={`entrega-plazo-${d.currency}`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PLAZOS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <CuotasSelect
                  value={cuotas[d.currency] ?? "1"}
                  onValueChange={(v) => {
                    setCuotas((x) => ({ ...x, [d.currency]: v }));
                    setDiasACuotas((x) => ({ ...x, [d.currency]: null }));
                  }}
                  plazoDias={Number(plazo)}
                />
                {/* The same table as the sale's fiado, drawn only with more than one cuota (one
                    cuota is the whole fiado on the term's date). */}
                {Number(cuotas[d.currency] ?? "1") > 1 ? (
                  <CuotasCalendario
                    monto={d.debe}
                    moneda={d.currency}
                    plazoDias={Number(plazo)}
                    cuotas={Number(cuotas[d.currency] ?? "1")}
                    dias={diasACuotas[d.currency] ?? null}
                    onDiasChange={(dias) => setDiasACuotas((x) => ({ ...x, [d.currency]: dias }))}
                    idPrefix={`entrega-${d.currency}`}
                  />
                ) : null}
              </div>
            );
          })}
        <Button
          type="button"
          className="h-10 w-full text-base"
          disabled={trabajando || detalle.paused || fechasMal}
          onClick={() => entregar(enCamino)}
        >
          {trabajando ? "Guardando…" : "Entregar y dejar fiado"}
        </Button>
        <Button type="button" variant="outline" className="h-10 w-full text-base" disabled={trabajando} onClick={() => setPaso("elegir")}>
          Volver
        </Button>
      </div>
    );
  }

  const elegidas = detalle.paused ? [] : marcadas;
  const sinCubrir = abiertas.filter((l) => !cubierta(l));
  const faltaEnLoElegido = deudaPorMoneda(elegidas).some((d) => d.debe > moneyTolerance(d.currency));
  const totalPaused = abiertas.length;

  return (
    <div className="flex flex-col gap-5 px-4 pt-4 pb-6">
      {detalle.paused ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-400">
          Tu cuenta está pausada. Por ahora no puedes registrar ni modificar nada.
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Elige lo que se lleva hoy. Solo se entrega lo que ya está cubierto por lo abonado en su moneda.
        </p>
      )}

      {abiertas.map((l) => {
        const ok = cubierta(l);
        const habilitada = ok && !detalle.paused;
        const marcada = elegidas.includes(l.id);
        const held = heldDe(l.currency);
        const v = valorDeLinea(l, usdEur);
        return (
          <button
            key={l.id}
            type="button"
            disabled={!habilitada}
            aria-pressed={marcada}
            onClick={() => setMarcadas((xs) => (xs.includes(l.id) ? xs.filter((x) => x !== l.id) : [...xs, l.id]))}
            className={`flex w-full items-start gap-3 rounded-[10px] border p-3 text-left ${habilitada ? "" : "opacity-55"}`}
          >
            <span
              aria-hidden="true"
              className={`mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded border ${
                marcada ? "border-primary bg-primary text-primary-foreground" : "bg-background"
              }`}
            >
              {marcada ? <Check className="size-3.5" /> : null}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-sm font-medium">{nombreDe(l)}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {ok
                  ? `Cubierto: abonado ${formatPriceAmount(v, l.currency, usdEur)} de ${formatPriceAmount(v, l.currency, usdEur)}`
                  : `Abonado ${formatPriceAmount(held, l.currency, usdEur)} de ${formatPriceAmount(v, l.currency, usdEur)}. Falta ${formatPriceAmount(
                      tidyMoney(v - held, l.currency),
                      l.currency, usdEur,
                    )}.`}
              </span>
            </span>
            <span className="shrink-0 text-sm font-semibold tabular-nums">{formatPriceAmount(v, l.currency, usdEur)}</span>
          </button>
        );
      })}

      {!detalle.paused
        ? sinCubrir.map((l) => (
            <Button
              key={l.id}
              type="button"
              variant="outline"
              className="h-auto min-h-10 w-full text-base whitespace-normal"
              onClick={() => {
                setEnCamino([l.id]);
                setPaso("fiado");
              }}
            >
              {/* «Entregar sin completar pago» (owner's request of 2026-12-11: the label with the
                  product's name ran to two lines, «es muy largo»). With ONE uncovered product
                  the row right above already names it. With several there is one button per
                  product and they cannot all read the same, so each keeps its product's name. */}
              {sinCubrir.length === 1 ? "Entregar sin completar pago" : `Entregar ${l.name} sin completar pago`}
            </Button>
          ))
        : null}

      <Button
        type="button"
        className="h-10 w-full text-base"
        disabled={detalle.paused || trabajando || elegidas.length === 0}
        onClick={() => {
          if (faltaEnLoElegido) {
            setEnCamino(elegidas);
            setPaso("fiado");
          } else entregar(elegidas);
        }}
      >
        {trabajando ? "Guardando…" : `Entregar ${productos(detalle.paused ? totalPaused : elegidas.length)}`}
      </Button>
    </div>
  );
}

function Fila({ rotulo, valor, verde = false }: { rotulo: string; valor: string; verde?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">{rotulo}</span>
      <span className={`text-right text-sm tabular-nums ${verde ? "text-money-in" : ""}`}>{valor}</span>
    </div>
  );
}
