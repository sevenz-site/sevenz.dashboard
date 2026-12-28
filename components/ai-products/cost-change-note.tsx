"use client";

import { money } from "@/components/ai-products/create-with-ai-flow";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { formatPercent } from "@/lib/products/price";
import type { CostChange } from "@/lib/products/cost-change";
import type { ReadCurrency } from "@/lib/products/ai-reading";
import { cn } from "@/lib/utils";

const TIER = { retail: "al detal", wholesale: "al mayor" } as const;

// WHAT ADDING THIS LINE DOES TO THE COST AND THE PRICE (owner, 2026-12-27). Before the tap it is the
// only place he can catch a cost the photo misread: the price that comes out is the one his customers
// see. After the tap (`done`) the same lines say what was saved.
export function CostChangeNote({ change, done = false }: { change: CostChange; done?: boolean }) {
  const usdEur = useUsdEurDecimals();
  const m = (amount: number, currency: string) => money(amount, currency === "OTHER" ? null : (currency as ReadCurrency), usdEur);
  const { before, after, kind, prices } = change;
  if (kind === "older") {
    return <p className="text-sm text-muted-foreground">Esta factura es anterior a tu última compra: el costo y el precio no cambian.</p>;
  }
  if (kind === "same") return <p className="text-sm">Costo: sigue en {m(after.amount, after.currency)}.</p>;
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <p>
        Costo: {before ? `antes ${m(before.amount, before.currency)}, ahora ` : done ? "quedó en " : "queda en "}
        <strong className="tabular-nums">{m(after.amount, after.currency)}</strong>.
      </p>
      {prices.map((p) => {
        const label = `Precio ${TIER[p.tier]}`;
        if (p.after > p.before) {
          return (
            <p key={p.tier}>
              {label}: {done ? "subió" : "sube"} de {m(p.before, p.currency)} a <strong className="tabular-nums">{m(p.after, p.currency)}</strong>, con tu margen de {formatPercent(p.margin!)}.
            </p>
          );
        }
        return (
          <p key={p.tier} className={cn(p.belowCost && "text-destructive")}>
            {label}: sigue en {m(p.before, p.currency)}
            {p.belowCost ? ", por debajo del costo" : kind !== "up" ? "" : p.typed ? ", porque lo escribiste a mano" : ", porque ya cubre tu margen"}.
          </p>
        );
      })}
    </div>
  );
}
