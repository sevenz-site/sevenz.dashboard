// HOW MANY DECIMALS A MONEY AMOUNT KEEPS, by currency. The one place that answers it.
//
// Owner's decision of 2026-12-17: «Montos en dólares euros deben permitir agregar 3 decimales
// (…) en toda la app», and, asked as choices that day, «Todo, siempre 3» (typed, stored, rounded
// and shown with three: $13,120), «Pesos sin cambio» and «Igual en todo» (the client's link, the
// shared image and the WhatsApp text too). Until then dollars and euros kept two, written by
// hand as `Math.round(x * 100) / 100` in about seventy places, which is why this file exists:
// a precision copied seventy times changes seventy times, and the one that is missed rounds a
// $0,005 away without a word.
//
//   USD, EUR → 3   (owner, 2026-12-17)
//   VES      → 4   (`BS_DECIMALS`, owner, 2026-11-17: the law asks for four)
//   COP      → 2   (owner, 2026-12-17: «Pesos sin cambio»)
//   anything else (USDT, a free-text currency) → 2, unchanged: the rule names dollars and euros.
//
// A ledger in pesos is stored with `currency = null` in `movements`, so null reads as pesos here.
// Pass the real currency whenever there is one; a caller that does not know it should not guess.

import { BS_DECIMALS } from "@/lib/exchange-rate/format";

export const USD_EUR_DECIMALS = 3;

export function moneyDecimals(currency: string | null | undefined): number {
  if (currency === "USD" || currency === "EUR") return USD_EUR_DECIMALS;
  if (currency === "VES") return BS_DECIMALS;
  return 2;
}

// Half-up at the currency's precision. `Number(x.toFixed(d))` is NOT the same thing: toFixed
// works on the binary value, so 1.0005.toFixed(3) is "1.000". Scaling first matches what the
// old `Math.round(x * 100) / 100` did, one digit further.
export function roundMoney(amount: number, currency: string | null | undefined): number {
  const f = 10 ** moneyDecimals(currency);
  return Math.round(amount * f) / f;
}

// The rounding for dollars and euros, for the places that only ever hold one of the two and
// have no currency at hand (a ledger in USD or EUR, a conversion from bolívares).
export function roundUsdEur(amount: number): number {
  return Math.round(amount * 1000) / 1000;
}

// Half of the currency's smallest unit: below it, two amounts are the same amount. With two
// decimals this was the 0.005 written by hand across the app; with three it is 0.0005, and an
// old 0.005 left in place would call $0,004 «nothing owed».
export function moneyTolerance(currency: string | null | undefined): number {
  return 0.5 / 10 ** moneyDecimals(currency);
}

// The smallest unit itself (0.001 for dollars and euros): «within one unit, snap to the exact
// amount». Was the hand-written 0.01.
export function moneyUnit(currency: string | null | undefined): number {
  return 1 / 10 ** moneyDecimals(currency);
}

// Splits `total` into `parts` near-equal amounts that add up to it exactly at the currency's
// precision; the last part absorbs the remainder. The shared shape of every installment split.
export function splitMoney(total: number, parts: number, currency: string | null | undefined): number[] {
  if (parts <= 0) return [];
  const f = 10 ** moneyDecimals(currency);
  const units = Math.round(total * f);
  const base = Math.floor(units / parts);
  const out = Array.from({ length: parts }, () => base / f);
  out[parts - 1] = (units - base * (parts - 1)) / f;
  return out;
}
