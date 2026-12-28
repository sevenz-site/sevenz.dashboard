import { roundMoney, tidyMoney, widenDecimals, type UsdEurDecimals } from "@/lib/money/decimals";
import { formatBs, formatDisplayCurrency, formatPlainAmount } from "@/lib/exchange-rate/format";
import { formatCurrency } from "@/lib/format";

// EL PRECIO DE UN PRODUCTO EN CADA MONEDA.
//
// Decisión del dueño, 2026-10-09: la ficha enseña el precio en todas las
// monedas, calculado a partir del que él tecleó, **y cada uno se puede fijar a
// mano** con un candado que lo desvincula del cálculo y se puede volver a
// abrir. Ver ../docs/INVENTARIO-PLAN.md, decisiones 14 y 16.
//
// ─────────────────────────────────────────────────────────────────────────
// TODO PIVOTA SOBRE EL BOLÍVAR, Y NO POR GUSTO
//
// Las tasas que Sevenz tiene son todas "bolívares por una unidad de X": el BCV
// publica Bs/USD y Bs/EUR, y CriptoYa da Bs/USDT. No existe una tasa USD→EUR
// en ningún sitio del producto.
//
// Así que para pasar de dólares a euros se va a bolívares y se vuelve. Hacerlo
// de otra forma significaría inventarse una tasa cruzada, que es justo lo que
// `resolve-movement-rate.ts` evita al guardar las dos por separado en cada
// movimiento.
//
// ─────────────────────────────────────────────────────────────────────────
// COLOMBIA NO TIENE EQUIVALENCIAS, Y ESO NO ES UN HUECO
//
// Un negocio colombiano cobra en pesos y no tiene tasa de ninguna clase: no hay
// Bs/COP porque no hay bolívares de por medio. Su ficha enseña un precio y ya.
//
// Se escribe aquí y no se descubre en pantalla porque la tentación de "poner
// algo" en esos huecos es real, y cualquier cosa que se ponga sería inventada.
// NO USDT SINCE 2026-11-12 (CT-171, migration 203). Owner's decision: «Quita USDT del
// precio de costo y del precio de venta». The database refuses it in all three product
// tables, so this type stopped allowing it too. The rate calculator keeps its own USDT tab
// and its own type (`exchange-rate-strip.tsx`); old catalogue orders may still carry the
// string, which is why `catalog_order_items` was left alone.
export type PriceCurrency = "COP" | "USD" | "EUR" | "VES";

export type PriceTier = "retail" | "wholesale";

// Bolívares por una unidad de cada moneda. The `usdt` member left with CT-171: no
// product can be priced in USDT, so nothing here needs the Binance P2P price, and the
// public catalogue stopped calling CriptoYa on every load.
export type BolivarRates = {
  usd: number;
  eur: number;
};

export type PriceInCurrency = {
  currency: PriceCurrency;
  // null cuando no se puede calcular: falta la tasa, o el negocio es
  // colombiano y la moneda no es la suya.
  amount: number | null;
  // `base` es la que el tendero tecleó; `manual` es una que fijó con el
  // candado; `derived` sale de las tasas.
  origin: "base" | "manual" | "derived";
};

// Las monedas que una ficha venezolana enseña, en el orden en que se leen.
// COP no está: un negocio colombiano no convive con ninguna de estas.
// Orden del frame 1187:3728: Dólar, Euro. Bolívares va al final, que
// es donde cae lo que solo se calcula. (USDT sat between them until CT-171.)
export const VE_PRICE_CURRENCIES: PriceCurrency[] = ["USD", "EUR", "VES"];

// THE USDT LOCK (CT-79) IS GONE, NOT LIFTED. From 2026-10-16 to 2026-11-12 a list here
// hid USDT from the sale price while the schema still accepted it. It only guarded the
// product form and its server action -- the public catalogue never read it, so a product
// saved with USDT before the lock kept offering «Paga en USDT». Migration 203 removed USDT
// from the schema instead, which is a lock nobody can forget to read.

// Bolívares por una unidad de `currency`. 1 para el propio bolívar.
function bolivaresPorUnidad(currency: PriceCurrency, rates: BolivarRates): number | null {
  switch (currency) {
    case "VES":
      return 1;
    case "USD":
      return rates.usd > 0 ? rates.usd : null;
    case "EUR":
      return rates.eur > 0 ? rates.eur : null;
    case "COP":
      // No existe Bs/COP, y no se inventa. Ver la cabecera.
      return null;
  }
}

