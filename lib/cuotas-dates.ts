// CUOTA DATES TYPED BY HAND: the calendar arithmetic of the screen, and the one rule both the
// screen and the server check.
//
// Owner's request of 2026-12-11: «Al seleccionar las cuotas en fiado o crédito, se debe poder
// editar de manera manual las fechas de la cuotas autogeneradas, también restablecer por
// defecto una vez editadas manualmente», and for the layaway delivered as a fiado the same
// table. Asked whether a date may pass the term: «sí, y el plazo pasa a ser el día 40».
//
// HOW A MANUAL DATE IS STORED: as whole days after the fiado's `created_at`
// (`movements.cuota_days`, migration 257), the last one being the term. So the due moment of a
// manual cuota is `created_at + days`, the same arithmetic as the automatic one
// (`created_at + plazo_dias * k / n`), only with the days chosen instead of split.
//
// ONCE ONE DATE IS EDITED, ALL OF THEM ARE STORED AS WHOLE DAYS, and the untouched ones keep the
// calendar date the screen was showing. 7 days in 2 cuotas falls due 3,5 days in; edited, the
// untouched row keeps the day it read, not the half day. Nothing on screen moves.

import { splitMoney, widenDecimals } from "@/lib/money/decimals";

// Same ceiling as the term (migration 054 and `registrarVenta`): a fiado is agreed within a year.
export const MAX_CUOTA_DAY = 365;

/** «2026-12-11» for an instant, in the business's time zone. */
export function ymdInZone(at: Date, zone: string): string {
  // en-CA prints YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

// Calendar days, computed at noon UTC so no time zone or daylight change moves the day.
function utcNoon(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d, 12);
}

export function addDaysYmd(ymd: string, days: number): string {
  return new Date(utcNoon(ymd) + days * 86_400_000).toISOString().slice(0, 10);
}

export function daysBetweenYmd(from: string, to: string): number {
  return Math.round((utcNoon(to) - utcNoon(from)) / 86_400_000);
}

/** The calendar day each automatic cuota falls due on, as the screen prints it. */
export function autoCuotaYmds(now: Date, plazoDias: number, cuotas: number, zone: string): string[] {
  const n = Math.max(1, cuotas);
  return Array.from({ length: n }, (_, i) => ymdInZone(new Date(now.getTime() + (plazoDias * (i + 1) * 86_400_000) / n), zone));
}

/**
 * Why a list of manual days cannot be saved, or null when it can. The same words on the screen
 * and in the server action, so a refusal there reads like the one the screen already showed.
 */
export function cuotaDaysError(days: readonly number[] | null | undefined, cuotas: number): string | null {
  if (days == null) return null;
  if (days.length !== cuotas) return "Revisa las fechas de las cuotas: tiene que haber una por cuota.";
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    if (!Number.isInteger(d) || d < 1) return "Las cuotas tienen que vencer después de hoy.";
    if (d > MAX_CUOTA_DAY) return "La última cuota no puede vencer en más de un año.";
    if (i > 0 && d <= days[i - 1]) return "Cada cuota tiene que vencer después de la anterior.";
  }
  return null;
}

/** The equal split, the last one absorbing the cent (`calendarioDeCuotas` in `pago-campos.tsx`). */
//
// At the currency's precision since the owner's decision of 2026-12-17: three decimals in dollars
// and euros. `currency` is optional only so the callers written before it keep compiling; left
// out, it splits to two decimals as it always did.
export function splitCuotas(amount: number, cuotas: number, currency?: string | null): number[] {
  return splitMoney(amount, Math.max(1, cuotas), currency, widenDecimals(2, [amount]));
}
