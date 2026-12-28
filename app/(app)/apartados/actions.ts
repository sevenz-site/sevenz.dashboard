"use server";

// THE LAYAWAY AFTER IT IS SET ASIDE (CT-186, stage 4): pay towards it, deliver, cancel, move its
// deadline, send it to the trash. Every action is a thin door to one security-definer function of
// migrations 237/238, which holds the money rules; what lives here is what the database cannot
// know: the bolívares typed at the counter and the rate that converts them, the rate snapshot of
// a fiado left by an early delivery, and the business's own «today».
//
// Explicit ownership check in every action (CLAUDE.md, «Explicit ownership checks in server
// actions»): the layaway id comes from the browser, so it is read back with the business's `owner_id`
// before anything is sent. The functions check it again; RLS is the third line.

import { asUsdEurDecimals, roundMoney, tidyMoney, moneyTolerance, moneyUnit, convertedMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { sendLayawayReady } from "@/lib/whatsapp/layaway-notices";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { trialEndsLabel, type LayawayNoticesSetting } from "@/lib/layaways/notices-setting";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { getOwnerRateContextResult } from "@/lib/exchange-rate/owner-rate";
import { resolveMovementRateSnapshot } from "@/lib/exchange-rate/resolve-movement-rate";
import { isMethodForBook, type PaymentMethod } from "@/lib/payments/methods";
import { businessToday } from "@/lib/promotions/rules";
import { layawayInstallments } from "@/lib/layaways/installments";
import { layawayBook, type LayawayBookRow } from "@/lib/layaways/book";
import type { LedgerCurrency } from "@/lib/types";
import { recalcularSelloDelPedido } from "@/lib/orders/monedas-pendientes";
import { actionContext, isPermissionDenial, notAllowed, NOT_ALLOWED_BY_DB, trackAs, type ActionContext } from "@/lib/auth/action-context";
import { can } from "@/lib/auth/session-context";
import type { PermissionKey } from "@/lib/permissions/catalog";
import { moneyProps } from "@/lib/analytics/amounts";
import { cuotaDaysError } from "@/lib/cuotas-dates";
import type { EventProps, LayawayRejectionReason } from "@/lib/analytics/events";

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Currency = "USD" | "EUR" | "COP";

export type ResultadoDeApartado = { ok: true } | { ok: false; error: string };

// Every money figure here is rounded and compared at its currency's precision, the same as the
// screens: 3 decimals for dollars and euros, 2 for pesos (owner's decision of 2026-12-17). It was
// a flat `r2` and a half-cent tolerance until then.
// The retention and what it leaves to refund keep four decimals (owner's decision of 2026-12-10,
// `retentionAmountOfPercent`): rounding them to cents here would turn «Devuelves $1,305. Retienes
// $0,145.» into $1,31 and $0,15, a cent more than the business holds.
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const bookOf = (c: string): LedgerCurrency | null => (c === "USD" || c === "EUR" ? c : null);

// What the database answers, in the shopkeeper's words. Anything not in the map is a bug: it is
// logged and the shopkeeper reads a generic sentence, never the raw text.
const ERRORES = {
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
} satisfies Record<string, string>;

function traducir(error: { message: string }, donde: string, porDefecto: string): string {
  if (error.message.includes("sin_permiso")) return NOT_ALLOWED_BY_DB;
  const codigo = (Object.keys(ERRORES) as (keyof typeof ERRORES)[]).find((k) => error.message.includes(k));
  if (!codigo) console.error(`${donde}:`, error.message);
  return codigo ? ERRORES[codigo] : porDefecto;
}

// ── ANALYTICS: WHY A LAYAWAY DOOR SAID NO ─────────────────────────────────────
//
// The Spanish codes above, as the English codes Mixpanel groups by (CLAUDE.md: values are
// codes in English). Keyed by the code, so a new entry in ERRORES without one here fails `tsc`.
const MOTIVO: Record<keyof typeof ERRORES, LayawayRejectionReason> = {
  sin_sesion: "no_session",
  cuenta_pausada: "paused_account",
  apartado_no_encontrado: "not_found",
  apartado_cerrado: "closed",
  abono_excede_lo_que_falta: "exceeds_remaining",
  moneda_sin_productos: "currency_not_in_layaway",
  sin_productos: "no_lines",
  linea_no_valida: "line_invalid",
  falta_fiado: "fiado_missing",
  fiado_sobra: "changed_meanwhile",
  quien_cancela: "canceller_missing",
  moneda_sin_dinero: "changed_meanwhile",
  moneda_repetida: "settlement_invalid",
  falta_decidir_el_dinero: "settlement_invalid",
  monto_invalido: "invalid_amount",
  sin_retencion_si_cancela_el_negocio: "retention_invalid",
  retencion_mayor_a_la_acordada: "retention_invalid",
  falta_metodo: "payment_method_invalid",
  fiado_repetido: "fiado_invalid",
  fiado_ajeno: "fiado_invalid",
  fiado_saldado: "fiado_invalid",
  excede_el_fiado: "fiado_invalid",
  reparto_no_cuadra: "settlement_invalid",
  hay_deuda_en_esa_moneda: "debt_in_currency",
  fecha_limite_no_valida: "deadline_invalid",
  cuotas_no_validas: "installments_invalid",
  motivo_largo: "reason_too_long",
  cuota_despues_de_la_fecha: "installments_invalid",
  cuotas_no_cuadran: "installments_invalid",
  tiene_abonos: "has_payments",
  tiene_entregas: "has_deliveries",
};

// FROM THE SENTENCE THE SHOPKEEPER READ, because that is what every `return` carries. The map
// covers every code; the patterns cover the few sentences written inline in the actions. An
// unknown one counts as `db_error`, which is also what the generic «No pudimos…» means.
function motivoDelRechazo(error: string): LayawayRejectionReason {
  const codigo = (Object.keys(ERRORES) as (keyof typeof ERRORES)[]).find((k) => ERRORES[k] === error);
  if (codigo) return MOTIVO[codigo];
  if (error === MENSAJE_CUENTA_PAUSADA) return "paused_account";
  if (/volvió a registrar/.test(error)) return "order_reregistered";
  if (/papelera/.test(error)) return "not_found";
  if (/pagada completa/.test(error)) return "currency_paid";
  if (/tasa/.test(error)) return "rate_missing";
  if (/cuotas/i.test(error)) return "installments_invalid";
  if (/plazo/.test(error)) return "term_invalid";
  if (/método/.test(error)) return "payment_method_invalid";
  if (/monto/.test(error)) return "invalid_amount";
  return "db_error";
}

// HOW OFTEN A LAYAWAY SHEET IS REFUSED, AND WHY. What it decides: a reason that keeps coming back
// is a sheet that asks for something the shopkeeper does not understand, and the copy or the
// default to fix. Counted on the server after the refusal, filed under the owner; a refusal with
// no session has no one to file it under and is not counted.
async function contarRechazo(
  action: EventProps["Layaway Action Rejected"]["action"],
  resultado: { ok: boolean; error?: string },
): Promise<void> {
  // Nor is a box the owner left unticked: it is not a rule of the layaway.
  if (resultado.ok || !resultado.error || isPermissionDenial(resultado.error)) return;
  try {
    const a = await actionContext("member");
    if (!a.ok) return;
    trackAs(a, "Layaway Action Rejected", { action, reason: motivoDelRechazo(resultado.error) });
  } catch {
    // Analytics never changes what the shopkeeper reads.
  }
}


type Contexto = {
  // Who is doing it and whose business it is: the events and the employee's own limits.
  a: ActionContext;
  ownerId: string;
  country: string | null;
  clientId: string;
  status: string;
  // The decimals the layaway was MADE with, never the business's setting of today: its book was
  // rounded with them, and `layaway_book` in the database keeps rounding with the same ones.
  usdEur: UsdEurDecimals;
};

// THE SESSION, THE PERMISSION, THE PAUSE AND THE OWNERSHIP, once for every action. The functions
// of the database ask for the permission again (282).
async function abrir(
  key: PermissionKey,
  layawayId: string,
): Promise<{ ok: true; supabase: Supabase; c: Contexto } | { ok: false; error: string }> {
  const a = await actionContext(key);
  if (!a.ok) return { ok: false, error: a.error };
  const { supabase, ctx } = a;
  if (!(await puedeEscribir(supabase, ctx.ownerId))) return { ok: false, error: MENSAJE_CUENTA_PAUSADA };
  if (typeof layawayId !== "string" || !/^[0-9a-f-]{36}$/i.test(layawayId)) {
    return { ok: false, error: ERRORES.apartado_no_encontrado };
  }
  const [{ data: apartado }, { data: owner }] = await Promise.all([
    supabase
      .from("layaways")
      .select("id, client_id, status, usd_eur_decimals")
      .eq("id", layawayId)
      .eq("owner_id", ctx.ownerId)
      .is("deleted_at", null)
      .maybeSingle(),
    supabase.from("owners").select("country").eq("id", ctx.ownerId).maybeSingle(),
  ]);
  if (!apartado) return { ok: false, error: ERRORES.apartado_no_encontrado };
  return {
    ok: true,
    supabase,
    c: {
      a,
      ownerId: ctx.ownerId,
      country: (owner?.country as string | null) ?? null,
      clientId: apartado.client_id as string,
      status: apartado.status as string,
      usdEur: asUsdEurDecimals(apartado.usd_eur_decimals),
    },
  };
}

// THE BOOK AS THE DATABASE WILL SEE IT, from the rows the owner can read.
async function leerLibro(supabase: Supabase, layawayId: string, usdEur: UsdEurDecimals): Promise<LayawayBookRow[]> {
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
    usdEur,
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
  const r = await abonar(entrada);
  await contarRechazo("payment", r);
  return r;
}

async function abonar(entrada: AbonoAlApartado): Promise<ResultadoDeApartado> {
  const abierto = await abrir("layaways.create", entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { supabase, c } = abierto;
  const { usdEur } = c;
  if (c.status !== "open") return { ok: false, error: ERRORES.apartado_cerrado };

  const libro = await leerLibro(supabase, entrada.layawayId, usdEur);
  const fila = libro.find((b) => b.currency === entrada.currency);
  if (!fila) return { ok: false, error: ERRORES.moneda_sin_productos };
  if (fila.remaining <= moneyTolerance(fila.currency)) return { ok: false, error: "Esa moneda ya está pagada completa." };

  // The method is required (frame 6 draws it with no «opcional»), and has to belong to the book.
  if (!isMethodForBook(entrada.paymentMethod, bookOf(entrada.currency))) {
    return { ok: false, error: "Elige el método de pago." };
  }

  // ONLY A PHOTO OF THIS BUSINESS, as the abono and the sale ask: the path comes from the browser.
  const foto = entrada.photoPath?.trim() || null;
  if (foto && !foto.startsWith(`${c.ownerId}/`)) return { ok: false, error: "No pudimos guardar la foto." };

  let amount: number;
  let rateUsed: number | null = null;
  if (entrada.entryCurrency === "VES") {
    const bs = Number(entrada.entryAmount);
    if (!Number.isFinite(bs) || bs <= 0) return { ok: false, error: "Revisa el monto en bolívares." };
    if (entrada.currency === "COP") return { ok: false, error: "Revisa el monto." };
    // THE RATE IS THE SERVER'S, like a sale's payment: «Aplicar tasa BCV prevista» is a flag,
    // never a figure from the browser.
    const resultado = await getOwnerRateContextResult(supabase, c.ownerId);
    if (resultado.kind !== "ve") return { ok: false, error: "Ahora mismo no tenemos la tasa del BCV para convertir los bolívares." };
    let tasa = entrada.currency === "USD" ? resultado.context.effectiveRate.usd : resultado.context.effectiveRate.eur;
    if (entrada.usarPrevista) {
      const sello = await resolveMovementRateSnapshot(supabase, c.ownerId, entrada.currency, true);
      if (sello.ok && sello.snapshot.rateModeUsed === "BCV_PREVISTA" && sello.snapshot.exchangeRateUsed) {
        tasa = sello.snapshot.exchangeRateUsed;
      }
    }
    if (!tasa || !(tasa > 0)) return { ok: false, error: "Ahora mismo no tenemos la tasa del BCV para convertir los bolívares." };
    rateUsed = tasa;
    // At the decimals the business chose, landing on what is left when that has a third one.
    const decimals = await ownerUsdEurDecimals(supabase, c.ownerId);
    amount = convertedMoney(bs / tasa, fila.remaining, entrada.currency, decimals);
    // WITHIN ONE CENT OF WHAT IS LEFT, IT IS WHAT IS LEFT. The screen proposes the bolívares of
    // the exact remainder («Falta $30,00 en dólares: Bs. 26.586,90 hoy»), and converting them back
    // can land a cent above it (CLAUDE.md, «Por qué una reconversión no devuelve lo mismo»). The
    // same rule as `LayawayPaymentFields` at the counter, so the shopkeeper's exact figure is not
    // refused as «se pasa». The typed bolívares are still stored as typed.
    // «One cent» is one unit of the decimals used to convert, as at the counter.
    if (amount > fila.remaining && amount - fila.remaining <= moneyUnit(fila.currency, decimals) + moneyTolerance(fila.currency)) amount = fila.remaining;
  } else {
    // Typed in its own currency: kept as typed, at the most the column's currency holds.
    amount = tidyMoney(Number(entrada.amount), entrada.currency);
  }
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Escribe el monto del abono." };
  // D9, frame 7: never more than what is left. The trigger refuses it too; asked here so the
  // message names the figure.
  if (amount - fila.remaining > moneyTolerance(fila.currency)) {
    return { ok: false, error: ERRORES.abono_excede_lo_que_falta };
  }

  const { data: pagoGuardado, error } = await supabase.rpc("add_layaway_payment", {
    p_layaway_id: entrada.layawayId,
    p_currency: entrada.currency,
    p_amount: amount,
    // THE TYPED FIGURE, stored as typed (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»).
    p_entry_currency: entrada.entryCurrency === "VES" ? "VES" : entrada.currency,
    p_entry_amount: entrada.entryCurrency === "VES" ? Number(entrada.entryAmount) : amount,
    p_rate_used: rateUsed,
    p_payment_method: entrada.paymentMethod ?? null,
    p_photo_path: foto,
    p_description: entrada.description?.trim() ? entrada.description.trim().slice(0, 500) : null,
  });
  if (error) return { ok: false, error: traducir(error, "abonarApartado", "No pudimos guardar el abono. Vuelve a intentarlo.") };

  // HOW LAYAWAYS GET PAID: how many abonos a layaway takes, in bolívares or in the currency, and
  // how many reach the end. What it decides, with «Layaway Created»: if most layaways stall
  // after the initial payment, the reminder of the next installment (stage 7) is what to build
  // first. After the write, on the server; filed under the owner.
  trackAs(c.a, "Layaway Payment Recorded", {
    layaway_id: entrada.layawayId,
    client_id: c.clientId,
    currency: entrada.currency,
    entry_currency: entrada.entryCurrency === "VES" ? "VES" : entrada.currency,
    completes_currency: fila.remaining - amount <= moneyTolerance(fila.currency),
    ...moneyProps("amount", [[entrada.currency, amount]]),
  });

  // T3, «completaste el pago» (CT-186, stage 7): only when THIS payment left every currency
  // covered -- `fully_paid` is the database's answer from the same book. After the response, so
  // a slow or failed WhatsApp never costs the payment.
  const guardado = (pagoGuardado as { payment_id: string; fully_paid: boolean }[] | null)?.[0];
  if (guardado?.fully_paid) {
    after(async () => {
      const r = await sendLayawayReady(entrada.layawayId, guardado.payment_id ?? null);
      if (r.estado === "fallido") console.error("[abonarApartado] layaway_ready_for_pickup:", r.error);
    });
  }

  revalidar(entrada.layawayId, c.clientId);
  return { ok: true };
}

// ── ENTREGAR (frames 8, 9 and 10) ───────────────────────────────────────────

export type FiadoDeEntrega = {
  currency: Currency;
  plazoDias: number;
  cuotas: number;
  // The cuotas' dates typed by hand (owner's request of 2026-12-11, `lib/cuotas-dates.ts`), the
  // last one being `plazoDias`. Absent or null: the automatic dates.
  cuotaDays?: number[] | null;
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
  const r = await entregar(entrada);
  await contarRechazo("delivery", r);
  return r;
}

async function entregar(entrada: EntregaDelApartado): Promise<ResultadoDeEntrega> {
  const abierto = await abrir("layaways.manage", entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { supabase, c } = abierto;
  const { usdEur } = c;
  if (c.status !== "open") return { ok: false, error: ERRORES.apartado_cerrado };

  const ids = [...new Set((entrada.lineIds ?? []).filter((x) => typeof x === "string"))];
  if (ids.length === 0) return { ok: false, error: ERRORES.sin_productos };

  const [{ data: lineas }, libro] = await Promise.all([
    supabase
      .from("layaway_lines")
      .select("id, currency, quantity, unit_price, delivered_at, released_at")
      .eq("layaway_id", entrada.layawayId),
    leerLibro(supabase, entrada.layawayId, usdEur),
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
    valorPorMoneda.set(cur, tidyMoney((valorPorMoneda.get(cur) ?? 0) + roundMoney(Number(l.quantity) * Number(l.unit_price), cur, usdEur), cur));
  }
  const cargos: Record<string, unknown>[] = [];
  for (const [currency, valor] of valorPorMoneda) {
    const held = Math.max(libro.find((b) => b.currency === currency)?.held ?? 0, 0);
    const owed = tidyMoney(valor - Math.min(valor, held), currency);
    if (owed <= moneyTolerance(currency)) continue;
    // WHAT IS NOT COVERED IS CREDIT, and giving credit is its own box: without it this would be
    // the back door to a fiado.
    if (!can(c.a.ctx, "sales.credit")) return { ok: false, error: notAllowed("sales.credit") };
    const f = (entrada.fiados ?? []).find((x) => x.currency === currency);
    if (!f) return { ok: false, error: ERRORES.falta_fiado };
    const plazo = Number(f.plazoDias);
    const cuotas = Number(f.cuotas);
    if (!Number.isInteger(plazo) || plazo < 1 || plazo > 365) return { ok: false, error: "Revisa el plazo del fiado." };
    if (!Number.isInteger(cuotas) || cuotas < 1 || cuotas > 36 || cuotas > plazo) {
      return { ok: false, error: "Revisa las cuotas: no pueden ser más que los días del plazo." };
    }
    // Manual dates, with the screen's own rule; the term must be the last one.
    const dias = f.cuotaDays ?? null;
    if (dias != null) {
      const mal =
        cuotas < 2
          ? "Las fechas a mano son para un fiado en cuotas."
          : (cuotaDaysError(dias, cuotas) ?? (dias[dias.length - 1] !== plazo ? "El plazo tiene que ser el de la última cuota." : null));
      if (mal) return { ok: false, error: mal };
    }
    // The fiado's rate snapshot, by the abono's own door (as `registrarVenta` does for its fiado).
    const sello = await resolveMovementRateSnapshot(supabase, c.ownerId, bookOf(currency), f.usarPrevista === true);
    if (!sello.ok) return { ok: false, error: sello.error };
    const s = sello.snapshot;
    cargos.push({
      currency,
      plazo_dias: plazo,
      // ONE INSTALMENT IS STORED AS NULL. `movements_cuotas_check` (migration 118) only takes null
      // or 2..36, because «no cuotas» and «1 cuota» are the same fiado. Until 2026-12-09 this sent
      // the sheet's «Pago único» as 1, and every delivery that left a single-payment fiado was
      // refused by the database -- found walking the flow at 375px, not by any suite.
      cuotas: cuotas > 1 ? cuotas : null,
      // Read by `deliver_layaway` from migration 257 on; only sent when there are manual dates, so
      // an automatic delivery keeps working where 257 has not run.
      ...(dias != null && cuotas > 1 ? { cuota_days: dias } : {}),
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

  // HOW A LAYAWAY ENDS WELL: delivered whole, or in parts, and how often an early delivery leaves
  // a fiado behind. What it decides: many partial deliveries with fiados mean shopkeepers use the
  // layaway as credit, and the fiado's own reminders matter more than the layaway's. The sale it
  // writes does NOT send «Sale Completed» (it is born in `deliver_layaway`, not in
  // `registrarVenta`), so this is the only count of it. Filed under the owner.
  trackAs(c.a, "Layaway Delivered", {
    layaway_id: entrada.layawayId,
    client_id: c.clientId,
    sale_id: fila?.sale_id ?? null,
    lines_delivered: ids.length,
    fully_delivered: fila?.fully_delivered === true,
    fiados_created: cargos.length,
  });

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
  const r = await cancelar(entrada);
  await contarRechazo("cancel", r);
  return r;
}

async function cancelar(entrada: CancelacionDelApartado): Promise<ResultadoDeApartado> {
  const abierto = await abrir("layaways.manage", entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { supabase, c } = abierto;
  if (c.status !== "open") return { ok: false, error: ERRORES.apartado_cerrado };
  if (entrada.cancelledBy !== "client" && entrada.cancelledBy !== "business") return { ok: false, error: ERRORES.quien_cancela };

  const reparto: Record<string, unknown>[] = [];
  for (const s of entrada.settlement ?? []) {
    const refunded = r4(Number(s.refunded) || 0);
    const retained = r4(Number(s.retained) || 0);
    const toCredit = tidyMoney(Number(s.toCredit) || 0, s.currency);
    if ([refunded, retained, toCredit].some((n) => !Number.isFinite(n) || n < 0)) return { ok: false, error: ERRORES.monto_invalido };
    if (refunded > 0 && !isMethodForBook(s.refundMethod, bookOf(s.currency))) return { ok: false, error: ERRORES.falta_metodo };
    const fiados = (s.fiados ?? [])
      .map((f) => ({ fiado_id: f.fiadoId, amount: tidyMoney(Number(f.amount), s.currency) }))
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

  // HOW A LAYAWAY ENDS BADLY, and what happens to the money. What it decides: who cancels more,
  // the client or the business, and whether the retention is actually kept or given back. A
  // retention agreed and never kept says the option is not worth its place on the form. Money per
  // currency, never summed. Filed under the owner.
  const suma = (k: "refunded" | "retained" | "to_credit") =>
    reparto.map((x) => [String(x.currency), Number(x[k])] as const);
  trackAs(c.a, "Layaway Cancelled", {
    layaway_id: entrada.layawayId,
    client_id: c.clientId,
    cancelled_by: entrada.cancelledBy,
    moved_to_other_product: entrada.movedToOtherProduct === true,
    stock_discarded_lines: entrada.discardAdded?.length ?? 0,
    ...moneyProps("refunded", suma("refunded")),
    ...moneyProps("retained", suma("retained")),
    ...moneyProps("to_credit", suma("to_credit")),
    ...moneyProps(
      "to_fiados",
      reparto.map((x) => [
        String(x.currency),
        (x.fiados as { amount: number }[]).reduce((t, f) => t + f.amount, 0),
      ] as const),
    ),
  });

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
  const r = await cambiarFecha(entrada);
  await contarRechazo("deadline", r);
  return r;
}

async function cambiarFecha(entrada: CambioDeFecha): Promise<ResultadoDeApartado> {
  const abierto = await abrir("layaways.manage", entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { supabase, c } = abierto;
  const { usdEur } = c;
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
    leerLibro(supabase, entrada.layawayId, usdEur),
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
      corrida = tidyMoney(corrida + Number(i.amount), b.currency);
      if (corrida - despues <= moneyTolerance(b.currency)) {
        conservado = corrida;
        ultimo = Number(i.number);
      }
    }
    restante[b.currency] = tidyMoney(b.total - b.charged - inicial - conservado, b.currency);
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

  // HOW OFTEN A DEADLINE MOVES. What it decides: if most layaways get more time, the default term
  // on the form is too short. The reason is never sent, only whether there was one (it is free
  // text). Filed under the owner.
  trackAs(c.a, "Layaway Deadline Changed", { layaway_id: entrada.layawayId, days_to_deadline: dias, installments: cuotas, has_reason: motivo != null });

  revalidar(entrada.layawayId, c.clientId);
  return { ok: true };
}

// ── ELIMINAR (frames 17b and 17c) ───────────────────────────────────────────

export async function eliminarApartado(entrada: { layawayId: string; discardAdded?: string[] }): Promise<ResultadoDeApartado> {
  const r = await eliminar(entrada);
  await contarRechazo("delete", r);
  return r;
}

async function eliminar(entrada: { layawayId: string; discardAdded?: string[] }): Promise<ResultadoDeApartado> {
  const abierto = await abrir("layaways.manage", entrada.layawayId);
  if (!abierto.ok) return abierto;
  const { supabase, c } = abierto;

  const { error } = await supabase.rpc("trash_layaway", {
    p_layaway_id: entrada.layawayId,
    p_discard_added: entrada.discardAdded?.length ? entrada.discardAdded : null,
  });
  if (error) return { ok: false, error: traducir(error, "eliminarApartado", "No pudimos eliminar el apartado. Vuelve a intentarlo.") };

  revalidar(entrada.layawayId, c.clientId);
  revalidatePath("/papelera");
  const pedidoId = await reselloDelPedido(c.a, entrada.layawayId);

  // HOW MANY LAYAWAYS ARE UNDONE, and how many of those came from a catalogue order. What it
  // decides, with «Layaway Restored»: a delete followed by a restore is a mistake the screen
  // let happen. Filed under the owner.
  trackAs(c.a, "Layaway Deleted", { layaway_id: entrada.layawayId, client_id: c.clientId, from_order: pedidoId != null });
  return { ok: true };
}

// ── THE CATALOGUE ORDER BEHIND A LAYAWAY (frame 14) ─────────────────────────
//
// A layaway set aside from an order seals that order's currency like a sale does (border 22 of
// APARTADO-PLAN). Sending it to the trash must give the currency back to the order -- «Registrar»
// again, and the bell counting it -- and restoring it must take it away again. The same function
// that a sale's delete and restore call (`recalcularSelloDelPedido`): it asks the data again
// instead of undoing a stamp by hand. A failure there is logged and does not undo the trash.
// Returns the order's id, or null when the layaway did not come from one.
async function reselloDelPedido({ supabase, ctx }: ActionContext, layawayId: string): Promise<string | null> {
  const { data } = await supabase.from("layaways").select("catalog_order_id").eq("id", layawayId).maybeSingle();
  const pedidoId = (data?.catalog_order_id as string | null) ?? null;
  if (!pedidoId) return null;
  // An employee who handles layaways does not write orders: the server writes the seal for him.
  await recalcularSelloDelPedido(supabase, pedidoId, ctx.isOwner ? undefined : { ownerId: ctx.ownerId, server: createServiceClient() });
  revalidatePath("/", "layout");
  revalidatePath(`/productos/ordenes/${pedidoId}`, "layout");
  return pedidoId;
}

// WHETHER RESTORING WOULD SELL THE SAME PART OF AN ORDER TWICE. Trashing the layaway gave its
// currency back to the order, and the shopkeeper may have registered it again since, as a sale or
// a new layaway. Restoring then would leave two live operations for the same goods: the customer
// owing them twice. Refused, with the way out.
async function chocaConElPedido(supabase: Supabase, layawayId: string, ownerId: string): Promise<boolean> {
  const { data: apartado } = await supabase
    .from("layaways")
    .select("catalog_order_id, layaway_lines(currency)")
    .eq("id", layawayId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  const pedidoId = (apartado?.catalog_order_id as string | null) ?? null;
  if (!pedidoId) return false;
  const suyas = new Set(
    ((apartado?.layaway_lines ?? []) as { currency: string | null }[]).map((l) => String(l.currency ?? "")),
  );
  const [{ data: ventas }, { data: otros }] = await Promise.all([
    supabase.from("sales").select("id, sale_lines(currency)").eq("catalog_order_id", pedidoId).is("deleted_at", null),
    supabase
      .from("layaways")
      .select("id, layaway_lines(currency)")
      .eq("catalog_order_id", pedidoId)
      .eq("owner_id", ownerId)
      .is("deleted_at", null)
      .neq("id", layawayId),
  ]);
  const ocupadas = [
    ...((ventas ?? []) as { sale_lines: { currency: string | null }[] }[]).flatMap((v) => v.sale_lines ?? []),
    ...((otros ?? []) as { layaway_lines: { currency: string | null }[] }[]).flatMap((a) => a.layaway_lines ?? []),
  ].map((l) => String(l.currency ?? ""));
  return ocupadas.some((m) => suyas.has(m));
}

// ── RESTAURAR (the papelera, migration 239) ─────────────────────────────────

// What had to be added to the inventory so the layaway could take its products back: the
// screen says it, «si no lo hay, avisa» (owner's decision of 2026-12-04).
export type ResultadoDeRestaurar = { ok: true; sumados: { name: string; added: number }[] } | { ok: false; error: string };

export async function restaurarApartado(entrada: { layawayId: string }): Promise<ResultadoDeRestaurar> {
  const r = await restaurar(entrada);
  await contarRechazo("restore", r);
  return r;
}

async function restaurar(entrada: { layawayId: string }): Promise<ResultadoDeRestaurar> {
  const a = await actionContext("layaways.manage");
  if (!a.ok) return { ok: false, error: a.error };
  const { supabase, ctx } = a;
  if (!(await puedeEscribir(supabase, ctx.ownerId))) return { ok: false, error: MENSAJE_CUENTA_PAUSADA };
  if (typeof entrada.layawayId !== "string" || !/^[0-9a-f-]{36}$/i.test(entrada.layawayId)) {
    return { ok: false, error: ERRORES.apartado_no_encontrado };
  }
  // Explicit ownership check, on the TRASHED row: `abrir` reads only live ones.
  const { data: apartado } = await supabase
    .from("layaways")
    .select("id, client_id")
    .eq("id", entrada.layawayId)
    .eq("owner_id", ctx.ownerId)
    .not("deleted_at", "is", null)
    .maybeSingle();
  if (!apartado) return { ok: false, error: "Este apartado ya no está en la papelera." };
  if (await chocaConElPedido(supabase, entrada.layawayId, ctx.ownerId)) {
    return {
      ok: false,
      error: "Esa parte del pedido ya se volvió a registrar. Para restaurar este apartado, elimina primero lo que se registró después.",
    };
  }

  const { data, error } = await supabase.rpc("restore_layaway", { p_layaway_id: entrada.layawayId });
  if (error) return { ok: false, error: traducir(error, "restaurarApartado", "No pudimos restaurar el apartado. Vuelve a intentarlo.") };
  const fila = (data as { added: { name: string; added: number }[] | null }[] | null)?.[0];

  revalidar(entrada.layawayId, apartado.client_id as string);
  revalidatePath("/papelera");
  await reselloDelPedido(a, entrada.layawayId);

  // See «Layaway Deleted». `stock_added_lines`: products the inventory had to grow for, the case
  // the restore warns about (owner's decision of 2026-12-04). Filed under the owner.
  trackAs(a, "Layaway Restored", {
    layaway_id: entrada.layawayId,
    client_id: apartado.client_id as string,
    stock_added_lines: (fila?.added ?? []).length,
  });
  return {
    ok: true,
    sumados: (fila?.added ?? []).map((x) => ({ name: String(x.name), added: Number(x.added) })),
  };
}

// ── THE LAYAWAY NOTICES' SWITCH (frames 1d-1g, 28-28c) ──────────────────────────────────────
// Read and written for the session's own owner only: no id comes from the browser. The plan is
// read through the service role because `layaway_notices_plan` (244) is not granted to
// `authenticated` -- it takes an owner id, and an owner must not be able to ask about another.
//
// THE SERVICE KEY CALLS THE FUNCTION AND NOTHING ELSE. The owner's row and the trial's end are
// read with his own session: `owners` and `subscriptions` hold no grant for `service_role` in
// production, so reading them with that key works in dev and fails there, and this function
// would have answered null for every business -- no switch in Mi negocio, no box in the payment
// (`qa:service-role`, v0.18.0 checklist, 2026-12-09). `mi_fin_de_prueba` (175) returns the end
// date only while the trial runs, which is the only case that draws it.
export async function leerAvisosDeApartado(): Promise<LayawayNoticesSetting | null> {
  // Whoever works here reads it: the payment form needs to know whether the client is told. The
  // trial's end is the plan's business and stays with the owner.
  const a = await actionContext("member");
  if (!a.ok) return null;
  const { supabase, ctx } = a;
  const service = createServiceClient();
  const [{ data: plan, error: planError }, { data: owner }, { data: trialEndsAt }, escribe] = await Promise.all([
    service.rpc("layaway_notices_plan", { p_owner: ctx.ownerId }),
    supabase.from("owners").select("layaway_whatsapp_notices, country").eq("id", ctx.ownerId).maybeSingle(),
    supabase.rpc("mi_fin_de_prueba"),
    puedeEscribir(supabase, ctx.ownerId),
  ]);
  // Fails toward drawing nothing: before 244 runs the function does not exist.
  if (planError || !owner || (plan !== "max" && plan !== "trial" && plan !== "none")) {
    if (planError) console.error("[leerAvisosDeApartado]", planError.message);
    return null;
  }
  return {
    plan,
    switchedOn: owner.layaway_whatsapp_notices !== false,
    trialEndsLabel:
      plan === "trial" && ctx.isOwner ? trialEndsLabel(trialEndsAt as string | null, owner.country as string | null) : null,
    paused: !escribe,
  };
}

export async function cambiarAvisosDeApartado(
  activar: boolean,
  source: "settings" | "payment_box",
): Promise<{ error: string | null }> {
  // Only the owner for now: the box «Notificaciones» (`business.layaway_notices`) opens it when
  // Mi negocio gets its permissions (PL-52, block G), with the policy that lets him write it.
  const a = await actionContext(null);
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;
  // PAUSED: off yes, on no -- the rule of every switch in Notificaciones (owner, 2026-12-03).
  if (activar && !(await puedeEscribir(supabase, ctx.ownerId))) return { error: MENSAJE_CUENTA_PAUSADA };

  const { error } = await supabase
    .from("owners")
    .update({ layaway_whatsapp_notices: activar })
    // Explicit, as CLAUDE.md asks, though RLS already limits it to his own row.
    .eq("id", ctx.ownerId);
  if (error) {
    console.error("cambiarAvisosDeApartado:", error);
    return { error: "No pudimos guardar tu preferencia. Intenta de nuevo." };
  }

  // «¿Los dueños con el plan apagan los avisos de apartado?» -- the owner's fear of 2026-11-06,
  // «mi temor es que seamos muy invasivos y caigamos en spam», now about messages his clients
  // get. If owners switch them off soon after their first layaways, the three messages or their
  // timing are wrong and get reopened. `source` says whether it was the Mi negocio switch or the
  // box in the payment (1g). Filed under the owner; sent after the write, so it is a count.
  trackAs(a, "Layaway Notices Changed", { enabled: activar, source });
  revalidatePath("/profile", "layout");
  return { error: null };
}