// Dos decimales, redondeo normal. La misma regla que `convertirDesdeBolivares`
// usa al guardar un movimiento tecleado en bolívares, y por el mismo motivo:
// redondear "a favor del dueño" daría resultados distintos según el sentido de
// la conversión, y eso no hay forma de explicárselo a un cliente que rehace la
// cuenta.
//
// Two decimals is now only for percentages and pesos: a money amount goes through `roundMoney`
// with its currency (three for dollars and euros since 2026-12-17, four for bolívares).
function redondear(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * El precio de un producto en una moneda concreta.
 *
 * El orden de precedencia es el único que respeta el candado: si el tendero
 * fijó un número a mano, ese número manda y no se recalcula nunca. Lo contrario
 * —recalcular por detrás un precio que alguien puso a propósito— es la clase de
 * cosa que hace que se deje de confiar en la pantalla.
 */
export function priceIn(
  currency: PriceCurrency,
  base: { amount: number; currency: PriceCurrency },
  rates: BolivarRates,
  // Lo que el tendero fijó a mano, por moneda. Una entrada aquí es un candado
  // cerrado; su ausencia es un candado abierto.
  usdEur: UsdEurDecimals, overrides: Partial<Record<PriceCurrency, number>> = {},
): PriceInCurrency {
  // Each currency keeps its own decimals (`lib/money/decimals.ts`): four in bolívares
  // (2026-11-17), the business's two or three in dollars and euros, two in pesos and USDT.
  //
  // ONLY THE CONVERTED ONE is rounded at the business's two or three (2026-12-18). The base and
  // the pinned price are what the shopkeeper typed, and $0,125 rounded to two would sell as $0,13.
  const round = (n: number) => roundMoney(n, currency, usdEur);
  const manual = overrides[currency];
  if (manual != null && manual > 0) {
    return { currency, amount: tidyMoney(manual, currency), origin: "manual" };
  }

  if (currency === base.currency) {
    return { currency, amount: tidyMoney(base.amount, currency), origin: "base" };
  }

  const bsPorBase = bolivaresPorUnidad(base.currency, rates);
  const bsPorDestino = bolivaresPorUnidad(currency, rates);
  if (bsPorBase == null || bsPorDestino == null) {
    return { currency, amount: null, origin: "derived" };
  }

  return {
    currency,
    amount: round((base.amount * bsPorBase) / bsPorDestino),
    origin: "derived",
  };
}

/**
 * La fila entera de la ficha: el precio en cada moneda que este negocio usa.
 *
 * Un negocio colombiano recibe una sola entrada, la suya. Uno venezolano recibe
 * las cuatro, y las que no se puedan calcular vienen con `amount: null` en vez
 * de omitirse — porque un hueco explicado («ahora mismo no tenemos el precio
 * del USDT») se lee distinto a una moneda que simplemente no aparece.
 */
export function allPrices(
  base: { amount: number; currency: PriceCurrency },
  rates: BolivarRates,
  usdEur: UsdEurDecimals, overrides: Partial<Record<PriceCurrency, number>> = {},
): PriceInCurrency[] {
  if (base.currency === "COP") {
    return [{ currency: "COP", amount: roundMoney(base.amount, "COP", usdEur), origin: "base" }];
  }
  return VE_PRICE_CURRENCIES.map((c) => priceIn(c, base, rates, usdEur, overrides));
}

/**
 * El precio que sugiere un costo y un margen.
 *
 * NO escribe el precio: lo sugiere. Decidido el 2026-10-09 — si el tendero
 * tecleó un precio, ese es el precio, y costo y margen sirven para calcular la
 * ganancia y para proponer uno cuando no hay. Reescribirle por detrás un número
 * que puso a mano sería lo mismo que ignorar un candado.
 *
 * El margen es sobre el COSTO, que es como lo dijeron los dos tenderos: «al
 * monto que me costó le aplico un 30 %». No es margen sobre el precio de venta,
 * que daría otro número y es la confusión clásica de esta cuenta.
 */
export function suggestedPrice(
  cost: number,
  marginPct: number,
  // The cost's currency, for its decimals. Without one it rounds like dollars and euros.
  usdEur: UsdEurDecimals, currency: string | null = "USD",
): number | null {
  if (!(cost > 0) || !(marginPct >= 0)) return null;
  return roundMoney(cost * (1 + marginPct / 100), currency, usdEur);
}

/**
 * La ganancia de vender a `price` algo que costó `cost`, en tanto por ciento.
 *
 * Devuelve null sin costo, que es el caso de todo producto que nació dentro de
 * un fiado: esos llevan precio pero no costo. Esa es la señal útil que
 * sustituyó al «¿cargamos estos productos?» descartado — no pide re-trabajo,
 * solo dice que de ese producto todavía no se sabe la ganancia.
 */
export function marginFromPrice(
  cost: number | null,
  // ═══════════════════════════════════════════════════════════════════════
  // LAS MONEDAS NO SON OPCIONALES, Y ESO ES EL ARREGLO DE UN FALLO
  //
  // Esta función tomaba dos números sueltos y dividía uno entre otro. Con un
  // costo en dólares y un precio en euros, eso restaba euros menos dólares y
  // devolvía un porcentaje que no significaba nada.
  //
  // Lo reportó el dueño el 2026-10-22: *«seteó precio en dólares e intentó
  // agregar margen en euros, el dropdown no cambió el valor del porcentaje
  // seleccionado pero sí lo aplicó al precio»*. Esa es exactamente la forma
  // del fallo: `priceFromCost` --la que ESCRIBE el precio-- sí convierte el
  // costo a la moneda destino, y esta --la que LEE el margen de vuelta-- no.
  // El precio salía bien y el desplegable se quedaba en lo de antes, porque
  // el porcentaje que calculaba no coincidía con ningún preajuste.
  //
  // LAS MONEDAS ENTRAN POR LA FIRMA, no por un `if` dentro: así quien la
  // llame no puede olvidarlas, que es como volvió a pasar en dos sitios.
  costCurrency: CostCurrency | null,
  price: number,
  priceCurrency: PriceCurrency,
  rates: BolivarRates | null,
): number | null {
  if (cost == null || !(cost > 0) || !(price > 0)) return null;

  // Un costo en «Otro» no se puede convertir --no tenemos su tasa-- así que
  // no hay margen que calcular. Devolver un número aquí sería inventarlo.
  if (costCurrency == null || costCurrency === "OTHER") return null;

  // THE MARGIN IS MEASURED IN THE COST'S CURRENCY. Owner's rule of 2026-11-16: «la aplicación
  // debe calcular el margen en la misma moneda del costo, esa es la que manda para el cálculo
  // del margen porque es la moneda en la que el dueño está haciendo la inversión». So the PRICE
  // is converted to the cost's currency, never the cost to the price's. Until that day it went
  // the other way: bought at $5 and sold at €7, the $5 became euros and the margin was read in
  // euros.
  //
  // THE CONVERTED PRICE IS NOT ROUNDED TO CENTS. It is an intermediate figure nobody sees, and
  // rounding it moved the answer: $10 at 30 % writes €11,56, and reading that back through a
  // price rounded to $13,01 said 30,1 % where the preset that wrote it says 30. Caught by
  // `qa:precio` 6f on 2026-11-16, in the release checklist of v0.9.0. `priceIn` rounds, so the
  // conversion is done here with the same two rates it uses.
  //
  // DOLLAR AND EURO ARE READ AS THE SAME NUMBER since 2026-12-10 (`mismoNumero`): $3 bought and
  // €3,90 sold is 30 %, not the 43 % the conversion gave. That displaces the conversion above
  // between those two only; which price the margin is read from (the cost's currency first) is
  // still the 2026-11-16 rule, in `precioDelMargen`.
  let enLaMonedaDelCosto: number | null = price;
  if (costCurrency !== priceCurrency && !mismoNumero(costCurrency, priceCurrency)) {
    const bsPorPrecio = rates == null ? null : bolivaresPorUnidad(priceCurrency, rates);
    const bsPorCosto = rates == null ? null : bolivaresPorUnidad(costCurrency, rates);
    enLaMonedaDelCosto =
      bsPorPrecio == null || bsPorCosto == null ? null : (price * bsPorPrecio) / bsPorCosto;
  }
  if (enLaMonedaDelCosto == null || !(enLaMonedaDelCosto > 0)) return null;

  return redondear(((enLaMonedaDelCosto - cost) / cost) * 100);
}

// ── Parsing what somebody typed, and what the database returned ──────────
//
// TWO RULES, IN THIS ORDER:
//
//   1. A separator with EXACTLY THREE DIGITS after it, with no separator of
//      the other kind anywhere, is a THOUSANDS separator.
//   2. Otherwise, the LAST separator is the decimal one and the rest are
//      thousands.
//
// Both rules were paid for on 2026-10-10, each by a bug found running the
// screen.
//
// ─────────────────────────────────────────────────────────────────────────
// RULE 2 EXISTS BECAUSE OF A MONEY BUG
//
// The first implementation was `value.replace(/\./g, "").replace(",", ".")`:
// a dot was ALWAYS thousands. Right for what a Venezuelan types ("1.234,56"),
// catastrophically wrong for what the database hands back, because a JS number
// stringifies with a DOT. A wholesale price of 11.5 came back as "11.5", lost
// its dot, and became 115. The form showed a margin of 1.050 % instead of
// 15 %, and the same parser on the server would have written 115 into the row:
// an $11,50 product turned into a $115 one just by being opened and saved.
//
// ─────────────────────────────────────────────────────────────────────────
// AND RULE 1 EXISTS BECAUSE RULE 2 ALONE BROKE BOLÍVARES
//
// With only rule 2, "12.000" — twelve thousand bolívares, exactly how it is
// written here — parsed as 12. That is the wrong trade for THIS product: a
// bolívar price is always in the thousands, and a price with three decimals is
// not something anybody types. So a three-digit group wins.
//
// What this costs, said out loud: you cannot type "12.000" and mean twelve
// point zero zero zero. You type "12". Nobody does the former; plenty of
// people do "12.000" meaning twelve thousand.
//
//   "11.5"       → 11.5       the database, and anyone typing in English
//   "11,5"       → 11.5       what a Venezuelan types
//   "12.000"     → 12000      twelve thousand bolívares
//   "12,000"     → 12000      same, other separator
//   "1.234,56"   → 1234.56    two separators: the last one decides
//   "1,234.56"   → 1234.56    and it works the other way round too
//   "1.234.567"  → 1234567    several of the same: all thousands
//
// Shared by the form and the server action on purpose. Two copies of a money
// parser is two chances to fix only one of them.
export function parseAmount(value: string | null | undefined): number | null {
  if (value == null) return null;
  const raw = String(value).trim();
  if (raw === "") return null;

  const lastDot = raw.lastIndexOf(".");
  const lastComma = raw.lastIndexOf(",");
  const decimalAt = Math.max(lastDot, lastComma);

  let normalised: string;
  if (decimalAt === -1) {
    normalised = raw;
  } else {
    const soloUnTipo = lastDot === -1 || lastComma === -1;
    const digitosDetras = raw.length - decimalAt - 1;
    if (soloUnTipo && digitosDetras === 3) {
      // Regla 1: agrupación de miles. El número es entero.
      normalised = raw.replace(/[.,]/g, "");
    } else {
      // Regla 2: el último separador es el decimal.
      const whole = raw.slice(0, decimalAt).replace(/[.,]/g, "");
      normalised = `${whole}.${raw.slice(decimalAt + 1)}`;
    }
  }

  const n = Number(normalised);
  return Number.isFinite(n) ? n : null;
}

/**
 * The reader for a field wired to `formatAmountWhileTyping` — and the reason
 * it cannot be `parseAmount`.
 *
 * `parseAmount` has to GUESS, because it reads whatever anybody typed or
 * pasted, and "12.000" is genuinely ambiguous out of context. Its guess is
 * «a lone separator with exactly 3 digits behind it is a thousands group».
 * That guess is right for free text and WRONG for a grouped field, where the
 * convention is fixed and known: the dots are ours, the comma is the decimal.
 *
 * Measured against the real pair on 2026-10-24, not reasoned:
 *
 *   typed "1,234" → on screen "1,234" → parseAmount → 1234   ← a 1000x error
 *                                     → this        → 1.234
 *
 * So every field this product groups while typing reads its value through
 * here. The 3-decimal case is rare in money, which is exactly what makes it
 * dangerous: nothing about the screen looks wrong, and the amount is a
 * thousand times the one the shopkeeper agreed to.
 *
 * `formatAmountForInput` already defends the other direction — it pads a
 * 3-decimal number to 4 digits so `parseAmount` cannot misread what the app
 * itself wrote. `formatAmountWhileTyping` deliberately does NOT pad, because
 * rewriting digits mid-keystroke is how these fields end up feeling broken.
 * This function is that defence, moved to the reading side where it belongs.
 */
export function parseTypedAmount(value: string | null | undefined): number | null {
  if (value == null) return null;
  const raw = String(value).trim();
  if (raw === "") return null;

  // Thousands marks are this field's own, so they just go. The comma is the
  // decimal, whatever is behind it.
  const normalised = raw.replace(/\./g, "").replace(",", ".");
  // A trailing separator (`5760,`) survives on screen on purpose, and
  // `Number("5760.")` is 5760 — which is what the shopkeeper has typed so far.
  const n = Number(normalised);
  return Number.isFinite(n) ? n : null;
}

/**
 * The reader for an amount whose convention CANNOT BE ASSUMED: a `FormData`
 * that crossed the network, a saved draft, a value another screen wrote.
 *
 * A server action keeps answering a browser that has the PREVIOUS bundle
 * loaded: a shopkeeper with the app open in a tab, or an installed PWA, goes
 * on posting what the old field produced for hours after a deploy. Before
 * 2026-10-24 the amount field was a `type="number"`, which the browser will
 * not let hold a thousands mark, so an old post is always canonical —
 * "1250.50". After it, the field is grouped text — "1.250,50".
 *
 * Reading both with one fixed convention gets one of them wrong by 100x, and
 * silently, which is the worst failure this file can produce. So the shape
 * decides, and there is exactly one tell:
 *
 *   · a comma → it came from a grouped field (a `type="number"` could never
 *     have produced one), so the dots are thousands and the comma is the
 *     decimal;
 *   · no comma → `parseAmount`, which already reads "1.000.000" as a million
 *     and "1250.50" as twelve hundred and fifty.
 *
 * The one case left over is a canonical value with exactly 3 decimals
 * ("0.001"), which `parseAmount` reads as 1. The old field carried
 * `step="0.01"` and the ledger stores two decimals, so that value cannot be a
 * real amount here — stated rather than left to be discovered.
 *
 * ── AND WHY `parseAmount` IS NOT JUST FIXED INSTEAD ─────────────────────
 *
 * Because its comma behaviour is deliberate and documented: it reads free
 * text, where "12,000" is twelve thousand in the English convention, and its
 * own table says so. Teaching it that a comma is always a decimal would make
 * that case wrong. Two readers with one reason each beat one reader with a
 * flag.
 */
export function parseMoneyInput(value: string | null | undefined): number | null {
  if (value == null) return null;
  const raw = String(value).trim();
  if (raw === "") return null;
  return raw.includes(",") ? parseTypedAmount(raw) : parseAmount(raw);
}

/**
 * A stored number put back into a text field, written the way this product
 * writes numbers everywhere else.
 *
 * It also has to survive `parseAmount` reading it back, and that is not free:
 * a value with EXACTLY THREE decimals — 1,125 kilos, which `stock_opening`
 * allows since it is numeric(14,3) — would hit rule 1 above and come back as
 * 1125. So three decimals get a fourth, a zero, which is the same number and
 * is unambiguous. Four digits after the separator can only be decimals.
 *
 * Checked by the round-trip case in `qa/product-price.mjs`, because this is
 * precisely the kind of pairing that survives one half being changed.
 *
 * ── THE TWO OPTIONS, AND WHY THEY ARE OPTIONS ───────────────────────────
 *
 * Added 2026-10-23, asked for by the owner about ONE field: the «Monto» of the
 * payment sheet, which opened showing `5760,4761499999` — the sale's total
 * converted to bolívares, with every digit the division left behind. His
 * words: *«ese campo usa decimales pero no separador de miles, agrega los
 * separadores de miles y los decimales a máximo 4»*.
 *
 * They are OPTIONS and not the new default because this function also fills
 * every field of the product form — price, cost, stock, minimum quantity —
 * and nobody asked for those to change. Defaults off means that form keeps
 * rendering exactly what it rendered yesterday, and the diff cannot reach it.
 *
 * `maxDecimales: 4` is not an arbitrary cut: `price_retail`, `price_wholesale`,
 * `cost` and `unit_price` are all `numeric(14, 4)`, so four decimals is the
 * precision the database itself keeps. A fifth digit in that field was never
 * going to be stored.
 *
 * GROUPING SURVIVES THE ROUND TRIP, and it is worth saying why rather than
 * trusting it: with thousands separators the integer `1125` is written
 * `1.125`, which `parseAmount` reads by rule 1 (one kind of separator, last
 * group of three) and returns 1125. The decimal `1.125` is still written
 * `1,1250` by the paragraph above, which is rule 2. The two never collide
 * because the zero-padding keeps a real decimal from ever showing exactly
 * three digits. `qa:product-price` checks both halves.
 */
export function formatAmountForInput(
  value: number | null | undefined,
  opciones?: { miles?: boolean; maxDecimales?: number },
): string {
  if (value == null) return "";

  const { miles = false, maxDecimales } = opciones ?? {};
  const redondeado = maxDecimales != null ? Number(value.toFixed(maxDecimales)) : value;
  const texto = String(redondeado);

  // Exponential notation — `String(1e21)` is `"1e+21"` — would be mangled by
  // everything below. It comes back as it always did: out of this product's
  // range, and not a case this change is here to improve.
  if (!/^-?\d+(\.\d+)?$/.test(texto)) return texto.replace(".", ",");

  const punto = texto.indexOf(".");
  // THE PADDING IS ONLY FOR PLAIN FIELDS since 2026-12-17. Dollars and euros now carry three
  // decimals by design (owner's decision that day), so a grouped field padding $1,125 to «1,1250»
  // showed a digit the amount does not have, and in a field capped at three it fought the cap
  // («1,1257» pasted came back «1,1260»). Every grouped field is read with `parseMoneyInput` /
  // `parseTypedAmount`, where the comma is always the decimal, so «1,125» is safe there. A plain
  // field (stock, minimum quantity) may still be read with `parseAmount`, and keeps the zero.
  const conDecimales =
    !miles && punto !== -1 && texto.length - punto - 1 === 3 ? `${texto}0` : texto;

  if (!miles) return conDecimales.replace(".", ",");

  const [entera, decimales] = conDecimales.split(".");
  const signo = entera.startsWith("-") ? "-" : "";
  const digitos = signo ? entera.slice(1) : entera;
  const agrupada = digitos.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return decimales ? `${signo}${agrupada},${decimales}` : `${signo}${agrupada}`;
}

/**
 * The same number, grouped WHILE IT IS BEING TYPED.
 *
 * Asked for by the owner on 2026-10-23, right after the field stopped opening
 * with `5760,4761499999`: *«agrupa también mientras se teclea»*. So the amount
 * reads the same whether the app filled it in or the shopkeeper did.
 *
 * ── WHY IT NEEDS THE PREVIOUS VALUE, which is the whole difficulty ───────
 *
 * Type `12345`. After the fourth digit the field already shows `1.234`.
 * Inserting the `5` makes the raw value `1.2345` — and read by `parseAmount`'s
 * «the last separator decides», that is ONE POINT TWO THREE FOUR FIVE, not
 * twelve thousand. The text alone cannot tell our own grouping mark from a
 * decimal point the shopkeeper just pressed.
 *
 * So the rule is: **what was typed decides**.
 *
 *   · one character inserted, and it is `.` or `,` → that is the decimal mark,
 *     exactly where it was pressed;
 *   · one character inserted or removed, anything else → the decimal mark is
 *     the last comma, and every dot is ours;
 *   · anything bigger (a paste, select-all-and-replace) → hand it to
 *     `parseAmount`, which already knows both conventions, and re-format.
 *
 * A typed `.` is therefore honoured as a decimal mark, which it has to be: an
 * Android keypad offers it even on a Spanish phone, and this field accepted it
 * before.
 *
 * ── WHAT IT DELIBERATELY KEEPS, because formatting must not fight typing ──
 *
 * A trailing separator with nothing after it (`5760,`) and trailing zeros
 * (`5,10`) survive. Collapsing them would undo the keystroke the shopkeeper
 * just made, which is how these fields end up feeling broken.
 *
 * Returns the caret too: the caller has to put it back, because the input is
 * controlled and React would otherwise drop it at the end on every keystroke.
 */
export function formatAmountWhileTyping(
  bruto: string,
  anterior: string,
  cursor: number,
  maxDecimales = 4,
): { texto: string; cursor: number } {
  // ── EL SIGNO MENOS, QUE SE QUEDA ───────────────────────────────────────
  //
  // Añadido el 2026-10-24, al llevar la agrupación al campo del saldo de
  // apertura de una libreta. Ese campo acepta un importe NEGATIVO a propósito
  // —una página puede arrancar con el negocio debiéndole al cliente, por un
  // adelanto o una devolución, y su propio texto lo dice— y el filtro de
  // caracteres de aquí se comía el menos: con la agrupación puesta y sin esto,
  // esa libreta habría pasado a ser imposible de escribir.
  //
  // Solo cuenta un menos AL PRINCIPIO: uno en medio de la cifra no es un signo
  // sino una tecla que sobra, y se descarta como cualquier otra letra.
  const negativo = bruto.startsWith("-");
  const limpio = bruto.replace(/[^\d.,]/g, "");
  // Un menos recién teclado y nada más. Sin esta salida se devolvería la
  // cadena vacía, o sea borrar la tecla que el tendero acaba de pulsar — que
  // es lo que esta función tiene prohibido hacer.
  if (limpio === "") return { texto: negativo ? "-" : "", cursor: negativo ? 1 : 0 };

  const cambio = bruto.length - anterior.length;

  // Lo que de verdad ancla el cursor son los DÍGITOS que quedan a su
  // izquierda: los puntos de agrupación los pone y los quita esta función, así
  // que contarlos haría saltar el cursor con cada millar que aparece.
  let digitosAntes = (bruto.slice(0, cursor).match(/\d/g) ?? []).length;

  // ── BORRAR UN PUNTO DE AGRUPACIÓN BORRA EL DÍGITO DE SU IZQUIERDA ──────
  //
  // Sin esto, el retroceso sobre un punto no hace NADA visible: se quita el
  // punto, se reformatea y vuelve a salir. El tendero pulsa tres veces y el
  // número sigue igual, que es la queja clásica de un campo agrupado.
  let digitos = limpio;
  if (cambio === -1 && anterior[cursor] === ".") {
    digitos = (bruto.slice(0, cursor - 1) + bruto.slice(cursor)).replace(/[^\d.,]/g, "");
    digitosAntes = Math.max(0, digitosAntes - 1);
  }

  let enteros: string;
  let decimales: string | null;
  // Dónde quedó el separador decimal DENTRO DE `bruto`, para saber si el
  // cursor lo pasó o no. -1 cuando todavía no hay decimales.
  let separadorEn = -1;

  const insertadoUno = cambio === 1 ? bruto[cursor - 1] : null;

  if (insertadoUno === "." || insertadoUno === ",") {
    // Acaba de pedir decimales, justo ahí.
    separadorEn = cursor - 1;
    enteros = digitos.slice(0, separadorEn).replace(/[.,]/g, "");
    decimales = digitos
      .slice(separadorEn + 1)
      .replace(/[.,]/g, "")
      .slice(0, maxDecimales);
  } else if (Math.abs(cambio) <= 1) {
    // Una tecla normal, o un borrado. La coma manda; los puntos son nuestros.
    const coma = digitos.lastIndexOf(",");
    if (coma === -1) {
      enteros = digitos.replace(/[.,]/g, "");
      decimales = null;
    } else {
      separadorEn = coma;
      enteros = digitos.slice(0, coma).replace(/[.,]/g, "");
      decimales = digitos
        .slice(coma + 1)
        .replace(/[.,]/g, "")
        .slice(0, maxDecimales);
    }
  } else {
    // Un pegado, o un reemplazo entero. Aquí no hay pulsación que interpretar,
    // así que decide quien ya sabe leer las dos convenciones.
    //
    // A LONE COMMA IS THIS FIELD'S DECIMAL MARK (2026-12-17). Since dollars and euros carry three
    // decimals, «10,125» pasted whole is $10,125, the way the field itself writes it. `parseAmount`
    // reads a lone comma before exactly three digits as English thousands, so the paste became
    // 10.125 (ten thousand) with nothing on screen to say so. Typing key by key never went through
    // here, which is why it passed every typed check. With both marks, or none, the order still
    // decides, as before.
    const n = /^\d*,\d+$/.test(digitos) ? parseTypedAmount(digitos) : parseAmount(digitos);
    const sinSigno = n == null ? "" : formatAmountForInput(n, { miles: true, maxDecimales });
    const texto = negativo && sinSigno !== "" ? `-${sinSigno}` : sinSigno;
    return { texto, cursor: texto.length };
  }

  const sinCerosDeMas = enteros.replace(/^0+(?=\d)/, "");
  const agrupados = sinCerosDeMas.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const signo = negativo ? "-" : "";
  const texto =
    decimales === null ? `${signo}${agrupados}` : `${signo}${agrupados},${decimales}`;

  // ── EL CURSOR, DE VUELTA ───────────────────────────────────────────────
  //
  // Se avanza por el texto nuevo hasta dejar atrás los mismos dígitos que
  // había a la izquierda del cursor. Y SI EL SEPARADOR DECIMAL QUEDÓ DETRÁS,
  // se pasa también por encima de él: sin eso, teclear la coma deja el cursor
  // DELANTE, y el siguiente dígito entra en los enteros. Era el fallo de
  // `12.5`, que salía `125,`.
  const pasoElSeparador = separadorEn !== -1 && separadorEn < cursor;
  let vistos = 0;
  // Arranca DETRÁS del signo: no es un dígito, así que el recorrido de abajo
  // no lo consumiría y el cursor acabaría una posición a su izquierda, delante
  // del menos — donde la siguiente tecla lo dejaría en medio de la cifra.
  let destino = negativo ? 1 : 0;
  while (destino < texto.length && vistos < digitosAntes) {
    // DÍGITOS, no «todo lo que no sea punto»: contando la coma, cada decimal
    // nuevo aterrizaba pegado a ella y los dígitos salían del revés —
    // `5760,4761` se escribía `5.760,1674`.
    if (texto[destino] >= "0" && texto[destino] <= "9") vistos++;
    destino++;
  }
  if (pasoElSeparador && texto[destino] === ",") destino++;

  return { texto, cursor: destino };
}

// ── Formatting ───────────────────────────────────────────────────────────
//
// Reuses the formatters the rest of the product already uses, instead of
// building a second style for the catalogue. `formatBs` exists because ICU
// renders the VES symbol differently across environments and the design doc
// always shows a literal "Bs. "; `formatCurrency` is the Colombian peso.
//
// THE DEFAULT IS FOR OLD DATA, not for a currency the type allows. Until CT-171 a
// catalogue order line could be in USDT, and `catalog_order_items` still accepts the
// string (zero rows on 2026-11-12, in both databases). Such a line prints its code
// after the number -- "12,00 USDT", the form USDT always had -- instead of "undefined".
// AS STORED: at the business's decimals, and at three only for an amount that has a third one, so a
// price of $0,125 reads $0,125 in a business at two (owner, 2026-12-18: «Se queda en $0,125»). A
// figure worked out on the spot is rounded by its caller before it gets here.
export function formatPriceAmount(amount: number, currency: PriceCurrency, usdEur: UsdEurDecimals): string {
  switch (currency) {
    case "COP":
      return formatCurrency(amount);
    case "VES":
      return formatBs(amount);
    case "USD":
    case "EUR":
      return formatDisplayCurrency(amount, currency, widenDecimals(usdEur, [amount]));
    default:
      return `${formatPlainAmount(amount)} ${String(currency)}`;
  }
}

// A FIGURE WORKED OUT ON THE SPOT -- a quantity times a price, a margin, a report's total -- rounded
// at the business's decimals before it is written. `formatPriceAmount` would keep a third decimal
// the multiplication made up: 99 sweets at $0,125 are $12,38 in a business at two, not $12,375.
export function formatComputedAmount(amount: number, currency: PriceCurrency, usdEur: UsdEurDecimals): string {
  return formatPriceAmount(roundMoney(amount, currency, usdEur), currency, usdEur);
}

// THE CURRENCY'S NAME IN WORDS, for labelling a figure.
//
// From the owner's request of 2026-10-16: an order's total must always say
// its currency, whether the order carries one or three -- «Total en dólares»,
// never a bare «Total». The ISO code does not do that job: "Total en USD" is
// bank vocabulary and the person reading that screen is a shopkeeper.
//
// It lives here rather than in the screen because a loose copy of this same
// decision already existed -- the `destino === "USD" ? "dólares" : "euros"`
// ternary in `lib/exchange-rate/monto-en-bolivares.ts` -- and two copies of
// one table end up saying different things about the same currency. That one
// stays as it is: it is in production and rewriting it buys nothing.
const CURRENCY_NAMES: Record<PriceCurrency, string> = {
  USD: "dólares",
  EUR: "euros",
  COP: "pesos",
  VES: "bolívares",
};

export function currencyName(currency: PriceCurrency): string {
  // The ISO code back if something reaches here without passing through the
  // type -- a string straight from the database, say. "USD" is ugly;
  // "undefined" printed on the screen is a defect.
  return CURRENCY_NAMES[currency] ?? currency;
}

// UN PORCENTAJE TAMBIÉN SE FORMATEA, y esto ya mordió aquí.
//
// `{margen}%` en crudo imprime "33.33%" — punto inglés — justo al lado de las
// cifras que el resto de la pantalla formatea en español. Es literalmente la
// trampa que DESIGN-SYSTEM.md describe: «un `toFixed()` al lado de un número
// formateado imprime un punto decimal inglés junto a una coma española».
// Encontrado rindiendo la ficha el 2026-10-09.
//
// Sin decimales cuando son redondos: «30 %» y no «30,00 %», porque el margen
// se piensa en números enteros y dos ceros fijos lo hacen parecer medido.
const percentFormatter = new Intl.NumberFormat("es-VE", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatPercent(value: number): string {
  return `${percentFormatter.format(value)} %`;
}

// EL RÓTULO DE CADA FILA, y la palabra importa.
//
// Decisión del dueño, 2026-10-09: las monedas calculadas se llaman
// **equivalencias**, no precios. El caso que lo motivó: con el BCV a 160 y el
// USDT a 200, un producto de $12 enseña 9,60 USDT. Es correcto —$12 al BCV son
// Bs. 1.920, y con eso se compran 9,60 USDT porque el USDT está más caro— pero
// un tendero lo lee como un error, porque en su cabeza un USDT es un dólar.
//
// La palabra «equivalencia» es lo que lo arregla: no dice «esto cuesta 9,60
// USDT», dice «esto equivale hoy a 9,60 USDT». Se descartó esconder la fila a
// quien esté en BCV automático, porque sería esconder información cierta.
export function priceRowLabel(currency: PriceCurrency, origin: PriceInCurrency["origin"]): string {
  const name = currency === "VES" ? "bolívares" : currency;
  if (origin === "base") return `Precio en ${name}`;
  if (origin === "manual") return `Precio fijado en ${name}`;
  return `Equivalencia en ${name}`;
}


// ── El costo y su moneda ────────────────────────────────────────────────

// LA MONEDA EN LA QUE EL TENDERO ESCRIBIO EL COSTO.
//
// `"OTHER"` desde la migracion 087: decision del dueno el 2026-10-10, que
// pidio un chip «Otra» junto a bolivar, dolar, euro y USDT.
//
// LO QUE «OTHER» CUESTA, y se dice aqui porque es donde se decide: de una
// moneda que no sea una de las cuatro **no tenemos tasa**. Sin tasa no hay
// conversion, asi que un costo en «Otra» no puede calcular el precio de
// ninguna moneda. Con «Otra» el margen deja de poder trabajar y los precios se
// escriben a mano; la ficha lo dice en pantalla en vez de dejar cuatro huecos
// sin explicar.
export type CostCurrency = PriceCurrency | "OTHER";

// ── DOLLAR AND EURO CARRY THE SAME NUMBER WHEN A PRICE IS BUILT ─────────────
//
// Owner's request of 2026-12-10: «debería ser el mismo número para ambas», and the margin
// «sobre número plano y no convirtiendo la moneda». His reason, the same day: «los dueños de
// negocios ponen al crear un producto la misma cifra para dólar y euro, ejemplo 30 en cada input,
// ya que 30 USD es para venta de contado y 30 Euro es para crédito». The euro price is the
// credit price, not the dollar price converted, so a cost of $3 at 30 % writes $3,90 AND
// €3,90, and €3,90 reads back as 30 %.
//
// Until that day a $3 cost at 30 % wrote €3,58 (the cost converted at the day's rates), and the
// owner had to retype every euro price.
//
// ONLY BETWEEN DOLLAR AND EURO. A bolívar or peso cost is a different magnitude: Bs. 1.000 at
// 30 % is not $1.300, so those keep converting.
//
// What this does NOT change: what a sale earns. Reportes reads the cost frozen in each sale line,
// converted at that sale's rates (`lib/reports/ganancia.ts`), so a credit sale at €3,90 of a $3
// product still shows the money it really made. The product's margin says 30 %; the sale can
// say more, and both are true.
const MISMO_NUMERO: readonly PriceCurrency[] = ["USD", "EUR"];

export function mismoNumero(a: CostCurrency, b: PriceCurrency): boolean {
  return a !== "OTHER" && MISMO_NUMERO.includes(a) && MISMO_NUMERO.includes(b);
}

/**
 * El precio de una moneda, calculado desde el costo y el margen.
 *
 * Es la otra mitad de `suggestedPrice`: aquella sugiere en la misma moneda del
 * costo, y esta ademas convierte. Hace falta desde que el producto puede
 * venderse en euros con el costo apuntado en dolares.
 *
 * Devuelve null cuando no se puede: sin tasa para alguna de las dos monedas, o
 * con el costo en una moneda «Otra» de la que no sabemos nada. Un null se
 * ensena como «—» y se explica; lo que no se hace nunca es inventar un numero.
 *
 * NO RATES IS NOT «CANNOT»: pesos to pesos converts nothing. A Colombian business has no rates at
 * all, and until 2026-12-27 its callers gave up before asking: the form showed «Margen 30 %» over an
 * empty price, and choosing a margin did nothing. Only a change of currency needs a rate.
 */
export function priceFromCost(
  cost: number,
  costCurrency: CostCurrency,
  marginPct: number,
  target: PriceCurrency,
  rates: BolivarRates | null, usdEur: UsdEurDecimals,
): number | null {
  if (costCurrency === "OTHER") return null;
  if (!(cost > 0)) return null;
  const enDestino = costCurrency === target || mismoNumero(costCurrency, target)
    ? cost
    : rates == null ? null : priceIn(target, { amount: cost, currency: costCurrency }, rates, usdEur).amount;
  if (enDestino == null) return null;
  return roundMoney(enDestino * (1 + marginPct / 100), target, usdEur);
}
