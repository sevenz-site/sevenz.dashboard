import { usdEurDecimalsByOwner } from "@/lib/money/owner-decimals";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { ownersPendingDeletion } from "@/lib/account-deletion";
import { sendPushToOwner } from "@/lib/push/send";
import { claveSemanal } from "@/lib/whatsapp/send";
import {
  amountDue,
  countOf,
  hasDebt,
  ledgersOf,
  mondayPlan,
  overdueSummary,
  thursdayPlan,
  type LedgerFigures,
  type WeeklyTarget,
} from "@/lib/whatsapp/business-weekly-text";
import { previousWeekKey } from "@/lib/whatsapp/business-weekly";

// THE MORNING SUMMARY PUSH (MS-5, NOTIFICACIONES-PUSH-PLAN.md §3-§5). Built on 2026-12-13 at the
// owner's request («constrúyelo»), after he asked what was missing for the permission window's
// «cada mañana de lo que tienes por cobrar» to be true.
//
// WHO GETS IT TODAY, in the order checked (every rule is the owner's, dates in the plan):
//   1. Not 7:00-8:59 at the business, or already sent today -> nothing. The clock calls more
//      than once inside that window so one failed call does not cost the day.
//   2. Paused account, or one asked to be deleted -> nothing.
//   3. Days without registering a sale or movement (§5.3):
//        0-6   every day;
//        7-14  Tuesday only;
//        15+   nothing if the Monday and Thursday WhatsApp are on; every day if they are not
//              (owner's decision of 2026-12-13, «Diario»: with no WhatsApp and no «poco uso»
//              push built yet, it is the only thing that still reaches him).
//   4. Monday and Thursday: if that owner's WhatsApp of the day is going out (~9 a. m.), the
//      push gives way (§4, «el push cede ante el WhatsApp»). Predicted with the same plan
//      functions the WhatsApp batch runs, over the same figures.
//   5. Nothing to say (nothing owed, nothing overdue, no open order) -> nothing (§5.1).
//
// THE TEXT is frame 5 of the Figma section «Avisos en este teléfono · push · propuesta
// (2026-12-11)»: three figures, each per currency, chosen by the owner on 2026-12-13 («Las del
// frame»). The figure helpers are the WhatsApp's own, so both channels write money the same way.

export type MorningTarget = {
  owner_id: string;
  business_name: string | null;
  country: string | null;
  paused: boolean;
  whatsapp_active: boolean;
  days_since_record: number | null;
  ledgers: WeeklyTarget["ledgers"];
  open_orders: number;
  last_summary_at: string | null;
};

export type MorningSkip =
  | "fuera_de_hora"
  | "ya_enviado"
  | "cuenta_pausada"
  | "cuenta_por_borrar"
  | "poco_uso"
  | "cede_whatsapp"
  | "sin_cifras"
  | "sin_dispositivos";

export type MorningBatchResult = {
  destinatarios: number;
  enviados: number;
  saltados: Partial<Record<MorningSkip, number>>;
};

const ZONE: Record<string, string> = { VE: "America/Caracas", CO: "America/Bogota" };

/** The business's own clock: its date, hour and weekday (1 Monday … 7 Sunday). */
export function localClock(now: Date, country: string | null): { date: string; hour: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE[country ?? ""] ?? ZONE.VE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), weekday };
}

/**
 * «Por cobrar: $340,00 y €55,00. Vencidos: 2 clientes por $120,00 y 1 cliente por €30,00.
 * 1 pedido por atender.» A figure that is zero is left out, not written as «0»; with all three
 * at zero the result is null and nothing is sent.
 */
export function morningBody(t: Pick<MorningTarget, "country" | "ledgers" | "open_orders">, usdEur: UsdEurDecimals): string | null {
  const w = { country: t.country, ledgers: t.ledgers } as WeeklyTarget;
  const parts: string[] = [];
  if (hasDebt(w)) parts.push(`Por cobrar: ${amountDue(w, usdEur)}.`);
  const overdue = ledgersOf(t.country).some((l) => Number((t.ledgers[l] as LedgerFigures | undefined)?.overdue_count ?? 0) > 0);
  if (overdue) parts.push(`Vencidos: ${overdueSummary(w, false, usdEur)}.`);
  const orders = Number(t.open_orders ?? 0);
  if (orders > 0) parts.push(`${countOf(orders, "pedido", "pedidos")} por atender.`);
  return parts.length ? parts.join(" ") : null;
}

