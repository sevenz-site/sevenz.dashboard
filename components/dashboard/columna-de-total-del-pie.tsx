import { useUsdEurDecimals } from "@/components/money-decimals";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { conHoy, formatBs } from "@/lib/exchange-rate/format";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { cn } from "@/lib/utils";

// A FIGURE OF THE FOOTER OF A SALE STEP: «Total» beside the cart's «Ir a pago» (frame
// `2703:23105`), «Total» and «Paga ahora» over the button of «Registrar pago» (frame `2711:27100`),
// both of 2026-12-17. One component because it is one drawing on two screens (CLAUDE.md, «Un valor
// visual que sale en más de una pantalla NACE en un componente»).
//
// One figure per currency and never one sum: dollars and euros are two ledgers. The first
// currency large, the others under it, as the cart's frame draws them.
//
// EACH FIGURE HAS ITS OWN BOLÍVARES UNDER IT since 2026-12-18 (owner: «El total en el paso "2/4
// Carrito" también debe mostrar la equivalencia en bolívares»). Under each and not one sum of both,
// for the same reason the figures are not added. `bsSinHoy`: the bolívares were typed, or come
// from another day's rate, so they do not say «hoy».
export function ColumnaDeTotalDelPie({
  etiqueta = "Total",
  totales,
  className,
}: {
  etiqueta?: string;
  totales: { currency: PriceCurrency; amount: number; bolivares?: number | null; bsSinHoy?: boolean }[];
  className?: string;
}) {
  const usdEur = useUsdEurDecimals();
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col", className)}>
      <span className="text-sm font-medium text-muted-foreground">{etiqueta}</span>
      {totales.map((t, i) => (
        <span key={t.currency} className="flex flex-col">
          <span
            className={cn("flex items-center gap-1 tabular-nums", i === 0 ? "text-2xl leading-8 font-semibold" : "text-sm")}
          >
            <CurrencyFlagIcon currency={t.currency} className="size-4 shrink-0" />
            {formatPriceAmount(t.amount, t.currency, usdEur)}
          </span>
          {t.bolivares != null ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {t.bsSinHoy ? formatBs(t.bolivares) : conHoy(formatBs(t.bolivares))}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}
