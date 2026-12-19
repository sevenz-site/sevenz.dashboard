"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, XIcon } from "lucide-react";
import { track } from "@/lib/mixpanel";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ListaDeTransacciones } from "@/components/dashboard/reportes-ventas-del-dia-sheet";
import { ResumenDelCierre } from "@/components/dashboard/reportes-cierre-del-mes";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  cargarDiaDelCierre,
  cargarDiasDeLaSemana,
  cargarSemanasDelMes,
} from "@/app/(app)/reportes/actions";
import { formatComputedAmount } from "@/lib/products/price";
import { cn } from "@/lib/utils";
import type { FilaDeTramo } from "@/lib/reports/cierres-por-tramo";
import type { FilaDelDia } from "@/lib/reports/cierre-del-mes";
import { guardarVueltaAlCierre, leerVueltaAlCierre } from "@/lib/reports/vuelta-al-cierre";
import type { CierreDeVuelta } from "@/lib/transaction-origin";

// THE SHEET BEHIND «VER SEMANAS» AND «VER DÍAS»: A CLOSE, OPENED INTO ITS PARTS.
//
// Owner's request of 2026-12-07, frames 3 to 6 of section 2510:1206 (approved the same day):
//   - month → its weeks (frame 3), each with what was sold in each book;
//   - week → its figures and its days (frame 4); from the week card, its days only (frame 6),
//     because the card already shows the figures;
//   - day → its figures and its transactions (frame 5), the same rows as today's «Ver todo».
//
// ONE SHEET, NOT ONE PER LEVEL. Going down pushes a level and «‹ <previous title>» pops it, as
// the frames draw: a stack of sheets on a phone hides where you came from, and the back gesture
// would close all of them at once.
//
// EACH LEVEL LOADS WHEN IT OPENS, through a server action that takes dates and nothing else
// (`app/(app)/reportes/actions.ts`). Loaded levels are kept while the sheet is open, so going
// back does not reload; reopening the sheet starts fresh, because today's figures move.
//
// ON THE WEB IT STILL RISES FROM THE BOTTOM, with its content centred at 640px (his answer of
// 2026-12-07, «Desde abajo, centrada»). The close button sits inside that column, not at the
// window's far edge, so it stays next to the title it closes.
//
// SINCE 2026-12-09 EVERY CLOSE CARD OPENS THIS SHEET, and its first level carries the figures the
// card used to unfold (owner's request, frame 2560:21828: «al seleccionarlas abrirá sheet con las
// métricas que actualmente se muestran en la card principal + las transacciones que ya se
// muestran actualmente en el sheet debajo de las métricas»). The card passes them as `raiz`, so
// the card and the top of its sheet are drawn from the same data and cannot disagree. Below
// them, the list each card's button opened before: today's transactions («Ver todo»), the
// week's days («Ver días»), the month's weeks («Ver semanas»). The levels further down are
// unchanged.

export type NivelDeCierre =
  | { tipo: "semanas"; year: number; month: number; titulo: string; subtitulo: string }
  | { tipo: "dias"; desde: string; hasta: string; titulo: string; subtitulo: string; conResumen: boolean }
  | { tipo: "dia"; fecha: string; titulo: string; subtitulo: string }
  // Today, from the day card: its transactions were already read with the page, so nothing loads.
  | { tipo: "hoy"; filas: FilaDelDia[]; titulo: string; subtitulo: string };

type Cargado =
  | { estado: "error"; error: string }
  | Extract<Awaited<ReturnType<typeof cargarSemanasDelMes>>, { ok: true }>
  | Extract<Awaited<ReturnType<typeof cargarDiasDeLaSemana>>, { ok: true }>
  | Extract<Awaited<ReturnType<typeof cargarDiaDelCierre>>, { ok: true }>;

const SECCION_DE_LA_HOJA: Record<"Cierre del día" | "Cierre de la semana" | "Cierre del mes", CierreDeVuelta> = {
  "Cierre del día": "cierre-del-dia",
  "Cierre de la semana": "cierre-de-la-semana",
  "Cierre del mes": "cierre-del-mes",
};

