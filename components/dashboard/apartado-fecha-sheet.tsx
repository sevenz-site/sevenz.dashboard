"use client";

// «CAMBIAR FECHA LÍMITE» (CT-186, stage 4) -- frame 27 (`2429:33367`); 27b is the history it
// leaves on the detail.
//
// The installments already paid in full stay as they are; what is left is spread again between
// today and the new date (owner's decisions of 2026-12-04: the date must be after today, the
// shopkeeper picks how many installments, the reason is optional). The preview below runs the
// same arithmetic as `cambiarFechaLimite`, so «Así quedan las cuotas» is what gets saved.
//
// WHAT IS HERE AND NOT IN THE FRAME
//
//   · The options are counted from the current deadline («15 días más»), or from today when that
//     deadline has already passed far enough that «más» would still be in the past.
//   · The frame's notice says «María ve la nueva fecha y sus cuotas en su enlace»: the customer's
//     link is stage 6, so that sentence is left out until it is true.

import { tidyMoney, moneyTolerance } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { es } from "date-fns/locale";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ChipConTono } from "@/components/dashboard/chip-de-estado";
import type { DetalleDeApartado } from "@/components/dashboard/apartado-detalle";
import { MontoDeCuota } from "@/components/layaways/layaway-blocks";
import { cambiarFechaLimite } from "@/app/(app)/apartados/actions";
import { LAYAWAY_STATUS_LABEL, LAYAWAY_STATUS_TONE } from "@/lib/layaways/book";
import { layawayInstallments } from "@/lib/layaways/installments";
import { layawayWords } from "@/lib/layaways/naming";
import { joinWithY } from "@/lib/layaways/retention-phrase";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { addDays, dayLabel } from "@/lib/promotions/rules";

// Every figure below is rounded and compared at its currency's precision: 3 decimals for dollars
// and euros, 2 for pesos (owner's decision of 2026-12-17), as `cambiarFechaLimite` does.
const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
const EXTRAS = [7, 15, 30, 45] as const;
const MAX_CUOTAS = 7;
const CALENDARIO = "calendario";

const diasEntre = (desde: string, hasta: string) =>
  Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);
const aIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const deIso = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const hastaEl = (iso: string) => {
  const [, m, d] = iso.split("-").map(Number);
  return `hasta el ${d} de ${MESES[m - 1]}`;
};

