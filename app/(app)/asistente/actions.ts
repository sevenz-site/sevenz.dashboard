"use server";

import { actionContext } from "@/lib/auth/action-context";
import { can } from "@/lib/auth/session-context";
import { readOwnerCountry } from "@/lib/owner-country";
import { teamPlan } from "@/lib/team/plan";
import { readAllPages } from "@/lib/supabase/read-all";
import { registrarVenta, type VentaEntrada } from "@/app/(app)/ventas/actions";
import {
  contarVentaRegistrada,
  contestarPrecioEnLaApp,
  firmarFotos,
  firmarRutas,
  leerFotosDelFormulario,
  responderEnLaApp,
  type Abrir,
  type CamposDelBorrador,
  type FotoDeVenta,
  type Opcion,
  type Turno,
} from "@/lib/sales-chat/assistant";
import type { PagoLeido, ProductoLeido } from "@/lib/sales-chat/photos";

// THE ASSISTANT OF SEVENZ, ITS TWO DOORS (MS-58, frames B1, B8, B9).
//
// OWNER ONLY in this version (D1): `actionContext(null)` refuses an employee, as the page does
// (`requirePageContext`). Employees come with PL-52.
//
// THE PLAN, as on WhatsApp (D6, D17): trial, Pro or Max. Checked here and not only on the page,
// because an action is a request anyone holding the session can send.

export type ResultadoAsistente =
  | { ok: true; turnos: Turno[]; fotos: Record<string, string>; abrir: Abrir }
  | { ok: false; error: string };

const FUERA_DEL_PLAN = "El asistente está en el plan Pro. Puedes seguir viendo tus ventas en Reportes.";

async function contexto() {
  const a = await actionContext(null);
  if (!a.ok) return a;
  const plan = await teamPlan(a.ctx.ownerId).catch(() => null);
  if (!plan || !["trial", "pro", "max"].includes(plan.kind)) return { ok: false as const, error: FUERA_DEL_PLAN };
  const country = await readOwnerCountry(a.supabase, a.ctx.ownerId);
  const ctx = a.ctx;
  // D79: each business question checks the permission behind its screen. Today only the owner
  // reaches here (`actionContext(null)`), who holds them all; the check is already in place for
  // the day employees open the assistant, which first needs a history of their own.
  const allows = (key: Parameters<typeof can>[1]) => can(ctx, key);
  return { ok: true as const, ownerId: a.ctx.ownerId, country, supabase: a.supabase, allows };
}

export async function enviarAlAsistente(entrada: { texto: string; fotos: string[] }): Promise<ResultadoAsistente> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  const texto = typeof entrada?.texto === "string" ? entrada.texto : "";
  const fotos = Array.isArray(entrada?.fotos) ? entrada.fotos.filter((p): p is string => typeof p === "string") : [];
  const r = await responderEnLaApp({ ownerId: c.ownerId, country: c.country, texto, fotos, supabase: c.supabase, allows: c.allows });
  if (!r.ok) return r;
  return { ...r, fotos: await firmarFotos(c.ownerId, r.turnos) };
}

export async function contestarOpcion(opcion: Opcion): Promise<ResultadoAsistente> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  if (!opcion || typeof opcion.id !== "string" || typeof opcion.title !== "string") {
    return { ok: false, error: "No pude leer esa respuesta. Inténtalo de nuevo." };
  }
  const r = await contestarPrecioEnLaApp({ ownerId: c.ownerId, country: c.country, opcion });
  if (!r.ok) return r;
  return { ...r, fotos: {} };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// THE SHORT SALE FORM (frames B2 to B7). Four doors, all owner only and inside the plan:
//   · `borradorDelFormulario`: what the chat understood, to prefill the form.
//   · `clientesDelFormulario`: the clients a fiado can go to.
//   · `leerFotosDelFormularioAccion`: a photo added inside the form, labelled and read (D71, D72).
//   · `registrarVentaDelAsistente`: saves with `registrarVenta` (D30), then tells the chat (B7).
//   · `referenciaDelPagoUsada`: whether a capture's reference is already in another sale (D84, B14).
// ─────────────────────────────────────────────────────────────────────────────────────────────

