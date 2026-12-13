// HOW THE MONEY ARRIVED: the payment method of a sale payment or an abono.
//
// Owner's request of 2026-11-17: a «Método de pago» field in the payment of an abono, a cash
// sale and a fiado, and a chart in Reportes answering «¿Cuáles son los métodos de pago que
// generan mayor ingreso?». ONE list, here, read by the three forms, the two server actions, the
// detail screens of both faces and the chart, so none of them can spell a method its own way.
//
// THE VALUES ARE ENGLISH, the labels Spanish. A value is stored in `sale_payments.payment_method`
// and `movements.payment_method` (migration 214), which outlive the code, and the check
// constraints (214, now 255) list exactly these. A new method is a migration first, then a line
// here: with the line and no migration, the database refuses the payment.
//
// THE LIST DEPENDS ON THE BOOK, not on a country lookup: a payment in the USD or EUR book is a
// Venezuelan business, one in the COP book (spelled NULL in `movements`) a Colombian one. The
// owner gave each its list on 2026-11-17. «Punto» and «Punto de venta» are the same thing, a card
// terminal, so they share a value and the label follows the country.

export const PAYMENT_METHODS = [
  "mobile_payment",
  "cash",
  "card",
  // Migration 220, 2026-11-25. Venezuela only.
  "biopago",
  "bank_transfer",
  "binance_usdt",
  "zelle",
  "paypal",
  "zinli",
  // Migration 255, 2026-12-11. Venezuela only.
  "cashea",
  "nequi",
  "qr",
  // «Otro», last in both lists (owner's request of 2026-11-26: «entre las opciones agrega la
  // opción "Otro"»; both countries and with no «¿cuál?» field, his answers that day). Migration
  // 224 adds it to the database checks: without it the save is refused.
  "other",
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

// Written in the order the owner gave them; SHOWN IN ALPHABETICAL ORDER, see `alfabetico` below.
// None is pre-selected: see the note below the lists.
const VENEZUELA_SIN_ORDEN: { value: PaymentMethod; label: string }[] = [
  { value: "mobile_payment", label: "Pago móvil" },
  { value: "cash", label: "Efectivo" },
  { value: "card", label: "Punto" },
  // Owner's request of 2026-11-25. Beside «Punto»: both are a terminal on the counter.
  { value: "biopago", label: "Biopago" },
  { value: "bank_transfer", label: "Transferencia" },
  { value: "binance_usdt", label: "Binance / USDT" },
  { value: "zelle", label: "Zelle" },
  { value: "paypal", label: "Paypal" },
  { value: "zinli", label: "Zinli" },
  // Owner's request of 2026-12-11: «En método de pago agrega la opción Cashea». He named no
  // position, so it goes after the last named method and before «Otro», which stays last by his
  // rule of 2026-11-26. Venezuela only: Cashea does not operate in Colombia. Migration 255 adds
  // it to the five database checks; without it the save is refused.
  //
  // IT IS OFFERED WHEREVER THIS LIST IS, the return's «¿cómo devolviste el dinero?» included,
  // because the list is one on purpose. A refund «por Cashea» makes little sense, and nothing
  // stops it: flagged to the owner in the report of that day.
  { value: "cashea", label: "Cashea" },
  { value: "other", label: "Otro" },
];

const COLOMBIA_SIN_ORDEN: { value: PaymentMethod; label: string }[] = [
  { value: "cash", label: "Efectivo" },
  { value: "nequi", label: "Nequi" },
  { value: "qr", label: "QR" },
  { value: "card", label: "Punto de venta" },
  { value: "bank_transfer", label: "Transferencia" },
  { value: "other", label: "Otro" },
];

// ── ALPHABETICAL, WITH «OTRO» LAST ─────────────────────────────────────────────────────────
//
// Owner's request of 2026-12-11, with the Venezuelan list on screen: «Ordenar las opciones de los
// métodos de pago por orden alfabético». It displaces the order he wrote them in (2026-11-17) and
// two placements of his: «Biopago» beside «Punto» (2026-11-25, both a terminal on the counter)
// and «Cashea» after the last named method (2026-12-11, morning).
//
// «OTRO» STAYS LAST, by his rule of 2026-11-26, which this request does not mention: it is the
// way out when nothing above fits, and in the middle of the list («… Efectivo, Otro, Pago móvil
// …») it would read as one more method.
//
// SORTED HERE AND NOT WRITTEN SORTED, so a method added later lands in its place without anyone
// remembering this rule. Spanish collation: accents and case do not move a label.
function alfabetico(lista: { value: PaymentMethod; label: string }[]) {
  const resto = lista.filter((m) => m.value !== "other");
  resto.sort((a, b) => a.label.localeCompare(b.label, "es", { sensitivity: "base" }));
  return [...resto, ...lista.filter((m) => m.value === "other")];
}

const VENEZUELA = alfabetico(VENEZUELA_SIN_ORDEN);
const COLOMBIA = alfabetico(COLOMBIA_SIN_ORDEN);

/** A Colombian book: `sale_payments` spells it 'COP' and `movements` NULL. */
function esColombia(bookCurrency: string | null | undefined): boolean {
  return bookCurrency == null || bookCurrency === "COP";
}

/** The methods offered for a payment in this book, alphabetical with «Otro» last. */
export function methodsForBook(bookCurrency: string | null | undefined) {
  return esColombia(bookCurrency) ? COLOMBIA : VENEZUELA;
}

// NO METHOD IS PRE-SELECTED ANY MORE (owner's request of 2026-11-26): the field opens empty on
// «Seleccionar opción», is required, and continuing without one shows the error. In the four
// screens: the sale and catalogue-order payment, the abono, the split abono and the return.
//
// THAT DISPLACES THREE DECISIONS OF HIS, written here so the reason stays if it is ever reverted:
//   · 2026-11-17, the sale: the default followed the currency typed, «si teclea bolívares = por
//     defecto pago móvil. Si teclea dólares o euros = por defecto efectivo», so that a dollar
//     paid in cash and never corrected was not filed as a Pago móvil in the Reportes chart.
//   · 2026-11-25, the abono: «colocar por defecto el método de pago "Pago móvil"».
//   · 2026-11-17, the return: it opened on the method the sale was paid with («El de la venta»).
// An empty required field removes the risk the first one guarded against: nothing is filed
// under a method nobody chose. `defaultMethod` and `defaultAbonoMethod` were removed with it.

/** Whether `value` is a method this book accepts. The server's check, before the database's. */
export function isMethodForBook(value: unknown, bookCurrency: string | null | undefined): value is PaymentMethod {
  return typeof value === "string" && methodsForBook(bookCurrency).some((m) => m.value === value);
}

/**
 * The label of a stored method, or null for a payment recorded before 2026-11-17 (or by a path
 * that does not ask, such as the libreta import). The label follows the book's country, and a
 * value the other country's list carries still gets its name rather than nothing.
 */
export function methodLabel(value: string | null | undefined, bookCurrency?: string | null): string | null {
  if (!value) return null;
  const propia = methodsForBook(bookCurrency).find((m) => m.value === value);
  if (propia) return propia.label;
  return [...VENEZUELA, ...COLOMBIA].find((m) => m.value === value)?.label ?? null;
}

/** The label the Reportes chart gives the payments that carry no method. */
export const SIN_METODO = "Sin registrar";
