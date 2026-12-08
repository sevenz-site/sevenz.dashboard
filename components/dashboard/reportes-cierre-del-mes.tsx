"use client";

import { useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, CircleDollarSign, Eye, EyeOff, TriangleAlert, Undo2 } from "lucide-react";
import { IconoDeAbono, IconoDeFiado } from "@/components/dashboard/iconos-de-movimiento";
import type { Facturacion } from "@/lib/reports/facturacion";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ReportesVentasDelDiaSheet } from "@/components/dashboard/reportes-ventas-del-dia-sheet";
import { ReportesCierresSheet } from "@/components/dashboard/reportes-cierres-sheet";
import { cargarCierreDeMes } from "@/app/(app)/reportes/actions";
import { formatPriceAmount } from "@/lib/products/price";
import { cn } from "@/lib/utils";
import { track } from "@/lib/mixpanel";
import {
  ledgersOfCountry,
  type CierreDelDia,
  type CierreDelMes,
  type FilaDelDia,
  type LibroDelCierre,
  type CierreLedger,
} from "@/lib/reports/cierre-del-mes";
import type { MesDelSelector, Tramo } from "@/lib/reports/cierres-por-tramo";

// «CIERRE DEL DÍA», «CIERRE DE LA SEMANA» AND «CIERRE DE …», THE THREE CLOSES AT THE TOP OF
// FACTURACIÓN.
//
// Owner's request of 2026-11-17 (frame 2189:28187): the month close moves from Inventario to
// Facturación, and a day close goes above it. ONE CARD FOR ALL, because they are the same
// figures over a different span (`calcularCierre`), and copies would drift the way CLAUDE.md's
// «Un valor visual que sale en más de una pantalla NACE en un componente» warns.
//
// THE WEEK AND ANY MONTH — owner's request of 2026-12-07 (section 2510:1206, approved the same
// day): a week card between the two («Esta semana hasta hoy», Monday to Sunday), a month
// selector on the month card (any month, the current one by default), and a sheet behind each
// card that opens the span into its parts: the month into its weeks, a week into its days, a
// day into its transactions (`reportes-cierres-sheet.tsx`).
//
// THE MONTH IS STILL WHERE THE `cierre_mensual` BUTTON LANDS. That WhatsApp («Ver mi margen»)
// carries a fixed address Meta approved, `?tab=inventario&seccion=margen`; the Reportes page
// sends that query form to Facturación's `#cierre-del-mes` (`ALIAS_DE_SECCION` in
// `lib/reports/secciones.ts`). ARRIVING THAT WAY, the card opens on the last CLOSED month, the
// one the message talks about, so its figure matches; otherwise it opens on the current month
// (decided on 2026-12-07 alongside his «Con el mes corriente por defecto»).
//
// THE CLOSES IGNORE THE RANGE PICKED ABOVE: each card names its own span in its subtitle.
//
// «TOTAL VENDIDO» AND THE FOUR TYPES — owner's request of 2026-11-17: «Ventas registradas en
// "Cierre del día" deben incluir todas las transacciones porque es el comportamiento del día,
// también en cierre del mes. Agrega cálculos separados por cada tipo de transacción». The four
// rows are the Facturación cards' arithmetic for the close's span (`cargarFacturacion` with
// `soloTransacciones`), not a second rule: «De contado» is what was collected at the sale,
// «Abonos» what was paid of debts (the first payment of a fiado included), «Fiados» what was
// lent, «Devoluciones» the value that came back. «Total vendido» stays on top because it is the
// figure the `cierre_mensual` WhatsApp states (his answer the same day, «Arriba, "Total
// vendido"»): every sale, cash and credit, minus what came back.
//
// THE EYE IS THE SCREEN'S ONE SWITCH. The frame draws one per block; each toggles the same
// state that hides every amount of the tab, the one that existed before (not remembered
// between visits, on purpose: see `ReportesFacturacion`). The sheets obey it too.

/** The four types of the close's span: the Facturación cards' figures for it. */
export type DesgloseDelCierre = Pick<Facturacion, "ventas" | "abonos" | "fiados" | "devoluciones" | "recuentos">;

