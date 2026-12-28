"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { money, qty } from "@/components/ai-products/create-with-ai-flow";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { Button } from "@/components/ui/button";
import { formatPercent } from "@/lib/products/price";
import { movedSincePrevious, type Purchase } from "@/lib/products/purchase";
import { invoiceDate } from "@/lib/suppliers/invoice";
import { invoiceHref, type InvoiceOrigin } from "@/lib/suppliers/routes";
import type { ReadCurrency } from "@/lib/products/ai-reading";
import { cn } from "@/lib/utils";

const FIRST = 5;

/** How much a cost moved since the purchase before. Dearer is red here: it is what HE pays. */
export function CostMoveChip({ percent }: { percent: number | null }) {
  if (percent == null) return null;
  return (
    <span
      className={cn(
        "shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums",
        percent > 0 ? "border-destructive/30 text-destructive" : percent < 0 ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" : "text-muted-foreground",
      )}
    >
      {percent === 0 ? "Igual" : `${percent > 0 ? "+" : "−"}${formatPercent(Math.abs(percent))}`}
    </span>
  );
}

// «COMPRAS»: each purchase of a product with its day, its cost and its invoice, newest first (owner,
// 2026-12-27: «En los dos sitios», the product and the supplier). One component for both screens.
// A purchase whose invoice was deleted stays, and does not open anything.
export function PurchaseRows({ purchases, origin = null, showSupplier = false }: { purchases: Purchase[]; origin?: InvoiceOrigin; showSupplier?: boolean }) {
  const usdEur = useUsdEurDecimals();
  const [all, setAll] = useState(false);
  const shown = all ? purchases : purchases.slice(0, FIRST);
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y">
        {shown.map((p, i) => {
          const body = (
            <>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-semibold tabular-nums">{money(p.cost, p.currency as ReadCurrency, usdEur)} c/u</span>
                  <CostMoveChip percent={movedSincePrevious(purchases, i)} />
                </span>
                <span className="break-words text-xs text-muted-foreground">
                  {[invoiceDate(p.day), `${qty(p.quantity)} und`, showSupplier ? (p.supplierName ?? "Sin proveedor") : null, p.documentNumber ? `N° ${p.documentNumber}` : null].filter(Boolean).join(" · ")}
                </span>
              </span>
              {p.invoiceId ? <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
            </>
          );
          return (
            <li key={p.id}>
              {p.invoiceId ? (
                <Link href={invoiceHref(p.invoiceId, origin)} aria-label={`Abrir la factura del ${invoiceDate(p.day)}`} className="flex min-h-11 items-center gap-3 py-2 transition-colors active:bg-accent">
                  {body}
                </Link>
              ) : (
                <div className="flex min-h-11 items-center gap-3 py-2">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {purchases.length > FIRST ? (
        <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => setAll(!all)}>
          {all ? "Ver menos" : `Ver las ${purchases.length} compras`}
        </Button>
      ) : null}
    </div>
  );
}