function claveDe(n: NivelDeCierre): string {
  return n.tipo === "semanas"
    ? `m:${n.year}-${n.month}`
    : n.tipo === "dias"
      ? `s:${n.desde}:${n.hasta}:${n.conResumen}`
      : n.tipo === "dia"
        ? `d:${n.fecha}`
        : "hoy";
}

async function cargar(n: Exclude<NivelDeCierre, { tipo: "hoy" }>): Promise<Cargado> {
  const r =
    n.tipo === "semanas"
      ? await cargarSemanasDelMes(n.year, n.month)
      : n.tipo === "dias"
        ? await cargarDiasDeLaSemana(n.desde, n.hasta, n.conResumen)
        : await cargarDiaDelCierre(n.fecha);
  return r.ok ? r : { estado: "error", error: r.error };
}

export function ReportesCierresSheet({
  inicial,
  raiz,
  hoja,
  country,
  oculto,
  abiertaAlInicio = false,
  deVuelta = false,
  onVuelta,
  onOpenChange,
  children,
}: {
  /** The first level. The month card swaps it when another month is picked in its selector. */
  inicial: NivelDeCierre;
  /** What the first level draws above its list: the card's figures (and the month's selector). */
  raiz: React.ReactNode;
  /** The `hoja` of «Report Sheet Opened», the name the other Reportes sheets already use. */
  hoja: "Cierre del día" | "Cierre de la semana" | "Cierre del mes";
  country: string | null;
  oculto: boolean;
  /** A link landed on this close (the `cierre_mensual` WhatsApp lands on the month). */
  abiertaAlInicio?: boolean;
  /** Back from a transaction opened here (`vuelta=1`): reopen at the level it was opened from. */
  deVuelta?: boolean;
  /** The month the sheet was on, for the month card's selector. */
  onVuelta?: (mes: { year: number; month: number }) => void;
  onOpenChange?: (abierta: boolean) => void;
  children: React.ReactNode;
}) {
  const [abierta, setAbierta] = useState(abiertaAlInicio);
  // The levels opened below the first. THE FIRST IS NOT KEPT HERE but read from `inicial`, so a
  // month picked in the selector changes it without a second copy to keep in step.
  const [bajadas, setBajadas] = useState<NivelDeCierre[]>([]);
  // BACK FROM A TRANSACTION, the levels it was opened from (`lib/reports/vuelta-al-cierre.ts`).
  // After mounting, because `sessionStorage` does not exist on the server: the first level shows
  // for a moment, then the saved one with its skeleton while it loads.
  useEffect(() => {
    if (!abiertaAlInicio || !deVuelta) return;
    const v = leerVueltaAlCierre(hoja);
    if (!v) return;
    if (v.mes) onVuelta?.(v.mes);
    setBajadas(v.bajadas);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A transaction tapped in the list: its detail's back arrow comes back to this sheet, here.
  const volver = SECCION_DE_LA_HOJA[hoja];
  const alElegir = () => {
    guardarVueltaAlCierre(hoja, inicial, bajadas);
    cerrar();
  };
  const pila = [inicial, ...bajadas];
  const [cargados, setCargados] = useState<Record<string, Cargado>>({});
  const nivel = pila[pila.length - 1];
  const esRaiz = bajadas.length === 0;
  const clave = claveDe(nivel);
  const datos = cargados[clave];

  useEffect(() => {
    if (!abierta || datos || nivel.tipo === "hoy") return;
    let vigente = true;
    cargar(nivel)
      .catch(() => ({ estado: "error", error: "No pudimos cargar este cierre. Inténtalo otra vez." }) as Cargado)
      .then((r) => {
        if (vigente) setCargados((c) => ({ ...c, [clave]: r }));
      });
    return () => {
      vigente = false;
    };
    // `nivel` is identified by `clave`; a new object with the same key is the same level.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, clave, datos]);

  function bajar(n: NivelDeCierre, actual: boolean) {
    // DO OWNERS GO BACK TO PAST DAYS? The request that built this: «Los clientes actualmente
    // pueden ver el cierre del día con sus transacciones, pero no pueden ver cierres de días
    // pasados ni sus transacciones» (2026-12-07). If they open past weeks and days, the drill-
    // down is answering a real need and is worth reaching from elsewhere (Inicio, a WhatsApp);
    // if they only ever open today, the day card was enough and the sheet stays as it is.
    // `current: false` is the answer. A gesture with no write, sent from the browser: a floor,
    // not a count. Filed under the owner.
    track("Report Close Level Opened", {
      level: n.tipo === "dias" ? "week" : "day",
      source: n.tipo === "dias" ? "month_sheet" : "week_sheet",
      current: actual,
    });
    setBajadas((p) => [...p, n]);
  }

  function alternar(abrir: boolean) {
    if (abrir) {
      track("Report Sheet Opened", { hoja });
      setBajadas([]);
      setCargados({});
    }
    setAbierta(abrir);
    onOpenChange?.(abrir);
  }

  const cerrar = () => alternar(false);

  // The list under the first level's figures, or a whole lower level. A level that loads shows
  // its skeleton or its error IN PLACE OF THE LIST: the figures above are already there.
  const reintentar = () =>
    setCargados((c) => {
      const { [clave]: _fuera, ...resto } = c;
      void _fuera;
      return resto;
    });

  return (
    <Sheet open={abierta} onOpenChange={alternar}>
      <SheetTrigger asChild>{children}</SheetTrigger>
      {/* `svh`, not `vh`: see the same note in `reportes-plazos-sheet.tsx` (iPhone toolbar). */}
      <SheetContent side="bottom" showCloseButton={false} className="flex max-h-[90svh] flex-col rounded-t-xl">
        <div className="mx-auto flex min-h-0 w-full max-w-[640px] flex-1 flex-col">
          <SheetHeader className="gap-2">
            {pila.length > 1 ? (
              <button
                type="button"
                onClick={() => setBajadas((p) => p.slice(0, -1))}
                className="-ml-1 flex w-fit items-center gap-0.5 text-xs text-muted-foreground"
              >
                <ChevronLeft className="size-4" aria-hidden />
                {pila[pila.length - 2].titulo}
              </button>
            ) : null}
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <SheetTitle>{nivel.titulo}</SheetTitle>
                <SheetDescription>{nivel.subtitulo}</SheetDescription>
              </div>
              <SheetClose className="-m-1 shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground">
                <XIcon className="size-5" />
                <span className="sr-only">Cerrar</span>
              </SheetClose>
            </div>
          </SheetHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-6">
            {esRaiz ? raiz : null}
            {nivel.tipo === "hoy" ? (
              // A day with nothing registered stops at the figures' «Hoy no registraste nada.»: an
              // empty «Transacciones» under it would say the same thing twice.
              nivel.filas.length === 0 ? null : (
              <>
                <Rotulo texto="Transacciones" />
                <ListaDeTransacciones
                  filas={nivel.filas}
                  oculto={oculto}
                  onElegir={alElegir}
                  volver={volver}
                  vacio={{
                    titulo: "Hoy no registraste nada",
                    subtitulo: "Aquí aparecerá cada venta, abono, fiado y devolución del día.",
                  }}
                />
              </>
              )
            ) : !datos ? (
              <Cargando />
            ) : "estado" in datos ? (
              <div className="flex flex-col items-center gap-3">
                <EmptyState title="No pudimos cargar este cierre" subtitle={datos.error} />
                <button
                  type="button"
                  onClick={reintentar}
                  className="text-sm font-medium underline underline-offset-4"
                >
                  Reintentar
                </button>
              </div>
            ) : "semanas" in datos ? (
              <>
                <Rotulo texto="Semanas" />
                {datos.semanas.map((f) => (
                  <FilaDeTramoUI
                    key={f.tramo.desde}
                    fila={f}
                    conSubtitulo
                    oculto={oculto}
                    onAbrir={() =>
                      bajar({
                        tipo: "dias",
                        desde: f.tramo.desde,
                        hasta: f.tramo.hasta,
                        titulo: f.tramo.titulo,
                        subtitulo: f.tramo.subtitulo,
                        conResumen: true,
                      }, f.tramo.enCurso)
                    }
                  />
                ))}
              </>
            ) : "dias" in datos ? (
              <>
                {datos.resumen ? (
                  <ResumenDelCierre
                    libros={datos.resumen.cierre.libros}
                    desglose={datos.resumen.desglose}
                    lineasSinCosto={datos.resumen.cierre.lineasSinCosto}
                    country={country}
                    oculto={oculto}
                    vacio="Esta semana no registraste nada."
                  />
                ) : null}
                <Rotulo texto="Días" />
                {datos.dias.map((f) => (
                  <FilaDeTramoUI
                    key={f.tramo.desde}
                    fila={f}
                    // Frame 4 names a past day alone; frame 6 says «Hoy, hasta ahora» under today.
                    conSubtitulo={f.tramo.enCurso}
                    oculto={oculto}
                    onAbrir={() =>
                      bajar(
                        { tipo: "dia", fecha: f.tramo.desde, titulo: f.tramo.titulo, subtitulo: f.tramo.subtitulo },
                        f.tramo.enCurso,
                      )
                    }
                  />
                ))}
              </>
            ) : (
              <>
                <ResumenDelCierre
                  libros={datos.cierre.libros}
                  desglose={datos.desglose}
                  lineasSinCosto={datos.cierre.lineasSinCosto}
                  country={country}
                  oculto={oculto}
                  vacio="Este día no registraste nada."
                />
                <Rotulo texto="Transacciones" />
                <ListaDeTransacciones
                  filas={datos.filas}
                  oculto={oculto}
                  onElegir={alElegir}
                  volver={volver}
                  vacio={{
                    titulo: "Este día no registraste nada",
                    subtitulo: "Aquí aparece cada venta, abono, fiado y devolución del día.",
                  }}
                />
              </>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Rotulo({ texto }: { texto: string }) {
  return <p className="pt-2 text-xs font-medium">{texto}</p>;
}

function Cargando() {
  return (
    <div className="flex flex-col gap-2" aria-busy>
      <span className="sr-only">Cargando…</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-16 animate-pulse rounded-[10px] bg-muted" />
      ))}
    </div>
  );
}

/**
 * A week or a day of the sheet. With nothing registered it is grey, says «Sin movimientos» and
 * opens nothing (frame 4, «Domingo 6 dic.»). With abonos or fiados but no sale it opens like any
 * other and says «Sin ventas»: the frames do not draw that case, and «Sin movimientos» would
 * be false about a day someone came to pay.
 */
function FilaDeTramoUI({
  fila,
  conSubtitulo,
  oculto,
  onAbrir,
}: {
  fila: FilaDeTramo;
  conSubtitulo: boolean;
  oculto: boolean;
  onAbrir: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  const titulo = <span className="text-sm font-medium">{fila.tramo.titulo}</span>;
  if (!fila.actividad) {
    return (
      <div className="flex flex-col gap-0.5 rounded-[10px] border px-3 py-2.5 text-muted-foreground">
        {titulo}
        {/* An empty WEEK keeps its dates: «Semana 5 · Sin movimientos» alone does not say which
            days. The frame only draws an empty day, whose title already is its date. */}
        {conSubtitulo ? <span className="text-xs">{fila.tramo.subtitulo}</span> : null}
        <span className="text-xs">Sin movimientos</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onAbrir}
      className="flex w-full items-center gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors active:bg-accent"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {titulo}
        {conSubtitulo ? <span className="text-xs text-muted-foreground">{fila.tramo.subtitulo}</span> : null}
        {fila.libros.length === 0 ? (
          <span className="text-xs text-muted-foreground">Sin ventas</span>
        ) : (
          fila.libros.map((l) => (
            <span key={l.libro} className="flex items-center gap-1.5">
              <CurrencyFlagIcon currency={l.libro} className="size-4 shrink-0" />
              <span className={cn("text-sm font-medium tabular-nums")}>
                {oculto ? "•••••" : formatComputedAmount(l.vendido, l.libro, usdEur)}
              </span>
              <span className="text-xs text-muted-foreground">
                · {l.ventas} {l.ventas === 1 ? "venta" : "ventas"}
              </span>
            </span>
          ))
        )}
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
