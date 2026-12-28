// FROM «1 BULTO 10X1KG, Bs. 30.888,86» TO WHAT ENTERS THE CATALOGUE, AS PURE FUNCTIONS.
//
// Owner's request of 2026-12-27, with a real invoice: «eso representa 10 unidades, no 1 y el precio
// 30.888,86 debe dividirse entre las 10 unidades. El sistema debe preguntar si se registrará el
// bulto como unidad o desglosar en unidades fuera del bulto». And his three answers that day:
//
//   - the question is asked ON EACH PRODUCT, not once per invoice («En cada producto»);
//   - a sack that only carries weight can enter by sack or by kilo («Por saco o por kilo»);
//   - the currency of the costs is asked ON EACH INVOICE («preguntar cuál es la moneda por cada
//     factura»).
//
// NO ANSWER IS EVER ASSUMED. A pack taken as units multiplies the stock by 20 and divides the cost
// by 20, and both figures look right; so with no answer `registrationOf` returns null and the screen
// can neither create nor add.

import type { ReadCurrency, ReadLine } from "./ai-reading";

export type PackAs = "pack" | "unit" | "kilo";
// `perPack` as the owner left it: the invoice may not say it, or the photo may misread it.
export type PackChoice = { as: PackAs; perPack: number | null };

/** The ways a line can enter; empty when it was not bought in a pack and there is nothing to ask. */
export function packOptions(line: Pick<ReadLine, "presentacion" | "kilos_por_presentacion">): PackAs[] {
  if (!line.presentacion) return [];
  // By unit too when the invoice does not say how many: he knows, and writes it.
  return line.kilos_por_presentacion != null ? ["pack", "kilo"] : ["unit", "pack"];
}

/** What the invoice says each pack carries, for the way chosen. */
export function readPerPack(line: Pick<ReadLine, "unidades_por_presentacion" | "kilos_por_presentacion">, as: PackAs): number | null {
  return as === "unit" ? line.unidades_por_presentacion : as === "kilo" ? line.kilos_por_presentacion : null;
}

// The LINE TOTAL is what was paid, and a printed unit cost is already rounded; so the total rules
// unless the two disagree by more than rounding (a misread, already flagged on the card).
function paidPerPack(line: Pick<ReadLine, "cantidad" | "costo_unitario" | "costo_total">): number | null {
  const { cantidad: q, costo_unitario: unit, costo_total: total } = line;
  const fromTotal = total != null && q != null && q > 0 ? total / q : null;
  if (unit == null) return fromTotal;
  if (fromTotal == null) return unit;
  return Math.abs(fromTotal - unit) <= Math.max(0.011, unit * 0.005) ? fromTotal : unit;
}

const decimals = (v: number, d: number) => Math.round((v + Number.EPSILON) * 10 ** d) / 10 ** d;

export type Registration = {
  name: string | null;
  quantity: number | null;
  // Exact, in the invoice's own currency: rounding is for the moment it is stored or shown.
  cost: number | null;
};

/** What would enter the catalogue, or null while something is still to be answered. */
export function registrationOf(line: ReadLine, choice: PackChoice | null): Registration | null {
  const paid = paidPerPack(line);
  if (packOptions(line).length === 0) return { name: line.nombre, quantity: line.cantidad, cost: paid };
  if (!choice) return null;
  if (choice.as === "pack") return { name: line.nombre, quantity: line.cantidad, cost: paid };
  const per = choice.perPack;
  if (per == null || !Number.isFinite(per) || per <= 0) return null;
  return {
    name: line.nombre_unidad ?? line.nombre,
    // Three decimals is what `products.stock_opening` holds.
    quantity: line.cantidad == null ? null : decimals(line.cantidad * per, 3),
    cost: paid == null ? null : paid / per,
  };
}

// «2 bultos», «5 blísteres», «4 sacos». The accent of «blíster» stays: it moves to no other syllable.
export function plural(word: string, count: number): string {
  if (count === 1) return word;
  return word.endsWith("s") ? word : /[aeiouáéó]$/.test(word) ? `${word}s` : `${word}es`;
}

// ── THE CURRENCY OF THE COSTS ────────────────────────────────────────────

/** The official rate of the invoice's day (or the latest, when the invoice shows no date). */
export type OfficialRate = { date: string | null; usd: number; eur: number };

export type CostCurrencyOption = {
  currency: ReadCurrency;
  // Multiplies a cost of the invoice.
  factor: number;
  // Where the factor comes from. `printed`: no conversion. `assumed`: the invoice shows no
  // currency, so he says which one it is. `invoice`: the rate on the paper. `official`: the BCV's.
  source: "printed" | "assumed" | "invoice" | "official";
  // Bolívares per unit of the foreign currency used, to be shown: never converted in silence.
  rate: number | null;
};

/**
 * The currencies an invoice's costs can be kept in. The rate printed on the invoice wins over the
 * official one: it is what he was charged at. A single option means there is nothing to ask.
 */
export function costCurrencyOptions(
  receipt: { moneda: ReadCurrency | null; tasa: number | null },
  official: OfficialRate | null,
  country: "VE" | "CO" | null,
): CostCurrencyOption[] {
  // COLOMBIA: PESOS, AND NOTHING TO ASK. Owner, 2026-12-27, asked whether an invoice there may still be
  // marked in dollars: «Solo pesos». He was told the cost of it: an invoice of US$20 is kept as $20 pesos.
  if (country === "CO") return [{ currency: "COP", factor: 1, source: "printed", rate: null }];
  const { moneda: printed, tasa } = receipt;
  if (printed === null) {
    const all: ReadCurrency[] = ["USD", "VES", "EUR"];
    return all.map((currency) => ({ currency, factor: 1, source: "assumed", rate: null }));
  }
  const options: CostCurrencyOption[] = [{ currency: printed, factor: 1, source: "printed", rate: null }];
  if (printed === "VES") {
    if (tasa != null) options.push({ currency: "USD", factor: 1 / tasa, source: "invoice", rate: tasa });
    else if (official) options.push({ currency: "USD", factor: 1 / official.usd, source: "official", rate: official.usd });
    if (official) options.push({ currency: "EUR", factor: 1 / official.eur, source: "official", rate: official.eur });
  } else if ((printed === "USD" || printed === "EUR") && official) {
    const rate = printed === "USD" ? official.usd : official.eur;
    options.push({ currency: "VES", factor: rate, source: "official", rate });
  }
  return options;
}

/** The rate on the invoice is far from the official one of its day: misread, or not the BCV's. */
export function rateLooksOff(tasa: number | null, official: OfficialRate | null): boolean {
  return tasa != null && official != null && Math.abs(tasa / official.usd - 1) > 0.05;
}
