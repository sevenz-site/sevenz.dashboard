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

import { formatBs } from "@/lib/exchange-rate/format";
import { percentLabel } from "@/lib/layaways/percent";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";

const ORDEN: PriceCurrency[] = ["USD", "EUR", "COP"];

/** «a», «a y b», «a, b y c». */
export function joinWithY(parts: string[]): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : (parts[0] ?? "");
}

export function retentionPhrase(
  retentions: { currency: PriceCurrency; amount: number; entryCurrency: string | null; entryAmount: number | null }[],
  totalOf: (c: PriceCurrency) => number,
): string {
  const kept = retentions.filter((r) => r.amount > 0);
  if (kept.length === 0) return "Devuelves todo lo abonado";
  return `Retienes ${joinWithY(
    ORDEN.flatMap((c) => {
      const r = kept.find((x) => x.currency === c);
      if (!r) return [];
      const figure = r.entryCurrency === "VES" && r.entryAmount != null ? formatBs(r.entryAmount) : formatPriceAmount(r.amount, c);
      return [`${figure} (${percentLabel(r.amount, totalOf(c))})`];
    }),
  )}`;
}
