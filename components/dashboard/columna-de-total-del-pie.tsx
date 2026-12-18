import { useUsdEurDecimals } from "@/components/money-decimals";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { conHoy, formatBs } from "@/lib/exchange-rate/format";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { cn } from "@/lib/utils";

// THE «TOTAL» COLUMN BESIDE THE BUTTON THAT ENDS A SALE STEP: the cart's «Ir a pago» (frame
// `2703:23105`) and «Registrar pago» (frame `2711:27100`), both of 2026-12-17. One component
// because it is one drawing on two screens (CLAUDE.md, «Un valor visual que sale en más de una
// pantalla NACE en un componente»).
//
// One figure per currency and never one sum: dollars and euros are two ledgers. The first
// currency large, the others under it, as the cart's frame draws them. `bolivares` is the
// first currency's figure at today's rate, so it says «hoy» (`conHoy`); the cart's frame has
// none and passes nothing.
export function ColumnaDeTotalDelPie({
  totales,
  bolivares = null,
  bolivaresTecleados = false,
  className,
}: {
  totales: { currency: PriceCurrency; amount: number }[];
  bolivares?: number | null;
  /** The bolívares were typed by the shopkeeper: shown as they are, without «hoy». */
  bolivaresTecleados?: boolean;
  className?: string;
}) {
  const usdEur = useUsdEurDecimals();
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col", className)}>
      <span className="text-sm font-medium text-muted-foreground">Total</span>
      {totales.map((t, i) => (
        <span
          key={t.currency}
          className={cn("flex items-center gap-1 tabular-nums", i === 0 ? "text-2xl leading-8 font-semibold" : "text-sm")}
        >
          <CurrencyFlagIcon currency={t.currency} className="size-4 shrink-0" />
          {formatPriceAmount(t.amount, t.currency, usdEur)}
        </span>
      ))}
      {bolivares != null ? (
        <span className="text-xs text-muted-foreground tabular-nums">{bolivaresTecleados ? formatBs(bolivares) : conHoy(formatPriceAmount(bolivares, "VES", usdEur))}</span>
      ) : null}
    </div>
  );
}
