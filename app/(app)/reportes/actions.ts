"use server";

import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { trackServer } from "@/lib/mixpanel-server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { assistantDay } from "@/lib/reports/assistant/day";
import { hasUnreadAssistantNote } from "@/lib/reports/assistant/unread";
import { cargarFacturacion, type Facturacion } from "@/lib/reports/facturacion";
import {
  cargarCierreDelMes,
  cargarVentasDelDia,
  diaDelNegocio,
  fechaLocal,
  type CierreDelMes,
  type FilaDelDia,
} from "@/lib/reports/cierre-del-mes";
import {
  diaDeIso,
  diasDelTramo,
  filasDeTramos,
  hoyComoDia,
  leerTramo,
  mesDelNegocio,
  resumirTramo,
  semanasDelMes,
  type FilaDeTramo,
  type ResumenDelTramo,
} from "@/lib/reports/cierres-por-tramo";

// EL UMBRAL DE «POR AGOTARSE».
//
// Decisión del dueño el 2026-10-27: arranca en 5 y es ajustable, *«para que lo
// muevas si no te sirve»*. La tercera opción que se le ofreció --un umbral por
// producto, la harina a 20 y el detergente a 2-- es más fiel a una bodega de
// verdad y cuesta un campo más en un formulario que ya es largo; si algún día
// hace falta, se añade al lado y este pasa a ser el valor por defecto.
//
// CERO ES UNA RESPUESTA VÁLIDA: «no me avises». No es «sin configurar».
const TOPE = 10000;

export async function guardarUmbralDeStock(
  valor: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Tu sesión se cerró. Vuelve a entrar." };

  // SE VALIDA AQUÍ ADEMÁS DE EN LA BASE. La restricción de la tabla es el
  // respaldo; esto es lo que convierte un número imposible en una frase que el
  // tendero entiende en vez de en un error de Postgres.
  if (!Number.isFinite(valor) || !Number.isInteger(valor) || valor < 0 || valor > TOPE) {
    return { ok: false, error: `Escribe un número entero entre 0 y ${TOPE}.` };
  }

  // `.eq("id", user.id)` AUNQUE SOLO HAYA UNA FILA POSIBLE: es la regla de
  // `CLAUDE.md` sobre comprobar la propiedad en código y no fiarlo todo a RLS.
  const { error } = await supabase
    .from("owners")
    .update({ low_stock_threshold: valor })
    .eq("id", user.id);
  if (error) {
    console.error("[guardarUmbralDeStock]", error);
    return { ok: false, error: "No pudimos guardar el aviso. Inténtalo otra vez." };
  }

  revalidatePath("/reportes");
  // DO THEY ADJUST «POR AGOTARSE»? If nobody does, the default is doing its job. Filed
  // under the owner.
  trackServer("Stock Threshold Changed", user.id, { threshold: valor }, user.email);
  return { ok: true };
}

// ═══════════════════════════════════════════════════════════════════════
// EL PULGAR DEL ASISTENTE
//
// La nota la escribe el servidor con la clave de servicio; lo único que la
// sesión del tendero puede cambiar es esta columna, y la política de RLS de la
// migración `165` está escrita para eso.
// ═══════════════════════════════════════════════════════════════════════

export async function calificarAsistente(
  rating: "useful" | "not_useful",
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Tu sesión se cerró. Vuelve a entrar." };

  if (rating !== "useful" && rating !== "not_useful") {
    return { ok: false, error: "Calificación no válida." };
  }

  // `.eq("owner_id", user.id)` AUNQUE LA POLÍTICA YA LO HAGA: es la regla de
  // `CLAUDE.md` sobre comprobar la propiedad en código. RLS es el respaldo, no
  // la única línea de defensa.
  //
  // Y LA FECHA SE CALCULA AQUÍ, no llega del navegador: un `day` que mandara
  // el cliente dejaría calificar la nota de cualquier otro día.
  // The same day the note was written under (Venezuela's, since 2026-11-25).
  const hoy = assistantDay();
  const { error } = await supabase
    .from("report_assistant_notes")
    .update({ rating })
    .eq("owner_id", user.id)
    .eq("day", hoy);
  if (error) {
    console.error("[calificarAsistente]", error);
    return { ok: false, error: "No pudimos guardar tu respuesta." };
  }
  return { ok: true };
}