export function ReportesCierreDelMes({
  cierre: cierreInicial,
  desglose: desgloseInicial,
  mesInicial,
  meses,
  mesDelWhatsapp,
  country,
  oculto,
  onAlternarOculto,
}: {
  cierre: CierreDelMes;
  desglose: DesgloseDelCierre | null;
  /** The month the card opens on: the current one, or the last closed one from the WhatsApp. */
  mesInicial: MesDelSelector;
  /** Frame 2: from this month back to the first one with movements, newest first. */
  meses: MesDelSelector[];
  /** The month the `cierre_mensual` WhatsApp talks about: the last closed one. */
  mesDelWhatsapp: { year: number; month: number };
  country: string | null;
  oculto: boolean;
  onAlternarOculto: () => void;
}) {
  const [mes, setMes] = useState(mesInicial);
  const [datos, setDatos] = useState({ cierre: cierreInicial, desglose: desgloseInicial });
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the last month tapped is drawn: an earlier answer arriving late is dropped.
  const pedido = useRef(0);

  async function elegir(m: MesDelSelector) {
    setAbierto(false);
    if (m.year === mes.year && m.month === mes.month) return;
    setMes(m);
    setError(null);
    // The same question as the sheet's levels (`reportes-cierres-sheet.tsx`): a past month
    // picked here is the first step back in time. Browser gesture: a floor.
    track("Report Close Level Opened", { level: "month", source: "month_selector", current: m.enCurso });
    setCargando(true);
    const yo = ++pedido.current;
    const r = await cargarCierreDeMes(m.year, m.month);
    if (yo !== pedido.current) return;
    setCargando(false);
    if (r.ok) setDatos({ cierre: r.cierre, desglose: r.desglose });
    else setError(r.error);
  }

  const { cierre, desglose } = datos;
  const esElDelWhatsapp = mes.year === mesDelWhatsapp.year && mes.month === mesDelWhatsapp.month;

  return (
    <TarjetaDeCierre
      titulo={`Cierre de ${cierre.mes.monthName}`}
      subtitulo={`${mes.texto}. Ya descuenta las devoluciones.`}
      vacio={mes.enCurso ? `En ${cierre.mes.monthName} todavía no registraste nada.` : `En ${cierre.mes.monthName} no registraste nada.`}
      libros={cierre.libros}
      desglose={desglose}
      lineasSinCosto={cierre.lineasSinCosto}
      completo={cierre.completo}
      country={country}
      oculto={oculto}
      onAlternarOculto={onAlternarOculto}
      // BELOW 80 % OF LINES WITH A COST, the WhatsApp does not go (spec of `cierre_mensual`).
      // Only on the month that WhatsApp is about: the warning promises nothing for the others.
      avisoDeWhatsapp={esElDelWhatsapp}
      cargando={cargando}
      error={error}
      selector={
        <SelectorDeMes
          mes={mes}
          meses={meses}
          abierto={abierto}
          onAlternar={() => setAbierto((v) => !v)}
          onElegir={elegir}
        />
      }
      // NO «Descargar» HERE. The card carried one from 2026-11-17 until the owner removed it on
      // 2026-11-19: *«Eliminar botón "Descargar" en la sección de cierre mensual en reportes»*.
      // The month still downloads from «Descargar» in the header («Descargar cierre de …»,
      // `reportes-descargar.tsx`), which he did not ask to remove. «Ver semanas» is frame 1's.
      pie={
        <ReportesCierresSheet
          key={`${mes.year}-${mes.month}`}
          hoja="Cierre del mes"
          inicial={{
            tipo: "semanas",
            year: mes.year,
            month: mes.month,
            titulo: `Cierre de ${cierre.mes.monthName}`,
            subtitulo: mes.texto,
          }}
          country={country}
          oculto={oculto}
        >
          <BotonDelPie texto="Ver semanas" />
        </ReportesCierresSheet>
      }
    />
  );
}

