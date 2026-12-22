import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { ownersPendingDeletion } from "@/lib/account-deletion";
import { sendPushToOwner } from "@/lib/push/send";
import { localClock } from "@/lib/push/morning-summary";
import { countOf } from "@/lib/whatsapp/business-weekly-text";

// «PEDIDOS POR ATENDER» AT 3 P.M. (MS-5, NOTIFICACIONES-PUSH-PLAN.md §12). Owner's decision of
// 2026-12-22, «A las 3pm si quedan, al seleccionarlo lleva a los pedidos»: one a day, at the
// business's own 3 p.m., only if some catalogue order is still unattended. The push at the
// moment of each new order (notices.ts) stays as it was; this one is for the order that came
// at 10 and was forgotten.
//
// The count is the morning summary's own (migration 269/291: every order not registered and not
// discarded), so the 7 a.m. «1 pedido por atender» and this one cannot disagree.

export type OpenOrdersTarget = {
  owner_id: string;
  business_name: string | null;
  country: string | null;
  paused: boolean;
  open_orders: number;
  last_reminder_at: string | null;
};

export type OpenOrdersSkip = "fuera_de_hora" | "ya_enviado" | "cuenta_pausada" | "cuenta_por_borrar" | "sin_pedidos" | "sin_dispositivos";

export type OpenOrdersDecision = { skip: OpenOrdersSkip } | { title: string; body: string };

/** Pure, so `qa:push-pedidos` can feed it every edge. */
export function openOrdersDecision(t: OpenOrdersTarget, now: Date, leaving: boolean): OpenOrdersDecision {
  const clock = localClock(now, t.country);
  if (clock.hour !== 15) return { skip: "fuera_de_hora" };
  if (t.last_reminder_at && localClock(new Date(t.last_reminder_at), t.country).date === clock.date) {
    return { skip: "ya_enviado" };
  }
  if (t.paused) return { skip: "cuenta_pausada" };
  if (leaving) return { skip: "cuenta_por_borrar" };
  const n = Number(t.open_orders ?? 0);
  if (n <= 0) return { skip: "sin_pedidos" };
  return {
    title: `${t.business_name?.trim() || "Tu negocio"} · Pedidos por atender`,
    body: `Tienes ${countOf(n, "pedido", "pedidos")} por atender.`,
  };
}

export type OpenOrdersBatchResult = { destinatarios: number; enviados: number; saltados: Partial<Record<OpenOrdersSkip, number>> };

// `onlyOwners`: the QA suite's door, as in morning-summary.ts. The clock never passes it.
export async function sendOpenOrdersReminders(now = new Date(), onlyOwners?: string[]): Promise<OpenOrdersBatchResult> {
  const { data, error } = await createServiceClient().rpc("push_open_orders_targets");
  if (error) {
    console.error("[push pedidos] push_open_orders_targets:", error.message);
    throw new Error("No se pudo leer la lista de destinatarios.");
  }
  const targets = ((data ?? []) as OpenOrdersTarget[]).filter((t) => !onlyOwners || onlyOwners.includes(t.owner_id));
  const result: OpenOrdersBatchResult = { destinatarios: targets.length, enviados: 0, saltados: {} };
  const skip = (r: OpenOrdersSkip) => (result.saltados[r] = (result.saltados[r] ?? 0) + 1);
  if (!targets.length) return result;
  const leaving = await ownersPendingDeletion();

  for (const t of targets) {
    const d = openOrdersDecision(t, now, leaving.has(t.owner_id));
    if ("skip" in d) { skip(d.skip); continue; }
    const r = await sendPushToOwner(t.owner_id, {
      kind: "open_orders",
      group: "orders",
      title: d.title,
      body: d.body,
      // The orders list: «al seleccionarlo lleva a los pedidos».
      url: "/productos/ordenes",
      tag: "open_orders",
    });
    if (r.sent > 0) result.enviados += 1;
    else skip("sin_dispositivos");
  }
  return result;
}
