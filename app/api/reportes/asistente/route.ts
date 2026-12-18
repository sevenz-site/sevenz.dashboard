import { amountsWithDecimals } from "@/lib/reports/assistant/importes";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import { getBolivarRates } from "@/lib/products/catalog";
import { trackServer } from "@/lib/mixpanel-server";
import { buildFacts } from "@/lib/reports/assistant/facts";
import { buildFallbackNote, type AssistantNote } from "@/lib/reports/assistant/fallback";
import { generarNota } from "@/lib/reports/assistant/gemini";
import { comoEnlace } from "@/lib/reports/assistant/links";
import { assistantDay } from "@/lib/reports/assistant/day";
import { getSessionContext } from "@/lib/auth/session-context";
import { needsNewPassword } from "@/lib/security/reset-gate";

// ═══════════════════════════════════════════════════════════════════════
// EL RESUMEN DEL DÍA
//
// Una nota por dueño y por día, sobre una ventana fija de 7 días. Lo decidió
// el dueño el 2026-10-29: *«la idea es que ese insight se regenere una vez por
// día»*, después de preguntarse qué pasaría con *«100 dueños de negocios
// revisando sus finanzas día a día en una hora»*.
//
// ───────────────────────────────────────────────────────────────────────
// ESTA RUTA NUNCA DEVUELVE UN ERROR AL TENDERO
//
// Pase lo que pase --Gemini caído, cuota agotada, una cifra inventada-- sale
// un texto. El de respaldo está escrito en TypeScript sobre los mismos hechos
// y es indistinguible de un día normal.
//
// No es amabilidad: el banner está EXPANDIDO SIEMPRE por petición suya, y uno
// expandido y vacío no se lee como «la IA no contestó», se lee como que la
// pantalla se rompió.
//
// LO QUE SÍ PASA ES QUE LA CAÍDA QUEDA CONTADA, en dos sitios: un evento de
// Mixpanel y una fila marcada en la tabla, que es lo que alimenta la tarjeta
// de /admin que pidió el mismo día. Un fallo que el usuario no ve es un fallo
// que nadie reporta -- así que tiene que reportarse solo.
//
// ───────────────────────────────────────────────────────────────────────
// EL LIMITADOR ES EL QUE RECHAZA, NO EL QUE HACE COLA
//
// `claim_rate_limit_slot` --el que usa `/api/extract`-- NO rechaza nunca:
// devuelve a qué hora te toca y el llamante duerme hasta entonces. Con las
// fotos eso está bien, porque el tendero está esperando su libreta y no hay
// nada mejor que hacer.
//
// Aquí sería al revés: Reportes quedaría esperando detrás de las libretas de
// otros tenderos, con un texto de respaldo listo y sin usar. La migración
// `040` ya lo advierte por escrito. `claim_rate_limit_quota` contesta «no» al
// instante, y ese «no» cuesta cero.
//
// TRES INTENTOS POR DUEÑO Y DÍA: uno para el caso normal y dos para que un
// fallo pasajero a las ocho de la mañana no deje al tendero con el texto de
// respaldo hasta la noche.
// ═══════════════════════════════════════════════════════════════════════

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

const INTENTOS_POR_DIA = 3;
const UN_DIA = 86_400;