export function ReportesCierreDeLaSemana({
  cierre,
  desglose,
  semana,
  country,
  oculto,
  onAlternarOculto,
}: {
  cierre: Omit<CierreDelMes, "mes">;
  desglose: DesgloseDelCierre | null;
  /** This week, Monday to today (`semanaEnCurso`). */
  semana: Tramo;
  country: string | null;
  oculto: boolean;
  onAlternarOculto: () => void;
}) {
  return (
    <TarjetaDeCierre
      titulo={semana.titulo}
      subtitulo={semana.subtitulo}
      vacio="Esta semana todavía no registraste nada."
      libros={cierre.libros}
      desglose={desglose}
      lineasSinCosto={cierre.lineasSinCosto}
      completo={cierre.completo}
      country={country}
      oculto={oculto}
      onAlternarOculto={onAlternarOculto}
      avisoDeWhatsapp={false}
      pie={
        // Frame 6: from its card the sheet lists the days only; the card above already says
        // the week's figures.
        <ReportesCierresSheet
          hoja="Cierre de la semana"
          inicial={{
            tipo: "dias",
            desde: semana.desde,
            hasta: semana.hasta,
            titulo: semana.titulo,
            subtitulo: semana.subtitulo,
            conResumen: false,
          }}
          country={country}
          oculto={oculto}
        >
          <BotonDelPie texto="Ver días" />
        </ReportesCierresSheet>
      }
    />
  );
}

export function ReportesCierreDelDia({
  cierre,
  desglose,
  ventas,
  country,
  oculto,
  onAlternarOculto,
}: {
  cierre: CierreDelDia;
  desglose: DesgloseDelCierre | null;
  ventas: FilaDelDia[];
  country: string | null;
  oculto: boolean;
  onAlternarOculto: () => void;
}) {
  return (
    <TarjetaDeCierre
      titulo="Cierre del día"
      // «Lunes 7 dic. · hasta ahora», frame 1 of 2026-12-07 (it said «7 dic. 2026» before).
      subtitulo={`${cierre.dia.nombre} · hasta ahora`}
      vacio="Hoy no registraste nada."
      libros={cierre.libros}
      desglose={desglose}
      lineasSinCosto={cierre.lineasSinCosto}
      completo={cierre.completo}
      country={country}
      oculto={oculto}
      onAlternarOculto={onAlternarOculto}
      avisoDeWhatsapp={false}
      pie={
        <ReportesVentasDelDiaSheet filas={ventas} etiqueta={cierre.dia.etiqueta} oculto={oculto}>
          <BotonDelPie texto="Ver todo" />
        </ReportesVentasDelDiaSheet>
      }
    />
  );
}

/** «Ver todo», «Ver días», «Ver semanas»: the action at the right of a close card's last line. */
function BotonDelPie({ texto, ...props }: { texto: string } & React.ComponentProps<"button">) {
  return (
    <button type="button" className="flex items-center gap-0.5 text-xs" {...props}>
      {texto}
      <ChevronRight className="size-4" aria-hidden />
    </button>
  );
}

/**
 * Frame 2: the chip «Diciembre 2026 ⌄» under the card's title, and the list it opens inside the
 * card, «en curso» on the current month and a check on the one shown.
 */
