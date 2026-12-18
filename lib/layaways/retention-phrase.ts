// «SI CANCELA»: what the layaway keeps if the customer cancels, in one sentence (CT-186).
//
// Two screens say it -- the success screen of stage 3 and the layaway's detail of stage 4 --
// so it is written once (CLAUDE.md, «Un valor visual que sale en más de una pantalla NACE en un
// componente»). Moved here from `apartado-registrado.tsx` on 2026-12-04, unchanged.
//
// «Retienes $6,00 (10 %) y €1,50 (10 %)»: the percentage is of the TOTAL of that currency
// (decision B of 2026-12-03), the bolívares as typed when they were typed (CLAUDE.md, «SIEMPRE
// MANDA EL MONTO QUE TECLEÓ EL TENDERO»). The frames' «Retienes el 10 % de lo abonado» is the copy
// decision B replaced: it would be false now.

import { moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import { formatBs } from "@/lib/exchange-rate/format";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import { agreedRetentionStillSetAside, retentionPercentLabel } from "@/lib/layaways/percent";
import type { PriceCurrency } from "@/lib/products/price";

const ORDEN: PriceCurrency[] = ["USD", "EUR", "COP"];

// `percent` is the agreed one, as stored (`layaway_retentions.percent`). Optional only because the
// client's side receives it from migration 248 on; see `retentionPercentLabel`.
type Retention = {
  currency: PriceCurrency;
  amount: number;
  percent?: number | null;
  entryCurrency: string | null;
  entryAmount: number | null;
};

/** «a», «a y b», «a, b y c». */
export function joinWithY(parts: string[]): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : (parts[0] ?? "");
}

// AFTER A PARTIAL DELIVERY THE SENTENCE QUOTES WHAT WOULD REALLY BE KEPT. Owner's decision of
// 2026-12-10 («proporcional a lo acordado»), asked with this case: Pedro sets aside flour ($1,60)
// and rice ($1,45) at 15 %, which is $0,46, takes the flour and then cancels the rice. The business
// keeps $0,22, the agreed retention of what was still set aside (edge 20 of the plan,
// `cancel_layaway`), not the $0,46: the other option, keeping all of it, would charge a retention
// on something he bought and took home. Until that day this sentence went on saying «Retienes
// $0,46 (15 %)» after the delivery, on both faces, and the cancel sheet then said $0,22.
//
// `undeliveredOf` is the value of that currency's lines that were never delivered. The amount
// shrinks only BETWEEN the first delivery and the last: with nothing delivered it is the agreement
// itself, and with everything delivered there is nothing left to cancel, so the row stays as the
// record of what was agreed instead of turning into «Devuelves todo lo abonado».
//
// «Everything delivered» is judged for the LAYAWAY, not per currency. María sets aside shoes in
// dollars and socks in euros, and takes the socks: the euros are all delivered while the shoes are
// still set aside, so cancelling now keeps nothing in euros and the sentence drops them. Judged per
// currency it would go on quoting «€1,50 (10 %)», a retention `cancel_layaway` no longer applies.
//
// The shrunk figure is always in the book's currency, also when the retention was typed in
// bolívares: the typed figure is the whole agreement, and a proportional share of it is a number
// nobody typed (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»). The percentage stays
// the agreed one. What this sentence still does not know is how much the customer has paid: the
// business never keeps more than it holds, and the cancel sheet is where that shows.

/** «$6,00 (10 %) y €1,50 (10 %)», or `null` when nothing is kept. */
function keptFigures(
  retentions: Retention[],
  totalOf: (c: PriceCurrency) => number,
  undeliveredOf: (c: PriceCurrency) => number, usdEur: UsdEurDecimals,
): string | null {
  const kept = retentions.filter((r) => r.amount > 0);
  if (kept.length === 0) return null;
  // Half of each currency's smallest unit (owner's decision of 2026-12-17: 3 decimals for dollars
  // and euros, so 0.0005; 0.005 for pesos). A flat 0.005 would call $0,004 still set aside «nothing».
  const somethingStillSetAside = ORDEN.some((c) => undeliveredOf(c) > moneyTolerance(c));
  const figures = ORDEN.flatMap((c) => {
    const r = kept.find((x) => x.currency === c);
    if (!r) return [];
    const total = totalOf(c);
    const undelivered = undeliveredOf(c);
    if (somethingStillSetAside && total - undelivered > moneyTolerance(c)) {
      const due = agreedRetentionStillSetAside(r.amount, total, undelivered);
      return due > 0 ? [`${formatExactAmount(due, c, usdEur)} (${retentionPercentLabel(r, total)})`] : [];
    }
    const figure = r.entryCurrency === "VES" && r.entryAmount != null ? formatBs(r.entryAmount) : formatExactAmount(r.amount, c, usdEur);
    return [`${figure} (${retentionPercentLabel(r, total)})`];
  });
  return figures.length ? joinWithY(figures) : null;
}

export function retentionPhrase(
  retentions: Retention[],
  totalOf: (c: PriceCurrency) => number,
  undeliveredOf: (c: PriceCurrency) => number, usdEur: UsdEurDecimals,
): string {
  const figures = keptFigures(retentions, totalOf, undeliveredOf, usdEur);
  return figures ? `Retienes ${figures}` : "Devuelves todo lo abonado";
}

// THE SAME AGREEMENT IN THE CUSTOMER'S VOICE (stage 6): frames 13 and 26 write «el negocio se
// queda con el 10 % de lo abonado», and decision B makes the base the total, so the figures are the
// owner's ones above: «El negocio se queda con $6,00 (10 %)». Same function, so the two faces
// cannot quote different amounts for the same layaway.
export function retentionPhraseForClient(
  retentions: Retention[],
  totalOf: (c: PriceCurrency) => number,
  undeliveredOf: (c: PriceCurrency) => number, usdEur: UsdEurDecimals,
): string {
  const figures = keptFigures(retentions, totalOf, undeliveredOf, usdEur);
  return figures ? `El negocio se queda con ${figures}` : "El negocio te devuelve todo lo abonado";
}
