"use server";

// THE LAYAWAY AFTER IT IS SET ASIDE (CT-186, stage 4): pay towards it, deliver, cancel, move its
// deadline, send it to the trash. Every action is a thin door to one security-definer function of
// migrations 237/238, which holds the money rules; what lives here is what the database cannot
// know: the bolívares typed at the counter and the rate that converts them, the rate snapshot of
// a fiado left by an early delivery, and the business's own «today».
//
// Explicit ownership check in every action (CLAUDE.md, «Explicit ownership checks in server
// actions»): the layaway id comes from the browser, so it is read back with `owner_id = user.id`
// before anything is sent. The functions check it again; RLS is the third line.

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { getOwnerRateContextResult } from "@/lib/exchange-rate/owner-rate";
import { resolveMovementRateSnapshot } from "@/lib/exchange-rate/resolve-movement-rate";
import { isMethodForBook, type PaymentMethod } from "@/lib/payments/methods";
import { businessToday } from "@/lib/promotions/rules";
import { layawayInstallments } from "@/lib/layaways/installments";
import { layawayBook, LAYAWAY_TOLERANCE, type LayawayBookRow } from "@/lib/layaways/book";
import type { LedgerCurrency } from "@/lib/types";

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Currency = "USD" | "EUR" | "COP";

export type ResultadoDeApartado = { ok: true } | { ok: false; error: string };

const r2 = (n: number) => Math.round(n * 100) / 100;
const bookOf = (c: string): LedgerCurrency | null => (c === "USD" || c === "EUR" ? c : null);

// What the database answers, in the shopkeeper's words. Anything not in the map is a bug: it is
// logged and the shopkeeper reads a generic sentence, never the raw text.
const ERRORES: Record<string, string> = {
  sin_sesion: "Tu sesión se cerró. Vuelve a entrar y repite lo que estabas haciendo.",
  cuenta_pausada: MENSAJE_CUENTA_PAUSADA,
  apartado_no_encontrado: "No encontramos este apartado. Puede que ya esté en la papelera.",
  apartado_cerrado: "Este apartado ya está cerrado: se entregó o se canceló.",
  abono_excede_lo_que_falta: "El abono es mayor que lo que falta en esa moneda.",
  moneda_sin_productos: "Ese abono está en una moneda que este apartado no tiene.",
  sin_productos: "Elige al menos un producto para entregar.",
  linea_no_valida: "Uno de los productos ya no está apartado. Vuelve a abrir el apartado.",
  falta_fiado: "Lo que no está pagado tiene que quedar como fiado. Vuelve a intentarlo.",
  fiado_sobra: "Revisa lo que se entrega: algo cambió mientras lo elegías.",
  quien_cancela: "Elige quién cancela el apartado.",
  moneda_sin_dinero: "Revisa el dinero: algo cambió mientras lo repartías.",
  moneda_repetida: "Revisa el dinero: una moneda salió dos veces.",
  falta_decidir_el_dinero: "Falta decidir qué pasa con el dinero abonado en una moneda.",
  monto_invalido: "Revisa los montos.",
  sin_retencion_si_cancela_el_negocio: "Si el negocio no puede entregarlo, no se retiene nada.",
  retencion_mayor_a_la_acordada: "No puedes retener más de lo que acordaron al apartar.",
  falta_metodo: "Elige cómo le devuelves el dinero.",
  fiado_repetido: "Elegiste el mismo fiado dos veces.",
  fiado_ajeno: "Ese fiado no es de este cliente o está en otra moneda.",
  fiado_saldado: "Ese fiado ya está pagado.",
  excede_el_fiado: "Le abonas a un fiado más de lo que debe.",
  reparto_no_cuadra: "Lo repartido no suma lo abonado. Revisa los montos.",
  hay_deuda_en_esa_moneda: "Tiene fiados sin pagar en esa moneda: el saldo a favor se usa primero en ellos.",
  fecha_limite_no_valida: "La nueva fecha límite tiene que ser después de hoy.",
  cuotas_no_validas: "Revisa las cuotas.",
  motivo_largo: "El motivo es demasiado largo (300 caracteres como máximo).",
  cuota_despues_de_la_fecha: "Una cuota quedó después de la fecha límite. Vuelve a intentarlo.",
  cuotas_no_cuadran: "Las cuotas no suman lo que falta. Vuelve a intentarlo.",
  tiene_abonos: "Este apartado tiene abonos: para cerrarlo, cancélalo.",
  tiene_entregas: "Este apartado ya entregó productos y no se puede eliminar.",
};

