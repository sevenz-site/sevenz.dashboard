"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { money } from "@/components/ai-products/create-with-ai-flow";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { CostMoveChip, PurchaseRows } from "@/components/products/purchase-rows";
import { movedSincePrevious, type Purchase } from "@/lib/products/purchase";
import type { ReadCurrency } from "@/lib/products/ai-reading";
import { cn } from "@/lib/utils";

// WHAT THIS SUPPLIER HAS CHARGED HIM, product by product (owner, 2026-12-27: «ver cómo el proveedor
// ha variado sus precios a los largo del tiempo»). Closed it shows the last cost and how much it
// moved; open, every purchase with its invoice.
export function SupplierCosts({ purchases }: { purchases: Purchase[] }) {
  const usdEur = useUsdEurDecimals();
  const [open, setOpen] = useState<string | null>(null);
  // `purchases` comes newest first, so the products do too.
  const byProduct = new Map<string, Purchase[]>();
  for (const p of purchases) byProduct.set(p.productId, [...(byProduct.get(p.productId) ?? []), p]);
  return (
    <ul className="flex flex-col gap-2">
      {[...byProduct.entries()].map(([id, list]) => {
        const isOpen = open === id;
        return (
          <li key={id} className="rounded-[10px] border">
            <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : id)} className="flex w-full items-center gap-3 p-3 text-left">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="break-words text-sm font-semibold">{list[0].productName}</span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground tabular-nums">
                  {money(list[0].cost, list[0].currency as ReadCurrency, usdEur)} c/u
                  <CostMoveChip percent={movedSincePrevious(list, 0)} />
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {list.length} {list.length === 1 ? "compra" : "compras"}
              </span>
              <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")} aria-hidden />
            </button>
            {isOpen ? (
              <div className="border-t px-3 py-1">
                <PurchaseRows purchases={list} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