// ═══════════════════════════════════════════════════════════════════════
// THE CLOSES OF ANY MONTH, WEEK AND DAY (owner's request of 2026-12-07)
//
// What the month selector and the three levels of the close sheet load when they open: the
// month card's figures, a month's weeks, a week's days, a day's transactions. Lazily, so
// Reportes does not read every day of a month to draw three cards.
//
// NOTHING FROM THE BROWSER NAMES AN OWNER. Each action takes dates only and reads the owner
// from the session, filtering `owner_id` explicitly on every query (CLAUDE.md), so another
// business's dates are only dates. The dates are validated and clipped to today here: a span
// typed by hand cannot reach into the future or across more than a week.
// ═══════════════════════════════════════════════════════════════════════

type DesgloseDeTramo = Pick<Facturacion, "ventas" | "abonos" | "fiados" | "devoluciones" | "recuentos">;
type Fallo = { ok: false; error: string };
const NO_CARGA: Fallo = { ok: false, error: "No pudimos cargar este cierre. Inténtalo otra vez." };

async function sesionDelCierre() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: owner } = await supabase.from("owners").select("country").eq("id", user.id).maybeSingle();
  const country = (owner?.country as string | null) ?? null;
  if (!country) return null;
  return { supabase, ownerId: user.id, country };
}

// The four types of a span: the Facturación cards' own arithmetic, as the page does for its
// cards (`desgloseDe` in `page.tsx`). Only the fields the close draws travel to the browser.
async function desgloseDelTramo(
  s: NonNullable<Awaited<ReturnType<typeof sesionDelCierre>>>,
  desdeUtc: string,
  hastaExclusivoUtc: string,
): Promise<DesgloseDeTramo | null> {
  try {
    const f = await cargarFacturacion({
      supabase: s.supabase,
      ownerId: s.ownerId,
      rango: { desde: new Date(desdeUtc), hasta: new Date(new Date(hastaExclusivoUtc).getTime() - 1) },
      dosLibros: s.country === "VE",
      soloTransacciones: true,
    });
    return { ventas: f.ventas, abonos: f.abonos, fiados: f.fiados, devoluciones: f.devoluciones, recuentos: f.recuentos };
  } catch (e) {
    console.error("[cierre] desglose:", e instanceof Error ? e.message : e);
    return null;
  }
}

function mesValido(year: unknown, month: unknown, now: Date, country: string): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month)) return false;
  const y = year as number;
  const m = month as number;
  if (y < 2020 || m < 1 || m > 12) return false;
  const hoy = fechaLocal(now, country);
  return y < hoy.year || (y === hoy.year && m <= hoy.month);
}

/** The month card's figures for the month picked in its selector. */
export async function cargarCierreDeMes(
  year: number,
  month: number,
): Promise<{ ok: true; cierre: CierreDelMes; desglose: DesgloseDeTramo | null } | Fallo> {
  const s = await sesionDelCierre();
  if (!s) return { ok: false, error: "Tu sesión se cerró. Vuelve a entrar." };
  const usdEur = await ownerUsdEurDecimals(s.supabase, s.ownerId);
  const ahora = new Date();
  if (!mesValido(year, month, ahora, s.country)) return NO_CARGA;
  const mes = mesDelNegocio(year, month, s.country);
  try {
    const [cierre, desglose] = await Promise.all([
      cargarCierreDelMes(s.supabase, s.ownerId, s.country, mes, usdEur),
      desgloseDelTramo(s, mes.desdeUtc, mes.hastaExclusivoUtc),
    ]);
    return { ok: true, cierre, desglose };
  } catch (e) {
    console.error("[cargarCierreDeMes]", e instanceof Error ? e.message : e);
    return NO_CARGA;
  }
}

/** A month's weeks, clipped to the month and to today (frame 3). */
export async function cargarSemanasDelMes(
  year: number,
  month: number,
): Promise<{ ok: true; semanas: FilaDeTramo[] } | Fallo> {
  const s = await sesionDelCierre();
  if (!s) return { ok: false, error: "Tu sesión se cerró. Vuelve a entrar." };
  const usdEur = await ownerUsdEurDecimals(s.supabase, s.ownerId);
  const ahora = new Date();
  if (!mesValido(year, month, ahora, s.country)) return NO_CARGA;
  const mes = mesDelNegocio(year, month, s.country);
  try {
    const filas = await leerTramo(s.supabase, s.ownerId, mes.desdeUtc, mes.hastaExclusivoUtc);
    return { ok: true, semanas: filasDeTramos(filas, semanasDelMes(year, month, ahora, s.country), s.country, usdEur) };
  } catch (e) {
    console.error("[cargarSemanasDelMes]", e instanceof Error ? e.message : e);
    return NO_CARGA;
  }
}

