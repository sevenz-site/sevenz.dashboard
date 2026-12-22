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
  type Plan,
  type WeeklyTarget,
} from "@/lib/whatsapp/business-weekly-text";
import { previousWeekKey, rememberAttention } from "@/lib/whatsapp/business-weekly";
import { urlDelBoton } from "@/lib/whatsapp/destinos";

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
//   4. Monday and Thursday: if that owner's WhatsApp of the day is going out (~9 a. m.), THE PUSH
//      TAKES ITS PLACE: it carries that WhatsApp's content at 7, and the WhatsApp no longer goes
//      (owner's decision of 2026-12-22, «a las 7 con lo del día, WhatsApp deja de salir», which
//      reverses §4's «el push cede ante el WhatsApp» of 2026-12-11). It is checked BEFORE rule 3:
//      the weekly message follows the WhatsApp's own rules, which already slow down with disuse.
//      The few templates a push does not replace (an account in test) still make it give way.
//      Predicted with the same plan functions the WhatsApp batch runs, over the same figures.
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
  semanales: number;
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

// THE MONDAY AND THURSDAY PUSH (owner, 2026-12-22): the WhatsApp templates it replaces, with the
// words a lock screen can hold. Same figures as the WhatsApp (its own parameters, so both channels
// write money the same way), same order, without the greeting and without «Puedes desactivar estos
// avisos en Mi negocio» (a push is switched off on the phone). The tap opens what the WhatsApp's
// button opens (`destinos.ts`). A template not listed here is not replaced: its WhatsApp goes.
type Params = Record<string, string>;
const WEEKLY_PUSH: Record<string, { title: string; body: (p: Params) => string }> = {
  negocio_resumen: {
    title: "Resumen de tu negocio",
    body: (p) => `Por cobrar: ${p.amount_due}. Plazos vencidos: ${p.overdue_summary}. Ventas de los últimos 7 días: ${p.sales_summary}.`,
  },
  ventas_resumen: { title: "Resumen de tus ventas", body: (p) => `Ventas de los últimos 7 días: ${p.sales_summary}.` },
  negocio_estado: {
    title: "Estado de tu negocio",
    body: (p) => `Clientes registrados: ${p.clients_count}. Productos registrados: ${p.products_count}. Ventas de los últimos 7 días: 0.`,
  },
  primera_semana: { title: "Tu primera semana", body: (p) => `Ventas registradas: ${p.sales_summary}. Por cobrar: ${p.amount_due}.` },
  atencion_cobros: {
    title: "Lo que requiere atención",
    body: (p) => `Plazos vencidos: ${p.overdue_summary}. Por vencer en 7 días: ${p.due_summary}.`,
  },
  atencion_negocio: {
    title: "Lo que requiere atención",
    body: (p) =>
      `Plazos vencidos: ${p.overdue_summary}. Por vencer en 7 días: ${p.due_summary}. Productos agotados: ${p.out_of_stock}. Productos por agotarse: ${p.low_stock}. Pedidos sin atender: ${p.open_orders}.`,
  },
  atencion_productos: {
    title: "Lo que requiere atención",
    body: (p) => `Productos agotados: ${p.out_of_stock}. Productos por agotarse: ${p.low_stock}. Pedidos sin atender: ${p.open_orders}.`,
  },
};

export const WEEKLY_PUSH_TEMPLATES = Object.keys(WEEKLY_PUSH);

/** The app path the WhatsApp's button opens, for a push to open the same screen. */
function pathOf(template: string): string {
  const full = urlDelBoton(template);
  if (!full) return "/dashboard";
  const u = new URL(full);
  return u.pathname === "/" ? "/dashboard" : `${u.pathname}${u.search}`;
}

type WeeklyPlan = Extract<Plan, { template: string }>;

// Owners whose Monday or Thursday WhatsApp is going out today, by the batch's own plan, with that
// plan. One read, only on those two days. Unknown (the read failed) means «nobody»: the ordinary
// summary goes, and the WhatsApp still goes at 9 since no push took its slot.
//
// `pushOwners`: owners this run will push to. A plan the push takes does not count against the
// per-number WhatsApp cap, which the batch at 9 will not count either (migration 291), so a
// second business on the same number is predicted as the batch will see it.
async function whatsappToday(
  weekday: number,
  now: Date,
  decimalsOf: (ownerId: string) => UsdEurDecimals,
  pushOwners: Set<string>,
): Promise<Map<string, WeeklyPlan>> {
  const out = new Map<string, WeeklyPlan>();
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
      out.set(t.owner_id, plan);
      const takenByPush = pushOwners.has(t.owner_id) && plan.template in WEEKLY_PUSH;
      if (!takenByPush) sentByPhone.set(t.whatsapp, (sentByPhone.get(t.whatsapp) ?? 0) + 1);
    }
  }
  return out;
}