function SelectorDeMes({
  mes,
  meses,
  abierto,
  onAlternar,
  onElegir,
}: {
  mes: MesDelSelector;
  meses: MesDelSelector[];
  abierto: boolean;
  onAlternar: () => void;
  onElegir: (m: MesDelSelector) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={onAlternar}
        aria-expanded={abierto}
        className="flex w-fit items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
      >
        {mes.etiqueta}
        <ChevronDown className={cn("size-4 transition-transform", abierto && "rotate-180")} aria-hidden />
      </button>
      {abierto ? (
        // A long-lived business has many months: the list scrolls inside the card instead of
        // pushing the rest of Reportes down (DESIGN-SYSTEM.md, unbounded popovers).
        <div className="flex max-h-64 flex-col overflow-y-auto rounded-lg border">
          {meses.map((m) => {
            const elegido = m.year === mes.year && m.month === mes.month;
            return (
              <button
                key={`${m.year}-${m.month}`}
                type="button"
                onClick={() => onElegir(m)}
                className="flex items-center gap-2 border-b px-3 py-2.5 text-left text-sm last:border-b-0 active:bg-accent"
              >
                <span className={cn(elegido && "font-medium")}>{m.etiqueta}</span>
                {m.enCurso ? <span className="text-xs text-muted-foreground">en curso</span> : null}
                <span className="flex-1" />
                {elegido ? <Check className="size-4" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function TarjetaDeCierre({
  titulo,
  subtitulo,
  vacio,
  libros,
  desglose,
  lineasSinCosto,
  completo,
  country,
  oculto,
  onAlternarOculto,
  avisoDeWhatsapp,
  selector = null,
  cargando = false,
  error = null,
  pie,
}: {
  titulo: string;
  subtitulo: string;
  vacio: string;
  libros: Partial<Record<CierreLedger, LibroDelCierre>>;
  desglose: DesgloseDelCierre | null;
  lineasSinCosto: number;
  completo: boolean;
  country: string | null;
  oculto: boolean;
  onAlternarOculto: () => void;
  avisoDeWhatsapp: boolean;
  /** The month selector, between the title and the figures (frame 1). */
  selector?: React.ReactNode;
  /** A new month is loading: the figures dim instead of jumping. */
  cargando?: boolean;
  error?: string | null;
  pie: React.ReactNode;
}) {
  const conLibros = ledgersOfCountry(country).some((l) => conActividad(l, libros, desglose));

  return (
    <div className="flex flex-col gap-3 rounded-[10px] border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-sm font-medium">{titulo}</p>
          <p className="text-xs text-muted-foreground">{subtitulo}</p>
        </div>
        <BotonDelOjo oculto={oculto} onClick={onAlternarOculto} />
      </div>

      {selector}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <div className={cn("transition-opacity", cargando && "pointer-events-none opacity-40")} aria-busy={cargando}>
          <ResumenDelCierre
            libros={libros}
            desglose={desglose}
            lineasSinCosto={lineasSinCosto}
            country={country}
            oculto={oculto}
            vacio={vacio}
          />
        </div>
      )}

      {avisoDeWhatsapp && conLibros && !completo && !cargando && !error ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-500">
          <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="font-semibold">Menos del 80 % de lo vendido tiene costo.</p>
            <p>
              Esta ganancia está incompleta y no te llegará por WhatsApp. Escribe el costo en la ficha de
              cada producto.
            </p>
          </div>
        </div>
      ) : null}

      {/* The frame puts the action at the right of the card's last line. It stays even with
          nothing registered: its sheet then says so. */}
      {pie ? <div className="flex justify-end">{pie}</div> : null}
    </div>
  );
}

// A book is drawn when anything happened in it: a day of abonos only is still a day.
function conActividad(
  l: CierreLedger,
  porLibro: Partial<Record<CierreLedger, LibroDelCierre>>,
  desglose: DesgloseDelCierre | null,
): boolean {
  return (
    Number(porLibro[l]?.ventas ?? 0) > 0 || Object.values(desglose?.recuentos[l] ?? {}).some((n) => n > 0)
  );
}

/**
 * The figures of a close: «Ventas registradas» with its four types, «Ganancia estimada» and
 * «Productos vendidos sin costo». The cards draw it, and so do the week and day levels of the
 * close sheet (frames 4 and 5), so a week reads the same in its card and in its sheet.
 */
export function ResumenDelCierre({
  libros: porLibro,
  desglose,
  lineasSinCosto,
  country,
  oculto,
  vacio,
}: {
  libros: Partial<Record<CierreLedger, LibroDelCierre>>;
  desglose: DesgloseDelCierre | null;
  lineasSinCosto: number;
  country: string | null;
  oculto: boolean;
  vacio: string;
}) {
  const libros = ledgersOfCountry(country).filter((l) => conActividad(l, porLibro, desglose));
  const conVentas = libros.filter((l) => Number(porLibro[l]?.ventas ?? 0) > 0);
  const monto = (n: number, l: CierreLedger) => (oculto ? "•••••" : formatPriceAmount(n, l));

  if (libros.length === 0) return <p className="text-sm">{vacio}</p>;

  return (
    <div className="flex flex-col gap-3">
      {/* «VENTAS REGISTRADAS»: «Total vendido» first, the figure of the WhatsApp, then the
          four types. One block per book; on the web the types sit four across. */}
      <Cifra rotulo="Ventas registradas">
        <div className="flex flex-col gap-3">
          {libros.map((l) => (
            <div key={l} className="flex flex-col gap-1.5">
              <span className="flex items-center gap-1.5">
                <CurrencyFlagIcon currency={l} className="size-4 shrink-0" />
                <span className="text-xs text-muted-foreground">Total vendido</span>
                <span className="text-sm font-medium tabular-nums">{monto(Number(porLibro[l]?.vendido ?? 0), l)}</span>
                <span className="text-xs text-muted-foreground">
                  · {porLibro[l]?.ventas ?? 0} {porLibro[l]?.ventas === 1 ? "venta" : "ventas"}
                </span>
              </span>
              {desglose ? (
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  {TIPOS.map((t) => (
                    <FilaDeTipo
                      key={t.clave}
                      rotulo={t.rotulo}
                      icono={t.icono}
                      valor={monto(Number(desglose[t.monto][l] ?? 0), l)}
                      cuenta={desglose.recuentos[l]?.[t.clave] ?? 0}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </Cifra>
      {/* The profit and the products without cost, side by side from `md`. */}
      <div className="flex flex-col gap-3 md:flex-row md:gap-10">
        <Cifra rotulo="Ganancia estimada">
          {conVentas.length === 0 ? (
            <span className="text-sm text-muted-foreground">Sin ventas, sin ganancia.</span>
          ) : null}
          {conVentas.map((l) => {
            const g = porLibro[l]!.ganancia;
            // No line of this book carries a cost: the profit is unknown, not zero.
            if (porLibro[l]!.conCosto === 0) {
              return (
                <span key={l} className="flex items-center gap-1.5">
                  <CurrencyFlagIcon currency={l} className="size-4 shrink-0" />
                  <span className="text-2xl text-muted-foreground">—</span>
                </span>
              );
            }
            return (
              <span key={l} className="flex items-center gap-1.5">
                <CurrencyFlagIcon currency={l} className="size-4 shrink-0" />
                <span
                  className={cn(
                    "text-2xl tabular-nums",
                    // A loss stays red and keeps its sign: it is the figure he most needs.
                    !oculto && g < 0 ? "text-destructive" : "text-green-700 dark:text-green-500",
                  )}
                >
                  {monto(g, l)}
                </span>
              </span>
            );
          })}
        </Cifra>
        <Cifra rotulo="Productos vendidos sin costo" pie="No entran en la ganancia.">
          <span className="text-sm font-medium tabular-nums">{lineasSinCosto}</span>
        </Cifra>
      </div>
    </div>
  );
}

/** The crossed eye of the frame (node 1502:10315), the one switch that hides the amounts. */
export function BotonDelOjo({ oculto, onClick }: { oculto: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={oculto}
      aria-label={oculto ? "Mostrar importes" : "Ocultar importes"}
      className="-m-2 shrink-0 rounded-md p-2 text-muted-foreground transition-colors hover:text-foreground"
    >
      {oculto ? <Eye className="size-6" /> : <EyeOff className="size-6" />}
    </button>
  );
}

// The four types, in the order of the Transacciones legend, with the icons and colours their
// Facturación cards already use (owner's request of 2026-11-17: keep those colours).
const TIPOS = [
  {
    clave: "contado",
    monto: "ventas",
    rotulo: "De contado",
    icono: <CircleDollarSign className="size-4 text-brand-sales" aria-hidden />,
  },
  { clave: "abono", monto: "abonos", rotulo: "Abonos", icono: <IconoDeAbono className="size-4 text-sky-600" aria-hidden /> },
  { clave: "fiado", monto: "fiados", rotulo: "Fiados", icono: <IconoDeFiado className="size-4 text-destructive" aria-hidden /> },
  {
    clave: "devolucion",
    monto: "devoluciones",
    rotulo: "Devoluciones",
    icono: <Undo2 className="size-4 text-warning" aria-hidden />,
  },
] as const;

function FilaDeTipo({
  rotulo,
  icono,
  valor,
  cuenta,
}: {
  rotulo: string;
  icono: React.ReactNode;
  valor: string;
  cuenta: number;
}) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border px-2.5 py-2">
      <span className="flex items-center justify-between gap-1 text-xs text-muted-foreground">
        {rotulo}
        {icono}
      </span>
      <span className="text-sm tabular-nums">{valor}</span>
      <span className="text-xs text-muted-foreground">· {cuenta}</span>
    </div>
  );
}

function Cifra({ rotulo, pie, children }: { rotulo: string; pie?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs">{rotulo}</span>
      {children}
      {pie ? <span className="text-xs text-muted-foreground">{pie}</span> : null}
    </div>
  );
}