type Respuesta = AssistantNote & {
  degraded: boolean;
  /**
   * El pulgar que el tendero ya dio a ESTA nota, si lo dio.
   *
   * Sin este campo el componente nace sin memoria y vuelve a preguntar «¿qué
   * tan útil te parece?» en cada recarga, por una nota que ya calificó. No era
   * «una vez al día»: era una vez por visita. Lo destapó el dueño el
   * 2026-10-30 preguntando cada cuánto aparecía.
   */
  rating: "useful" | "not_useful" | null;
  /**
   * El negocio no tiene nada registrado todavía.
   *
   * La pantalla lo usa para NO preguntar «¿qué tan útil te parece este
   * reporte?» debajo de un texto que dice que no hay nada que reportar --
   * petición del dueño el 2026-10-30.
   *
   * EN UNA NOTA GUARDADA SE DEDUCE DE DOS COLUMNAS, y conviene saber por qué
   * no hay una tercera: el camino del negocio vacío es el ÚNICO que guarda
   * `degraded = false` con `model` nulo. Un resumen de la IA siempre deja su
   * modelo, y uno de respaldo siempre va degradado. Añadir una columna para
   * algo que las dos que hay ya distinguen sería una migración por comodidad.
   */
  empty: boolean;
};

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  // PL-52 (D32): owner-only until phase 2 gives this read its permission.
  // An employee gets a plain 404, never another business's file.
  const ctx = await getSessionContext();
  if (!ctx?.isOwner || (await needsNewPassword())) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
  const usdEur = await ownerUsdEurDecimals(supabase, ctx.ownerId);

  // Venezuela's date, not UTC's, since 2026-11-25: see `lib/reports/assistant/day.ts`.
  const hoy = assistantDay();
  const service = createServiceClient();

  // ── 1. ¿YA HAY NOTA DE HOY? ───────────────────────────────────────
  const { data: guardada } = await supabase
    .from("report_assistant_notes")
    .select("summary, recommendations, recommendation_links, degraded, rating, model")
    .eq("owner_id", ctx.ownerId)
    .eq("day", hoy)
    .maybeSingle();

  // UNA NOTA BUENA CIERRA EL DÍA. Una degradada no: se vuelve a intentar
  // mientras queden intentos, y si no quedan se devuelve la que hay.
  if (guardada && !guardada.degraded) {
    return NextResponse.json(aRespuesta(guardada, usdEur));
  }

  if (!(await quedaIntento(service, ctx.ownerId))) {
    return NextResponse.json(
      guardada ? aRespuesta(guardada, usdEur) : await notaDeRespaldo(supabase, service, ctx.ownerId, hoy, "quota", usdEur),
    );
  }

  // ── 2. LOS HECHOS ─────────────────────────────────────────────────
  let hechos;
  try {
    const ownerRate = await getOwnerRateContext(supabase, ctx.ownerId);
    const rates = ownerRate ? await getBolivarRates(ownerRate.effectiveRate) : null;
    hechos = await buildFacts({
      supabase,
      ownerId: ctx.ownerId,
      dosLibros: ownerRate !== null,
      effectiveRate: ownerRate?.effectiveRate ?? null,
      rates,
    }, usdEur);
  } catch (e) {
    // SI NI SIQUIERA HAY HECHOS, no hay nada que resumir ni con IA ni sin
    // ella, y tampoco se guarda nada: el problema es de lectura, no del
    // modelo, y marcarlo como caída del asistente ensuciaría la tarjeta de
    // /admin con una avería que no es la suya.
    console.error("[asistente] no se pudieron construir los hechos:", e instanceof Error ? e.message : e);
    return NextResponse.json({ summary: "", recommendations: [], degraded: true, rating: null, empty: false }, { status: 200 });
  }

  // UN NEGOCIO SIN NADA NO LLAMA AL MODELO. No hay nada que resumir, y gastar
  // una llamada en decirlo es gastar la cuota de otro.
  if (hechos.empty) {
    const note = buildFallbackNote(hechos, usdEur);
    await guardar(service, ctx.ownerId, hoy, note, { degraded: false, modelo: null, motivo: null });
    return NextResponse.json({ ...note, degraded: false, rating: null, empty: true });
  }

  // ── 3. GEMINI ─────────────────────────────────────────────────────
  const r = await generarNota(hechos, usdEur);
  if (r.ok) {
    await guardar(service, ctx.ownerId, hoy, r.note, { degraded: false, modelo: r.modelo, motivo: null });
    return NextResponse.json({ ...r.note, degraded: false, rating: null, empty: false });
  }

  registrarCaida(ctx.ownerId, r.motivo, r.detalle);
  const note = buildFallbackNote(hechos, usdEur);
  await guardar(service, ctx.ownerId, hoy, note, { degraded: true, modelo: null, motivo: r.motivo });
  return NextResponse.json({ ...note, degraded: true, rating: null, empty: false });
}

function aRespuesta(fila: {
  summary: string;
  recommendations: string[] | null;
  recommendation_links?: (string | null)[] | null;
  degraded: boolean;
  rating?: string | null;
  model?: string | null;
}, usdEur: UsdEurDecimals): Respuesta {
  return {
    summary: amountsWithDecimals(fila.summary, usdEur),
    recommendations: (fila.recommendations ?? []).map((r) => amountsWithDecimals(r, usdEur)),
    // A note stored before migration 215 has none: its recommendations show without links.
    links: (fila.recommendations ?? []).map((_, i) => comoEnlace(fila.recommendation_links?.[i])),
    degraded: fila.degraded,
    rating: (fila.rating as "useful" | "not_useful" | null) ?? null,
    empty: !fila.degraded && !fila.model,
  };
}

/**
 * ¿Quedan intentos hoy?
 *
 * FALLA ABIERTO, igual que el limitador de `/s/[token]`: si la base no
 * contesta, se deja pasar. Lo que este contador defiende es la cuota diaria de
 * Gemini, y una base con un mal minuto no es un abuso -- negarle el resumen al
 * tendero por eso sería cobrarle a él un problema nuestro.
 */
async function quedaIntento(service: ReturnType<typeof createServiceClient>, ownerId: string) {
  try {
    const { data, error } = await service.rpc("claim_rate_limit_quota", {
      p_key: `asistente:${ownerId}`,
      p_limit: INTENTOS_POR_DIA,
      p_window_seconds: UN_DIA,
    });
    if (error) {
      console.error("[asistente] limitador:", error.message);
      return true;
    }
    return data !== false;
  } catch (e) {
    console.error("[asistente] limitador:", e instanceof Error ? e.message : e);
    return true;
  }
}