export type BorradorDelFormulario =
  | { ok: true; campos: CamposDelBorrador | null; fotos: Record<string, string> }
  | { ok: false; error: string };

/**
 * The draft a «Registrar venta» opens. Read with the OWNER'S session (`my_sales_chat_draft`
 * checks `auth.uid()`), so a draft id in another hand opens nothing. A used or expired draft
 * opens the empty form: the sale may already be in the books.
 */
export async function borradorDelFormulario(draftId: string): Promise<BorradorDelFormulario> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  if (typeof draftId !== "string" || !/^[0-9a-f-]{36}$/i.test(draftId)) return { ok: true, campos: null, fotos: {} };
  const { data, error } = await c.supabase.rpc("my_sales_chat_draft", { p_id: draftId });
  if (error) {
    console.error("[asistente] borrador:", error.message);
    return { ok: false, error: "No pude abrir la venta que armé. Vuelve a intentarlo." };
  }
  const fila = (Array.isArray(data) ? data[0] : data) as { fields: CamposDelBorrador; pending: boolean } | undefined;
  // A draft still waiting for the D48 answer opens empty too: its price is not known yet.
  if (!fila || fila.pending) return { ok: true, campos: null, fotos: {} };
  const campos = fila.fields ?? null;
  const fotos = await firmarRutas(c.ownerId, (campos?.fotos ?? []).map((f) => f.path));
  return { ok: true, campos, fotos };
}

export type ClienteDelFormulario = { id: string; name: string; usd: number; eur: number; cop: number };

/** Every client a fiado can go to: not the walk-in counter, not in the trash. */
export async function clientesDelFormulario(): Promise<ClienteDelFormulario[]> {
  const c = await contexto();
  if (!c.ok) return [];
  const { supabase, ownerId } = c;
  const [{ data: comodin }, filas] = await Promise.all([
    // bounded: the walk-in client, one per business.
    supabase.from("clients").select("id").eq("owner_id", ownerId).eq("is_walk_in", true),
    readAllPages<{ client_id: string; name: string; balance: number; balance_usd: number; balance_eur: number }>((from, to) =>
      supabase
        .from("client_summary")
        .select("client_id, name, balance, balance_usd, balance_eur", { count: "exact" })
        .eq("owner_id", ownerId)
        .order("name")
        .order("client_id")
        .range(from, to),
    ).catch((e: unknown) => {
      console.error("[asistente] clientes:", e instanceof Error ? e.message : e);
      return [];
    }),
  ]);
  const fuera = new Set((comodin ?? []).map((x) => x.id as string));
  return filas
    .filter((f) => !fuera.has(f.client_id))
    .map((f) => ({ id: f.client_id, name: f.name, usd: Number(f.balance_usd) || 0, eur: Number(f.balance_eur) || 0, cop: Number(f.balance) || 0 }));
}

export async function leerFotosDelFormularioAccion(
  fotos: string[],
): Promise<
  { ok: true; fotos: FotoDeVenta[]; pagoLeido: PagoLeido | null; productoLeido: ProductoLeido | null } | { ok: false; error: string }
> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  const rutas = Array.isArray(fotos) ? fotos.filter((p): p is string => typeof p === "string") : [];
  return leerFotosDelFormulario({ ownerId: c.ownerId, country: c.country, fotos: rutas });
}

export type ReferenciaUsada = { cliente: string | null; mostrador: boolean; fecha: string } | null;

/**
 * D84 (frame B14): the capture's reference is already in another sale of this business. A WARNING,
 * never a block: one transfer can pay two sales. Read with the owner's session
 * (`my_sale_payment_reference_use` checks `auth.uid()`), so a reference only ever finds this
 * business's own sales. Without migration 308 the function does not exist yet: no warning, and
 * nothing else changes.
 */
