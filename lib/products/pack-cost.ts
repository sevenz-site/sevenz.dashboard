import { roundMoney, widenDecimals, type UsdEurDecimals } from "@/lib/money/decimals";
import type { ReadCurrency, ReadLine } from "@/lib/products/ai-reading";
import { costCurrencyOptions, type CostCurrencyOption, type OfficialRate, type Registration } from "@/lib/products/pack";
import type { AiReading } from "@/lib/products/ai-reading";

// ONE ANSWER FOR THE CARD AND FOR THE FORM. The list says «10 a $3,26» and «Crear producto» opens
// with that cost: worked out in two places, the day one of them changes he would see two costs.

/** The currency question of an invoice: what to offer, what he chose, and whether to ask at all. */
export function currencyQuestion(
  response: { reading: AiReading; officialRate: OfficialRate | null; country: "VE" | "CO" | null },
  chosen: ReadCurrency | undefined,
): { options: CostCurrencyOption[]; option: CostCurrencyOption | null; ask: boolean } {
  const { reading } = response;
  const options = costCurrencyOptions(reading.comprobante, response.officialRate, response.country);
  // The photo of a product is not an invoice: a cost seen on it stays in the currency it shows, and
  // with no currency it is left out, as before.
  if (reading.tipo === "producto") return { options, option: reading.comprobante.moneda ? options[0] : null, ask: false };
  const hasCosts = reading.productos.some((l) => l.costo_unitario != null || l.costo_total != null);
  if (options.length === 1) return { options, option: options[0], ask: false };
  return { options, option: options.find((o) => o.currency === chosen) ?? null, ask: hasCosts };
}

/** The cost to keep, rounded for its currency; null when there is none or it rounds to nothing. */
export function costToKeep(
  line: Pick<ReadLine, "costo_unitario">,
  entry: Registration | null,
  option: CostCurrencyOption | null,
  usdEur: UsdEurDecimals,
): number | null {
  if (entry?.cost == null || !option) return null;
  // A cost the invoice prints with a third decimal keeps it; a figure of our own division does not
  // earn one.
  const asPrinted = option.factor === 1 && line.costo_unitario != null && Math.abs(entry.cost - line.costo_unitario) < 0.011;
  const cost = asPrinted
    ? roundMoney(line.costo_unitario!, option.currency, widenDecimals(usdEur, [line.costo_unitario]))
    : roundMoney(entry.cost * option.factor, option.currency, usdEur);
  return cost > 0 ? cost : null;
}
