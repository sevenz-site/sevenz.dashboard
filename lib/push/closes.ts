import { usdEurDecimalsByOwner } from "@/lib/money/owner-decimals";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { ownersPendingDeletion } from "@/lib/account-deletion";
import { sendPushToOwner } from "@/lib/push/send";
import { localClock, type MorningTarget } from "@/lib/push/morning-summary";
import { cargarCierreDelMesServidor, hoyDelNegocio, MONTHS, type CierreDelMes, type MesCerrado } from "@/lib/reports/cierre-del-mes";
import { mesDelNegocio, semanaEnCurso } from "@/lib/reports/cierres-por-tramo";
import { monthlySalesSummary, profitSummary, type WeeklyTarget } from "@/lib/whatsapp/business-weekly-text";

// THE CLOSE NOTICES (MS-5, NOTIFICACIONES-PUSH-PLAN.md §3 and §5). Built on 2026-12-17 at the
// owner's request («construye los avisos de cierre»). ONE NOTICE A DAY in this slot, chosen by
// the business's calendar (plan §3, owner's decisions of 2026-12-11):
//
//   last day of the month   19:00   month close   (no day or week close that day)
//   Friday                  17:30   week close    (no day close)
//   any other day           17:00   day close; with no sale today, Monday to Wednesday sends
//                                   «Hoy no registraste ventas» instead
//
// WHAT IT SAYS, owner's decisions of 2026-12-17:
//   - With sales: «Hasta ahora: 5 ventas por $340,00 y 3 ventas por €50,00. Ganancia: $120,00 y
//     €15,00.» («Ventas y ganancia»). The profit is left out when the period's lines do not reach
//     MIN_COBERTURA with a frozen cost: the Reportes card draws «—» there, and a figure here
//     would invent it («Vacío no es cero», CLAUDE.md).
//   - With no sale the notice still goes («Le llega igual»): the day close says «Hoy no
//     registraste ventas todavía.» on Thursday, Saturday and Sunday, and Monday to Wednesday get
//     «Hoy no registraste ventas» with the call to note them down («Todos los días, con tope»).
//     The week and the month in zero say so too («Sí, salvo 15+ días»).
//   - THE CAP: with 15 days or more without registering, no zero notice at all. Otherwise a
//     business that left the app gets a zero every day, which is how people switch notices off.
//     A business that never registered anything (`days_since_record` null) gets none either:
//     its first week is the onboarding WhatsApp's.
//
// THE FIGURES ARE REPORTES'. `cargarCierreDelMesServidor` reads the period's raw rows through
// `whatsapp_monthly_close_rows` (213, any span) and ends in `calcularCierre`, the arithmetic of
// the «Cierre del día / de la semana / del mes» cards. The week is Monday to today and the month
// the 1st to today, the spans those cards call «hasta ahora». Tapping opens that card.

export type CloseKind = "day_close" | "week_close" | "month_close" | "no_sales";

export const CLOSE_KINDS: readonly CloseKind[] = ["day_close", "week_close", "month_close", "no_sales"];

export type CloseSkip =
  | "fuera_de_hora"
  | "ya_enviado"
  | "cuenta_pausada"
  | "cuenta_por_borrar"
  | "poco_uso"
  | "sin_dispositivos"
  | "error_al_leer";

type Slot = { kind: "day_close" | "week_close" | "month_close"; from: number; to: number };

// Minutes after local midnight. Each window is two hours, so a failed call is retried and the
// last call still ends before 21:00, when nothing scheduled may go out (plan §5.5).
export function slotOf(now: Date, country: string | null): Slot | null {
  const clock = localClock(now, country);
  const [y, m, d] = clock.date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const slot: Slot =
    d === lastDay
      ? { kind: "month_close", from: 19 * 60, to: 21 * 60 }
      : clock.weekday === 5
        ? { kind: "week_close", from: 17 * 60 + 30, to: 19 * 60 + 30 }
        : { kind: "day_close", from: 17 * 60, to: 19 * 60 };
  const minute = clock.hour * 60 + localMinute(now);
  return minute >= slot.from && minute < slot.to ? slot : null;
}

// Venezuela and Colombia are whole hours from UTC, so the minute is UTC's.
function localMinute(now: Date): number {
  return now.getUTCMinutes();
}

const TITLE: Record<CloseKind, string> = {
  day_close: "Cierre del día",
  week_close: "Cierre de la semana",
  month_close: "Cierre del mes",
  no_sales: "Hoy no registraste ventas",
};

const ZERO_BODY: Record<"day_close" | "week_close" | "month_close", string> = {
  day_close: "Hoy no registraste ventas todavía.",
  week_close: "Esta semana no registraste ventas todavía.",
  month_close: "Este mes no registraste ventas todavía.",
};

// Each opens its own card in Reportes, already open (`seccion`, the cierre_mensual WhatsApp's
// mechanism). «Hoy no registraste ventas» opens a new sale: what it asks him to do.
const URL: Record<CloseKind, string> = {
  day_close: "/reportes?tab=facturacion&seccion=cierre-del-dia",
  week_close: "/reportes?tab=facturacion&seccion=cierre-de-la-semana",
  month_close: "/reportes?tab=facturacion&seccion=cierre-del-mes",
  no_sales: "/ventas/nueva",
};

function sales(c: CierreDelMes): number {
  return Object.values(c.libros).reduce((n, b) => n + Number(b?.ventas ?? 0), 0);
}

/** «Hasta ahora: 5 ventas por $340,00 y 3 ventas por €50,00. Ganancia: $120,00 y €15,00.» */
export function closeBody(country: string | null, c: CierreDelMes, usdEur: UsdEurDecimals): string {
  const t = { country } as WeeklyTarget;
  const base = `Hasta ahora: ${monthlySalesSummary(t, c, usdEur)}.`;
  return c.completo ? `${base} Ganancia: ${profitSummary(t, c, usdEur)}.` : base;
}