function skip(result: MorningBatchResult, reason: MorningSkip) {
  result.saltados[reason] = (result.saltados[reason] ?? 0) + 1;
}

export type MorningDecision =
  | { skip: MorningSkip }
  | { kind: "morning_summary" | "weekly_monday" | "weekly_thursday"; title: string; body: string; url: string; tag: string; template?: string; periodKey?: string };

/**
 * Whether this owner gets today's summary and what it says. Pure, so `qa:push-resumen` can feed
 * it every edge. `whatsappToday`: his Monday or Thursday WhatsApp is going out today; `weekly`:
 * that WhatsApp's plan, when the caller has it.
 */
export function morningDecision(
  t: MorningTarget,
  now: Date,
  ctx: { whatsappToday: boolean; leaving: boolean; weekly?: WeeklyPlan | null }, usdEur: UsdEurDecimals,
): MorningDecision {
  const clock = localClock(now, t.country);
  if (clock.hour < 7 || clock.hour >= 9) return { skip: "fuera_de_hora" };
  if (t.last_summary_at && localClock(new Date(t.last_summary_at), t.country).date === clock.date) {
    return { skip: "ya_enviado" };
  }
  if (t.paused) return { skip: "cuenta_pausada" };
  if (ctx.leaving) return { skip: "cuenta_por_borrar" };

  const business = t.business_name?.trim() || "Tu negocio";
  const weekly = ctx.weekly && (clock.weekday === 1 || clock.weekday === 4) ? ctx.weekly : null;
  const words = weekly ? WEEKLY_PUSH[weekly.template] : undefined;
  if (weekly && words) {
    const params = Object.fromEntries(weekly.params.map((p) => [p.nombre, p.texto]));
    const kind = clock.weekday === 1 ? "weekly_monday" : "weekly_thursday";
    return {
      kind,
      title: `${business} · ${words.title}`,
      body: words.body(params),
      url: pathOf(weekly.template),
      tag: "morning_summary",
      template: weekly.template,
      periodKey: claveSemanal(now),
    };
  }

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
  // Frame 5's note: «el resumen abre Inicio». Today's summary replaces yesterday's on the phone.
  return { kind: "morning_summary", title: `${business} · Resumen de la mañana`, body, url: "/dashboard", tag: "morning_summary" };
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
  const result: MorningBatchResult = { destinatarios: targets.length, enviados: 0, semanales: 0, saltados: {} };
  if (!targets.length) return result;

  const leaving = await ownersPendingDeletion();
  const decimalsOf = await usdEurDecimalsByOwner(createServiceClient());
  // Read the WhatsApp plan once per weekday seen (Venezuela and Colombia can differ at midnight).
  const whatsappByWeekday = new Map<number, Map<string, WeeklyPlan>>();
  // Every owner here has a live device (push_morning_targets): the push is tried for all of them.
  const pushOwners = new Set(targets.map((t) => t.owner_id));

  // In series: each send already fans out to its devices in parallel.
  for (const t of targets) {
    const usdEur = decimalsOf(t.owner_id);
    const weekday = localClock(now, t.country).weekday;
    let weekly: WeeklyPlan | null = null;
    if (t.whatsapp_active && (weekday === 1 || weekday === 4)) {
      if (!whatsappByWeekday.has(weekday)) whatsappByWeekday.set(weekday, await whatsappToday(weekday, now, decimalsOf, pushOwners));
      weekly = whatsappByWeekday.get(weekday)!.get(t.owner_id) ?? null;
    }
    const d = morningDecision(t, now, { whatsappToday: weekly !== null, weekly, leaving: leaving.has(t.owner_id) }, usdEur);
    if ("skip" in d) { skip(result, d.skip); continue; }

    const sent = await sendPushToOwner(t.owner_id, {
      kind: d.kind,
      group: "summaries",
      title: d.title,
      body: d.body,
      url: d.url,
      tag: d.tag,
      template: d.template,
      periodKey: d.periodKey,
    });
    if (sent.sent > 0) {
      result.enviados += 1;
      // Of those, how many took the place of the Monday or Thursday WhatsApp.
      if (d.kind !== "morning_summary") result.semanales += 1;
      // What the Thursday WhatsApp does after sending (business-weekly.ts): remember this week's
      // items, so next Thursday's «Solo productos y pedidos esperan a que haya novedad» compares
      // against what this push already told him.
      if (d.kind === "weekly_thursday" && d.periodKey) await rememberAttention(t.owner_id, d.periodKey);
    } else {
      // No device took it: nothing is logged as sent, so the WhatsApp at 9 goes as before.
      skip(result, "sin_dispositivos");
    }
  }
  return result;
}