function traducir(error: { message: string }, donde: string, porDefecto: string): string {
  const codigo = Object.keys(ERRORES).find((k) => error.message.includes(k));
  if (!codigo) console.error(`${donde}:`, error.message);
  return codigo ? ERRORES[codigo] : porDefecto;
}

type Contexto = { userId: string; country: string | null; clientId: string; status: string };

// THE SESSION, THE PAUSE AND THE OWNERSHIP, once for every action.
async function abrir(
  supabase: Supabase,
  layawayId: string,
): Promise<{ ok: true; c: Contexto } | { ok: false; error: string }> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: ERRORES.sin_sesion };
  if (!(await puedeEscribir(supabase, user.id))) return { ok: false, error: MENSAJE_CUENTA_PAUSADA };
  if (typeof layawayId !== "string" || !/^[0-9a-f-]{36}$/i.test(layawayId)) {
    return { ok: false, error: ERRORES.apartado_no_encontrado };
  }
  const [{ data: apartado }, { data: owner }] = await Promise.all([
    supabase
      .from("layaways")
      .select("id, client_id, status")
      .eq("id", layawayId)
      .eq("owner_id", user.id)
      .is("deleted_at", null)
      .maybeSingle(),
    supabase.from("owners").select("country").eq("id", user.id).maybeSingle(),
  ]);
  if (!apartado) return { ok: false, error: ERRORES.apartado_no_encontrado };
  return {
    ok: true,
    c: {
      userId: user.id,
      country: (owner?.country as string | null) ?? null,
      clientId: apartado.client_id as string,
      status: apartado.status as string,
    },
  };
}

// THE BOOK AS THE DATABASE WILL SEE IT, from the rows the owner can read.
async function leerLibro(supabase: Supabase, layawayId: string): Promise<LayawayBookRow[]> {
  const [{ data: lineas }, { data: pagos }] = await Promise.all([
    supabase
      .from("layaway_lines")
      .select("currency, quantity, unit_price, delivered_at, released_at, charged_amount")
      .eq("layaway_id", layawayId),
    supabase.from("layaway_payments").select("currency, amount").eq("layaway_id", layawayId),
  ]);
  return layawayBook(
    (lineas ?? []).map((l) => ({
      currency: l.currency as string,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unit_price),
      deliveredAt: (l.delivered_at as string | null) ?? null,
      releasedAt: (l.released_at as string | null) ?? null,
      chargedAmount: l.charged_amount == null ? null : Number(l.charged_amount),
    })),
    (pagos ?? []).map((p) => ({ currency: p.currency as string, amount: Number(p.amount) })),
  );
}

function revalidar(layawayId: string, clientId: string) {
  revalidatePath(`/apartados/${layawayId}`);
  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/dashboard");
  revalidatePath("/productos");
}

// ── ABONAR (frames 6 and 7) ─────────────────────────────────────────────────

export type AbonoAlApartado = {
  layawayId: string;
  // «Un abono va a una sola moneda» (D10b): the book it pays.
  currency: Currency;
  // Typed in that currency, or null when typed in bolívares.
  amount?: number | null;
  entryCurrency?: "VES" | null;
  entryAmount?: number | null;
  usarPrevista?: boolean;
  paymentMethod?: PaymentMethod | null;
  photoPath?: string | null;
  description?: string | null;
};

