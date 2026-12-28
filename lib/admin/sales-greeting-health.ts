import { createServiceClient } from "@/lib/supabase/service";
import { GREETING_TERMS_IN_FORCE } from "@/lib/sales-chat/greeting";

// THE 8:00 SALES GREETING, for its /admin card (MS-58, migration 305).
//
// D63 of WHATSAPP-CHAT-VENTAS-PLAN.md: if Meta moves `sales_day_start` to Marketing, the greeting
// stops for every business and nothing in the shopkeeper's app says so. The warning has to reach
// Sevenz, and this card is where it lands. Same lesson as the WhatsApp cron's card: what matters
// is the last run and why it sent nothing, not only how many went out.

type Raw = {
  last_ran_at: string | null;
  last_stopped: string | null;
  last_error: string | null;
  sent_today: number;
  failed_today: number;
  stopped_by_owner: number;
};

export type GreetingHealth = { value: string; detail: string; alert: boolean };

const STOP_WORDS: Record<string, string> = {
  plantilla_marketing: "no sale: Meta la clasificó como Marketing",
  plantilla_no_aprobada: "no sale: Meta no la tiene aprobada",
  plantilla_no_existe: "no sale: la plantilla no existe en Meta",
  plantilla_ilegible: "no sale: no se pudo leer la plantilla en Kapso",
};

export async function getGreetingHealth(): Promise<GreetingHealth> {
  const { data, error } = await createServiceClient().rpc("admin_sales_greeting_health");
  if (error || !data) {
    if (error) console.error("salud del saludo de las 8:00:", error.message);
    return { value: "—", detail: "no pudimos leer su estado", alert: true };
  }
  const d = data as Raw;
  const stopped = `${d.stopped_by_owner} lo detuvieron`;
  if (!GREETING_TERMS_IN_FORCE) return { value: "—", detail: `apagado hasta que los Términos lo nombren · ${stopped}`, alert: false };
  if (!d.last_ran_at) return { value: "—", detail: "el reloj nunca ha llamado", alert: true };
  const hours = (Date.now() - new Date(d.last_ran_at).getTime()) / 3_600_000;
  if (d.last_stopped) return { value: "0", detail: STOP_WORDS[d.last_stopped] ?? d.last_stopped, alert: true };
  if (d.last_error) return { value: String(d.sent_today), detail: "la última corrida terminó con error", alert: true };
  // The clock runs every morning: more than 26 h without a run is a missed day.
  if (hours > 26) return { value: String(d.sent_today), detail: `no corre desde hace ${Math.round(hours)} h`, alert: true };
  const failed = d.failed_today ? ` · ${d.failed_today} fallaron` : "";
  return { value: String(d.sent_today), detail: `enviados en 24 h${failed} · ${stopped}`, alert: d.failed_today > 0 };
}
