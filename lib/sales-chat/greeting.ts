import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { ownersPendingDeletion } from "@/lib/account-deletion";
import { localClock } from "@/lib/push/morning-summary";
import { templateSafe } from "@/lib/security/device-text";
import { enviarAvisoAlDueno } from "@/lib/whatsapp/send";
import { readTemplate } from "@/lib/whatsapp/kapso";

// THE 8:00 SALES GREETING (MS-58), `sales_day_start`. Every decision below is the owner's, dated
// in ../docs/WHATSAPP-CHAT-VENTAS-PLAN.md:
//   D58  it goes out every day, from the owners' number, outside the two-a-week cap (CLAUDE.md,
//        «La excepción: el chat de ventas por WhatsApp»): «el primer mensaje del día sí debe ir
//        para registrar ventas a través del botón "Registrar venta"».
//   D61  its way out is the «Detener recordatorio» quick reply. Meta does not block anything on
//        that tap: the webhook saves it (`sales_chat_set_greeting`) and THIS FILE respects it.
//   D62  a business that existed before the Terms named the greeting gets it only after being
//        told (`owners.sales_greeting_notice_at`); a new one, by accepting those Terms.
//   D63  only as Utility: «sino es utility no se usa». Read live from Meta on every run.
//   D64  «Registrar venta» opens the assistant in Sevenz with the short form.
//
// WHO GETS IT, in the order checked by `greetingDecision`:
//   1. Not 8:00-8:59 at the business -> nothing. The clock calls every 20 minutes so a failed call
//      does not cost the morning.
//   2. That number already got today's greeting (from this business or another on it) -> nothing.
//   3. Tapped «Detener recordatorio» -> nothing, until he says «Sí, mándamelo» (D60).
//   4. Paused account (trial over without a plan), or one asked to be deleted -> nothing.
//   5. The Terms that name the greeting are not in force, or this business has not accepted them
//      or been told -> nothing.

export const GREETING_TEMPLATE = "sales_day_start";

// THE DAY THE TERMS THAT NAME THE GREETING TAKE EFFECT (D62), as an ISO date. NULL TODAY, and
// that means NOBODY gets the greeting: no Terms say so yet. It is set, in the same release, when
// `Web/app/terminos-y-condiciones` gains the paragraph and the A3 notice reaches the businesses
// that existed before. Not an env variable on purpose: it travels with the Terms' own release.
export const GREETING_TERMS_IN_FORCE: string | null = null;

// D64: the button opens the assistant with the short form, empty when there is nothing to fill.
const BUTTON_SUFFIX = "asistente?venta=nueva";

const ZONE: Record<string, string> = { VE: "America/Caracas", CO: "America/Bogota" };

export type GreetingTarget = {
  owner_id: string;
  whatsapp: string;
  first_name: string | null;
  business_name: string | null;
  country: string | null;
  paused: boolean;
  accepted_terms_at: string | null;
  notice_at: string | null;
  stopped_at: string | null;
  last_on_phone_at: string | null;
};

export type GreetingSkip =
  | "fuera_de_hora"
  | "ya_enviado"
  | "detenido"
  | "cuenta_pausada"
  | "cuenta_por_borrar"
  | "sin_terminos";

export type GreetingDecision =
  | { skip: GreetingSkip }
  | { send: { name: string; date: string; periodKey: string } };

/** «28 de diciembre», in the business's own calendar. */
export function greetingDate(now: Date, country: string | null): string {
  return new Intl.DateTimeFormat("es-VE", {
    timeZone: ZONE[country ?? ""] ?? ZONE.VE,
    day: "numeric",
    month: "long",
  }).format(now);
}

/** Whether this business may get it under D62. Pure, for the suite. */
export function termsAllow(t: Pick<GreetingTarget, "accepted_terms_at" | "notice_at">, now: Date, inForce: string | null): boolean {
  if (!inForce) return false;
  const since = new Date(`${inForce}T00:00:00Z`);
  if (Number.isNaN(since.getTime()) || now < since) return false;
  // Signed up accepting the Terms that already name it…
  if (t.accepted_terms_at && new Date(t.accepted_terms_at) >= since) return true;
  // …or existed before and was told about the change (A3).
  return Boolean(t.notice_at);
}

export function greetingDecision(
  t: GreetingTarget,
  now: Date,
  ctx: { leaving: boolean; termsInForce: string | null },
): GreetingDecision {
  const clock = localClock(now, t.country);
  if (clock.hour !== 8) return { skip: "fuera_de_hora" };
  if (t.last_on_phone_at && localClock(new Date(t.last_on_phone_at), t.country).date === clock.date) {
    return { skip: "ya_enviado" };
  }
  if (t.stopped_at) return { skip: "detenido" };
  if (t.paused) return { skip: "cuenta_pausada" };
  if (ctx.leaving) return { skip: "cuenta_por_borrar" };
  if (!termsAllow(t, now, ctx.termsInForce)) return { skip: "sin_terminos" };
  // A row older than the rule that made `first_name` required can have it empty; «hola» is what
  // the weekly messages fall back to (`business-weekly-text.ts`), and it beats «Hola , tu…».
  const name = templateSafe(t.first_name?.trim() || t.business_name?.trim() || "") || "hola";
  return { send: { name, date: greetingDate(now, t.country), periodKey: clock.date } };
}