async function notaDeRespaldo(
  supabase: Awaited<ReturnType<typeof createClient>>,
  service: ReturnType<typeof createServiceClient>,
  ownerId: string,
  hoy: string,
  motivo: "quota", usdEur: UsdEurDecimals,
): Promise<Respuesta> {
  try {
    const ownerRate = await getOwnerRateContext(supabase, ownerId);
    const rates = ownerRate ? await getBolivarRates(ownerRate.effectiveRate) : null;
    const hechos = await buildFacts({
      supabase,
      ownerId,
      dosLibros: ownerRate !== null,
      effectiveRate: ownerRate?.effectiveRate ?? null,
      rates,
    }, usdEur);
    const note = buildFallbackNote(hechos, usdEur);
    await guardar(service, ownerId, hoy, note, { degraded: true, modelo: null, motivo });
    return { ...note, degraded: true, rating: null, empty: false };
  } catch (e) {
    console.error("[asistente] respaldo:", e instanceof Error ? e.message : e);
    return { summary: "", recommendations: [], degraded: true, rating: null, empty: false };
  }
}

/**
 * Guarda con el cliente de SERVICIO y no con el del tendero.
 *
 * La política de RLS le da al dueño `select` y `update` --para leer su nota y
 * ponerle el pulgar-- y nada más. Quien escribe la nota es el servidor, que es
 * lo que impide que una sesión cualquiera invente el resumen de su propio
 * negocio.
 *
 * `upsert` y no `insert`: una fila degradada se reemplaza cuando un reintento
 * sale bien, que es justo lo que los tres intentos existen para permitir.
 */
async function guardar(
  service: ReturnType<typeof createServiceClient>,
  ownerId: string,
  hoy: string,
  note: AssistantNote,
  meta: { degraded: boolean; modelo: string | null; motivo: string | null },
) {
  // POR UNA FUNCIÓN Y NO POR LA TABLA. `qa:service-role` lo rechazó y con
  // razón: producción le revoca `select` a `service_role` sobre las tablas de
  // clientes, así que una escritura directa funciona en dev y no allí --el
  // fallo que tumbó `/admin` el 2026-09-05--. Una `security definer` no
  // necesita ningún permiso de tabla, así que no hay nada que comparar entre
  // entornos. Migración `166`.
  const { error } = await service.rpc("upsert_report_assistant_note", {
    p_owner_id: ownerId,
    p_day: hoy,
    p_summary: note.summary,
    p_recommendations: note.recommendations,
    // Migration 215: the key of the list each recommendation talks about, same index.
    p_recommendation_links: note.recommendations.map((_, i) => note.links?.[i] ?? null),
    p_degraded: meta.degraded,
    p_model: meta.modelo,
    p_failure_reason: meta.motivo,
  });
  // NO SE PROPAGA. Si no se puede guardar, el tendero ya tiene su texto; lo
  // único que se pierde es no tener que regenerarlo mañana.
  if (error) console.error("[asistente] no se pudo guardar la nota:", error.message);
}

/**
 * ¿CUÁNTAS VECES SE HA CAÍDO EL ASISTENTE DE REPORTES?
 *
 * Encargo del dueño el 2026-10-29, con esas palabras: *«crea un evento en
 * mixpanel con el BQ ¿Cuántas veces se ha caído el asistente de reportes?»*.
 *
 * QUÉ DECIDE: el dueño eligió el nivel GRATUITO de Gemini para esta primera
 * versión, sabiendo lo que cuesta. El nivel gratuito no tiene acuerdo de
 * servicio y Google ya cambió sus límites una vez, en abril de 2026. La
 * pregunta que este evento contesta es si esa elección sigue siendo buena:
 *
 *   · Si las caídas son casi cero, el nivel gratuito está haciendo su trabajo
 *     y no hay nada que decidir.
 *   · Si suben y el motivo es `quota`, el techo del nivel gratuito --unas mil
 *     peticiones al día-- ya se está tocando, y eso llega antes de lo que
 *     parece: una por negocio y día son mil negocios. La respuesta es pasar a
 *     pago, que con 24 negocios cuesta unos $0,18 al mes.
 *   · Si suben y el motivo es `validation`, no es Google: es el prompt, y lo
 *     que hay que tocar está en este repo.
 *   · Y si suben con `timeout`, el presupuesto de 12 segundos se quedó corto,
 *     que es una cifra de este archivo y no de nadie más.
 *
 * VA EN EL SERVIDOR, Y ES LA MITAD DEL VALOR. El tendero NUNCA ve esta caída:
 * le sale el texto de respaldo, sin un error en pantalla, que es exactamente
 * el diseño. Así que no hay gesto que medir desde el navegador --no hay nada
 * que él haga-- y medirlo desde allí sería medir lo que el cliente no sabe.
 * Es el caso contrario al de los pulgares, que sí son un gesto suyo.
 *
 * SE ARCHIVA BAJO EL PERFIL DEL DUEÑO, como todo en esta app, aunque la avería
 * sea nuestra: lo que se quiere poder contestar es «¿a cuántos negocios les
 * está pasando?», no solo «¿cuántas veces?».
 */
function registrarCaida(ownerId: string, motivo: string, detalle: string) {
  trackServer("AI Report Failed", ownerId, { motivo, detalle });
}
