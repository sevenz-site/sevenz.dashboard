import type { UsdEurDecimals } from "@/lib/money/decimals";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllByIds, readAllPages } from "@/lib/supabase/read-all";
import { cargarDineroDeApartados } from "@/lib/reports/dinero-de-apartados";
import {
  MONTHS,
  MONTHS_SHORT,
  calcularCierre,
  devolucionDesdeFila,
  fechaLocal,
  ledgersOfCountry,
  lineaDesdeFila,
  offsetOf,
  startOfMonthUtc,
  weekdayName,
  type CierreDelMes,
  type CierreLedger,
  type DevolucionDelCierre,
  type LineaDelCierre,
  type MesCerrado,
} from "@/lib/reports/cierre-del-mes";

// THE CLOSE OF A WEEK, OF ANY MONTH, AND OF ANY PAST DAY.
//
// Owner's request of 2026-12-07: «agregar cierre de semana y al abrir cierre de la semana se
// pueden ver todos los cierres por día y sus transacciones, así como al abrir el cierre del mes
// se pueden ver todos los cierres por semana y a su vez al abrir una semana permite ver el
// cierre de cada día y sus transacciones». Frames: section 2510:1206, approved the same day.
//
// HIS DECISIONS OF 2026-12-07, before any of this was written:
//   - The week card is «Esta semana hasta hoy», Monday to Sunday at the business.
//   - Any month can be picked, the current one included, and the current one is the default.
//   - A week that crosses two months is CLIPPED to the month inside the month's sheet
//     («Recortada al mes»): «Semana 1» of December 2026 is Tuesday 1 to Sunday 6.
//
// SAME ARITHMETIC AS THE DAY AND MONTH CARDS. Every figure here ends in `calcularCierre`, fed by
// the same row readers as `cargarCierreDelMes`. A month's weeks and a week's days are the SAME
// rows read once and split by instant, so the weeks of a month add up to the month, and a day
// cannot say something its week does not.
//
// DAYS THAT HAVE NOT HAPPENED ARE NOT LISTED (frame 6, «Los días que todavía no llegan no
// salen»): a current week stops at today, and so does a current month's last week.

const DAY_MS = 86_400_000;

/** A calendar date at the business as a whole number: days since 1970-01-01. */
type Dia = number;