export type GreetingBatchResult = {
  destinatarios: number;
  enviados: number;
  fallidos: number;
  saltados: Partial<Record<GreetingSkip | "mismo_telefono" | "tope", number>>;
  // Set when the whole run sent nothing because of the template (D63).
  detenido?: "plantilla_marketing" | "plantilla_no_aprobada" | "plantilla_no_existe" | "plantilla_ilegible";
};

async function recordRun(result: GreetingBatchResult, error?: string) {
  // Instrumentation never takes the run down with it (same rule as `registrarLatido`).
  try {
    const { error: e } = await createServiceClient().rpc("sales_greeting_run_record", {
      p_result: result,
      p_stopped: result.detenido ?? null,
      p_error: error ?? null,
    });
    if (e) console.error("[saludo] sales_greeting_run_record:", e.message);
  } catch (e) {
    console.error("[saludo] sales_greeting_run_record:", e);
  }
}

// `onlyOwners`: the QA suite's door, so a run in dev never reaches a real phone. The clock never
// passes it. `readTemplateFn`: the suite's stand-in for Meta.
export async function sendSalesGreetings(
  now = new Date(),
  opts: { onlyOwners?: string[]; readTemplateFn?: typeof readTemplate; termsInForce?: string | null } = {},
): Promise<GreetingBatchResult> {
  const result: GreetingBatchResult = { destinatarios: 0, enviados: 0, fallidos: 0, saltados: {} };
  const termsInForce = opts.termsInForce === undefined ? GREETING_TERMS_IN_FORCE : opts.termsInForce;

  const { data, error } = await createServiceClient().rpc("sales_greeting_targets");
  if (error) {
    console.error("[saludo] sales_greeting_targets:", error.message);
    await recordRun(result, "No se pudo leer la lista de destinatarios.");
    throw new Error("No se pudo leer la lista de destinatarios.");
  }
  const targets = ((data ?? []) as GreetingTarget[]).filter((t) => !opts.onlyOwners || opts.onlyOwners.includes(t.owner_id));
  result.destinatarios = targets.length;

  const leaving = await ownersPendingDeletion();
  const due: { t: GreetingTarget; send: { name: string; date: string; periodKey: string } }[] = [];
  const phones = new Set<string>();
  for (const t of targets) {
    const d = greetingDecision(t, now, { leaving: leaving.has(t.owner_id), termsInForce });
    if ("skip" in d) {
      result.saltados[d.skip] = (result.saltados[d.skip] ?? 0) + 1;
      continue;
    }
    // Two businesses on one number: the first one due sends it, the number gets one.
    if (phones.has(t.whatsapp)) {
      result.saltados.mismo_telefono = (result.saltados.mismo_telefono ?? 0) + 1;
      continue;
    }
    phones.add(t.whatsapp);
    due.push({ t, send: d.send });
  }

  // D63, checked only when someone is due, so the quiet runs of the morning cost no call to Meta.
  if (due.length) {
    const state = await (opts.readTemplateFn ?? readTemplate)(GREETING_TEMPLATE);
    if (!state.ok) result.detenido = "plantilla_ilegible";
    else if (!state.template) result.detenido = "plantilla_no_existe";
    else if (state.template.category.toUpperCase() !== "UTILITY") result.detenido = "plantilla_marketing";
    else if (state.template.status.toUpperCase() !== "APPROVED") result.detenido = "plantilla_no_aprobada";
    if (result.detenido) {
      console.error(`[saludo] no sale: ${result.detenido}`, state.ok ? JSON.stringify(state.template) : state.error);
      await recordRun(result);
      return result;
    }
  }

  // In series, like every batch of this app: Kapso and the gate's caps are per message.
  for (const { t, send } of due) {
    const r = await enviarAvisoAlDueno({
      ownerId: t.owner_id,
      to: t.whatsapp,
      plantilla: GREETING_TEMPLATE,
      periodKey: send.periodKey,
      parametrosCuerpo: [
        { nombre: "owner_name", texto: send.name },
        { nombre: "date", texto: send.date },
      ],
      parametroBoton: { nombre: "1", texto: BUTTON_SUFFIX },
    });
    if (r.estado === "enviado") result.enviados += 1;
    else if (r.estado === "fallido") result.fallidos += 1;
    else if (r.motivo === "ya_enviado") result.saltados.ya_enviado = (result.saltados.ya_enviado ?? 0) + 1;
    else result.saltados.tope = (result.saltados.tope ?? 0) + 1;
  }

  await recordRun(result);
  return result;
}