export async function abonarApartado(entrada: AbonoAlApartado): Promise<ResultadoDeApartado> {
  const supabase = await createClient();
  const abierto = await abrir(supabase, entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { c } = abierto;
  if (c.status !== "open") return { ok: false, error: ERRORES.apartado_cerrado };

  const libro = await leerLibro(supabase, entrada.layawayId);
  const fila = libro.find((b) => b.currency === entrada.currency);
  if (!fila) return { ok: false, error: ERRORES.moneda_sin_productos };
  if (fila.remaining <= LAYAWAY_TOLERANCE) return { ok: false, error: "Esa moneda ya está pagada completa." };

  // The method is required (frame 6 draws it with no «opcional»), and has to belong to the book.
  if (!isMethodForBook(entrada.paymentMethod, bookOf(entrada.currency))) {
    return { ok: false, error: "Elige el método de pago." };
  }

  let amount: number;
  let rateUsed: number | null = null;
  if (entrada.entryCurrency === "VES") {
    const bs = Number(entrada.entryAmount);
    if (!Number.isFinite(bs) || bs <= 0) return { ok: false, error: "Revisa el monto en bolívares." };
    if (entrada.currency === "COP") return { ok: false, error: "Revisa el monto." };
    // THE RATE IS THE SERVER'S, like a sale's payment: «Aplicar tasa BCV prevista» is a flag,
    // never a figure from the browser.
    const resultado = await getOwnerRateContextResult(supabase, c.userId);
    if (resultado.kind !== "ve") return { ok: false, error: "Ahora mismo no tenemos la tasa del BCV para convertir los bolívares." };
    let tasa = entrada.currency === "USD" ? resultado.context.effectiveRate.usd : resultado.context.effectiveRate.eur;
    if (entrada.usarPrevista) {
      const sello = await resolveMovementRateSnapshot(supabase, c.userId, entrada.currency, true);
      if (sello.ok && sello.snapshot.rateModeUsed === "BCV_PREVISTA" && sello.snapshot.exchangeRateUsed) {
        tasa = sello.snapshot.exchangeRateUsed;
      }
    }
    if (!tasa || !(tasa > 0)) return { ok: false, error: "Ahora mismo no tenemos la tasa del BCV para convertir los bolívares." };
    rateUsed = tasa;
    amount = r2(bs / tasa);
    // WITHIN ONE CENT OF WHAT IS LEFT, IT IS WHAT IS LEFT. The screen proposes the bolívares of
    // the exact remainder («Falta $30,00 en dólares: Bs. 26.586,90 hoy»), and converting them back
    // can land a cent above it (CLAUDE.md, «Por qué una reconversión no devuelve lo mismo»). The
    // same rule as `LayawayPaymentFields` at the counter, so the shopkeeper's exact figure is not
    // refused as «se pasa». The typed bolívares are still stored as typed.
    if (amount > fila.remaining && amount - fila.remaining <= 0.01 + LAYAWAY_TOLERANCE) amount = fila.remaining;
  } else {
    amount = r2(Number(entrada.amount));
  }
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Escribe el monto del abono." };
  // D9, frame 7: never more than what is left. The trigger refuses it too; asked here so the
  // message names the figure.
  if (amount - fila.remaining > LAYAWAY_TOLERANCE) {
    return { ok: false, error: ERRORES.abono_excede_lo_que_falta };
  }

  const { error } = await supabase.rpc("add_layaway_payment", {
    p_layaway_id: entrada.layawayId,
    p_currency: entrada.currency,
    p_amount: amount,
    // THE TYPED FIGURE, stored as typed (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»).
    p_entry_currency: entrada.entryCurrency === "VES" ? "VES" : entrada.currency,
    p_entry_amount: entrada.entryCurrency === "VES" ? Number(entrada.entryAmount) : amount,
    p_rate_used: rateUsed,
    p_payment_method: entrada.paymentMethod ?? null,
    p_photo_path: entrada.photoPath ?? null,
    p_description: entrada.description?.trim() ? entrada.description.trim().slice(0, 500) : null,
  });
  if (error) return { ok: false, error: traducir(error, "abonarApartado", "No pudimos guardar el abono. Vuelve a intentarlo.") };

  revalidar(entrada.layawayId, c.clientId);
  return { ok: true };
}

// ── ENTREGAR (frames 8, 9 and 10) ───────────────────────────────────────────

export type FiadoDeEntrega = {
  currency: Currency;
  plazoDias: number;
  cuotas: number;
  usarPrevista?: boolean;
};

export type EntregaDelApartado = {
  layawayId: string;
  lineIds: string[];
  // Frame 9: what is not covered in a currency stays as a fiado, with its own term. One per
  // currency left uncovered; the server decides which currencies those are.
  fiados?: FiadoDeEntrega[];
};

export type ResultadoDeEntrega = { ok: true; saleId: string | null; entregadoCompleto: boolean } | { ok: false; error: string };

export async function entregarApartado(entrada: EntregaDelApartado): Promise<ResultadoDeEntrega> {
  const supabase = await createClient();
  const abierto = await abrir(supabase, entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { c } = abierto;
  if (c.status !== "open") return { ok: false, error: ERRORES.apartado_cerrado };

  const ids = [...new Set((entrada.lineIds ?? []).filter((x) => typeof x === "string"))];
  if (ids.length === 0) return { ok: false, error: ERRORES.sin_productos };

  const [{ data: lineas }, libro] = await Promise.all([
    supabase
      .from("layaway_lines")
      .select("id, currency, quantity, unit_price, delivered_at, released_at")
      .eq("layaway_id", entrada.layawayId),
    leerLibro(supabase, entrada.layawayId),
  ]);
  const elegidas = (lineas ?? []).filter((l) => ids.includes(l.id as string));
  if (elegidas.length !== ids.length || elegidas.some((l) => l.delivered_at || l.released_at)) {
    return { ok: false, error: ERRORES.linea_no_valida };
  }

  // PER CURRENCY, WHAT THE PAYMENTS DO NOT COVER: the same sum as `deliver_layaway`, so a fiado
  // is sent exactly for the currencies the database will ask one for (else `fiado_sobra`).
  const valorPorMoneda = new Map<string, number>();
  for (const l of elegidas) {
    const cur = l.currency as string;
    valorPorMoneda.set(cur, r2((valorPorMoneda.get(cur) ?? 0) + r2(Number(l.quantity) * Number(l.unit_price))));
  }
  const cargos: Record<string, unknown>[] = [];
  for (const [currency, valor] of valorPorMoneda) {
    const held = Math.max(libro.find((b) => b.currency === currency)?.held ?? 0, 0);
    const owed = r2(valor - Math.min(valor, held));
    if (owed <= LAYAWAY_TOLERANCE) continue;
    const f = (entrada.fiados ?? []).find((x) => x.currency === currency);
    if (!f) return { ok: false, error: ERRORES.falta_fiado };
    const plazo = Number(f.plazoDias);
    const cuotas = Number(f.cuotas);
    if (!Number.isInteger(plazo) || plazo < 1 || plazo > 365) return { ok: false, error: "Revisa el plazo del fiado." };
    if (!Number.isInteger(cuotas) || cuotas < 1 || cuotas > 36 || cuotas > plazo) {
      return { ok: false, error: "Revisa las cuotas: no pueden ser más que los días del plazo." };
    }
    // The fiado's rate snapshot, by the abono's own door (as `registrarVenta` does for its fiado).
    const sello = await resolveMovementRateSnapshot(supabase, c.userId, bookOf(currency), f.usarPrevista === true);
    if (!sello.ok) return { ok: false, error: sello.error };
    const s = sello.snapshot;
    cargos.push({
      currency,
      plazo_dias: plazo,
      cuotas,
      description: null,
      photo_path: null,
      rate_mode_used: s.rateModeUsed,
      exchange_rate_used: s.exchangeRateUsed,
      official_bcv_rate_at_time: s.officialBcvRateAtTime,
      entry_currency: s.entryCurrency,
      rate_usd_at_time: s.rateUsdAtTime,
      rate_eur_at_time: s.rateEurAtTime,
    });
  }

  const { data, error } = await supabase.rpc("deliver_layaway", {
    p_layaway_id: entrada.layawayId,
    p_line_ids: ids,
    p_charges: cargos,
  });
  if (error) return { ok: false, error: traducir(error, "entregarApartado", "No pudimos registrar la entrega. Vuelve a intentarlo.") };
  const fila = (data as { sale_id: string; fully_delivered: boolean }[] | null)?.[0];

  revalidar(entrada.layawayId, c.clientId);
  return { ok: true, saleId: fila?.sale_id ?? null, entregadoCompleto: fila?.fully_delivered === true };
}

// ── CANCELAR (frames 11 and 12) ─────────────────────────────────────────────

export type RepartoAlCancelar = {
  currency: Currency;
  refunded: number;
  retained: number;
  toCredit: number;
  refundMethod?: PaymentMethod | null;
  fiados?: { fiadoId: string; amount: number }[];
};

export type CancelacionDelApartado = {
  layawayId: string;
  cancelledBy: "client" | "business";
  movedToOtherProduct?: boolean;
  settlement: RepartoAlCancelar[];
  // Lines whose added units do NOT go back to the inventory («No volver al inventario»).
  discardAdded?: string[];
};

export async function cancelarApartado(entrada: CancelacionDelApartado): Promise<ResultadoDeApartado> {
  const supabase = await createClient();
  const abierto = await abrir(supabase, entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { c } = abierto;
  if (c.status !== "open") return { ok: false, error: ERRORES.apartado_cerrado };
  if (entrada.cancelledBy !== "client" && entrada.cancelledBy !== "business") return { ok: false, error: ERRORES.quien_cancela };

  const reparto: Record<string, unknown>[] = [];
  for (const s of entrada.settlement ?? []) {
    const refunded = r2(Number(s.refunded) || 0);
    const retained = r2(Number(s.retained) || 0);
    const toCredit = r2(Number(s.toCredit) || 0);
    if ([refunded, retained, toCredit].some((n) => !Number.isFinite(n) || n < 0)) return { ok: false, error: ERRORES.monto_invalido };
    if (refunded > 0 && !isMethodForBook(s.refundMethod, bookOf(s.currency))) return { ok: false, error: ERRORES.falta_metodo };
    const fiados = (s.fiados ?? [])
      .map((f) => ({ fiado_id: f.fiadoId, amount: r2(Number(f.amount)) }))
      .filter((f) => f.amount > 0);
    if (fiados.some((f) => typeof f.fiado_id !== "string" || !Number.isFinite(f.amount))) return { ok: false, error: ERRORES.monto_invalido };
    reparto.push({
      currency: s.currency,
      refunded,
      retained,
      to_credit: toCredit,
      refund_method: refunded > 0 ? s.refundMethod : null,
      fiados,
    });
  }

  const { error } = await supabase.rpc("cancel_layaway", {
    p_layaway_id: entrada.layawayId,
    p_cancelled_by: entrada.cancelledBy,
    p_moved_to_other_product: entrada.movedToOtherProduct === true,
    p_settlement: reparto,
    p_discard_added: entrada.discardAdded?.length ? entrada.discardAdded : null,
  });
  if (error) return { ok: false, error: traducir(error, "cancelarApartado", "No pudimos cancelar el apartado. Vuelve a intentarlo.") };

  revalidar(entrada.layawayId, c.clientId);
  return { ok: true };
}

// ── CAMBIAR FECHA LÍMITE (frames 27 and 27b) ────────────────────────────────

export type CambioDeFecha = {
  layawayId: string;
  // `YYYY-MM-DD`, after the business's today.
  deadline: string;
  cuotas: number;
  motivo?: string | null;
};

const diasEntre = (desde: string, hasta: string) =>
  Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);

export async function cambiarFechaLimite(entrada: CambioDeFecha): Promise<ResultadoDeApartado> {
  const supabase = await createClient();
  const abierto = await abrir(supabase, entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { c } = abierto;
  if (c.status !== "open") return { ok: false, error: ERRORES.apartado_cerrado };

  const today = businessToday(c.country);
  if (typeof entrada.deadline !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entrada.deadline)) {
    return { ok: false, error: ERRORES.fecha_limite_no_valida };
  }
  const dias = diasEntre(today, entrada.deadline);
  if (!(dias >= 1 && dias <= 365)) return { ok: false, error: ERRORES.fecha_limite_no_valida };
  const cuotas = Number(entrada.cuotas);
  if (!Number.isInteger(cuotas) || cuotas < 1 || cuotas > 36 || cuotas > dias) {
    return { ok: false, error: "Revisa las cuotas: no pueden ser más que los días que faltan." };
  }
  const motivo = entrada.motivo?.trim() ? entrada.motivo.trim() : null;
  if (motivo && motivo.length > 300) return { ok: false, error: ERRORES.motivo_largo };

  // WHAT IS KEPT: the installments already fully paid, by the SAME walk as
  // `change_layaway_deadline` (payments after the initial one, in installment order). The new
  // calendar covers the rest, numbered after them, so «N°» keeps counting instead of restarting.
  const [{ data: cuotasVivas }, { data: pagos }, libro] = await Promise.all([
    supabase
      .from("layaway_installments")
      .select("number, currency, amount")
      .eq("layaway_id", entrada.layawayId)
      .is("superseded_at", null)
      .order("number"),
    supabase.from("layaway_payments").select("currency, amount, is_initial").eq("layaway_id", entrada.layawayId),
    leerLibro(supabase, entrada.layawayId),
  ]);
  const restante: Record<string, number> = {};
  const ultimoNumero: Record<string, number> = {};
  for (const b of libro) {
    const inicial = (pagos ?? [])
      .filter((p) => p.currency === b.currency && p.is_initial)
      .reduce((s, p) => s + Number(p.amount), 0);
    const despues = (pagos ?? [])
      .filter((p) => p.currency === b.currency && !p.is_initial)
      .reduce((s, p) => s + Number(p.amount), 0);
    let corrida = 0;
    let conservado = 0;
    let ultimo = 0;
    for (const i of (cuotasVivas ?? []).filter((x) => x.currency === b.currency)) {
      corrida = r2(corrida + Number(i.amount));
      if (corrida - despues <= LAYAWAY_TOLERANCE) {
        conservado = corrida;
        ultimo = Number(i.number);
      }
    }
    restante[b.currency] = r2(b.total - b.charged - inicial - conservado);
    ultimoNumero[b.currency] = ultimo;
  }

  const nuevas = layawayInstallments({ today, days: dias, count: cuotas, remaining: restante }).map((f) => ({
    ...f,
    number: f.number + (ultimoNumero[f.currency] ?? 0),
  }));
  if (nuevas.some((f) => f.number > 52)) return { ok: false, error: "Son demasiadas cuotas para este apartado." };

  const { error } = await supabase.rpc("change_layaway_deadline", {
    p_layaway_id: entrada.layawayId,
    p_deadline: entrada.deadline,
    p_installments: cuotas,
    p_installment_rows: nuevas,
    p_reason: motivo,
  });
  if (error) return { ok: false, error: traducir(error, "cambiarFechaLimite", "No pudimos cambiar la fecha límite. Vuelve a intentarlo.") };

  revalidar(entrada.layawayId, c.clientId);
  return { ok: true };
}

// ── ELIMINAR (frames 17b and 17c) ───────────────────────────────────────────

export async function eliminarApartado(entrada: { layawayId: string; discardAdded?: string[] }): Promise<ResultadoDeApartado> {
  const supabase = await createClient();
  const abierto = await abrir(supabase, entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { c } = abierto;

  const { error } = await supabase.rpc("trash_layaway", {
    p_layaway_id: entrada.layawayId,
    p_discard_added: entrada.discardAdded?.length ? entrada.discardAdded : null,
  });
  if (error) return { ok: false, error: traducir(error, "eliminarApartado", "No pudimos eliminar el apartado. Vuelve a intentarlo.") };

  revalidar(entrada.layawayId, c.clientId);
  revalidatePath("/papelera");
  return { ok: true };
}

// ── RESTAURAR (the papelera, migration 239) ─────────────────────────────────

// What had to be added to the inventory so the layaway could take its products back: the
// screen says it, «si no lo hay, avisa» (owner's decision of 2026-12-04).
export type ResultadoDeRestaurar = { ok: true; sumados: { name: string; added: number }[] } | { ok: false; error: string };

export async function restaurarApartado(entrada: { layawayId: string }): Promise<ResultadoDeRestaurar> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: ERRORES.sin_sesion };
  if (!(await puedeEscribir(supabase, user.id))) return { ok: false, error: MENSAJE_CUENTA_PAUSADA };
  if (typeof entrada.layawayId !== "string" || !/^[0-9a-f-]{36}$/i.test(entrada.layawayId)) {
    return { ok: false, error: ERRORES.apartado_no_encontrado };
  }
  // Explicit ownership check, on the TRASHED row: `abrir` reads only live ones.
  const { data: apartado } = await supabase
    .from("layaways")
    .select("id, client_id")
    .eq("id", entrada.layawayId)
    .eq("owner_id", user.id)
    .not("deleted_at", "is", null)
    .maybeSingle();
  if (!apartado) return { ok: false, error: "Este apartado ya no está en la papelera." };

  const { data, error } = await supabase.rpc("restore_layaway", { p_layaway_id: entrada.layawayId });
  if (error) return { ok: false, error: traducir(error, "restaurarApartado", "No pudimos restaurar el apartado. Vuelve a intentarlo.") };
  const fila = (data as { added: { name: string; added: number }[] | null }[] | null)?.[0];

  revalidar(entrada.layawayId, apartado.client_id as string);
  revalidatePath("/papelera");
  return {
    ok: true,
    sumados: (fila?.added ?? []).map((x) => ({ name: String(x.name), added: Number(x.added) })),
  };
}
