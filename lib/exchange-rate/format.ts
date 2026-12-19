// Bs is formatted manually (not via Intl's "VES" currency code) because ICU
// data renders the VES symbol inconsistently across environments (Bs.S vs
// VES vs Bs.) — the design doc's examples always show the literal "Bs. "
// prefix, so that's what every surface should match exactly.
//
// FOUR DECIMALS, EVERYWHERE A BOLIVAR IS WRITTEN. Owner's decision of 2026-11-17: «Calculadora
// y montos en bolívares debe tener 4 decimales en toda la app porque así lo exige la ley», and,
// asked as a choice, «Todo, y se teclean 4»: rates, equivalents and typed amounts, in the
// owner's and the client's view, and the fields accept four. It was two until that day.
// Pesos keep two: this is the bolivar's rule, not the app's. (Dollars and euros kept two as well
// until 2026-12-17; since 2026-12-18 each business chooses two or three.)
export const BS_DECIMALS = 4;

const bsNumberFormatter = new Intl.NumberFormat("es-VE", {
  minimumFractionDigits: BS_DECIMALS,
  maximumFractionDigits: BS_DECIMALS,
});

// The one rounding for a bolivar figure, so every sum and split lands on the same four decimals
// the formatter prints. Rounded to two, a typed Bs. 1.000,1234 would come back as 1.000,12.
export function roundBs(amount: number): number {
  return Math.round(amount * 10_000) / 10_000;
}

export function formatBs(amount: number): string {
  return `Bs. ${bsNumberFormatter.format(amount)}`;
}

// «HOY» HAS ONE SPELLING, and it lives here. Owner's request of 2026-11-06: one standard for
// the whole app. It goes after the figure, lowercase, and it means «worked out with today's
// rate, so tomorrow it reads different». It is 25 places and they were all typed by hand,
// which is how a report ended up showing a period's total with no word at all.
//
// A figure that was typed or sealed never takes it: see CLAUDE.md, «Una cifra del pasado no
// se calcula con datos de hoy». `qa:bs-hoy` fails on a hand-written one.
export function conHoy(figura: string): string {
  return `${figura} hoy`;
}

export function formatBsHoy(amount: number): string {
  return conHoy(formatBs(amount));
}

// The other qualifier, and the opposite promise: this figure is the one of that day, and it
// will not move. Two spellings of it lived in the same screen until 2026-11-06.
export function alDiaDelPago(figura: string): string {
  return `${figura} al día del pago`;
}

// The same promise for a sale's totals: the bolívares at the rate that sale sealed (owner's
// wording of 2026-12-17, for the success screen and the image shared from it).
export function alDiaDeLaVenta(figura: string): string {
  return `${figura} al día de la venta`;
}

// A sale total's bolívares: as typed when the shopkeeper wrote them (a typed figure takes no
// qualifier), otherwise «al día de la venta». The screen, the image and the text share it.
export function formatBsDeLaVenta(v: { amount: number; typed: boolean }): string {
  return v.typed ? formatBs(v.amount) : alDiaDeLaVenta(formatBs(v.amount));
}

// Same "es-VE", 4-decimal formatting as formatBs, without the "Bs. " prefix —
// for surfaces (like an amount input) that show the number on its own.
export function formatBsAmount(amount: number): string {
  return bsNumberFormatter.format(amount);
}

// ===========================================================================
// DÓLARES Y EUROS, CON EL PUNTO DE MILES — «$1.234.567,89»
//
// Decisión del dueño el 2026-10-24, para toda la app: *«ese formato de miles
// 1.000 será el estándar para toda el app»*. Era `en-US` —«$1,234,567.89»— y
// quedaba como la ÚNICA excepción del producto: el peso ya se formateaba en
// `es-CO` y el bolívar en `es-VE`, los dos con punto de miles y coma decimal
// desde siempre. Así que esto no cambia una convención: termina de aplicarla.
//
// SE HACE A MANO Y NO CON `style: "currency"`, y no es por capricho: NINGÚN
// locale da «$1.234.567,89» con el símbolo pegado delante. Medido el
// 2026-10-24 sobre el ICU de este Node:
//
//   es-VE → "USD 1.234.567,89"      es-CO → "US$ 1.234.567,89"
//   de-DE → "1.234.567,89 $"        es-ES → "1.234.567,89 US$"
//
// Todos cambian el símbolo, lo mueven al final, o las dos cosas. Con un
// formateador de número y el símbolo literal delante, lo ÚNICO que cambia
// respecto a lo que había son los separadores — el símbolo y su posición se
// quedan donde estaban. Es la misma razón, y el mismo patrón, que `formatBs`
// lleva documentados aquí arriba desde el primer día.
// TWO OR THREE DECIMALS, the business's own choice since 2026-12-18 (`UsdEurDecimals` in
// `lib/money/decimals.ts`, which has both decisions; it was «Todo, siempre 3» for one day, v0.20.0).
// Typed as a literal here only because that file imports this one. USDT and free-text currencies
// keep two (`plainNumberFormatter`): the rule names dollars and euros.
const displayNumberFormatters = {
  2: new Intl.NumberFormat("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  3: new Intl.NumberFormat("es-VE", { minimumFractionDigits: 3, maximumFractionDigits: 3 }),
} as const;

const plainNumberFormatter = new Intl.NumberFormat("es-VE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const DISPLAY_SYMBOL: Record<"USD" | "EUR", string> = { USD: "$", EUR: "€" };

// A number with two decimals and the same separators, for a currency that is not the bolivar
// and has no symbol here: USDT, or a free-text currency the shopkeeper typed. Until 2026-11-17
// these borrowed `formatBsAmount`, which was harmless while both had two decimals.
export function formatPlainAmount(amount: number): string {
  return plainNumberFormatter.format(amount);
}

export function formatDisplayCurrency(amount: number, currency: "USD" | "EUR", usdEur: 2 | 3): string {
  // EL SIGNO VA DELANTE DEL SÍMBOLO: «-$1.234,56», no «$-1.234,56». Lo que
  // `style: "currency"` hacía solo, aquí hay que escribirlo — y sin esto el
  // menos quedaba entre el símbolo y la cifra, que se lee como un error de la
  // app. Hoy los tres sitios que pueden enseñar un saldo a favor ya pasan un
  // `Math.abs` y un chip «A favor» (regla de CLAUDE.md del 2026-10-23), así
  // que esto es la red de debajo, no el camino normal.
  const negativo = amount < 0;
  return `${negativo ? "-" : ""}${DISPLAY_SYMBOL[currency]}${displayNumberFormatters[usdEur].format(
    Math.abs(amount),
  )}`;
}

// "$1 = Bs. 779,95" / "€1 = Bs. 911,22" — the rate always shown as a full
// equivalence, never a bare number, so it's clear which currency it converts.
export function formatRateEquivalence(currency: "USD" | "EUR", rate: number): string {
  return `${currency === "USD" ? "$" : "€"}1 = ${formatBs(rate)}`;
}
