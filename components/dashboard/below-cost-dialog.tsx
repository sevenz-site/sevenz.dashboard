"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { BelowCostPrice } from "@/lib/products/below-cost";
import { formatPercent, formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { dayLabel } from "@/lib/promotions/rules";

// THE CONFIRMATION FOR A PRICE BELOW COST. Owner's request of 2026-12-11 (see
// `lib/products/below-cost.ts`, which decides which prices lose). One component for the two
// doors that save a product -- the quick sheet inside a sale and the product editor -- so they
// say the same thing, like `DuplicateProductNameDialog`, whose shape this copies.
//
// IT WARNS AND LETS THROUGH: the confirm button saves exactly what was typed; «Cambiar precio»
// closes it with everything still in the form.
//
// Not drawn in Figma: the copy is mine and is said in the report.
export function BelowCostDialog({
  open,
  losses,
  cost,
  costCurrency,
  confirmLabel,
  bothTiers = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  losses: BelowCostPrice[];
  cost: number | null;
  costCurrency: PriceCurrency | null;
  // «Agregar así», «Crear así» or «Guardar así»: the verb of the button it stands in for.
  confirmLabel: string;
  // True when the product sells both retail and wholesale: then every line says which price it is,
  // even when only one of them loses («Al mayor: $1,80»), or the owner cannot tell which to fix.
  bothTiers?: boolean;
  onConfirm: () => void;
  // Closing by any means: Escape, outside, or «Cambiar precio».
  onCancel: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  // The tier is named only when the product has both: with a single price, «Al detal» says
  // nothing the owner did not just type.
  const twoTiers = bothTiers || new Set(losses.map((l) => l.tier)).size > 1;
  return (
    <AlertDialog open={open} onOpenChange={(v) => (v ? null : onCancel())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Vendes por debajo del costo</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2 text-sm text-muted-foreground">
              <p>
                {cost != null && costCurrency != null ? (
                  <>
                    Te costó <strong className="text-foreground">{formatPriceAmount(cost, costCurrency, usdEur)}</strong>.{" "}
                  </>
                ) : null}
                A este precio pierdes dinero en cada venta:
              </p>
              <ul className="flex flex-col gap-1">
                {losses.map((l, i) => (
                  <li key={i} className="text-destructive">
                    {twoTiers ? (l.tier === "wholesale" ? "Al mayor" : "Al detal") : null}
                    {twoTiers && l.promo ? ", " : twoTiers ? ": " : null}
                    {l.promo ? (
                      <>
                        {twoTiers ? "con" : "Con"} la promoción {l.promo.name} ({formatPercent(l.promo.percent)}
                        {l.promo.startsOn ? `, desde el ${dayLabel(l.promo.startsOn)}` : ""}):{" "}
                      </>
                    ) : null}
                    <strong>{formatPriceAmount(l.price, l.currency, usdEur)}</strong>, pierdes {formatPercent(l.lossPct)}.
                  </li>
                ))}
              </ul>
              <p>¿Lo guardas así?</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>Cambiar precio</AlertDialogCancel>
          {/* `preventDefault` keeps Radix from closing the dialog itself: that close reaches
              `onOpenChange`, which is `onCancel`. Until 2026-12-19 confirming therefore ran BOTH, and
              the product editor jumped to 2/4 Precio while it saved, as if the price had been
              refused. The caller closes it by clearing `open` in `onConfirm`. */}
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              onConfirm();
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
