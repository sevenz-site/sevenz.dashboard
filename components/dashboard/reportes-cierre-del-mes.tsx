"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, CircleDollarSign, Eye, EyeOff, TriangleAlert, Undo2 } from "lucide-react";
import { IconoDeAbono, IconoDeFiado } from "@/components/dashboard/iconos-de-movimiento";
import type { Facturacion } from "@/lib/reports/facturacion";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ReportesCierresSheet } from "@/components/dashboard/reportes-cierres-sheet";
import { cargarCierreDeMes } from "@/app/(app)/reportes/actions";
import { formatComputedAmount } from "@/lib/products/price";
import { cn } from "@/lib/utils";
import { track } from "@/lib/mixpanel";
import {
  ledgersOfCountry,
  MONTHS,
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
// CARDS AND A SHEET SINCE 2026-12-09 (frame 2560:21828): each close is a card with its title, its
// dates and what it sold, and tapping it opens its sheet with the figures on top and its list
// below. See `TarjetaDeCierre`. The month selector moved into the month's sheet.
//
// THE MONTH IS STILL WHERE THE `cierre_mensual` BUTTON LANDS. That WhatsApp («Ver mi margen»)
// carries a fixed address Meta approved, `?tab=inventario&seccion=margen`; the Reportes page
// sends that query form to Facturación's `#cierre-del-mes` (`ALIAS_DE_SECCION` in
// `lib/reports/secciones.ts`). ARRIVING THAT WAY, the month's sheet opens by itself on the last
// CLOSED month, the one the message talks about, so its figure matches; the card itself always
// shows the current month (decided on 2026-12-07 alongside his «Con el mes corriente por
// defecto», and on 2026-12-09 for the sheet, «La hoja ya abierta»).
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
// THE EYE IS THE SCREEN'S ONE SWITCH. The frame draws one per block (for the closes, one over the
// three, by the «Cierres» title); each toggles the same state that hides every amount of the
// tab, the one that existed before (not remembered between visits, on purpose: see
// `ReportesFacturacion`). The cards and their sheets obey it.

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
  abiertaAlInicio,
  deVuelta = false,
}: {
  cierre: CierreDelMes;
  desglose: DesgloseDelCierre | null;
  /** The `cierre_mensual` WhatsApp landed here: the sheet opens by itself, on the month it states. */
  abiertaAlInicio: boolean;
  /** Back from a transaction opened in this close's sheet (`vuelta=1`). */
  deVuelta?: boolean;
  /** The month of the card: always the current one. */
  mesInicial: MesDelSelector;
  /** Frame 2: from this month back to the first one with movements, newest first. */
  meses: MesDelSelector[];
  /** The month the `cierre_mensual` WhatsApp talks about: the last closed one. */
  mesDelWhatsapp: { year: number; month: number };
  country: string | null;
  oculto: boolean;
}) {
  const propios = { cierre: cierreInicial, desglose: desgloseInicial };
  // ARRIVING FROM THE `cierre_mensual` WHATSAPP («Ver mi margen») the sheet opens by itself on
  // the last CLOSED month, the one the message states, so its figure matches (owner's answer of
  // 2026-12-09, «La hoja ya abierta»). The card keeps the current month; the sheet loads that
  // one, as if it had been picked in the selector. A business younger than a month has no closed
  // month in the selector: its sheet opens on the current one.
  // NOT ON THE WAY BACK FROM A TRANSACTION (`vuelta=1`, 2026-12-11): that reopens the month the
  // sheet was on, which `onVuelta` below restores.
  const [delWhatsapp] = useState(() =>
    abiertaAlInicio && !deVuelta
      ? (meses.find((x) => x.year === mesDelWhatsapp.year && x.month === mesDelWhatsapp.month) ?? null)
      : null,
  );
  // THE MONTH OF THE SHEET, not of the card. The selector lives in the sheet since 2026-12-09
  // and the card stays on the current month: closing the sheet brings it back to it (owner's
  // answer that day, «En la hoja, vuelve a diciembre»). A past month left on the card would
  // read as this month's next to today's and this week's figures.
  const [mes, setMes] = useState(delWhatsapp ?? mesInicial);
  const [datos, setDatos] = useState(propios);
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(delWhatsapp !== null);
  const [error, setError] = useState<string | null>(null);
  // Only the last month tapped is drawn: an earlier answer arriving late is dropped.
  const pedido = useRef(0);

  // The answer for month `m`, unless another month was asked for since (or the sheet closed).
  function traer(m: MesDelSelector) {
    const yo = ++pedido.current;
    return cargarCierreDeMes(m.year, m.month).then((r) => ({ r, vigente: yo === pedido.current }));
  }
  function poner({ r, vigente }: Awaited<ReturnType<typeof traer>>) {
    if (!vigente) return;
    setCargando(false);
    if (r.ok) setDatos({ cierre: r.cierre, desglose: r.desglose });
    else setError(r.error);
  }

  function elegir(m: MesDelSelector) {
    setAbierto(false);
    if (m.year === mes.year && m.month === mes.month) return;
    setMes(m);
    setError(null);
    // The same question as the sheet's levels (`reportes-cierres-sheet.tsx`): a past month
    // picked here is the first step back in time. Browser gesture: a floor.
    track("Report Close Level Opened", { level: "month", source: "month_selector", current: m.enCurso });
    setCargando(true);
    traer(m)
      .then(poner)
      .catch(() => {
        setCargando(false);
        setError("No pudimos cargar este cierre. Inténtalo otra vez.");
      });
  }

  useEffect(() => {
    if (!delWhatsapp) return;
    traer(delWhatsapp)
      .then(poner)
      .catch(() => {
        setCargando(false);
        setError("No pudimos cargar este cierre. Inténtalo otra vez.");
      });
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back from a transaction: the month the sheet was on, loaded as if picked in the selector but
  // without counting it as a pick.
  function alVolver(m: { year: number; month: number }) {
    const elegido = meses.find((x) => x.year === m.year && x.month === m.month);
    if (!elegido || (elegido.year === mes.year && elegido.month === mes.month)) return;
    setMes(elegido);
    setCargando(true);
    traer(elegido)
      .then(poner)
      .catch(() => {
        setCargando(false);
        setError("No pudimos cargar este cierre. Inténtalo otra vez.");
      });
  }

  function alCerrar(abierta: boolean) {
    if (abierta) return;
    pedido.current++;
    setMes(mesInicial);
    setDatos(propios);
    setAbierto(false);
    setCargando(false);
    setError(null);
  }

  const { cierre, desglose } = datos;
  // THE TITLE AND THE EMPTY LINE NAME THE SELECTED MONTH, not the loaded one: while November
  // loads, the data is still December's, and the card said «Cierre de noviembre» over «En
  // diciembre no registraste nada» (seen by the owner on 2026-12-08).
  const nombreDelMes = MONTHS[mes.month - 1];
  const esElDelWhatsapp = mes.year === mesDelWhatsapp.year && mes.month === mesDelWhatsapp.month;
  const conLibros = ledgersOfCountry(country).some((l) => conActividad(l, cierre.libros, desglose));

  return (
    <ReportesCierresSheet
      hoja="Cierre del mes"
      inicial={{
        tipo: "semanas",
        year: mes.year,
        month: mes.month,
        titulo: `Cierre de ${nombreDelMes}`,
        subtitulo: mes.texto,
      }}
      raiz={
        <div className="flex flex-col gap-3">
          <SelectorDeMes
            mes={mes}
            meses={meses}
            abierto={abierto}
            onAlternar={() => setAbierto((v) => !v)}
            onElegir={elegir}
          />
          <CifrasDelCierre
            libros={cierre.libros}
            desglose={desglose}
            lineasSinCosto={cierre.lineasSinCosto}
            country={country}
            oculto={oculto}
            vacio={mes.enCurso ? `En ${nombreDelMes} todavía no registraste nada.` : `En ${nombreDelMes} no registraste nada.`}
            cargando={cargando}
            error={error}
          />
          {/* BELOW 80 % OF LINES WITH A COST, the WhatsApp does not go (spec of `cierre_mensual`).
              Only on the month that WhatsApp is about: the warning promises nothing for the others. */}
          {esElDelWhatsapp && conLibros && !cierre.completo && !cargando && !error ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-500">
              <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="font-semibold">Menos del 80 % de lo vendido tiene costo.</p>
                <p>
                  Esta ganancia está incompleta y no te llegará por WhatsApp. Escribe el costo en la ficha
                  de cada producto.
                </p>
              </div>
            </div>
          ) : null}
        </div>
      }
      country={country}
      oculto={oculto}
      abiertaAlInicio={abiertaAlInicio}
      deVuelta={deVuelta}
      onVuelta={alVolver}
      onOpenChange={alCerrar}
    >
      {/* NO «Descargar» HERE. The card carried one from 2026-11-17 until the owner removed it on
          2026-11-19: *«Eliminar botón "Descargar" en la sección de cierre mensual en reportes»*.
          The month still downloads from «Descargar» in the header («Descargar cierre de …»,
          `reportes-descargar.tsx`), which he did not ask to remove. */}
      <TarjetaDeCierre
        // The card is always the current month: frame 2560:21828, «Del 1 al 9 dic. · hasta
        // ahora. Ya descuenta las devoluciones», without the final full stop the card had.
        titulo={`Cierre de ${MONTHS[mesInicial.month - 1]}`}
        subtitulo={`${mesInicial.texto}. Ya descuenta las devoluciones`}
        libros={cierreInicial.libros}
        desglose={desgloseInicial}
        country={country}
        oculto={oculto}
      />
    </ReportesCierresSheet>
  );
}

export function ReportesCierreDeLaSemana({
  cierre,
  desglose,
  semana,
  country,
  oculto,
  abiertaAlInicio,
  deVuelta = false,
}: {
  cierre: Omit<CierreDelMes, "mes">;
  desglose: DesgloseDelCierre | null;
  abiertaAlInicio: boolean;
  /** Back from a transaction opened in this close's sheet (`vuelta=1`). */
  deVuelta?: boolean;
  /** This week, Monday to today (`semanaEnCurso`). */
  semana: Tramo;
  country: string | null;
  oculto: boolean;
}) {
  return (
    <ReportesCierresSheet
      hoja="Cierre de la semana"
      // Frame 6: the week's days. Their figures come from the card (`raiz`), so the level does
      // not load them again.
      inicial={{
        tipo: "dias",
        desde: semana.desde,
        hasta: semana.hasta,
        titulo: semana.titulo,
        subtitulo: semana.subtitulo,
        conResumen: false,
      }}
      raiz={
        <CifrasDelCierre
          libros={cierre.libros}
          desglose={desglose}
          lineasSinCosto={cierre.lineasSinCosto}
          country={country}
          oculto={oculto}
          vacio="Esta semana todavía no registraste nada."
        />
      }
      country={country}
      oculto={oculto}
      abiertaAlInicio={abiertaAlInicio}
      deVuelta={deVuelta}
    >
      <TarjetaDeCierre
        titulo={semana.titulo}
        subtitulo={semana.subtitulo}
        libros={cierre.libros}
        desglose={desglose}
        country={country}
        oculto={oculto}
      />
    </ReportesCierresSheet>
  );
}

export function ReportesCierreDelDia({
  cierre,
  desglose,
  ventas,
  country,
  oculto,
  abiertaAlInicio,
  deVuelta = false,
}: {
  abiertaAlInicio: boolean;
  /** Back from a transaction opened in this close's sheet (`vuelta=1`). */
  deVuelta?: boolean;
  cierre: CierreDelDia;
  desglose: DesgloseDelCierre | null;
  ventas: FilaDelDia[];
  country: string | null;
  oculto: boolean;
}) {
  // «Miércoles 9 dic. · hasta ahora», frames 1 of 2026-12-07 and 2560:21828.
  const subtitulo = `${cierre.dia.nombre} · hasta ahora`;
  return (
    <ReportesCierresSheet
      hoja="Cierre del día"
      // Today's transactions, the rows «Ver todo» listed until 2026-12-09, under the figures.
      inicial={{ tipo: "hoy", filas: ventas, titulo: "Cierre del día", subtitulo }}
      raiz={
        <CifrasDelCierre
          libros={cierre.libros}
          desglose={desglose}
          lineasSinCosto={cierre.lineasSinCosto}
          country={country}
          oculto={oculto}
          vacio="Hoy no registraste nada."
        />
      }
      country={country}
      oculto={oculto}
      abiertaAlInicio={abiertaAlInicio}
      deVuelta={deVuelta}
    >
      <TarjetaDeCierre
        titulo="Cierre del día"
        subtitulo={subtitulo}
        libros={cierre.libros}
        desglose={desglose}
        country={country}
        oculto={oculto}
      />
    </ReportesCierresSheet>
  );
}

/**
 * Frame 2: the chip «Diciembre 2026 ⌄», and the list it opens, «en curso» on the current month
 * and a check on the one shown. In the month's sheet since 2026-12-09, above its figures.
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
        // A long-lived business has many months: the list scrolls inside its box instead of
        // pushing the rest of the sheet down (DESIGN-SYSTEM.md, unbounded popovers).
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

/**
 * A CLOSE IS A CARD THAT OPENS ITS SHEET — owner's request of 2026-12-09, frame 2560:21828:
 * *«serán cards con información precisa, al seleccionarlas abrirá sheet con las métricas…»*. It
 * replaces the accordion of 2026-12-08 (*«Todos los cierres deben ser accordiones»*): the card
 * keeps what a closed accordion showed —title, dates, «Total vendido» of each book with how
 * many sales— and everything the open one unfolded moved to the top of the sheet.
 *
 * THE EYE LEFT THE CARD for the «Cierres» title above the three (same frame). It is still the
 * screen's one switch, and the sheets obey it.
 *
 * `props` carries what `SheetTrigger asChild` hands down: the tap that opens the sheet, its
 * ARIA state and its ref.
 */
function TarjetaDeCierre({
  titulo,
  subtitulo,
  libros,
  desglose,
  country,
  oculto,
  ...props
}: {
  titulo: string;
  subtitulo: string;
  libros: Partial<Record<CierreLedger, LibroDelCierre>>;
  desglose: DesgloseDelCierre | null;
  country: string | null;
  oculto: boolean;
} & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      className="flex h-full w-full items-center gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors active:bg-accent"
      {...props}
    >
      {/* ON THE WEB THE THREE SHARE A ROW (`h-full` evens their heights), so the text starts at the
          top: centred, the three titles sat at three different heights. The frame, drawn for
          the phone, centres it, and the phone still does. */}
      <span className="flex min-w-0 flex-1 flex-col gap-1 md:self-start">
        <span className="text-sm font-medium">{titulo}</span>
        <span className="text-xs text-muted-foreground">{subtitulo}</span>
        <TotalVendido libros={libros} desglose={desglose} country={country} oculto={oculto} />
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}

/**
 * The top of a close's sheet: its figures, or while another month loads its skeleton, or the
 * error. THE OLD FIGURES ARE NOT SHOWN WHILE A MONTH LOADS: dimmed, they still read as the new
 * month's, and on 2026-12-08 the owner saw «Cierre de noviembre» above «En diciembre no
 * registraste nada» for a second.
 */
function CifrasDelCierre({
  cargando = false,
  error = null,
  ...resumen
}: React.ComponentProps<typeof ResumenDelCierre> & { cargando?: boolean; error?: string | null }) {
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (cargando) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        <span className="sr-only">Cargando…</span>
        <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
        <div className="h-16 animate-pulse rounded-lg bg-muted" />
        <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
      </div>
    );
  }
  return <ResumenDelCierre {...resumen} />;
}

