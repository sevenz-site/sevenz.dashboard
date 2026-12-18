"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useZonaDelNegocio } from "@/components/fecha";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import {
  addDaysYmd,
  autoCuotaYmds,
  cuotaDaysError,
  daysBetweenYmd,
  MAX_CUOTA_DAY,
  splitCuotas,
  ymdInZone,
} from "@/lib/cuotas-dates";

// THE TABLE OF CUOTAS, WITH DATES THE SHOPKEEPER CAN MOVE. One component for every screen that
// agrees a fiado in cuotas: the sale and the order's payment (`PagoCampos`) and the layaway
// delivered as a fiado (`ApartadoEntregarSheet`). Owner's request of 2026-12-11, quoted with the
// rule in `lib/cuotas-dates.ts`.
//
// It replaced the read-only table `PagoCampos` drew since migration 118: same three columns, same
// equal split with the last cuota absorbing the cent. What is new is the date being an input,
// «Restablecer fechas» once one was moved, and the line saying the term moved with them.
//
// `dias` null means the automatic dates, exactly as before; the parent owns it so a change of
// term or of number of cuotas can drop the manual ones (their count no longer matches).
export function CuotasCalendario({
  monto,
  moneda,
  plazoDias,
  cuotas,
  dias,
  onDiasChange,
  idPrefix,
}: {
  // What is left owed, which is what the cuotas split.
  monto: number;
  moneda: PriceCurrency;
  plazoDias: number;
  cuotas: number;
  dias: number[] | null;
  onDiasChange: (dias: number[] | null) => void;
  idPrefix: string;
}) {
  const usdEur = useUsdEurDecimals();
  const zona = useZonaDelNegocio();
  // One «now» per mount: the automatic dates must not drift while the screen is open.
  const [ahora] = useState(() => new Date());
  const hoy = ymdInZone(ahora, zona);
  const ymds = dias ? dias.map((d) => addDaysYmd(hoy, d)) : autoCuotaYmds(ahora, plazoDias, cuotas, zona);
  const montos = splitCuotas(monto, cuotas, moneda);
  const error = cuotaDaysError(dias, cuotas);
  const ultimo = dias ? dias[dias.length - 1] : null;

  function cambiar(i: number, ymd: string) {
    // A cleared input (some browsers allow it) changes nothing: every cuota needs a date.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
    onDiasChange(ymds.map((y, j) => daysBetweenYmd(hoy, j === i ? ymd : y)));
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 rounded-[10px] border p-3">
        <div className="flex gap-2 text-sm">
          <span className="w-4">#</span>
          <span className="flex-1">Vence</span>
          <span className="flex-1 text-right">Monto</span>
        </div>
        {ymds.map((ymd, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="w-4 tabular-nums">{i + 1}</span>
            {/* A native date picker: on a phone it is the system's own calendar. 16px below `md`
                so iOS Safari does not zoom in on focus. */}
            <input
              id={`${idPrefix}-cuota-${i + 1}`}
              type="date"
              aria-label={`Fecha de la cuota ${i + 1}`}
              value={ymd}
              min={addDaysYmd(hoy, 1)}
              max={addDaysYmd(hoy, MAX_CUOTA_DAY)}
              onChange={(e) => cambiar(i, e.target.value)}
              className="h-9 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs"
            />
            <span className="flex-1 text-right tabular-nums">{formatPriceAmount(montos[i] ?? 0, moneda, usdEur)}</span>
          </div>
        ))}
      </div>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : ultimo != null && ultimo !== plazoDias ? (
        // The owner's rule: the term follows the last date («el plazo pasa a ser el día 40»).
        <p className="text-xs text-muted-foreground">
          Con estas fechas el plazo queda en {ultimo} {ultimo === 1 ? "día" : "días"}.
        </p>
      ) : null}

      {dias ? (
        <Button
          type="button"
          variant="ghost"
          className="h-9 self-start px-2 text-sm"
          onClick={() => onDiasChange(null)}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          Restablecer fechas
        </Button>
      ) : null}
    </div>
  );
}
