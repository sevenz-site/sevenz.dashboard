// HOW MANY DECIMALS A MONEY AMOUNT KEEPS, by currency AND BY BUSINESS. The one place that
// answers it.
//
// Owner's decision of 2026-12-18, the day after the next paragraph shipped: «usuarios mencionan
// que trabajar con 3 decimales en dólares y euros es confuso, hagamos esa opción customizable
// desde "Mi negocio", cada negocio puede seleccionar si trabajar con 2 ó 3 decimales para dólares
// y euros». Every business starts at 2 («2 para todos»), and 3 is chosen in «Mi negocio»
// (`owners.usd_eur_decimals`, migration 278).
//
// This displaces his decision of 2026-12-17, «Todo, siempre 3» (v0.20.0), which is kept here
// because the option of 3 is still exactly that: typed, stored, rounded and shown with three.
//
//   USD, EUR → 2 or 3, the business's own choice
//   VES      → 4   (`BS_DECIMALS`, owner, 2026-11-17: the law asks for four)
//   COP      → 2   (owner, 2026-12-17: «Pesos sin cambio»)
//   anything else (USDT, a free-text currency) → 2.
//
// WHY `usdEur` IS A REQUIRED ARGUMENT EVERYWHERE, in about a hundred files, and not a default or
// a global. A default would compile at the one place nobody passed it, and that place would round
// a customer's money at another precision without a word. A module-level variable is shared by
// every request the server is rendering at once, so one business would see another's. Required, a
// forgotten place does not compile.
//
// WHERE THE VALUE COMES FROM:
//   · client components: `useUsdEurDecimals()` (components/money-decimals.tsx);
//   · server pages and actions: `ownerUsdEurDecimals()` (lib/money/owner-decimals.ts);
//   · A SALE, A LAYAWAY OR AN ORDER ALREADY MADE: its own `usd_eur_decimals`, never the business's
//     setting of today. Their totals are worked out again from the lines each time they are
//     opened, so with today's setting a $0,125 sale would read $0,13 the day the owner goes back
//     to two (CLAUDE.md, «Una cifra del pasado no se calcula con datos de hoy»).
//
// A ledger in pesos is stored with `currency = null` in `movements`, so null reads as pesos here.
// Pass the real currency whenever there is one; a caller that does not know it should not guess.

import { BS_DECIMALS } from "@/lib/exchange-rate/format";

export type UsdEurDecimals = 2 | 3;

// Every business that never touched the option (owner, 2026-12-18: «2 para todos»).
export const USD_EUR_DECIMAL_OPTIONS: readonly UsdEurDecimals[] = [2, 3];

export const DEFAULT_USD_EUR_DECIMALS: UsdEurDecimals = 2;

// What the columns hold for dollars and euros, whatever the business chose: the most a typed
// figure can carry.
export const MAX_USD_EUR_DECIMALS: UsdEurDecimals = 3;

// Anything but a 3 is a 2: an absent column (the code live before migration 278), a null.
export function asUsdEurDecimals(value: unknown): UsdEurDecimals {
  return Number(value) === 3 ? 3 : DEFAULT_USD_EUR_DECIMALS;
}

export function moneyDecimals(currency: string | null | undefined, usdEur: UsdEurDecimals): number {
  if (currency === "USD" || currency === "EUR") return usdEur;
  if (currency === "VES") return BS_DECIMALS;
  return 2;
}

// HALF AWAY FROM ZERO, LIKE `round(numeric)` IN THE DATABASE, which works the same totals out again
// for layaways and returns. `Math.round(x * 100) / 100` is not that: 3 × $0,335 is 1.005 in the
// binary a hair under, so the app said $1,00 and the database $1,01. It did not show while prices
// and totals had the same decimals; a price of three in a business at two lands on the half cent
// all the time (found on 2026-12-18 by `qa:decimales`, row 3c). Fourteen significant digits drop
// the noise and keep every real one.
function roundAt(amount: number, decimals: number): number {
  const f = 10 ** decimals;
  const scaled = Math.abs(amount) * f;
  const clean = scaled < 1e13 ? Number(scaled.toPrecision(14)) : scaled;
  const r = Math.round(clean) / f;
  return amount < 0 && r !== 0 ? -r : r;
}

// Rounded at the currency's precision.
export function roundMoney(
  amount: number,
  currency: string | null | undefined,
  usdEur: UsdEurDecimals,
): number {
  return roundAt(amount, moneyDecimals(currency, usdEur));
}

// The rounding for dollars and euros, for the places that only ever hold one of the two and
// have no currency at hand (a ledger in USD or EUR, a conversion from bolívares).
export function roundUsdEur(amount: number, usdEur: UsdEurDecimals): number {
  return roundAt(amount, usdEur);
}