// Owners whose Monday or Thursday WhatsApp is going out today, by the batch's own plan. One read,
// only on those two days. Unknown (the read failed) means «nobody»: the push goes, and a day
// with both is one message more, never a morning with neither.
async function whatsappToday(
  weekday: number,
  now: Date,
  decimalsOf: (ownerId: string) => UsdEurDecimals,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (weekday !== 1 && weekday !== 4) return out;
  const { data, error } = await createServiceClient().rpc("whatsapp_business_weekly_targets", {
    p_period: claveSemanal(now),
    p_prev_period: previousWeekKey(now),
  });
  if (error) {
    console.error("[push mañana] whatsapp_business_weekly_targets:", error.message);
    return out;
  }
  const sentByPhone = new Map<string, number>();
  for (const t of (data ?? []) as WeeklyTarget[]) {
    const usdEur = decimalsOf(t.owner_id);
    const plan = weekday === 1 ? mondayPlan(t, usdEur, sentByPhone.get(t.whatsapp) ?? 0) : thursdayPlan(t, usdEur, sentByPhone.get(t.whatsapp) ?? 0);
    if (!("skip" in plan)) {
      out.add(t.owner_id);
      sentByPhone.set(t.whatsapp, (sentByPhone.get(t.whatsapp) ?? 0) + 1);
    }
  }
  return out;
}

function skip(result: MorningBatchResult, reason: MorningSkip) {
  result.saltados[reason] = (result.saltados[reason] ?? 0) + 1;
}

export type MorningDecision = { skip: MorningSkip } | { title: string; body: string };

/**
 * Whether this owner gets today's summary and what it says. Pure, so `qa:push-resumen` can feed
 * it every edge. `whatsappToday`: his Monday or Thursday WhatsApp is going out today.
 */
export function morningDecision(
  t: MorningTarget,
  now: Date,
  ctx: { whatsappToday: boolean; leaving: boolean }, usdEur: UsdEurDecimals,
): MorningDecision {
  const clock = localClock(now, t.country);
  if (clock.hour < 7 || clock.hour >= 9) return { skip: "fuera_de_hora" };
  if (t.last_summary_at && localClock(new Date(t.last_summary_at), t.country).date === clock.date) {
    return { skip: "ya_enviado" };
  }
  if (t.paused) return { skip: "cuenta_pausada" };
  if (ctx.leaving) return { skip: "cuenta_por_borrar" };

  const days = t.days_since_record;
  if (days != null && days >= 7) {
    const quiet = days <= 14 ? clock.weekday !== 2 : t.whatsapp_active;
    if (quiet) return { skip: "poco_uso" };
  }
  if (t.whatsapp_active && (clock.weekday === 1 || clock.weekday === 4) && ctx.whatsappToday) {
    return { skip: "cede_whatsapp" };
  }
  const body = morningBody(t, usdEur);
  if (!body) return { skip: "sin_cifras" };
  return { title: `${t.business_name?.trim() || "Tu negocio"} · Resumen de la mañana`, body };
}

// `onlyOwners`: the QA suite's door, so a test run in dev never reaches a real phone subscribed
// to another business there (the owner's own Android is). The clock never passes it.
export async function sendMorningSummaries(now = new Date(), onlyOwners?: string[]): Promise<MorningBatchResult> {
  const { data, error } = await createServiceClient().rpc("push_morning_targets");
  if (error) {
    console.error("[push mañana] push_morning_targets:", error.message);
    throw new Error("No se pudo leer la lista de destinatarios.");
  }
  const targets = ((data ?? []) as MorningTarget[]).filter((t) => !onlyOwners || onlyOwners.includes(t.owner_id));
  const result: MorningBatchResult = { destinatarios: targets.length, enviados: 0, saltados: {} };
  if (!targets.length) return result;

  const leaving = await ownersPendingDeletion();
  const decimalsOf = await usdEurDecimalsByOwner(createServiceClient());
  // Read the WhatsApp plan once per weekday seen (Venezuela and Colombia can differ at midnight).
  const whatsappByWeekday = new Map<number, Set<string>>();

  // In series: each send already fans out to its devices in parallel.
  for (const t of targets) {
    const usdEur = decimalsOf(t.owner_id);
    const weekday = localClock(now, t.country).weekday;
    let whatsapp = false;
    if (t.whatsapp_active && (weekday === 1 || weekday === 4)) {
      if (!whatsappByWeekday.has(weekday)) whatsappByWeekday.set(weekday, await whatsappToday(weekday, now, decimalsOf));
      whatsapp = whatsappByWeekday.get(weekday)!.has(t.owner_id);
    }
    const d = morningDecision(t, now, { whatsappToday: whatsapp, leaving: leaving.has(t.owner_id) }, usdEur);
    if ("skip" in d) { skip(result, d.skip); continue; }

    const sent = await sendPushToOwner(t.owner_id, {
      kind: "morning_summary",
      group: "summaries",
      title: d.title,
      body: d.body,
      // Frame 5's note: «el resumen abre Inicio».
      url: "/dashboard",
      // Today's summary replaces yesterday's on the phone instead of piling up.
      tag: "morning_summary",
    });
    if (sent.sent > 0) result.enviados += 1;
    else skip(result, "sin_dispositivos");
  }
  return result;
}