export function FechaLimiteSheet({
  detalle,
  abierta,
  onAbiertaChange,
}: {
  detalle: DetalleDeApartado;
  abierta: boolean;
  onAbiertaChange: (v: boolean) => void;
}) {
  return (
    <Sheet open={abierta} onOpenChange={onAbiertaChange}>
      <SheetContent side="bottom" className="max-h-[90svh] overflow-y-auto rounded-t-2xl">
        <SheetHeader className="px-4 pt-4 pb-0">
          <SheetTitle className="text-xl font-medium">Cambiar fecha límite</SheetTitle>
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
  const today = detalle.today;
  const base = detalle.deadline > today ? detalle.deadline : today;
  const desdeHoy = base === today;
  const opciones = EXTRAS.map((n) => ({ valor: String(n), fecha: addDays(base, n), dias: n }));

  const [eleccion, setEleccion] = useState<string>(String(EXTRAS[1]));
  const [enCalendario, setEnCalendario] = useState<string | null>(null);
  const nueva = eleccion === CALENDARIO ? enCalendario : (opciones.find((o) => o.valor === eleccion)?.fecha ?? null);
  const dias = nueva ? diasEntre(today, nueva) : 0;
  const fechaValida = nueva != null && dias >= 1 && dias <= 365;
  const maxCuotas = fechaValida ? Math.min(MAX_CUOTAS, dias) : MAX_CUOTAS;
  const [cuotas, setCuotas] = useState("1");
  const cuotasEfectivas = Math.min(Number(cuotas) || 1, maxCuotas);
  const [motivo, setMotivo] = useState("");

  // THE PREVIEW, by the SAME walk as `cambiarFechaLimite` (and `change_layaway_deadline`): per
  // currency, the installments whose running total the payments after the initial one already
  // cover are kept; what is left is spread from today to the new date. Written as a copy of that
  // walk on purpose -- the chips of the detail count fiado charges as covered too, and reusing
  // them here would preview a calendar the server then does not save.
  const vista = useMemo(() => {
    const despues: Record<string, number> = {};
    for (const p of detalle.payments) if (!p.isInitial) despues[p.currency] = tidyMoney((despues[p.currency] ?? 0) + p.amount, p.currency);
    const corrida: Record<string, number> = {};
    const conservado: Record<string, number> = {};
    const kept: { dueDate: string; parts: { currency: string; amount: number }[] }[] = [];
    for (const fila of detalle.installmentRows) {
      const partes = fila.parts.filter((p) => {
        corrida[p.currency] = tidyMoney((corrida[p.currency] ?? 0) + p.amount, p.currency);
        if (corrida[p.currency] - (despues[p.currency] ?? 0) > moneyTolerance(p.currency)) return false;
        conservado[p.currency] = corrida[p.currency];
        return true;
      });
      if (partes.length) kept.push({ dueDate: fila.dueDate, parts: partes });
    }
    const restante: Record<string, number> = {};
    for (const b of detalle.book) {
      const inicial = detalle.payments.filter((p) => p.currency === b.currency && p.isInitial).reduce((s, p) => s + p.amount, 0);
      restante[b.currency] = tidyMoney(b.total - b.charged - inicial - (conservado[b.currency] ?? 0), b.currency);
    }
    const nuevas = fechaValida ? layawayInstallments({ today, days: dias, count: cuotasEfectivas, remaining: restante }) : [];
    const fechas = [...new Set(nuevas.map((n) => n.due_date))].sort();
    const filas = [
      ...kept.map((k) => ({ ...k, pagada: true })),
      ...fechas.map((f) => ({
        dueDate: f,
        parts: nuevas.filter((n) => n.due_date === f).map((n) => ({ currency: n.currency, amount: n.amount })),
        pagada: false,
      })),
    ];
    // WHAT IS LEFT OF EACH ROW, the way «Próximas cuotas» will show it once saved
    // (`installment-status.ts`): per currency, the calendar minus what is missing covers the rows
    // from the first one. A payment that covered part of an installment is not kept by the walk
    // above, so the server re-spreads it whole and the first new row starts partly paid:
    // «$0,60 de $0,92», not «$0,92» under «Falta $0,60» (seen at 375px on 2026-12-09).
    const cubierto: Record<string, number> = {};
    for (const f of filas) for (const p of f.parts) cubierto[p.currency] = tidyMoney((cubierto[p.currency] ?? 0) + p.amount, p.currency);
    for (const b of detalle.book) cubierto[b.currency] = Math.max(0, tidyMoney((cubierto[b.currency] ?? 0) - b.remaining, b.currency));
    return filas.map((f) => {
      const parts = f.parts.map((p) => {
        const tomado = Math.min(Math.max(cubierto[p.currency] ?? 0, 0), p.amount);
        cubierto[p.currency] = tidyMoney((cubierto[p.currency] ?? 0) - tomado, p.currency);
        return { ...p, missing: tidyMoney(p.amount - tomado, p.currency) };
      });
      // A new row the money already covers reads «Pagado», as it will once saved.
      return { ...f, parts, pagada: f.pagada || parts.every((p) => p.missing <= moneyTolerance(p.currency)) };
    });
  }, [detalle, today, dias, cuotasEfectivas, fechaValida]);

  const falta = joinWithY(
    detalle.book.filter((b) => b.remaining > moneyTolerance(b.currency)).map((b) => formatPriceAmount(b.remaining, b.currency as PriceCurrency, usdEur)),
  );

  function guardar() {
    if (!nueva || !fechaValida || detalle.paused) return;
    startTransition(async () => {
      const r = await cambiarFechaLimite({ layawayId: detalle.id, deadline: nueva, cuotas: cuotasEfectivas, motivo });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Fecha límite cambiada");
      onListo();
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

      <div className="flex flex-col gap-2.5 rounded-[14px] border p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Estado</span>
          <ChipConTono tono={LAYAWAY_STATUS_TONE[detalle.status]}>{LAYAWAY_STATUS_LABEL[detalle.status]}</ChipConTono>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Fecha límite actual</span>
          <span className="text-sm">{dayLabel(detalle.deadline, true)}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Falta para retirar</span>
          <span className="text-right text-sm font-semibold tabular-nums">{falta || "Nada"}</span>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="apartado-nueva-fecha">Nueva fecha límite</Label>
        <Select value={eleccion} onValueChange={setEleccion}>
          <SelectTrigger id="apartado-nueva-fecha" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {opciones.map((o) => (
              <SelectItem key={o.valor} value={o.valor}>
                {o.dias} días {desdeHoy ? "desde hoy" : "más"} · {hastaEl(o.fecha)}
              </SelectItem>
            ))}
            <SelectItem value={CALENDARIO}>
              {enCalendario ? `Otro día · ${hastaEl(enCalendario)}` : "Elegir el día en el calendario…"}
            </SelectItem>
          </SelectContent>
        </Select>
        {eleccion === CALENDARIO ? (
          <Calendar
            mode="single"
            locale={es}
            selected={enCalendario ? deIso(enCalendario) : undefined}
            onSelect={(d) => setEnCalendario(d ? aIso(d) : null)}
            disabled={{ before: deIso(addDays(today, 1)), after: deIso(addDays(today, 365)) }}
            defaultMonth={deIso(addDays(today, 1))}
            className="mx-auto"
          />
        ) : null}
        <p className="text-xs text-muted-foreground">Tiene que ser después de hoy. También puedes elegir el día en el calendario.</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="apartado-nuevas-cuotas">Cuotas para lo que falta</Label>
        <Select value={String(cuotasEfectivas)} onValueChange={setCuotas}>
          <SelectTrigger id="apartado-nuevas-cuotas" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: maxCuotas }, (_, i) => i + 1).map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n === 1 ? "1 cuota" : `${n} cuotas`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Las cuotas pagadas no cambian. Lo que falta se reparte entre hoy y la nueva fecha.</p>
      </div>

      {vista.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h3 className="text-base font-semibold">Así quedan las cuotas</h3>
          <div className="flex items-start gap-2 text-xs text-muted-foreground">
            <span className="w-7 shrink-0">N°</span>
            <span className="w-16 shrink-0">Vence</span>
            <span className="min-w-0 flex-1">Monto</span>
            <span className="min-w-0 flex-1 text-right">Estado</span>
          </div>
          {vista.map((f, k) => (
            <div key={`${f.dueDate}-${k}`} className="flex items-center gap-2 text-xs">
              <span className="w-7 shrink-0 tabular-nums">{k + 1}</span>
              <span className="w-16 shrink-0">{dayLabel(f.dueDate)}</span>
              <span className="min-w-0 flex-1 tabular-nums">
                <MontoDeCuota usdEur={usdEur} parts={f.parts} />
              </span>
              <span className="flex min-w-0 flex-1 justify-end">
                {f.pagada ? <ChipConTono tono="verde">Pagado</ChipConTono> : <ChipConTono tono="azul">Dentro del plazo</ChipConTono>}
              </span>
            </div>
          ))}
        </section>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="apartado-motivo">Motivo (opcional)</Label>
        <Textarea
          id="apartado-motivo"
          className="h-24"
          maxLength={300}
          placeholder={`Ej.: ${detalle.clientName.trim().split(/\s+/)[0]} pidió dos semanas más`}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
        />
      </div>

      <div className="rounded-lg bg-muted p-3 text-sm text-foreground">
        El {words.lower} vuelve a «En curso». La retención acordada no cambia.
      </div>

      <Button type="button" className="h-10 w-full text-base" disabled={detalle.paused || trabajando || !fechaValida} onClick={guardar}>
        {trabajando ? "Guardando…" : "Guardar nueva fecha"}
      </Button>
      <Button type="button" variant="outline" className="h-10 w-full text-base" disabled={trabajando} onClick={onListo}>
        Volver
      </Button>
    </div>
  );
}