// FOR SUMS AND SUBTRACTIONS OF AMOUNTS ALREADY STORED: cleans the binary noise (0,1 + 0,2) and
// never drops a decimal somebody typed. It does not ask for the business's decimals because the
// answer does not depend on them: adding figures of two decimals gives two decimals. Only a
// multiplication, a division or a conversion creates new digits, and those take `roundMoney`.
export function tidyMoney(amount: number, currency: string | null | undefined): number {
  return roundMoney(amount, currency, MAX_USD_EUR_DECIMALS);
}

// «Nothing owed», and «the same amount»: half of the smallest unit the columns hold. 0.0005 in
// dollars and euros, 0.005 in pesos. THE SAME FOR A BUSINESS AT 2 AND AT 3, on purpose: what is
// compared is already rounded, so this only absorbs noise, and `money_tolerance` in the database
// (migration 274) has one answer too. With 0.005 at two decimals, a debt of $0,004 left from
// before the change would be «paid» on one side and owed on the other.
export function moneyTolerance(currency: string | null | undefined): number {
  return 0.5 / 10 ** moneyDecimals(currency, MAX_USD_EUR_DECIMALS);
}

function hasThirdDecimal(amount: number): boolean {
  const thousandths = Math.round(Math.abs(amount) * 1000);
  return thousandths % 10 !== 0 && Math.abs(Math.abs(amount) * 1000 - thousandths) < 1e-4;
}

// THREE DECIMALS ONLY WHERE A FIGURE ALREADY HAS THEM. A business at 2 can still hold a price of
// $0,125 («Se queda en $0,125», owner, 2026-12-18) or a debt of $5,006 from the day everyone had
// three. Rounded to two on the payment screen, that debt could never be paid in full: $5,01 is
// more than he owes and $5,00 leaves him owing. So what is worked out FROM those figures takes
// the third decimal with them, and everything else stays at two.
export function widenDecimals(usdEur: UsdEurDecimals, amounts: Iterable<number | null | undefined>): UsdEurDecimals {
  if (usdEur === 3) return 3;
  for (const a of amounts) if (a != null && hasThirdDecimal(a)) return 3;
  return usdEur;
}

// THE DECIMALS OF SOMETHING THAT ALREADY HAPPENED: a sale, a layaway or an order keeps the ones it
// was made with (`usd_eur_decimals` on its row, migration 278), or its lines would stop adding up
// to what was charged the day the business changes the option (CLAUDE.md, «UNA CIFRA DEL PASADO NO
// SE CALCULA CON DATOS DE HOY»). One exception, only about how it reads: made at three by a
// business that is now at two, and with no line that needs the third, it is written at two. Same
// figures, without the trailing zero the owner asked to be rid of.
export function recordDecimals(
  sealed: number | null | undefined,
  current: UsdEurDecimals,
  lines: Iterable<{ quantity: number; unitPrice: number }>,
): UsdEurDecimals {
  const made = sealed == null ? current : asUsdEurDecimals(sealed);
  if (made === current || made === 2) return made;
  return widenDecimals(2, [...lines].map((l) => roundUsdEur(l.quantity * l.unitPrice, 3)));
}

// BOLÍVARES INTO A DEBT. Rounded at the business's decimals, except when it lands on what is owed:
// then it IS what is owed. For a debt of two decimals that is ordinary rounding. It matters for
// one of $5,006 in a business at two, whose exact bolívares would round to $5,01 (refused, more
// than he owes) or $5,00 (a debt of $0,006 nobody can clear). `raw` comes unrounded.
export function convertedMoney(
  raw: number,
  owed: number,
  currency: string | null | undefined,
  usdEur: UsdEurDecimals,
): number {
  if (owed > 0 && Math.abs(raw - owed) <= moneyUnit(currency, usdEur) / 2 + 1e-9) return owed;
  return roundMoney(raw, currency, usdEur);
}

// Rounded DOWN at the business's decimals, for money taken from a balance that has to cover it:
// of $5,006 in favour a business at two can use $5,00, never $5,01.
export function floorMoney(amount: number, currency: string | null | undefined, usdEur: UsdEurDecimals): number {
  const f = 10 ** moneyDecimals(currency, usdEur);
  return Math.floor(amount * f + 1e-6) / f;
}

// The smallest unit itself (0.01 or 0.001 for dollars and euros): «within one unit, snap to the
// exact amount».
export function moneyUnit(currency: string | null | undefined, usdEur: UsdEurDecimals): number {
  return 1 / 10 ** moneyDecimals(currency, usdEur);
}

// Splits `total` into `parts` near-equal amounts that add up to it exactly at the currency's
// precision; the last part absorbs the remainder. The shared shape of every installment split.
export function splitMoney(
  total: number,
  parts: number,
  currency: string | null | undefined,
  usdEur: UsdEurDecimals,
): number[] {
  if (parts <= 0) return [];
  const f = 10 ** moneyDecimals(currency, usdEur);
  const units = Math.round(total * f);
  const base = Math.floor(units / parts);
  const out = Array.from({ length: parts }, () => base / f);
  out[parts - 1] = (units - base * (parts - 1)) / f;
  return out;
}
