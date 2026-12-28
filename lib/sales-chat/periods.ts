import { diaDelNegocio, hoyDelNegocio, MONTHS, type MesCerrado } from "@/lib/reports/cierre-del-mes";
import { spanOf } from "@/lib/push/closes";
import type { Periodo } from "@/lib/sales-chat/understand";

// Shared by the WhatsApp chat (`handle.ts`) and the assistant of Sevenz (`assistant.ts`).

export const SIMBOLO: Record<string, string> = { USD: "$", EUR: "€", VES: "Bs. ", COP: "$" };

/** The span a question asks about, shaped as the loader takes it. */
export function spanOfPeriod(periodo: Periodo, now: Date, country: string | null): MesCerrado {
  if (periodo === "hoy") return spanOf("day_close", now, country);
  if (periodo === "semana") return spanOf("week_close", now, country);
  if (periodo === "mes") return spanOf("month_close", now, country);
  const hoy = hoyDelNegocio(now, country);
  const ayer = new Date(Date.UTC(hoy.year, hoy.month - 1, hoy.day) - 86_400_000);
  const d = diaDelNegocio(ayer.getUTCFullYear(), ayer.getUTCMonth() + 1, ayer.getUTCDate(), country);
  return { year: d.year, month: d.month, monthName: MONTHS[d.month - 1], desdeUtc: d.desdeUtc, hastaExclusivoUtc: d.hastaExclusivoUtc };
}