/**
 * A week's days up to today (frames 4 and 6), and the week's own figures when the sheet draws
 * them: from the month (frame 4) it does, from the week card (frame 6) the card already did.
 */
export async function cargarDiasDeLaSemana(
  desde: string,
  hasta: string,
  conResumen: boolean,
): Promise<
  | { ok: true; dias: FilaDeTramo[]; resumen: { cierre: ResumenDelTramo; desglose: DesgloseDeTramo | null } | null }
  | Fallo
> {
  const s = await sesionDelCierre();
  if (!s) return { ok: false, error: "Tu sesión se cerró. Vuelve a entrar." };
  const usdEur = await ownerUsdEurDecimals(s.supabase, s.ownerId);
  const ahora = new Date();
  const a = diaDeIso(desde);
  const pedido = diaDeIso(hasta);
  if (a === null || pedido === null) return NO_CARGA;
  const b = Math.min(pedido, hoyComoDia(ahora, s.country));
  // A week at most: seven days, both ends included.
  if (b < a || b - a > 6) return NO_CARGA;
  const dias = diasDelTramo(a, b, ahora, s.country);
  const desdeUtc = dias[0].desdeUtc;
  const hastaUtc = dias[dias.length - 1].hastaExclusivoUtc;
  try {
    const [filas, desglose] = await Promise.all([
      leerTramo(s.supabase, s.ownerId, desdeUtc, hastaUtc),
      conResumen ? desgloseDelTramo(s, desdeUtc, hastaUtc) : Promise.resolve(null),
    ]);
    return {
      ok: true,
      dias: filasDeTramos(filas, dias, s.country, usdEur),
      resumen: conResumen ? { cierre: resumirTramo(filas, s.country, desdeUtc, hastaUtc, usdEur), desglose } : null,
    };
  } catch (e) {
    console.error("[cargarDiasDeLaSemana]", e instanceof Error ? e.message : e);
    return NO_CARGA;
  }
}

/** One day: its figures and its transactions, the rows «Ver todo» lists for today (frame 5). */
export async function cargarDiaDelCierre(
  fecha: string,
): Promise<{ ok: true; cierre: ResumenDelTramo; desglose: DesgloseDeTramo | null; filas: FilaDelDia[] } | Fallo> {
  const s = await sesionDelCierre();
  if (!s) return { ok: false, error: "Tu sesión se cerró. Vuelve a entrar." };
  const usdEur = await ownerUsdEurDecimals(s.supabase, s.ownerId);
  const ahora = new Date();
  const n = diaDeIso(fecha);
  if (n === null || n > hoyComoDia(ahora, s.country)) return NO_CARGA;
  const [y, m, d] = fecha.split("-").map(Number);
  const dia = diaDelNegocio(y, m, d, s.country);
  try {
    const [filasDelTramo, desglose, filas] = await Promise.all([
      leerTramo(s.supabase, s.ownerId, dia.desdeUtc, dia.hastaExclusivoUtc),
      desgloseDelTramo(s, dia.desdeUtc, dia.hastaExclusivoUtc),
      cargarVentasDelDia(s.supabase, s.ownerId, s.country, dia, usdEur),
    ]);
    return {
      ok: true,
      cierre: resumirTramo(filasDelTramo, s.country, dia.desdeUtc, dia.hastaExclusivoUtc, usdEur),
      desglose,
      filas,
    };
  } catch (e) {
    console.error("[cargarDiaDelCierre]", e instanceof Error ? e.message : e);
    return NO_CARGA;
  }
}

// The red dot on «Reportes», re-asked when a tab that slept comes back (the day may
// have turned over meanwhile). Takes no owner id: it resolves the session itself, so
// nobody can ask about another business. The logic is in `lib/reports/assistant/unread.ts`.
export async function getAssistantNoteUnread(): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  return hasUnreadAssistantNote(supabase, user.id);
}
