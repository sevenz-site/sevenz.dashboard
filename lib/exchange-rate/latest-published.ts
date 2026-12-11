// THE RATE THE APP USES IS THE LATEST ONE THE BCV HAS PUBLISHED.
//
// Owner's decision of 2026-12-11: «El input "Aplicar tasa BCV prevista para el [Fecha]", vamos
// a eliminarla, el sistema la aplicará automáticamente cuando está disponible, es decir el
// sistema siempre debe aplicar la última tasa actualizada disponible, el ajuste debe aplicar en
// todos los flujos (venta, pedidos, calculadora, abono, web, etc)». Asked that day what changes
// the moment the BCV publishes tomorrow's rate, he chose «Toda la app»: the rate strip, every
// «Bs. … hoy», the client's link and every conversion of bolívares move together.
//
// WHAT IT DISPLACES. Since 2026-09-13 the next rate («la prevista», see `tasa-prevista.ts` and
// migration 053) was an OPTION: a checkbox on each payment form and on the calculators, offered
// in a window, ticked by the shopkeeper. The reason it existed still holds (bolívares taken on a
// Saturday are worth less by Monday); what changed is who decides. Nobody ticks anything now.
//
// THE RULE, and it has no clock in it on purpose: the next rate replaces the one in force as
// soon as it is stored, and it keeps applying after its own date arrives, until a newer row
// says otherwise. «Is it still future?» would make the rate fall BACK to the old one at
// midnight on any screen that reads a row nobody has refreshed (the client's link never
// refreshes), and climb again at the next fetch.
//
// THE BAND IS NOT THE OWNER'S, IT IS A SAFETY NET. A next rate more than 5 % away from the one
// in force is not applied. With the checkbox, a broken reading (2026-11-05: a euro of 1,006
// where it was 1.006,xx) needed a person to tick it while looking at the figure; applied
// automatically it would price every sale. The official rate moves well under 1 % a day, so
// the band never touches a real one, and the day it does, the app keeps today's rate until the
// new one comes into force through the resolver, which has its own witnesses.
//
// THE SAME RULE IS WRITTEN IN SQL, in `public.latest_published_rate` (migration 256), which
// `get_current_bcv_rate()` calls: every database function and the client's pages read the rate
// there. This copy exists for the one path that never goes through that function, a rate
// fetched during the request (`ensure-fresh.ts`), and `qa:latest-published-rate` holds the two
// to the same answers.

export const NEXT_RATE_TOLERANCE = 0.05;

export type RateInForce = { usd: number; eur: number; rateDate: string | null };
export type NextRate = { fecha: string; usd: number; eur: number };

export type LatestPublished = RateInForce & {
  // The figures are the next rate's, not the one in force.
  fromNext: boolean;
};

// Rounded to nine decimals before comparing: `105 / 100 - 1` is 0.050000000000000044 in floating
// point, so a jump of exactly 5 % was refused here and accepted by the SQL copy, which works in
// exact decimals. Found on 2026-12-11 by the border case of the suite.
function within(next: number, inForce: number): boolean {
  return Math.round(Math.abs(next / inForce - 1) * 1e9) / 1e9 <= NEXT_RATE_TOLERANCE;
}

export function latestPublishedRate(inForce: RateInForce, next: NextRate | null | undefined): LatestPublished {
  const usd = Number(inForce.usd);
  const eur = Number(inForce.eur);
  const held: LatestPublished = { usd, eur, rateDate: inForce.rateDate ?? null, fromNext: false };
  if (!next || !next.fecha) return held;
  const nextUsd = Number(next.usd);
  const nextEur = Number(next.eur);
  const usable =
    Number.isFinite(nextUsd) && Number.isFinite(nextEur) && nextUsd > 0 && nextEur > 0 && usd > 0 && eur > 0;
  if (!usable) return held;
  // A row with no date of its own (the fallback provider) is older than any dated reading.
  if (inForce.rateDate && next.fecha <= inForce.rateDate) return held;
  if (!within(nextUsd, usd) || !within(nextEur, eur)) return held;
  return { usd: nextUsd, eur: nextEur, rateDate: next.fecha, fromNext: true };
}
