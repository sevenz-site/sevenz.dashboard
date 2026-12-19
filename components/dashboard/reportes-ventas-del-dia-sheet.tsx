"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { EmptyState } from "@/components/dashboard/empty-state";
import { SearchField } from "@/components/dashboard/client-search-sheet";
import { foldForSearch } from "@/lib/search/fold";
import { formatComputedAmount } from "@/lib/products/price";
import { cn } from "@/lib/utils";
import type { FilaDelDia } from "@/lib/reports/cierre-del-mes";
import { withOrigin, type CierreDeVuelta } from "@/lib/transaction-origin";

// WHAT «VER TODO» OPENED IN «CIERRE DEL DÍA»: TODAY'S SALES, ONE ROW PER SALE. Since 2026-12-09
// the day card opens the close sheet (`reportes-cierres-sheet.tsx`), and this list sits there
// under the day's figures; this file keeps the list and the decisions below.
//
// Owner's request of 2026-11-17 («Agregué nuevo botón "Ver todos" y al seleccionarlo abre
// componente sheet con historial de productos vendidos»), and his answer to the shape the
// same day: «Por venta». THERE IS NO FRAME FOR THIS SHEET: it follows the other sheets of
// Reportes (`reportes-plazos-sheet.tsx`), and its frame is drawn for his approval afterwards.
//
// EVERY TRANSACTION OF THE DAY, one row each: the sales (one per sale and book), the abonos,
// the fiados written without a sale and the returns, in red and negative. Each row opens its
// detail.
//
// THE TYPE ON TOP, THE CLIENT BELOW (owner's request of 2026-11-17: «el label "Mostrador"
// cambiar por el tipo de transacción», and the client «En la segunda línea»), with the type in
// the colour its Facturación card already uses. And «Buscar cliente» over the list, his request
// the same day, the same `foldForSearch` as every search box of the app.

/**
 * A day's transactions with «Buscar cliente» over them: «Ver todo» of today, and since
 * 2026-12-07 the day level of the close sheet (frame 5 of section 2510:1206), which draws the
 * same rows. ONE LIST FOR BOTH, so a past day and today cannot show a transaction differently.
 */
export function ListaDeTransacciones({
  filas,
  oculto,
  onElegir,
  vacio,
  volver,
}: {
  filas: FilaDelDia[];
  /** The sheet this list is in, so the detail's back arrow returns to it (`lib/transaction-origin.ts`). */
  volver?: CierreDeVuelta;
  oculto: boolean;
  /** Called when a row is tapped, before its detail opens: the sheet closes. */
  onElegir: () => void;
  vacio: { titulo: string; subtitulo: string };
}) {
  const usdEur = useUsdEurDecimals();
  const [query, setQuery] = useState("");
  const visibles = useMemo(() => {
    const q = foldForSearch(query.trim());
    return q ? filas.filter((f) => foldForSearch(f.cliente).includes(q)) : filas;
  }, [filas, query]);

  return (
    <>
      {filas.length > 0 ? (
        <SearchField value={query} onChange={setQuery} placeholder="Buscar cliente" />
      ) : null}
      {filas.length === 0 ? (
        <EmptyState title={vacio.titulo} subtitle={vacio.subtitulo} />
      ) : visibles.length === 0 ? (
        <EmptyState title={`No encontramos a «${query.trim()}»`} subtitle="Revisa el nombre." />
      ) : (
        visibles.map((f) => (
          <Link
            key={f.clave}
            // Only a transaction's detail reads `volver`; a layaway row keeps its own way back.
            href={f.href.startsWith("/transacciones/") ? withOrigin(f.href, volver ?? null) : f.href}
            onClick={onElegir}
            className="flex items-center gap-3 rounded-[10px] border px-3 py-2.5 transition-colors active:bg-accent"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className={cn("truncate text-sm font-medium", COLOR_DEL_TIPO[f.tipo])}>{f.tipo}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <CurrencyFlagIcon currency={f.libro} className="size-4" />
                  <span
                    className={cn(
                      "text-sm tabular-nums",
                      f.total < 0 ? "text-destructive" : "",
                    )}
                  >
                    {oculto ? "•••••" : formatComputedAmount(f.total, f.libro, usdEur)}
                  </span>
                </span>
              </div>
              <span className="truncate text-xs text-muted-foreground">
                {hora(f.cuando)} · {f.cliente}
              </span>
              <span className="line-clamp-2 text-xs text-muted-foreground">{f.detalle}</span>
            </div>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        ))
      )}
    </>
  );
}

// The colour each type already has on its Facturación card and in the Transacciones legend.
const COLOR_DEL_TIPO: Record<FilaDelDia["tipo"], string> = {
  "De contado": "text-brand-sales",
  Abono: "text-sky-600",
  Fiado: "text-destructive",
  Devolución: "text-warning",
  // A layaway's delivery (CT-186, 2026-12-08). No Facturación card of its own: its money is in
  // «Abonos». Not in any frame; said in the report.
  Apartado: "text-foreground",
};

/** «9:11 a. m.», in the phone's own clock: the owner's phone is where the business is. */
function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-VE", { hour: "numeric", minute: "2-digit" });
}