export async function referenciaDelPagoUsada(referencia: string): Promise<ReferenciaUsada> {
  const c = await contexto();
  if (!c.ok) return null;
  const ref = typeof referencia === "string" ? referencia.trim().slice(0, 40) : "";
  if (ref.length < 4) return null;
  const { data, error } = await c.supabase.rpc("my_sale_payment_reference_use", { p_reference: ref });
  if (error) {
    console.error("[asistente] referencia:", error.message);
    return null;
  }
  const fila = (Array.isArray(data) ? data[0] : data) as { client_name: string | null; is_walk_in: boolean; created_at: string } | undefined;
  return fila ? { cliente: fila.client_name, mostrador: Boolean(fila.is_walk_in), fecha: fila.created_at } : null;
}

export type VentaDelAsistente = {
  /** The draft the form opened with, marked used once the sale is saved. */
  draftId: string | null;
  /**
   * The capture's reference (D84), kept on the sale's first payment so a later capture with the
   * same one can be warned about (B14). Best effort: a sale is never lost over it.
   */
  referencia?: string | null;
  venta: VentaEntrada;
  /** «Vans Hilary × 2 y Gorra negra × 3.⏎$180,00 de contado · Pago móvil.⏎Ganancia: $72,00.» */
  resumen: string;
};

export type ResultadoVentaDelAsistente =
  | { ok: true; saleId: string; turnos: Turno[] }
  | { ok: false; error: string };

/**
 * Saves the form's sale. EVERY CHECK OF A SALE IS `registrarVenta`'S (D30): this only fixes the
 * channel to the assistant, so the per-line price, cost and commission and the photos are
 * accepted (and nothing else opens them). The summary text is the browser's, capped and only
 * ever shown back to this same owner, in his own chat.
 */
export async function registrarVentaDelAsistente(entrada: VentaDelAsistente): Promise<ResultadoVentaDelAsistente> {
  const c = await contexto();
  if (!c.ok) return { ok: false, error: c.error };
  if (!entrada || typeof entrada !== "object" || !entrada.venta || typeof entrada.venta !== "object") {
    return { ok: false, error: "Esta venta no se puede registrar así." };
  }
  const r = await registrarVenta({ ...entrada.venta, canal: "assistant", pedidoId: undefined });
  if (!r.ok) return r;

  if (typeof entrada.referencia === "string" && entrada.referencia.trim()) {
    const { error } = await c.supabase.rpc("set_my_sale_payment_reference", {
      p_sale: r.saleId,
      p_reference: entrada.referencia.trim().slice(0, 40),
    });
    // The sale is saved; without migration 308, or on any failure, only the B14 warning is lost.
    if (error) console.error("[asistente] guardar referencia:", error.message);
  }

  if (typeof entrada.draftId === "string" && /^[0-9a-f-]{36}$/i.test(entrada.draftId)) {
    const { error } = await c.supabase.rpc("use_my_sales_chat_draft", { p_id: entrada.draftId });
    // The sale is saved; a draft left open only means «Registrar venta» on that bubble opens it again.
    if (error) console.error("[asistente] borrador usado:", error.message);
  }

  // The book the «Ver venta» link opens: the first currency the sale was charged or left owing in.
  // A credit sale opens its fiado instead (`fiadoId`, see `Turno`).
  const libro = (r.cobrado[0]?.currency ?? r.fiado[0]?.currency ?? entrada.venta.lineas[0]?.currency ?? "USD").toLowerCase();
  const turnos = await contarVentaRegistrada({
    ownerId: c.ownerId,
    country: c.country,
    cuerpo: typeof entrada.resumen === "string" ? entrada.resumen.slice(0, 600) : "",
    venta: {
      saleId: r.saleId,
      book: libro === "eur" ? "eur" : libro === "cop" ? "cop" : "usd",
      fiadoId: r.fiado[0]?.movementId ?? null,
    },
  });
  return { ok: true, saleId: r.saleId, turnos };
}