/**
 * The card's money line: «Total vendido» of each book that sold, with its flag and how many
 * sales, one line per book (frame 2560:21828 draws one). The same figure as the first line of
 * the sheet's figures, from the same data.
 */
function TotalVendido({
  libros: porLibro,
  desglose,
  country,
  oculto,
}: {
  libros: Partial<Record<CierreLedger, LibroDelCierre>>;
  desglose: DesgloseDelCierre | null;
  country: string | null;
  oculto: boolean;
}) {
  const usdEur = useUsdEurDecimals();
  const conVentas = ledgersOfCountry(country).filter((l) => Number(porLibro[l]?.ventas ?? 0) > 0);
  if (conVentas.length === 0) {
    const algo = ledgersOfCountry(country).some((l) => conActividad(l, porLibro, desglose));
    return <span className="text-xs text-muted-foreground">{algo ? "Sin ventas" : "Sin movimientos"}</span>;
  }
  return (
    <span className="flex flex-col gap-1">
      {conVentas.map((l) => (
        <span key={l} className="flex items-center gap-1.5">
          <CurrencyFlagIcon currency={l} className="size-4 shrink-0" />
          <span className="text-sm font-medium tabular-nums">
            {oculto ? "•••••" : formatComputedAmount(Number(porLibro[l]?.vendido ?? 0), l, usdEur)}
          </span>
          <span className="text-xs text-muted-foreground">
            · {porLibro[l]?.ventas} {porLibro[l]?.ventas === 1 ? "venta" : "ventas"}
          </span>
        </span>
      ))}
    </span>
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
  const usdEur = useUsdEurDecimals();
  const libros = ledgersOfCountry(country).filter((l) => conActividad(l, porLibro, desglose));
  const conVentas = libros.filter((l) => Number(porLibro[l]?.ventas ?? 0) > 0);
  const monto = (n: number, l: CierreLedger) => (oculto ? "•••••" : formatComputedAmount(n, l, usdEur));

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
