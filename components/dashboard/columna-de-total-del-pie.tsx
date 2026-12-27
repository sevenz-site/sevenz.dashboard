import { useUsdEurDecimals } from "@/components/money-decimals";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import { conHoy, formatBs } from "@/lib/exchange-rate/format";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { cn } from "@/lib/utils";

// A FIGURE OF THE FOOTER OF A SALE STEP: «Total» beside the cart's «Ir a pago» (frame
// `2703:23105`), «Total» and «Paga ahora» over the button of «Registrar pago» (frame `2711:27100`),
// both of 2026-12-17. One component because it is one drawing on two screens (CLAUDE.md, «Un valor
// visual que sale en más de una pantalla NACE en un componente»).
//
// One figure per currency and never one sum: dollars and euros are two ledgers. WITH TWO
// CURRENCIES THE LABEL SAYS «TOTAL POR MONEDA», both figures weigh the same and a line parts them
// (owner's frame `2737:24804`, 2026-12-18). Until that day the first was large and the second
// small under it, which read as a total and its equivalence. With one currency it stays large.
//
// EACH FIGURE HAS ITS OWN BOLÍVARES UNDER IT since 2026-12-18 (owner: «El total en el paso "2/4
// Carrito" también debe mostrar la equivalencia en bolívares»). Under each and not one sum of both,
// for the same reason the figures are not added. `bsSinHoy`: the bolívares were typed, or come
// from another day's rate, so they do not say «hoy».
//
// `dineroQueEntra`: the figure in green, for «Paga ahora» (owner's frames `2737:24466`, same day).
// The same green as «Equivalencia», the same money a little above on that screen.
//
// `antes` and `nota` came with the layaway's footer (2026-12-27, owner: «donde está el botón
// "Continuar" debe verse el monto total y lo que abona»). `antes` is the price before a discount,
// struck, as the layaway's total card drew it until then (rule «Todo descuento se ve»). `nota` is a
// line under the bolívares: «33 % del total», the rule «En el apartado, todo monto va con su
// porcentaje».
//
// `pct` is the «−X%» chip beside the struck total, added 2026-12-27 with the sale's own footer
// (owner's choice «Avisar en pantalla»: «$10 tachado, "−50%" y $5»). The caller decides it with
// `totalPercentOff`, which leaves it out when no single % is true of the whole total.
export function ColumnaDeTotalDelPie({
  etiqueta,
  totales,
  dineroQueEntra = false,
  className,
}: {
  etiqueta?: string;
  totales: {
    currency: PriceCurrency;
    amount: number;
    bolivares?: number | null;
    bsSinHoy?: boolean;
    antes?: string | null;
    pct?: number | null;
    nota?: string | null;
  }[];
  dineroQueEntra?: boolean;
  className?: string;
}) {
  const usdEur = useUsdEurDecimals();
  const variasMonedas = totales.length > 1;
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col", className)}>
      <span className="text-sm font-medium text-muted-foreground">
        {etiqueta ?? (variasMonedas ? "Total por moneda" : "Total")}
      </span>
      {totales.map((t, i) => (
        <span key={t.currency} className={cn("flex flex-col", i > 0 && "mt-2 border-t pt-2")}>
          <span
            className={cn(
              "flex flex-wrap items-center gap-x-1 gap-y-0.5 font-semibold tabular-nums",
              variasMonedas ? "text-base" : "text-2xl leading-8",
            )}
          >
            <CurrencyFlagIcon currency={t.currency} className="size-4 shrink-0" />
            <PromoPrice before={t.antes ?? null}>
              <span className={dineroQueEntra ? "text-green-700" : undefined}>
                {formatPriceAmount(t.amount, t.currency, usdEur)}
              </span>
            </PromoPrice>
            {t.antes && t.pct ? <PromoChip percent={t.pct} className="ml-0.5" /> : null}
          </span>
          {t.bolivares != null ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {t.bsSinHoy ? formatBs(t.bolivares) : conHoy(formatBs(t.bolivares))}
            </span>
          ) : null}
          {t.nota ? <span className="text-xs text-muted-foreground tabular-nums">{t.nota}</span> : null}
        </span>
      ))}
    </div>
  );
}