export type CloseDecision = { skip: CloseSkip } | { kind: CloseKind; title: string; body: string; url: string };

/**
 * Pure, so `qa:push-cierres` can feed it every edge. `cierre` is the period's close, or null
 * when nothing needed reading (the slot was decided before it).
 */
export function closeDecision(
  t: MorningTarget,
  now: Date,
  ctx: { sentToday: boolean; leaving: boolean; cierre: CierreDelMes | null }, usdEur: UsdEurDecimals,
): CloseDecision {
  const slot = slotOf(now, t.country);
  if (!slot) return { skip: "fuera_de_hora" };
  if (ctx.sentToday) return { skip: "ya_enviado" };
  if (t.paused) return { skip: "cuenta_pausada" };
  if (ctx.leaving) return { skip: "cuenta_por_borrar" };
  if (!ctx.cierre) return { skip: "error_al_leer" };

  const name = t.business_name?.trim() || "Tu negocio";
  if (sales(ctx.cierre) > 0) {
    return { kind: slot.kind, title: `${name} · ${TITLE[slot.kind]}`, body: closeBody(t.country, ctx.cierre, usdEur), url: URL[slot.kind] };
  }
  if (t.days_since_record == null || t.days_since_record >= 15) return { skip: "poco_uso" };
  const weekday = localClock(now, t.country).weekday;
  if (slot.kind === "day_close" && weekday <= 3) {
    return { kind: "no_sales", title: `${name} · ${TITLE.no_sales}`, body: "Anótalas para llevar las cuentas claras.", url: URL.no_sales };
  }
  return { kind: slot.kind, title: `${name} · ${TITLE[slot.kind]}`, body: ZERO_BODY[slot.kind], url: URL[slot.kind] };
}

/** The span the slot closes, shaped as the month the loader takes (as `cargarCierreDelDia` does). */
export function spanOf(kind: Slot["kind"], now: Date, country: string | null): MesCerrado {
  const today = hoyDelNegocio(now, country);
  const base = { year: today.year, month: today.month, monthName: MONTHS[today.month - 1] };
  if (kind === "day_close") return { ...base, desdeUtc: today.desdeUtc, hastaExclusivoUtc: today.hastaExclusivoUtc };
  if (kind === "week_close") {
    const w = semanaEnCurso(now, country);
    return { ...base, desdeUtc: w.desdeUtc, hastaExclusivoUtc: w.hastaExclusivoUtc };
  }
  const m = mesDelNegocio(today.year, today.month, country);
  return { ...base, desdeUtc: m.desdeUtc, hastaExclusivoUtc: today.hastaExclusivoUtc };
}

export type CloseBatchResult = {
  destinatarios: number;
  enviados: number;
  saltados: Partial<Record<CloseSkip, number>>;
};

// `onlyOwners`: the QA suite's door, as in the morning summary. The clock never passes it.
export async function sendCloses(now = new Date(), onlyOwners?: string[]): Promise<CloseBatchResult> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("push_morning_targets");
  if (error) {
    console.error("[push cierres] push_morning_targets:", error.message);
    throw new Error("No se pudo leer la lista de destinatarios.");
  }
  const targets = ((data ?? []) as MorningTarget[]).filter((t) => !onlyOwners || onlyOwners.includes(t.owner_id));
  const result: CloseBatchResult = { destinatarios: targets.length, enviados: 0, saltados: {} };
  const skip = (r: CloseSkip) => (result.saltados[r] = (result.saltados[r] ?? 0) + 1);
  if (!targets.length) return result;

  // The closes that reached a device in the last two days: one per business per local day.
  // push_sends is read directly: it is in qa:service-role's allowed list (264 grants it).
  const { data: sent, error: sentError } = await service
    .from("push_sends")
    .select("owner_id, sent_at")
    .in("kind", CLOSE_KINDS as string[])
    .eq("status", "sent")
    .gte("sent_at", new Date(now.getTime() - 2 * 86_400_000).toISOString());
  if (sentError) {
    // Not knowing what went out could send twice: stop the run, the next call retries.
    console.error("[push cierres] push_sends:", sentError.message);
    throw new Error("No se pudo leer lo enviado.");
  }
  const leaving = await ownersPendingDeletion();
  const decimalsOf = await usdEurDecimalsByOwner(service);

  for (const t of targets) {
    const usdEur = decimalsOf(t.owner_id);
    const slot = slotOf(now, t.country);
    if (!slot) { skip("fuera_de_hora"); continue; }
    const today = localClock(now, t.country).date;
    const sentToday = (sent ?? []).some((s) => s.owner_id === t.owner_id && localClock(new Date(s.sent_at), t.country).date === today);

    let cierre: CierreDelMes | null = null;
    if (!sentToday && !t.paused && !leaving.has(t.owner_id)) {
      try {
        cierre = await cargarCierreDelMesServidor(service, t.owner_id, t.country, spanOf(slot.kind, now, t.country), usdEur);
      } catch (e) {
        console.error("[push cierres] cierre:", e instanceof Error ? e.message : e);
      }
    }
    const d = closeDecision(t, now, { sentToday, leaving: leaving.has(t.owner_id), cierre }, usdEur);
    if ("skip" in d) { skip(d.skip); continue; }

    const r = await sendPushToOwner(t.owner_id, { kind: d.kind, group: "summaries", title: d.title, body: d.body, url: d.url, tag: d.kind });
    if (r.sent > 0) result.enviados += 1;
    else skip("sin_dispositivos");
  }
  return result;
}