function dia(year: number, month: number, day: number): Dia {
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function partes(n: Dia) {
  const d = new Date(n * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

/** «2026-12-07». What the browser sends back to open a week or a day. */
export function isoDeDia(n: Dia): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

/** The day of an ISO date, or null when it is not one (it comes from the browser). */
export function diaDeIso(s: unknown): Dia | null {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  const n = dia(y, m, d);
  return isoDeDia(n) === s ? n : null;
}

export function hoyComoDia(now: Date, country: string | null): Dia {
  const f = fechaLocal(now, country);
  return dia(f.year, f.month, f.day);
}

function inicioUtc(n: Dia, country: string | null): string {
  return new Date(n * DAY_MS - offsetOf(country) * 3_600_000).toISOString();
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «Lunes 7 dic.» */
export function nombreDeDia(n: Dia): string {
  const p = partes(n);
  return `${capital(weekdayName(p.year, p.month, p.day))} ${p.day} ${MONTHS_SHORT[p.month - 1]}`;
}

/**
 * «Del martes 1 al domingo 6 dic.», «Del lunes 30 nov. al domingo 6 dic.», or for one day
 * «Lunes 7 dic.». Without the weekday, the month card's shape: «Del 1 al 7 dic.».
 */
export function textoDeDias(a: Dia, b: Dia, conDiaDeLaSemana = true): string {
  const pa = partes(a);
  const pb = partes(b);
  if (a === b) return conDiaDeLaSemana ? nombreDeDia(a) : `${pa.day} ${MONTHS_SHORT[pa.month - 1]}`;
  const d = (p: ReturnType<typeof partes>) =>
    conDiaDeLaSemana ? `${weekdayName(p.year, p.month, p.day)} ${p.day}` : `${p.day}`;
  const mesDeA = pa.month === pb.month && pa.year === pb.year ? "" : ` ${MONTHS_SHORT[pa.month - 1]}`;
  return `Del ${d(pa)}${mesDeA} al ${d(pb)} ${MONTHS_SHORT[pb.month - 1]}`;
}

/** A span of whole days at the business, both ends included, as the sheets draw it. */
export type Tramo = {
  /** ISO dates, both included. */
  desde: string;
  hasta: string;
  desdeUtc: string;
  hastaExclusivoUtc: string;
  titulo: string;
  subtitulo: string;
  /** Today falls inside it: its figures still move. */
  enCurso: boolean;
};

function tramo(a: Dia, b: Dia, country: string | null, titulo: string, subtitulo: string, enCurso: boolean): Tramo {
  return {
    desde: isoDeDia(a),
    hasta: isoDeDia(b),
    desdeUtc: inicioUtc(a, country),
    hastaExclusivoUtc: inicioUtc(b + 1, country),
    titulo,
    subtitulo,
    enCurso,
  };
}

/**
 * THIS WEEK, Monday to today («Esta semana hasta hoy», 2026-12-07). Its subtitle names the
 * whole week, Monday to Sunday, as frame 1 does; its figures stop at today, which is all there is.
 */
export function semanaEnCurso(now: Date, country: string | null): Tramo {
  const hoy = hoyComoDia(now, country);
  const lunes = hoy - ((partes(hoy).weekday + 6) % 7);
  return tramo(lunes, hoy, country, "Cierre de la semana", `${textoDeDias(lunes, lunes + 6)} · hasta ahora`, true);
}

/** Any month as a span. The current one too: what has not happened has no rows. */
export function mesDelNegocio(year: number, month: number, country: string | null): MesCerrado {
  const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
  return {
    year,
    month,
    monthName: MONTHS[month - 1],
    desdeUtc: startOfMonthUtc(year, month, country).toISOString(),
    hastaExclusivoUtc: startOfMonthUtc(next.y, next.m, country).toISOString(),
  };
}

function ultimoDiaDelMes(year: number, month: number): Dia {
  return month === 12 ? dia(year + 1, 1, 1) - 1 : dia(year, month + 1, 1) - 1;
}

/** Whether the month is the one today falls in. */
export function esMesEnCurso(year: number, month: number, now: Date, country: string | null): boolean {
  const f = fechaLocal(now, country);
  return f.year === year && f.month === month;
}

/**
 * The month's span in words: «Del 1 al 7 dic. · hasta ahora» while it runs, «El mes completo»
 * once it closed (frames 1, 2 and 3).
 */
export function textoDelMes(year: number, month: number, now: Date, country: string | null): string {
  if (!esMesEnCurso(year, month, now, country)) return "El mes completo";
  return `${textoDeDias(dia(year, month, 1), hoyComoDia(now, country), false)} · hasta ahora`;
}

/**
 * The month's weeks, Monday to Sunday CLIPPED to the month («Recortada al mes») and to today,
 * oldest first as frame 3 lists them. «Semana 1» is the one holding the 1st, however short.
 */
export function semanasDelMes(year: number, month: number, now: Date, country: string | null): Tramo[] {
  const hoy = hoyComoDia(now, country);
  const fin = Math.min(ultimoDiaDelMes(year, month), hoy);
  const semanas: Tramo[] = [];
  for (let a = dia(year, month, 1), k = 1; a <= fin; k += 1) {
    const domingo = a + ((7 - partes(a).weekday) % 7);
    const b = Math.min(domingo, fin);
    const enCurso = b === hoy;
    semanas.push(tramo(a, b, country, `Semana ${k}`, `${textoDeDias(a, b)}${enCurso ? " · hasta ahora" : ""}`, enCurso));
    a = domingo + 1;
  }
  return semanas;
}

/**
 * The days of a span up to today, oldest first (frames 4 and 6). A day's subtitle is what its
 * own sheet says under the title: «Hoy, hasta ahora» or «El día completo».
 */
export function diasDelTramo(desde: Dia, hasta: Dia, now: Date, country: string | null): Tramo[] {
  const hoy = hoyComoDia(now, country);
  const dias: Tramo[] = [];
  for (let n = desde; n <= Math.min(hasta, hoy); n += 1) {
    const esHoy = n === hoy;
    dias.push(tramo(n, n, country, nombreDeDia(n), esHoy ? "Hoy, hasta ahora" : "El día completo", esHoy));
  }
  return dias;
}

/** One day as a span, for its own sheet. */
export function tramoDeDia(n: Dia, now: Date, country: string | null): Tramo {
  const esHoy = n === hoyComoDia(now, country);
  return tramo(n, n, country, nombreDeDia(n), esHoy ? "Hoy, hasta ahora" : "El día completo", esHoy);
}

// ── THE MONTHS THE SELECTOR OFFERS ──────────────────────────────────────────────────────────
//
// Frame 2: «de este mes hacia atrás, hasta el primero con movimientos». The first is the
// oldest sale or movement of the business, whichever came first: an old debt imported from a
// notebook can be older than any sale, and its month has a close too (its fiados and abonos).

export type MesDelSelector = {
  year: number;
  month: number;
  /** «Diciembre 2026», the selector's chip and row. */
  etiqueta: string;
  /** «Del 1 al 7 dic. · hasta ahora» or «El mes completo» (`textoDelMes`). */
  texto: string;
  enCurso: boolean;
};

/** One month as the selector shows it. Built on the server, so the client never computes «hoy». */
export function mesDelSelector(year: number, month: number, now: Date, country: string | null): MesDelSelector {
  return {
    year,
    month,
    etiqueta: `${capital(MONTHS[month - 1])} ${year}`,
    texto: textoDelMes(year, month, now, country),
    enCurso: esMesEnCurso(year, month, now, country),
  };
}

/** Never more than this many months in the list: five years of a bodega is already a long scroll. */
const MAX_MESES = 60;

export async function primerInstanteConMovimientos(
  supabase: SupabaseClient,
  ownerId: string,
): Promise<string | null> {
  const [venta, movimiento] = await Promise.all([
    supabase
      .from("sales")
      .select("created_at")
      .eq("owner_id", ownerId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
    // `movements` carries no `owner_id`: the owner is reached through its client (`!inner`).
    supabase
      .from("movements")
      .select("created_at, clients!inner(owner_id)")
      .eq("clients.owner_id", ownerId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);
  const fechas = [venta.data?.created_at, movimiento.data?.created_at].filter(
    (x): x is string => typeof x === "string",
  );
  return fechas.length ? fechas.sort()[0] : null;
}

/** From the current month back to the first one with movements, newest first. */
export function mesesDelSelector(primero: string | null, now: Date, country: string | null): MesDelSelector[] {
  const hoy = fechaLocal(now, country);
  const desde = primero ? fechaLocal(new Date(primero), country) : hoy;
  const meses: MesDelSelector[] = [];
  let y = hoy.year;
  let m = hoy.month;
  while (meses.length < MAX_MESES) {
    meses.push(mesDelSelector(y, m, now, country));
    if (y < desde.year || (y === desde.year && m <= desde.month)) break;
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return meses;
}

// ── READING A SPAN ONCE, AND SPLITTING IT ───────────────────────────────────────────────────

type ConInstante<T> = T & { cuando: number };

export type FilasDelTramo = {
  lineas: ConInstante<LineaDelCierre>[];
  devoluciones: ConInstante<DevolucionDelCierre>[];
  /** Instants of the abonos and fiados: a day of abonos only is a day with movements. */
  movimientos: number[];
};

/**
 * Every row of a span, read WITH THE OWNER'S CLIENT and `owner_id` filtered explicitly, the
 * same queries as `cargarCierreDelMes` plus each row's instant. Every row, not the first 1,000.
 */
export async function leerTramo(
  supabase: SupabaseClient,
  ownerId: string,
  desdeUtc: string,
  hastaExclusivoUtc: string,
): Promise<FilasDelTramo> {
  const [ventas, devueltas, movimientos, dineroApartados] = await Promise.all([
    readAllPages<{ id: string; created_at: string }>((from, to) =>
      supabase
        .from("sales")
        .select("id, created_at", { count: "exact" })
        .eq("owner_id", ownerId)
        .is("deleted_at", null)
        .gte("created_at", desdeUtc)
        .lt("created_at", hastaExclusivoUtc)
        .order("id")
        .range(from, to),
    ),
    readAllPages<Record<string, unknown>>((from, to) =>
      supabase
        .from("sale_returns")
        .select("id, created_at, currency, quantity, unit_price, amount, sale_lines(unit_cost)", { count: "exact" })
        .eq("owner_id", ownerId)
        .is("deleted_at", null)
        .gte("created_at", desdeUtc)
        .lt("created_at", hastaExclusivoUtc)
        .order("id")
        .range(from, to),
    ),
    readAllPages<{ id: string; created_at: string }>((from, to) =>
      supabase
        .from("movements")
        .select("id, created_at, clients!inner(owner_id)", { count: "exact" })
        .eq("clients.owner_id", ownerId)
        .in("type", ["payment", "charge"])
        .is("deleted_at", null)
        .gte("created_at", desdeUtc)
        .lt("created_at", hastaExclusivoUtc)
        .order("id")
        .range(from, to),
    ),
    // A day whose only income was a layaway payment (or a refund) had movement too (CT-186,
    // 2026-12-08): without this it would read «Sin movimientos» with money in its «Abonos».
    cargarDineroDeApartados(supabase, {
      ownerId,
      desdeIso: desdeUtc,
      hastaIso: new Date(Date.parse(hastaExclusivoUtc) - 1).toISOString(),
    }),
  ]);

  const cuandoDeVenta = new Map(ventas.map((v) => [v.id, Date.parse(v.created_at)]));
  const filas = ventas.length
    ? await readAllByIds<Record<string, unknown>>(
        ventas.map((v) => v.id),
        (batch, from, to) =>
          supabase
            .from("sale_lines")
            .select("id, sale_id, currency, quantity, unit_price, unit_cost, commission", { count: "exact" })
            .in("sale_id", batch)
            .order("id")
            .range(from, to),
      )
    : [];

  return {
    lineas: filas.map((l) => ({ ...lineaDesdeFila(l), cuando: cuandoDeVenta.get(l.sale_id as string) ?? 0 })),
    devoluciones: devueltas.map((d) => {
      // PostgREST hands the embedded line back as an object or a one-row list.
      const linea = (Array.isArray(d.sale_lines) ? d.sale_lines[0] : d.sale_lines) as
        | { unit_cost: number | string | null }
        | null;
      return { ...devolucionDesdeFila(d, linea?.unit_cost ?? null), cuando: Date.parse(d.created_at as string) };
    }),
    movimientos: [
      ...movimientos.map((m) => Date.parse(m.created_at)),
      ...dineroApartados.map((d) => Date.parse(d.createdAt)),
    ],
  };
}

export type ResumenDelTramo = Omit<CierreDelMes, "mes"> & {
  /** Anything happened: a sale, a return, an abono or a fiado. False draws «Sin movimientos». */
  actividad: boolean;
};

/** The close of a sub-span of rows already read. Same `calcularCierre` as every card. */
export function resumirTramo(
  filas: FilasDelTramo,
  country: string | null,
  desdeUtc: string,
  hastaExclusivoUtc: string, usdEur: UsdEurDecimals,
): ResumenDelTramo {
  const a = Date.parse(desdeUtc);
  const b = Date.parse(hastaExclusivoUtc);
  const dentro = (t: number) => t >= a && t < b;
  const devoluciones = filas.devoluciones.filter((d) => dentro(d.cuando));
  // The month fields are not read by `calcularCierre`; they are filled so the type holds.
  const { mes: _mes, ...resto } = calcularCierre(
    { year: 0, month: 1, monthName: "", desdeUtc, hastaExclusivoUtc },
    country,
    filas.lineas.filter((l) => dentro(l.cuando)),
    devoluciones, usdEur,
  );
  void _mes;
  return { ...resto, actividad: resto.lineas > 0 || devoluciones.length > 0 || filas.movimientos.some(dentro) };
}

/** A row of a close sheet: a week or a day, with what was sold in each book. */
export type FilaDeTramo = {
  tramo: Tramo;
  libros: { libro: CierreLedger; vendido: number; ventas: number }[];
  actividad: boolean;
};

export function filasDeTramos(
  filas: FilasDelTramo,
  tramos: Tramo[],
  country: string | null, usdEur: UsdEurDecimals,
): FilaDeTramo[] {
  return tramos.map((t) => {
    const r = resumirTramo(filas, country, t.desdeUtc, t.hastaExclusivoUtc, usdEur);
    return {
      tramo: t,
      libros: ledgersOfCountry(country)
        .filter((l) => (r.libros[l]?.ventas ?? 0) > 0)
        .map((l) => ({ libro: l, vendido: r.libros[l]!.vendido, ventas: r.libros[l]!.ventas })),
      actividad: r.actividad,
    };
  });
}

export { dia as diaDeFecha };
