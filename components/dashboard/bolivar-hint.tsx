import { useUsdEurDecimals } from "@/components/money-decimals";
import { conHoy } from "@/lib/exchange-rate/format";
import { formatPriceAmount, priceIn, type BolivarRates, type PriceCurrency } from "@/lib/products/price";

// WHAT A TYPED AMOUNT IS WORTH IN BOLIVARS TODAY, as the small line under an amount field
// (owner's request of 2026-11-28, for «Costo unitario» and «Precio de venta unitario» of the
// quick product sheet). The same conversion and wording as the catalogue form's price rows
// (`producto-flujo.tsx`, `priceIn` + `conHoy`), so both forms say the same figure.
//
// IT DRAWS NOTHING when there is no honest figure to give: no rates (a Colombian business, or
// a Venezuelan one whose rate could not be read today), an empty or zero amount, or an amount
// already in bolivars. A made-up equivalence is worse than none.
export function BolivarHint({
  amount,
  currency,
  rates,
  className,
}: {
  amount: number | null;
  currency: PriceCurrency;
  rates: BolivarRates | null;
  className?: string;
}) {
  const usdEur = useUsdEurDecimals();
  if (!rates || amount == null || !(amount > 0) || currency === "VES") return null;
  const bs = priceIn("VES", { amount, currency }, rates, usdEur).amount;
  if (bs == null || !Number.isFinite(bs)) return null;
  return (
    <p className={className ?? "text-xs text-muted-foreground tabular-nums"}>{conHoy(formatPriceAmount(bs, "VES", usdEur))}</p>
  );
}
