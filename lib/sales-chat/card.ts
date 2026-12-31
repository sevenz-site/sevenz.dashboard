import { forgivingScore, forgivingSearch, isLiteralMatch, searchWords, soundOf } from "@/lib/search/forgiving";
import { foldForSearch } from "@/lib/search/fold";
import { roundMoney, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import { methodLabel, methodsForBook, type PaymentMethod } from "@/lib/payments/methods";
import { formatPriceAmount, type BolivarRates, type PriceCurrency } from "@/lib/products/price";
import { formatBs } from "@/lib/exchange-rate/format";
import * as T from "@/lib/sales-chat/text";
import type { PagoLeido, ProductoLeido, FotoTipo } from "@/lib/sales-chat/photos";
import { fechaDelDia, fechaLarga } from "@/lib/sales-chat/dates";
import { isRetentionPercent, percentLabel, retentionAmountOfPercent } from "@/lib/layaways/percent";
import { formatExactAmount } from "@/lib/layaways/exact-amount";
import { MARCA_BS, sinElAbonoEnBs } from "@/lib/sales-chat/abono-bs";

// THE SALE CARD OF THE CHAT (MS-58, D85 to D87, frames V1 to V21 in «Chat de ventas · MS-58 · venta
// por chat, sin formulario», page Foundations). Owner's decision of 2026-12-28: the three-step form
// goes («Se quita») and the chat answers with this card, «Así entendí la venta», saved only with
// its «Guardar venta» button (D85: «Solo el botón»).
//
// ONE MODULE FOR BOTH SIDES. The server builds and stores the card (`card-server.ts`); the screen
// draws it with the same `cuentas`, so the total, the payments and the profit cannot differ between
// what the chat says and what «Guardar venta» saves (CLAUDE.md, «Un valor visual que sale en más de
// una pantalla NACE en un componente», its decision half). Nothing here reads the database.
//
// WHAT THE CARD HOLDS IS WHAT WAS SAID, READ OR LOOKED UP, never a guess presented as a fact: a
// product matched by more than one inventory name asks which (D48); a price said in bolívares is
// not carried into a dollar line, because converting it would show a figure nobody said (CLAUDE.md,
// «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»). Every rule ported from the form
// (`venta-del-asistente.tsx`, D84) keeps its decision: the profit written on the photo sets THIS
// sale's cost (owner, «Costo de esta venta»), two payments or more must add up (owner, «No, debe
// cuadrar»), the last payment without an amount carries what is missing (D84, «Dos pagos»).

export type FotoDeTarjeta = { path: string; kind: FotoTipo };
export type Opcion = { id: string; name: string };

/**
 * V10b's field inside a button: «Bs. por $1», filled with the capture's rate. The screen sends the
 * button's id with the typed rate after it (`bcv:<draft>:<i>:usar:945.45`); without it (an old
 * screen, WhatsApp), the server uses `valor`.
 */
export type CampoDeOpcion = { rotulo: string; valor: string; ayuda: string };

/**
 * V5 «¿Es alguno de tu inventario?»: what a product the card offers shows next to its «Es este».
 * Filled on the server from the owner's own catalogue (`conFichas`), stored with the turn's choices
 * so the chat draws it again on reload. `precio` is already written in the card's currency.
 */
export type FichaDeOpcion = {
  productId: string;
  moneda: PriceCurrency;
  precio: string | null;
  quedan: number | null;
  foto: string | null;
};

export type LineaTarjeta = {
  productId: string | null;
  /** The catalogue's name, or the name the product is created with on save (D40). */
  nombre: string;
  /** What was said or read when it matched no single product. */
  dicho: string | null;
  /** Two inventory names or more answered it: the owner picks one (V1, V5). */
  opciones: Opcion[];
  /**
   * Created on save with this line's name, price, cost and supplier (D40). Since V6 (2026-12-29) no
   * new line is marked this way: a product that is not in the inventory is created in its form or
   * sold without creating it. Kept so a card written before that still saves as it said it would.
   */
  nuevo: boolean;
  /**
   * V6 «Venderlo sin crearlo»: saved as a sale with no product (`sinProducto`), named `nombre`.
   * Only for the sale's one product, with no cost, profit or commission said (owner's decisions of
   * 2026-12-29: «Solo si es el único», and «si hay costo debe crear el producto para que reportes
   * sea exacto»). `revisarSinCrear` takes it back when either stops being true.
   */
  sinCrear?: boolean;
  /** Where `dicho` came from: a photo's reading or the chat. Absent on cards before V6. */
  dichoDe?: "foto" | "chat" | null;
  /** What the photo showed («Gorra New Era negra, visera plana»), for the product's form (V6). */
  descripcion?: string | null;
  cantidad: number;
  /** Unit price in the card's currency. */
  precio: number | null;
  precioDe: "catalogo" | "chat" | "foto" | null;
  /** «2 Vans en 150»: the figure, waiting for «en total» or «cada uno» (D48). */
  precioDudoso: number | null;
  precioCatalogo: number | null;
  /** The unit price as typed in bolívares, when it was: `precio` is it at the BCV rate (2026-12-30). */
  precioBs?: number | null;
  /** D48's doubtful price as typed in bolívares; `precioDudoso` is it at the rate. */
  precioDudosoBs?: number | null;
  costo: number | null;
  costoDe: "catalogo" | "ganancia" | "chat" | null;
  costoCatalogo: number | null;
  /** «Ganancia: 13.25$» as written, while it is what set the cost. */
  gananciaEscrita: number | null;
  /** «Comisiones e impuestos» of the line (D66, D76), subtracted from the profit. */
  comision: number;
  stock: number | null;
  proveedor: string | null;
  proveedorDe: "catalogo" | "foto" | "chat" | null;
  proveedorCatalogo: string | null;
  /**
   * V9 (D86): it was never on his shelf, he brought it from a colleague. Saved as a line that does
   * not discount the inventory (`sale_lines.from_elsewhere`, migration 311).
   */
  deOtroLado?: boolean;
};

export type PagoTarjeta = {
  metodo: PaymentMethod | null;
  /** The method as the owner wrote it, when it matched no stored method. */
  dicho: string | null;
  /** In the card's currency. `null`: the last payment, carrying what is missing. */
  monto: number | null;
  /** Bolívares received, as read from the capture or said: stored as typed. */
  bs: number | null;
  /**
   * The reference of the capture this payment came from. Absent on cards written before
   * 2026-12-29, which saved `captura.referencia` on the sale's first payment instead.
   */
  ref?: string | null;
  /** `bs` was set from the sale's price said in bolívares, not read or said for this payment. */
  bsDelPrecio?: boolean;
  /**
   * V10c: the rate the owner says he charged at («Cobré a otra tasa»), in Bs per unit of the book.
   * Stored as the payment's `rate_used` instead of the BCV's; nothing recomputes it afterwards.
   */
  tasa?: number | null;
};

export type Tarjeta = {
  v: 1;
  moneda: PriceCurrency;
  lineas: LineaTarjeta[];
  /** V17: «apartado», a layaway (CT-186): the client takes it home once it is paid. */
  pago: "contado" | "fiado" | "apartado";
  pagos: PagoTarjeta[];
  cliente: { id: string; name: string } | null;
  clienteDicho: string | null;
  clienteOpciones: Opcion[];
  /** A fiado's or a layaway's abono today, when there is one. */
  abono: PagoTarjeta | null;
  plazoDias: number;
  cuotas: number;
  captura: PagoLeido | null;
  nota: string | null;
  fotos: FotoDeTarjeta[];
  /**
   * «Sí, guardar así» on a capture that does not match the price (owner's decision of 2026-12-29,
   * «Pregunta antes»): the figures it was given for, as `claveDeCuadre` writes them. Any change to
   * the total or to a payment's bolívares makes the key stale, and the card asks again.
   */
  cuadreAceptado?: string | null;
  /**
   * What a message said with an amount and no currency, held until the owner says which (owner's
   * decision of 2026-12-30, «Siempre preguntar»): «949.000» after a capture in bolívares was taken
   * as $949.000. Applied whole when he answers, through `conMonedaElegida`.
   */
  montosSinMoneda?: VentaParaTarjeta[] | null;
  /**
   * V7 (frame `2874:43023`, «Un nombre con dos lecturas»): a message with a word that is both a
   * product's and a client's, held whole until the owner says which. Applied by `conLecturaElegida`.
   */
  lecturaDudosa?: LecturaDudosa | null;
  /**
   * V9: «¿Ya le pagaste los $40,00 a Leonardo?», answered, by `claveDeProveedor`. A debt that is
   * still owed is saved as an account payable (migration 311).
   */
  deudas?: Record<string, "pagada" | "debe"> | null;
  /**
   * V10b: «Cobré a otra tasa» was tapped for payment `i`, so the card asks the rate; `porConfirmar`,
   * a rate more than 20 % from the BCV, waiting for «Sí, usar …».
   */
  pidiendoTasa?: { i: number; porConfirmar?: number | null } | null;
  /** V10 «Fue una rebaja» with several products: «¿A cuál producto le rebajaste …?» is asked. */
  pidiendoRebaja?: boolean | null;
  /**
   * V11 (frame `2874:43214`): what the client handed over, in the book, and the currency the change
   * went back in (null: not said). The payment stays what is left in the till; the change goes to
   * the sale's note when it is saved.
   */
  vuelto?: { recibido: number; en: "USD" | "EUR" | "VES" | "COP" | null } | null;
  /**
   * V13 (frame `2874:43312`): one of the sales of a message that brought several, «Venta 1 de 2».
   * `id` is shared by the message's cards.
   */
  lote?: { id: string; n: number; de: number } | null;
  /**
   * While the message's sales are still being confirmed one after another (owner, 2026-12-30: «Una
   * venta y luego otra»): the sales still to build, the cards already confirmed, in order, and how
   * many past the five were left out. Only the card being confirmed carries it.
   */
  loteEnCurso?: { pendientes: VentaParaTarjeta[]; hechas: string[]; sobran: number } | null;
  /**
   * V17 (frame `2874:43474`): part paid today and the rest later, without saying whether the client
   * took it (a fiado) or it is set aside (a layaway). The chat asks «¿Cómo lo anoto?» (D48) and the
   * card stays a fiado until the answer.
   */
  pidiendoTipo?: boolean | null;
  /** V17: the question has three answers, «De contado» too (one of several sales of a message). */
  tipoDeTres?: boolean | null;
  /**
   * V17: the day said for the rest («el viernes»), waiting for «Sí» (owner's decision of 2026-12-30,
   * «pregunta la fecha del día»). `fecha` null: a day `fechaDelDia` could not read, asked whole.
   */
  fechaDicha?: { dicho: string; fecha: string | null } | null;
  /** V17: the deadline he confirmed, YYYY-MM-DD. The term is counted from the business's today on save. */
  fechaLimite?: string | null;
  /** The term was said («en 30 días», a date), so changing fiado ↔ apartado keeps it. */
  plazoDicho?: boolean | null;
  /**
   * V17: a layaway's «Si el cliente cancela» (owner's decision of 2026-12-30, «Botones en la
   * tarjeta»): nothing, or a whole percentage of the total, as `crearApartado` takes it.
   */
  retencion?: { tipo: "ninguna" } | { tipo: "porcentaje"; porcentaje: number } | null;
  /** «Otro porcentaje» was tapped: the card waits for the figure. */
  pidiendoRetencion?: boolean | null;
};

/** What the server knows to build a card: the shop's names, its book and its rates. */
export type CatalogoDeTarjeta = {
  productos: { id: string; name: string; stock: number | null }[];
  monedas: PriceCurrency[];
  rates: BolivarRates | null;
  /** Read only when the message names a client or a fiado. */
  clientes?: { id: string; name: string }[];
  /** The business's today, YYYY-MM-DD, to read a day said in words (V17). */
  hoy?: string;
};

/** V7: the word, the message it came in, and the product and client it could be. */
export type LecturaDudosa = {
  palabra: string;
  venta: VentaParaTarjeta;
  producto: string;
  cliente: { id: string; name: string };
};

/** A sale as said in a message or written on a photo, before it is matched. */
export type VentaParaTarjeta = {
  productos: {
    nombre: string | null;
    cantidad: number | null;
    precio: number | null;
    precioEs?: "total" | "unidad" | "dudoso" | null;
    costo?: number | null;
    ganancia?: number | null;
  }[];
  cliente?: string | null;
  /** V17: «dudoso», part paid and the rest later with nothing saying fiado or layaway. */
  pago?: "contado" | "fiado" | "apartado" | "dudoso" | null;
  metodo?: string | null;
  pagos?: { metodo: string; monto: number | null }[];
  /** V17: the day said for the rest or the deadline, as written («el viernes», «el 15»). */
  diaDePago?: string | null;
  moneda?: "USD" | "EUR" | "VES" | "COP" | null;
  proveedor?: string | null;
  /** The whole sale's profit, written («Ganancia: 13.25$»). */
  ganancia?: number | null;
  /** «me costó 40»: the unit cost of the sale's one product, as `VentaDicha.costo` carries it. */
  costo?: number | null;
  /** The sale's «Comisiones e impuestos» (D66, D76), said in a message. */
  comision?: number | null;
  plazoDias?: number | null;
  cuotas?: number | null;
  nota?: string | null;
  /** A correction: the product of the card the change is about, or to take out. */
  quitar?: string | null;
  /** V9: «no tenía las vans, se las busqué a Leonardo». */
  deOtroLado?: boolean;
  /** V11: «me pagó con 20 … le di el vuelto en bolívares». */
  recibido?: number | null;
  vueltoEn?: "USD" | "EUR" | "VES" | "COP" | null;
  /** V17: an abono said in bolívares on a sale in dollars or euros, as typed. */
  recibidoBs?: number | null;
  /** V17: one of several sales of a message; its card asks contado, fiado or layaway. */
  preguntarTipo?: boolean;
};

export const MAX_FOTOS_TARJETA = 5;
export const PLAZO_POR_DEFECTO = 15;
/** V17: a layaway with no day said goes to 30 days, the layaway form's own default (owner, 2026-12-30). */
export const PLAZO_APARTADO = 30;

/** V17: the card's kind, and the term that kind starts with when none was said. */
export function conTipo(t: Tarjeta, pago: "contado" | "fiado" | "apartado" | "dudoso", cat: CatalogoDeTarjeta | null = null): Tarjeta {
  if (pago === "dudoso") {
    // Already a fiado or a layaway by the owner's own word: a later «el resto el viernes» keeps it.
    if (t.pago !== "contado" && !t.pidiendoTipo) return t;
    // Asked with three answers already: it stays asked as it is.
    if (t.tipoDeTres && t.pidiendoTipo) return t;
    return conPlazoDeSuTipo({ ...t, pago: "fiado", pidiendoTipo: true });
  }
  let u: Tarjeta = { ...t, pago, pidiendoTipo: null, tipoDeTres: null };
  if (pago !== "contado" && t.pago === "contado") {
    // «me pagó con 20» read as cash, then answered «Fiado» or «Apartado»: the 20 is today's abono,
    // with the method said, not change (the same reading `sumarALaTarjeta` makes when it is said).
    const r = t.vuelto?.recibido;
    if (!u.abono && r != null && r > 0) {
      const p = t.pagos[0];
      u = { ...u, abono: { metodo: p?.metodo ?? null, dicho: p?.dicho ?? null, monto: r, bs: null } };
    }
    u = { ...u, vuelto: null };
  } else if (pago === "contado" && t.pago !== "contado") {
    // «De contado» means he paid it all: a part said as an abono is not kept as one. Its method
    // becomes the payment's.
    if (!u.pagos.length && t.abono && (t.abono.metodo || t.abono.dicho)) u = { ...u, pagos: [{ metodo: t.abono.metodo, dicho: t.abono.dicho, monto: null, bs: null }] };
    u = { ...u, abono: null, fechaDicha: null, fechaLimite: null };
  }
  if (pago === "apartado") u = soloDelInventario(u, cat);
  return conPlazoDeSuTipo(u);
}

/**
 * V17, owner's decision of 2026-12-31 («Solo «Crear producto»»): a layaway reserves inventory, so a
 * line sold without creating it goes back to asking its product (only «Crear producto» is offered
 * then), and a line brought from a colleague becomes a catalogue line the layaway reserves.
 */
function soloDelInventario(t: Tarjeta, cat: CatalogoDeTarjeta | null): Tarjeta {
  if (!t.lineas.some((l) => l.sinCrear || l.deOtroLado)) return t;
  return {
    ...t,
    lineas: t.lineas.map((l) => {
      if (l.deOtroLado) return { ...l, deOtroLado: false };
      if (!l.sinCrear) return l;
      // Searched again in the catalogue: «gorra nike roja» sold without creating, then made a
      // layaway, said «No encontré nada parecido en tu inventario» with the gorra in it (DEV,
      // 2026-12-31), because the line's choices had been emptied when it was sold that way.
      const nombre = (l.dicho ?? l.nombre ?? "").trim();
      return cat && nombre ? nombrar({ ...l, sinCrear: false }, nombre, cat) : { ...l, sinCrear: false, productId: null, opciones: [] };
    }),
  };
}

function conPlazoDeSuTipo(t: Tarjeta): Tarjeta {
  if (t.plazoDicho || t.fechaLimite || t.pago === "contado") return t;
  return { ...t, plazoDias: t.pago === "apartado" ? PLAZO_APARTADO : PLAZO_POR_DEFECTO };
}

/**
 * V17: a day said for the rest. Written while the card asks for the date, it IS the answer;
 * otherwise it is proposed and asked («¿Hasta el viernes 1 de enero?»).
 */
export function conDiaDicho(t: Tarjeta, dicho: string, hoy: string | null): Tarjeta {
  const fecha = hoy ? fechaDelDia(dicho, hoy) : null;
  if (fecha && t.fechaDicha) return { ...t, fechaLimite: fecha, fechaDicha: null, plazoDicho: true };
  return { ...t, fechaDicha: { dicho: dicho.slice(0, 60), fecha }, fechaLimite: null };
}

/** V17: «Sí, el 1 ene». Null when there is no date to confirm. */
export function conFechaConfirmada(t: Tarjeta): Tarjeta | null {
  const f = t.fechaDicha?.fecha;
  return f ? { ...t, fechaLimite: f, fechaDicha: null, plazoDicho: true } : null;
}

export function conRetencion(t: Tarjeta, r: NonNullable<Tarjeta["retencion"]>): Tarjeta {
  return { ...t, retencion: r, pidiendoRetencion: null };
}

/**
 * V17: «15», «15 %», «el 15 por ciento» written for «Otro porcentaje»: a whole percentage from 1 to
 * 100 (`isRetentionPercent`, the form's own rule), or 0 for nothing. Anything else is null.
 */
export function leerPorcentaje(texto: string): number | null {
  const m = /^\s*(?:el\s+)?(\d{1,3})\s*(?:%|por\s*ciento)?\s*\.?\s*$/i.exec(texto);
  if (!m) return null;
  const n = Number(m[1]);
  return n === 0 || isRetentionPercent(n) ? n : null;
}

/** «María», the client's first name, for the layaway's questions. */
function primerNombreDe(t: Tarjeta): string {
  return (t.cliente?.name ?? t.clienteDicho ?? "el cliente").trim().split(/\s+/)[0] || "el cliente";
}

// The method the owner wrote, in his words, to a stored method. Only an exact family of words:
// anything else leaves the method empty and the card asks for it (2026-11-26). Ported from the form.
const METODO_DICHO: [RegExp, PaymentMethod][] = [
  [/pago\s*m[oó]vil|pagomovil/i, "mobile_payment"],
  // Mercantil's app; what its capture prints as the method (D84).
  [/tpago/i, "mobile_payment"],
  // «cash» as a whole word only: «cashea» starts with it (found testing D84's two payments).
  [/cashea/i, "cashea"],
  [/efectivo|\bcash\b/i, "cash"],
  [/punto|tarjeta|d[eé]bito/i, "card"],
  [/biopago/i, "biopago"],
  [/transferencia/i, "bank_transfer"],
  [/binance|usdt/i, "binance_usdt"],
  [/zelle/i, "zelle"],
  [/paypal/i, "paypal"],
  [/zinli/i, "zinli"],
  [/nequi/i, "nequi"],
];

export function metodoDicho(texto: string | null | undefined, moneda: PriceCurrency): PaymentMethod | null {
  if (!texto) return null;
  // A stored method echoed back as it is («mobile_payment»): the correction reader used to be shown
  // the card's methods by their codes and copy them, and the card then asked «No conozco el método
  // «mobile_payment»» (found 2026-12-30). The reader is shown the labels now; this stays as a net.
  const tal = methodsForBook(moneda).find((m) => m.value === texto.trim());
  if (tal) return tal.value as PaymentMethod;
  const hallado = METODO_DICHO.find(([re]) => re.test(texto))?.[1] ?? null;
  return hallado && methodsForBook(moneda).some((m) => m.value === hallado) ? hallado : null;
}

// Words that say nothing about which product it is, left out of a photo's search (D84). A colour
// only breaks ties: alone, «blanco» from a pair of shoes brought «Arroz blanco» (measured in DEV on
// 2026-12-28 with the owner's photo).
const COLORES = new Set(["azul", "azules", "blanco", "blanca", "blancos", "blancas", "negro", "negra", "negros", "negras", "rojo", "roja", "rojos", "rojas", "verde", "verdes", "gris", "grises", "marino", "amarillo", "amarilla", "rosado", "rosada", "rosa", "morado", "morada", "marron", "marrón", "beige", "naranja", "dorado", "dorada", "plateado", "plateada", "celeste", "vinotinto"]);
const PALABRAS_VACIAS = new Set(["con", "sin", "para", "por", "del", "los", "las", "una", "uno", "unos", "unas", "color", "tipo", "par"]);

/**
 * The inventory products a photo looks like, at most 3, none picked by itself (V5).
 *
 * HALF THE NAME HAS TO MATCH, not one word. Until 2026-12-29 any single word was enough, and the
 * owner's photo of a bottle of «Ron Santa Teresa Gran Reserva», with no rum in the inventory,
 * offered «Sandalias tipo Crocs…» and «Chiclesitos la botellita» («botella» ~ «botellita»). Now a
 * product qualifies when it matches at least half the words of the name read off the photo, or a
 * whole search phrase of two words or more («santa teresa»). Measured against the cases of V1:
 * «Zapatillas Vans» (two words, one needed) still finds both Vans.
 */
function palabrasDe(texto: string): string[] {
  return [...new Set(texto.toLowerCase().split(/[^a-záéíóúñü0-9]+/i).filter((w) => w.length >= 3 && !PALABRAS_VACIAS.has(w)))];
}

export function parecidosDeLaFoto(leido: ProductoLeido, productos: CatalogoDeTarjeta["productos"]): Opcion[] {
  const delNombre = palabrasDe(leido.nombre ?? "").filter((w) => !COLORES.has(w));
  const frases = leido.busqueda.filter((f) => palabrasDe(f).filter((w) => !COLORES.has(w)).length >= 2);
  // No name read: the search words stand in for it, with the same half-the-words rule.
  const base = delNombre.length ? delNombre : [...new Set(leido.busqueda.flatMap((f) => palabrasDe(f)).filter((w) => !COLORES.has(w)))];
  const colores = palabrasDe([leido.nombre, ...leido.busqueda].filter(Boolean).join(" ")).filter((w) => COLORES.has(w));
  if (!base.length && !frases.length) return [];
  const necesarias = Math.max(1, Math.ceil(base.length / 2));
  return productos
    .map((p, i) => {
      const acertadas = base.filter((w) => forgivingScore(w, p.name) > 0);
      const porFrase = frases.some((f) => forgivingScore(f, p.name) > 0);
      if (acertadas.length < necesarias && !porFrase) return { p, i, score: 0 };
      const score = acertadas.reduce((acc, w) => acc + forgivingScore(w, p.name), 0) + (porFrase ? 500 : 0);
      return { p, i, score: score + colores.reduce((acc, w) => acc + forgivingScore(w, p.name), 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, 3)
    .map((x) => ({ id: x.p.id, name: x.p.name }));
}

export function tarjetaVacia(moneda: PriceCurrency): Tarjeta {
  return {
    v: 1,
    moneda,
    lineas: [],
    pago: "contado",
    pagos: [],
    cliente: null,
    clienteDicho: null,
    clienteOpciones: [],
    abono: null,
    plazoDias: PLAZO_POR_DEFECTO,
    cuotas: 1,
    captura: null,
    nota: null,
    fotos: [],
  };
}

function lineaVacia(): LineaTarjeta {
  return {
    productId: null,
    nombre: "",
    dicho: null,
    opciones: [],
    nuevo: false,
    cantidad: 1,
    precio: null,
    precioDe: null,
    precioDudoso: null,
    precioCatalogo: null,
    costo: null,
    costoDe: null,
    costoCatalogo: null,
    gananciaEscrita: null,
    comision: 0,
    stock: null,
    proveedor: null,
    proveedorDe: null,
    proveedorCatalogo: null,
  };
}

/**
 * V18, a saved sale built back as a card, to be corrected (owner's decision of 2026-12-31, «Sí, las
 * dos juntas»: a change to a saved sale is offered as cancel and build again). Every figure is the
 * one SAVED: the price and cost of each line, the payments as typed (bolívares included), so what
 * the owner did not change comes back as it was. Null for a sale with lines in two currencies, which
 * a card cannot hold.
 */
export type VentaGuardada = {
  cliente: { id: string; name: string } | null;
  lineas: {
    productId: string | null;
    name: string;
    quantity: number;
    unitPrice: number;
    currency: PriceCurrency;
    unitCost: number | null;
    supplier: string | null;
    commission: number | null;
    fromElsewhere: boolean;
    /** What the shelf will hold once the sale is cancelled. */
    stockDespues: number | null;
  }[];
  /** `bs` and `rateUsed`: a payment typed in bolívares keeps its figure and the rate it was taken at. */
  pagos: { metodo: string | null; currency: string; amount: number; bs: number | null; rateUsed: number | null }[];
  fiado: { plazoDias: number | null; cuotas: number | null } | null;
  nota: string | null;
};

export function tarjetaDesdeVenta(v: VentaGuardada): Tarjeta | null {
  const moneda = v.lineas[0]?.currency;
  if (!moneda || v.lineas.some((l) => l.currency !== moneda)) return null;
  const lineas: LineaTarjeta[] = v.lineas.map((l) => ({
    ...lineaVacia(),
    productId: l.productId,
    nombre: l.name,
    cantidad: l.quantity,
    precio: l.unitPrice,
    precioDe: "chat",
    costo: l.unitCost,
    costoDe: l.unitCost != null ? "chat" : null,
    comision: l.commission ?? 0,
    stock: l.stockDespues,
    proveedor: l.supplier,
    proveedorDe: l.supplier ? "chat" : null,
    deOtroLado: l.fromElsewhere || undefined,
    // A line saved with no product («Venderlo sin crearlo») stays one.
    sinCrear: !l.productId && !l.fromElsewhere ? true : undefined,
  }));
  const pagos: PagoTarjeta[] = v.pagos
    .filter((p) => p.currency === moneda)
    .map((p) => ({
      metodo: (p.metodo as PaymentMethod | null) ?? null,
      dicho: null,
      monto: p.bs != null && p.rateUsed ? null : p.amount,
      bs: p.rateUsed ? p.bs : null,
      ...(p.bs != null && p.rateUsed ? { tasa: p.rateUsed } : {}),
    }));
  const base: Tarjeta = { ...tarjetaVacia(moneda), lineas, cliente: v.cliente, nota: v.nota };
  if (!v.fiado) return { ...base, pago: "contado", pagos };
  return {
    ...base,
    pago: "fiado",
    abono: pagos[0] ?? null,
    plazoDias: v.fiado.plazoDias && v.fiado.plazoDias > 0 ? v.fiado.plazoDias : PLAZO_POR_DEFECTO,
    plazoDicho: true,
    cuotas: v.fiado.cuotas && v.fiado.cuotas > 0 ? v.fiado.cuotas : 1,
  };
}

/** Puts a name on a line: one inventory match picks it, several are offered, none creates it. */
function nombrar(l: LineaTarjeta, nombre: string, cat: CatalogoDeTarjeta): LineaTarjeta {
  const halladas = forgivingSearch(nombre, cat.productos, (p) => p.name);
  // ONE product alike is asked too, never taken (owner's decision of 2026-12-30, «Preguntar
  // siempre», even when the name is identical). Until then it was put in the sale silently: «Zapatos
  // blancos» became «Zapatos deportivos color blanco estilo lona» when they were another pair.
  if (halladas.length) {
    return { ...l, productId: null, nombre: "", dicho: nombre.slice(0, 120), opciones: halladas.slice(0, 3).map((p) => ({ id: p.id, name: p.name })), nuevo: false, sinCrear: false };
  }
  // NOTHING LIKE IT IN THE INVENTORY: V6 asks, «Crear producto» or «Venderlo sin crearlo». Until
  // 2026-12-29 it was created on save with this name, with no question (D40); the owner moved the
  // written case to V6 too that day («Igual que V6»): a typo («gora») would otherwise become a
  // product of the catalogue without his seeing it.
  return { ...l, productId: null, nombre: "", dicho: nombre.slice(0, 120), opciones: [], nuevo: false, sinCrear: false };
}

/** A line whose product is still to be chosen, created or sold without creating (V5, V6). */
export function sinNombrar(l: LineaTarjeta): boolean {
  return !l.productId && !l.nuevo && !l.sinCrear;
}

/**
 * V6 «Venderlo sin crearlo» is offered for this line: it is the sale's only product and no cost,
 * profit or commission was said for it (owner's decisions of 2026-12-29). A sale cannot mix
 * catalogue products with an amount that has none (`registrarVenta` refuses it), and a cost said
 * for a product that is not created would never reach Reportes.
 */
export function puedeVenderSinCrear(t: Tarjeta, i: number): boolean {
  const l = t.lineas[i];
  return Boolean(l && t.lineas.length === 1 && l.dicho?.trim() && !l.productId && !conCosto(l));
}

/** Why V6 cannot offer «Venderlo sin crearlo» for this line, said under its question. */
export function porQueHayQueCrearlo(t: Tarjeta, i: number): "otros" | "costo" | null {
  const l = t.lineas[i];
  if (!l) return null;
  if (t.lineas.length > 1) return "otros";
  return conCosto(l) ? "costo" : null;
}

function conCosto(l: LineaTarjeta): boolean {
  return l.costo != null || l.gananciaEscrita != null || l.costoDe === "ganancia" || l.comision > 0;
}

/** V6 «Venderlo sin crearlo», tapped. */
export function venderSinCrear(t: Tarjeta, linea: number): Tarjeta {
  const lineas = t.lineas.map((l, i) => (i === linea ? { ...l, productId: null, nombre: (l.dicho ?? "").trim().slice(0, 120), opciones: [], nuevo: false, sinCrear: true } : l));
  return { ...t, lineas };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// V9 · BROUGHT FROM A COLLEAGUE (frame `2874:43090`, D86). The owner's decisions of 2026-12-29: V5
// gains «Lo traje de otro lado», which asks «¿Cuál de estos es?» with the same products and
// «Ninguno» («Pregunta cuál es»); the sale is tied to the product he picks and does not discount its
// inventory. With a supplier and a cost said, the card asks «¿Ya le pagaste los $40,00 a
// Leonardo?»; «Le debo» saves an account payable (2026-12-30, «Las dos juntas»).
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** V5's «Lo traje de otro lado», tapped: the same products, now asked as «¿Cuál de estos es?». */
export function traerDeOtroLado(t: Tarjeta, linea: number): Tarjeta {
  return { ...t, lineas: t.lineas.map((l, i) => (i === linea ? { ...l, deOtroLado: true } : l)) };
}

/**
 * «Ninguno»: it is not any of his products. V6 follows (create it, or sell it without creating),
 * still from elsewhere, so whatever he picks there does not discount anything.
 */
export function ningunoDeEstos(t: Tarjeta, linea: number): Tarjeta {
  return { ...t, lineas: t.lineas.map((l, i) => (i === linea ? { ...l, deOtroLado: true, opciones: [] } : l)) };
}

/**
 * Who he brought it from, as he SAID or the photo read it. The catalogue's supplier is who he buys
 * that product from, not the colleague who lent this one, so it never counts here.
 */
export function proveedorDeOtroLado(l: LineaTarjeta): string | null {
  return l.proveedorDe === "catalogo" ? null : l.proveedor?.trim() || null;
}

/** How a supplier's name is told apart on a card: accents, case and spaces don't count. */
export function claveDeProveedor(nombre: string): string {
  return foldForSearch(nombre).replace(/\s+/g, " ").trim();
}

export type DeudaDeTarjeta = { clave: string; proveedor: string; monto: number; lineas: number[]; respuesta: "pagada" | "debe" | null };

/**
 * What the card may owe each supplier: every line brought from elsewhere, with its supplier and a
 * cost SAID for this sale (what the colleague charged; the catalogue's cost is not that). Per
 * supplier, in the card's book.
 */
export function deudasDeTarjeta(t: Tarjeta, usdEur: UsdEurDecimals): DeudaDeTarjeta[] {
  const out: DeudaDeTarjeta[] = [];
  t.lineas.forEach((l, i) => {
    const quien = proveedorDeOtroLado(l);
    if (!l.deOtroLado || !l.productId || !quien || l.costo == null || !(l.costo > 0)) return;
    const clave = claveDeProveedor(quien);
    let d = out.find((x) => x.clave === clave);
    if (!d) {
      d = { clave, proveedor: quien, monto: 0, lineas: [], respuesta: t.deudas?.[clave] ?? null };
      out.push(d);
    }
    d.monto = roundMoney(d.monto + roundMoney(l.costo * l.cantidad, t.moneda, usdEur), t.moneda, usdEur);
    d.lineas.push(i);
  });
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// V10: A CAPTURE THAT DOES NOT COVER THE PRICE AT THE BCV RATE (frames `2874:43155`, `2875:43818`,
// `2875:43876`; D85: «55$ BCV» is paid in bolívares at the BCV rate). The card says both figures and
// the difference and asks; it never corrects alone. Only a cash sale with ONE payment: with two, the
// shortfall cannot be pinned on one of them, and the old warning stays.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

const MONEDA_DEL_VUELTO: Record<"USD" | "EUR" | "VES" | "COP", string> = { USD: "dólares", EUR: "euros", VES: "bolívares", COP: "pesos" };

/**
 * V11's sentence (frame `2874:43214`): «Te dio $20,00 y le diste $5,00 de vuelto en bolívares (Bs.
 * 4.750,2420 a tasa BCV). Se anota lo que quedó en tu caja: $15,00.» `caja` false: without the last
 * sentence, for the sale's note.
 */
function fraseDelVuelto(t: Tarjeta, c: Cuentas, usdEur: UsdEurDecimals, rates: BolivarRates | null, caja: boolean): string {
  const v = c.vuelto!;
  const fmt = (n: number) => formatPriceAmount(n, t.moneda, usdEur);
  // IN THE CURRENCY IT WENT BACK IN (owner's request of 2026-12-30, «el vuelto debe verse en la
  // moneda que se entregó»): «le diste Bs. 4.753,8520 de vuelto ($5,00 a tasa BCV)». It displaces the
  // frame's «le diste $5,00 de vuelto en bolívares (Bs. … a tasa BCV)». Without a rate to convert
  // with (pesos, or no BCV today), the book's figure and the currency's name.
  const enSuMoneda = vueltoEnSuMoneda(t, v.monto, v.en, rates, usdEur);
  const dado = enSuMoneda ? `${enSuMoneda} de vuelto (${fmt(v.monto)} a tasa BCV)` : `${fmt(v.monto)} de vuelto${v.en && v.en !== t.moneda ? ` en ${MONEDA_DEL_VUELTO[v.en]}` : ""}`;
  return `Te dio ${fmt(v.recibido)} y le diste ${dado}.${caja ? ` Se anota lo que quedó en tu caja: ${fmt(c.total)}.` : ""}`;
}

/** The change written in the currency it was given in, at the BCV's rates; null if it is the book's or cannot be. */
function vueltoEnSuMoneda(t: Tarjeta, monto: number, en: "USD" | "EUR" | "VES" | "COP" | null, rates: BolivarRates | null, usdEur: UsdEurDecimals): string | null {
  if (!en || en === t.moneda || !rates) return null;
  const enBs = t.moneda === "USD" ? monto * rates.usd : t.moneda === "EUR" ? monto * rates.eur : null;
  if (enBs == null || !(enBs > 0)) return null;
  if (en === "VES") return formatBs(enBs);
  if (en === "USD" && rates.usd > 0) return formatPriceAmount(roundMoney(enBs / rates.usd, "USD", usdEur), "USD", usdEur);
  if (en === "EUR" && rates.eur > 0) return formatPriceAmount(roundMoney(enBs / rates.eur, "EUR", usdEur), "EUR", usdEur);
  return null;
}

/**
 * V11: the change, for the saved sale's note (frame note: «el vuelto en la nota, con su cifra en
 * bolívares»). The card does not draw it as a «Nota» row; it is added on save.
 */
export function notaDelVuelto(t: Tarjeta, c: Cuentas, usdEur: UsdEurDecimals, rates: BolivarRates | null): string | null {
  return c.vuelto ? fraseDelVuelto(t, c, usdEur, rates, false) : null;
}

/** «El pago móvil no cubre…». */
function elMetodo(p: PagoTarjeta): string {
  if (p.metodo === "mobile_payment") return "El pago móvil";
  if (p.metodo === "bank_transfer") return "La transferencia";
  if (p.metodo === "biopago") return "El biopago";
  return "El pago";
}

/**
 * The products that can take V10's rebaja, with the unit price each would be left at: those whose
 * amount is larger than what is missing and whose new price splits into whole cents per unit. One
 * cash payment only. With several (owner's decision of 2026-12-30, «El asistente debe preguntar a
 * cuál producto se le rebajó»), the card asks which one; the rebaja is never spread or guessed.
 */
export function lineasParaRebaja(t: Tarjeta, c: Cuentas, usdEur: UsdEurDecimals): { k: number; precio: number }[] {
  const cc = c.cobroCorto;
  if (!cc || t.pagos.length !== 1 || cc.enLibro <= 0 || cc.falta <= 0) return [];
  const out: { k: number; precio: number }[] = [];
  t.lineas.forEach((l, k) => {
    const importe = c.lineas[k]?.importe;
    if (importe == null || l.cantidad <= 0) return;
    const queda = roundMoney(importe - cc.falta, t.moneda, usdEur);
    if (queda <= 0) return;
    const precio = roundMoney(queda / l.cantidad, t.moneda, usdEur);
    if (Math.abs(precio * l.cantidad - queda) <= moneyTolerance(t.moneda) / 2) out.push({ k, precio });
  });
  return out;
}

/** «Fue una rebaja: dejar $54,73» is offered when at least one product can take it. */
export function rebajaPosible(t: Tarjeta, c: Cuentas, usdEur: UsdEurDecimals): boolean {
  return lineasParaRebaja(t, c, usdEur).length > 0;
}

/**
 * «Fue una rebaja» on product `k`: its price goes down by what is missing. Without `k`, only when one
 * product can take it. Null when that product cannot.
 */
export function conRebaja(t: Tarjeta, c: Cuentas, usdEur: UsdEurDecimals, k?: number): Tarjeta | null {
  const opciones = lineasParaRebaja(t, c, usdEur);
  const elegida = k == null ? (opciones.length === 1 ? opciones[0] : undefined) : opciones.find((o) => o.k === k);
  if (!elegida) return null;
  const lineas = t.lineas.map((l, i) => (i === elegida.k ? { ...l, precio: elegida.precio, precioDe: "chat" as const, precioDudoso: null, precioBs: null } : l));
  return { ...t, pidiendoTasa: null, pidiendoRebaja: null, lineas };
}

/** «Fue una rebaja» with several products: the card asks «¿A cuál producto le rebajaste $0,50?». */
export function pidiendoLaRebaja(t: Tarjeta): Tarjeta {
  return { ...t, pidiendoRebaja: true, pidiendoTasa: null };
}

/**
 * «Me debe la diferencia» (frame note: «la deja como fiado del cliente, que hay que nombrar»): the
 * capture becomes the abono of a fiado, and the card asks who it is.
 */
export function conDiferenciaFiada(t: Tarjeta, i: number, monto: number | null = null): Tarjeta {
  const p = t.pagos[i];
  // `monto`: what he said he got («me pagó con 10»), with no capture behind it.
  return { ...t, pago: "fiado", abono: { ...p, monto }, pagos: [], vuelto: null, cuadreAceptado: null, pidiendoTasa: null, pidiendoRebaja: null };
}

/** «Cobré a otra tasa»: the card asks it (V10b). `porConfirmar`: a rate far from the BCV, waiting. */
export function pidiendoLaTasa(t: Tarjeta, i: number, porConfirmar: number | null = null): Tarjeta {
  return { ...t, pidiendoTasa: { i, porConfirmar }, pidiendoRebaja: null };
}

/** «Usar esta tasa» (V10c): the payment keeps its bolívares and takes his rate; the note says it. */
export function conTasa(t: Tarjeta, i: number, tasa: number): Tarjeta {
  const pagos = t.pagos.map((p, k) => (k === i ? { ...p, tasa } : p));
  // A rate changed twice leaves one note, the last.
  // «Venta a tasa BCV.» (D85, from «55$ BCV») goes too: the sale was not at the BCV's after all.
  const sinLaVieja = t.nota?.replace(/Venta a tasa (?:BCV|[\d.,]+)\.\s?/g, "").trim() || null;
  return { ...t, pagos, pidiendoTasa: null, cuadreAceptado: null, nota: juntarNota(sinLaVieja, T.ventaATasa(formatTasa(tasa))) };
}

/** The suggestion of V10b's field: the bolívares received over what the payment is in the book. */
export function tasaDeLaCaptura(c: Cuentas, montos: number[]): number | null {
  const cc = c.cobroCorto;
  if (!cc || !(montos[cc.i] > 0)) return null;
  return Math.round((cc.bs / montos[cc.i]) * 10000) / 10000;
}

/** A rate further than this from the BCV is confirmed before it is used (V10b's note). */
export const TASA_LEJOS = 0.2;

/**
 * A rate as written: «945,45», «945.45», «1.020,5», «a 945,45», «tasa 945,45 bs». A dot with three
 * digits after it is ambiguous («950.048» or «950048»), so the reading closest to the BCV wins.
 * Null for anything that is not only a rate, or for a figure nowhere near one (a price, a quantity).
 */
export function leerTasa(texto: string, bcv: number): number | null {
  const s = foldForSearch(texto).trim().replace(/\.$/, "");
  const m = /^(?:(?:la )?tasa (?:de |fue |es )?|(?:cobre |la cobre )?a (?:la tasa de |una tasa de |tasa )?)?(\d[\d.,]*)(?: ?(?:bs|bolivares))?(?: por (?:dolar|\$|euro|€))?$/.exec(s);
  if (!m) return null;
  const crudo = m[1];
  const lecturas: number[] = [];
  if (crudo.includes(",")) {
    const n = Number(crudo.replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(n)) lecturas.push(n);
  } else {
    const comoDecimal = Number(crudo);
    if (Number.isFinite(comoDecimal)) lecturas.push(comoDecimal);
    if (/^\d{1,3}(\.\d{3})+$/.test(crudo)) lecturas.push(Number(crudo.replace(/\./g, "")));
  }
  const cerca = lecturas.filter((n) => n > 0 && Math.abs(n - bcv) <= bcv * 0.5).sort((a, b) => Math.abs(a - bcv) - Math.abs(b - bcv));
  return cerca[0] ?? null;
}

/** «Ya le pagué» or «Le debo $40,00», tapped. */
export function contestarDeuda(t: Tarjeta, clave: string, respuesta: "pagada" | "debe"): Tarjeta {
  return { ...t, deudas: { ...(t.deudas ?? {}), [clave]: respuesta } };
}

/**
 * The debt question answered by writing instead of tapping (owner's request of 2026-12-30: «Si María
 * escribe "le debo" … el chat debería entenderlo»). Read only while the card asks «¿Ya le pagaste los
 * $40,00 a Leonardo?», so a bare «sí» or «no» answers THAT question. Only short messages that are
 * nothing but the answer: «le debo, y fueron 2» also changes the sale, so it goes to the model as a
 * change and the buttons stay. Without accents and in lowercase, as `foldForSearch` leaves it.
 */
const DEBE = [
  /^(no|nop|nel|todavia no|aun no|todavia|aun|pendiente|fiado|a credito)$/,
  /^(no,? )?(todavia |aun |se lo |se los |le |les |todavia le |aun le )*(debo|debemos|quede debiendo|quedo debiendo|estoy debiendo|queda pendiente|esta pendiente)\b/,
  /^(no,? )?(todavia |aun )?no (se lo |se los |le |les )?(he|hemos) pagado\b/,
  /^(no,? )?(todavia |aun )?no (se lo |se los |le |les )?pague\b/,
];
const PAGADA = [
  /^(si|sip|aja|claro|ya|listo|pagado|pagada|cancelado)$/,
  /^(si,? |claro,? |ya,? )?(ya )?(se lo |se los |le |les )?(pague|pagamos|cancele|cancelamos)\b/,
  /^(si,? )?(ya )?(esta|estan|quedo|quedaron) (pagado|pagada|pagados|pagadas|cancelado|cancelada)\b/,
];
const NO_ES_RESPUESTA = /\b(vend|fueron|eran|precio|cliente|fiad[oa] a|otra venta|cuanto|cuantos|\?)/;

export function respuestaDeDeudaEscrita(texto: string): "pagada" | "debe" | null {
  const f = foldForSearch(texto).replace(/[¡!.¿]/g, " ").replace(/\s+/g, " ").trim();
  if (!f || f.split(" ").length > 10 || NO_ES_RESPUESTA.test(f) || texto.includes("?")) return null;
  if (DEBE.some((r) => r.test(f))) return "debe";
  if (PAGADA.some((r) => r.test(f))) return "pagada";
  return null;
}

/**
 * A line sold without creating stops being so when a second product joins the sale or a cost is
 * said for it: the V6 question comes back, with «Crear producto» only and the reason under it.
 */
export function revisarSinCrear(t: Tarjeta): Tarjeta {
  if (!t.lineas.some((l) => l.sinCrear)) return t;
  const lineas = t.lineas.map((l) => (l.sinCrear && (t.lineas.length > 1 || conCosto(l)) ? { ...l, sinCrear: false, nombre: "" } : l));
  return { ...t, lineas };
}

/** The product of the card a said name is about, if any. */
function lineaQueDice(t: Tarjeta, nombre: string | null): number {
  if (!nombre) return t.lineas.length === 1 ? 0 : -1;
  let mejor = -1;
  let puntos = 0;
  t.lineas.forEach((l, i) => {
    const s = Math.max(l.nombre ? forgivingScore(nombre, l.nombre) : 0, l.dicho ? forgivingScore(nombre, l.dicho) : 0);
    if (s > puntos) {
      puntos = s;
      mejor = i;
    }
  });
  return mejor;
}

/**
 * Adds what one message said or one photo read to the card (D86: «una venta puede llegar en varios
 * mensajes»). A field present in `venta` replaces the card's; one absent leaves it. The same call
 * builds the first card (from `tarjetaVacia`) and applies a correction («fueron 50», V2).
 */
export function sumarALaTarjeta(
  base: Tarjeta,
  entrada: { venta?: VentaParaTarjeta | null; fotos?: FotoDeTarjeta[]; pagoLeido?: PagoLeido | null; productoLeido?: ProductoLeido | null },
  cat: CatalogoDeTarjeta,
  usdEur: UsdEurDecimals,
): Tarjeta {
  let t: Tarjeta = { ...base, lineas: base.lineas.map((l) => ({ ...l })), pagos: base.pagos.map((p) => ({ ...p })) };
  const venta = entrada.venta ?? null;
  const leido = entrada.productoLeido ?? null;
  // What the photo's own text says about the sale reads like a chat message (D84).
  const deLaFoto: VentaParaTarjeta | null = leido?.venta
    ? {
        productos: leido.venta.nombre || leido.venta.precio != null
          ? [{ nombre: leido.venta.nombre, cantidad: leido.venta.cantidad, precio: leido.venta.precio, precioEs: "unidad", ganancia: null }]
          : [],
        pagos: leido.venta.pagos,
        moneda: leido.venta.moneda,
        proveedor: leido.venta.proveedor,
        ganancia: leido.venta.ganancia,
        nota: leido.venta.nota,
      }
    : null;

  // The book: what was said, if the book keeps it; a sale said in bolívares stays in the first book.
  const enLibro = (m: string | null | undefined): PriceCurrency | null =>
    m && m !== "VES" && cat.monedas.includes(m as PriceCurrency) ? (m as PriceCurrency) : null;
  if (!base.lineas.length) t.moneda = enLibro(venta?.moneda) ?? enLibro(deLaFoto?.moneda) ?? t.moneda;
  const monedaDicha = (m: string | null | undefined) => m == null || m === t.moneda;
  // Bolívares said for a sale kept in dollars or euros: each amount at today's BCV rate (owner,
  // 2026-12-30: «Debió haberlos guardado en bs con la equivalencia del bcv del día»).
  const tasa = tasaDelLibro(t, cat.rates);
  const enBs = (m: string | null | undefined) => m === "VES" && tasa != null && t.moneda !== "COP";
  // An amount with no currency in a business with bolívares is held and asked (owner's decision of
  // 2026-12-30, «Siempre preguntar»). COP keeps one book and has nothing to ask.
  const conMontos = (f: VentaParaTarjeta) =>
    f.productos.some((p) => p.precio != null || p.costo != null) ||
    f.costo != null || f.ganancia != null || f.comision != null || (f.pagos ?? []).some((p) => p.monto != null);
  const pendientes: VentaParaTarjeta[] = [];
  const preguntar = (f: VentaParaTarjeta | null): VentaParaTarjeta | null => {
    if (!f || f.moneda != null || t.moneda === "COP" || !conMontos(f)) return f;
    pendientes.push({
      productos: f.productos
        .filter((p) => p.precio != null || p.costo != null)
        .map((p) => ({ nombre: p.nombre, cantidad: null, precio: p.precio, precioEs: p.precioEs ?? null, costo: p.costo ?? null })),
      pagos: f.pagos?.some((p) => p.monto != null) ? f.pagos : undefined,
      costo: f.costo ?? null,
      ganancia: f.ganancia ?? null,
      comision: f.comision ?? null,
    });
    return {
      ...f,
      productos: f.productos.map((p) => ({ ...p, precio: null, costo: null })),
      pagos: f.pagos?.map((p) => ({ ...p, monto: null })),
      costo: null,
      ganancia: null,
      comision: null,
    };
  };
  const fuentes = [preguntar(deLaFoto), preguntar(venta)];

  // Photos and the capture.
  if (entrada.fotos?.length) t.fotos = [...t.fotos, ...entrada.fotos.filter((f) => !t.fotos.some((x) => x.path === f.path))].slice(0, MAX_FOTOS_TARJETA);
  if (entrada.pagoLeido) t.captura = entrada.pagoLeido;

  // Products, from the photo's text first and then from the message (the message wins a tie).
  for (const [k, fuente] of fuentes.entries()) {
    if (!fuente) continue;
    const esFoto = k === 0;
    const bs = enBs(fuente.moneda);
    const precioOk = monedaDicha(fuente.moneda) || bs;
    // The amount in the book: bolívares at the rate, anything else as said.
    const libro = (n: number) => roundMoney(bs ? n / tasa! : n, t.moneda, usdEur);
    if (fuente.quitar) {
      const i = lineaQueDice(t, fuente.quitar);
      if (i >= 0) t.lineas.splice(i, 1);
    }
    for (const p of fuente.productos) {
      let i = lineaQueDice(t, p.nombre);
      // A product said while the card has one line still unnamed (a photo nobody chose yet) names it.
      // Not a line whose name was itself said in the chat and is waiting on V6: «vendí una gorra»
      // and then «y un arroz» are two products, not the gorra renamed (2026-12-29).
      if (i < 0 && p.nombre) i = t.lineas.findIndex((l) => sinNombrar(l) && (l.dichoDe !== "chat" || forgivingScore(p.nombre!, l.dicho ?? "") > 0));
      let l: LineaTarjeta = i >= 0 ? t.lineas[i] : lineaVacia();
      if (p.nombre && (i < 0 || sinNombrar(l) || ((l.nuevo || l.sinCrear) && l.nombre !== p.nombre && forgivingScore(p.nombre, l.nombre) === 0))) {
        const n = nombrar(l, p.nombre, cat);
        // «la gorra a 25» about a «gorra New Era» still waiting on V6: the same product, and its
        // fuller name stays (it is what «Crear producto» opens the form with).
        const mismo = sinNombrar(l) && !!l.dicho && forgivingScore(p.nombre, l.dicho) > 0;
        if (mismo && !n.opciones.length) l = { ...n, dicho: l.dicho, dichoDe: l.dichoDe ?? null };
        else l = { ...n, dicho: mismo && l.dicho!.length > (n.dicho?.length ?? 0) ? l.dicho : n.dicho, dichoDe: esFoto ? "foto" : "chat" };
      }
      if (p.cantidad != null && p.cantidad > 0) l.cantidad = p.cantidad;
      if (p.precio != null && precioOk) {
        if (p.precioEs === "dudoso" && l.cantidad > 1) {
          // D48: «2 Vans en 150» has two readings; the card asks instead of choosing.
          l.precioDudoso = libro(p.precio);
          l.precioDudosoBs = bs ? p.precio : null;
          l.precio = null;
          l.precioBs = null;
          l.precioDe = esFoto ? "foto" : "chat";
        } else {
          const unidad = p.precioEs === "total" ? p.precio / (l.cantidad || 1) : p.precio;
          l.precio = libro(unidad);
          l.precioBs = bs ? unidad : null;
          l.precioDe = esFoto ? "foto" : "chat";
          l.precioDudoso = null;
          l.precioDudosoBs = null;
        }
      }
      if (p.costo != null && precioOk) {
        l.costo = libro(p.costo);
        l.costoDe = "chat";
        l.gananciaEscrita = null;
      }
      if (fuente.deOtroLado) l = { ...l, deOtroLado: true };
      if (i >= 0) t.lineas[i] = l;
      else if (l.productId || l.nuevo || l.sinCrear || l.dicho || l.precio != null) t.lineas.push(l);
    }
    // «no lo tenía, me lo pasó Leonardo» said about the card's one product, without naming it.
    if (fuente.deOtroLado && !fuente.productos.length && t.lineas.length === 1) t.lineas[0] = { ...t.lineas[0], deOtroLado: true };
    // The supplier said or read (V1: «pago móvil Leonardo»). With one product it is that product's.
    if (fuente.proveedor?.trim()) {
      const quien = fuente.proveedor.trim().slice(0, 80);
      const destino = t.lineas.length === 1 ? [0] : t.lineas.map((_, k) => k).filter((k) => !t.lineas[k].proveedor);
      for (const k of destino) t.lineas[k] = { ...t.lineas[k], proveedor: quien, proveedorDe: esFoto ? "foto" : "chat" };
    }
    // «me costó 40» said for the sale's one product.
    if (fuente.costo != null && precioOk && t.lineas.length === 1) {
      t.lineas[0] = { ...t.lineas[0], costo: libro(fuente.costo), costoDe: "chat", gananciaEscrita: null };
    }
    // «Ganancia: 13.25$»: this sale's cost is price − profit (owner, «Costo de esta venta»). Worked
    // out once, when the price is known, and then FROZEN: V2's «fueron 50» keeps $41,75 and the
    // profit drops to $8,25, as the frame draws it.
    if (fuente.ganancia != null && precioOk && t.lineas.length === 1) {
      t.lineas[0] = { ...t.lineas[0], gananciaEscrita: bs ? libro(fuente.ganancia) : fuente.ganancia, costoDe: "ganancia", costo: null };
    } else if (fuente.ganancia != null) {
      // A written profit that cannot set one line's cost goes to the note, never lost (D84).
      t.nota = juntarNota(t.nota, `Ganancia escrita: ${fuente.ganancia}.`);
    }
    // D66, D76: a commission said for the sale goes to its one line; with several, to the first,
    // which is where the form put a single figure too.
    if (fuente.comision != null && fuente.comision >= 0 && precioOk && t.lineas.length) {
      t.lineas[0] = { ...t.lineas[0], comision: libro(fuente.comision) };
    }
    // V11: «me pagó con 20». Kept in the book; whether it is change is decided by `cuentas`, which
    // knows the total.
    if (fuente.recibido != null && fuente.recibido > 0 && precioOk) t.vuelto = { recibido: libro(fuente.recibido), en: fuente.vueltoEn ?? null };
    if (fuente.pago) t = conTipo(t, fuente.pago, cat);
    // V17: one of several sales of a message asks its kind, whatever the model read.
    if (fuente.preguntarTipo) t = { ...t, pidiendoTipo: true, tipoDeTres: true };
    // V17: «me dio 20» in a fiado or a layaway is the abono of today, not change. A capture's
    // abono (with its bolívares and reference) is not replaced by a figure said in words.
    if (t.pago !== "contado" && fuente.recibido != null && fuente.recibido > 0 && precioOk && (!t.abono || t.abono.bs == null)) {
      t.abono = { metodo: t.abono?.metodo ?? null, dicho: t.abono?.dicho ?? null, monto: bs ? null : libro(fuente.recibido), bs: bs ? fuente.recibido : null };
      t.vuelto = null;
    } else if (t.pago !== "contado" && fuente.recibidoBs != null && fuente.recibidoBs > 0 && (!t.abono || t.abono.bs == null)) {
      // «me dio 5000 bs y el resto el viernes»: the bolívares typed are kept as typed and converted
      // at the book's rate (`montoDelAbono`), as a capture's are (CLAUDE.md, «SIEMPRE MANDA EL MONTO
      // QUE TECLEÓ EL TENDERO»).
      t.abono = { metodo: t.abono?.metodo ?? null, dicho: t.abono?.dicho ?? null, monto: null, bs: fuente.recibidoBs };
      t.vuelto = null;
    }
    if (fuente.plazoDias != null && fuente.plazoDias > 0 && fuente.plazoDias <= 365) {
      t.plazoDias = Math.round(fuente.plazoDias);
      t.plazoDicho = true;
      t.fechaLimite = null;
      t.fechaDicha = null;
    }
    if (fuente.diaDePago?.trim()) t = conDiaDicho(t, fuente.diaDePago.trim(), cat.hoy ?? null);
    if (fuente.cuotas != null && fuente.cuotas >= 1 && fuente.cuotas <= 24) t.cuotas = Math.round(fuente.cuotas);
    if (fuente.cliente?.trim()) {
      const nombre = fuente.cliente.trim().slice(0, 80);
      const halladas = forgivingSearch(nombre, cat.clientes ?? [], (c) => c.name);
      t.clienteDicho = nombre;
      // Taken alone only when the name is in the client's as written («María» → «María Pérez»). A
      // name that only looks like one («María» → «Mariela Guédez», the only María in the bin) is
      // asked: found on 2026-12-30, owner's request «Sí, arréglalo». In a fiado the debt would have
      // gone to someone else.
      const exacta = halladas.length === 1 && isLiteralMatch(forgivingScore(nombre, halladas[0].name));
      t.cliente = exacta ? halladas[0] : null;
      t.clienteOpciones = exacta ? [] : halladas.slice(0, 5).map((c) => ({ id: c.id, name: c.name }));
    }
    // Payments: a list replaces the card's; a single method fills the one payment without one.
    if (fuente.pagos?.length) {
      t.pagos = fuente.pagos.slice(0, 4).map((p) => ({
        metodo: metodoDicho(p.metodo, t.moneda),
        dicho: metodoDicho(p.metodo, t.moneda) ? null : p.metodo.slice(0, 40),
        // Bolívares said for a payment stay as typed; its amount in the book comes at save.
        monto: p.monto != null && precioOk && !bs ? roundMoney(p.monto, t.moneda, usdEur) : null,
        bs: p.monto != null && bs ? p.monto : null,
      }));
      // With more than one, the last WITHOUT an amount carries what is missing (D84). Every amount
      // said stays as said: if they do not add up the card says so (owner, «No, debe cuadrar»).
    } else if (fuente.metodo?.trim()) {
      const m = metodoDicho(fuente.metodo, t.moneda);
      const sin = t.pagos.findIndex((p) => !p.metodo);
      const nuevo: PagoTarjeta = { metodo: m, dicho: m ? null : fuente.metodo.trim().slice(0, 40), monto: null, bs: null };
      if (!t.pagos.length) t.pagos = [nuevo];
      else if (sin >= 0) t.pagos[sin] = { ...t.pagos[sin], metodo: m, dicho: nuevo.dicho };
      else if (t.pagos.length === 1) t.pagos[0] = { ...t.pagos[0], metodo: m, dicho: nuevo.dicho };
    }
    if (fuente.nota?.trim()) t.nota = juntarNota(t.nota, fuente.nota.trim());
    pagoDelPrecioEnBs(t, fuente, bs);
  }
  if (pendientes.length) t.montosSinMoneda = [...(t.montosSinMoneda ?? []), ...pendientes];

  // The written profit becomes a cost as soon as the line has a price; above zero, or to the note.
  t.lineas = t.lineas.map((l) => {
    if (l.costoDe !== "ganancia" || l.costo != null || l.gananciaEscrita == null || l.precio == null) return l;
    const costo = roundMoney(l.precio - l.gananciaEscrita / (l.cantidad || 1), t.moneda, usdEur);
    if (costo > 0) return { ...l, costo };
    t.nota = juntarNota(t.nota, `Ganancia escrita: ${l.gananciaEscrita}.`);
    return { ...l, costoDe: null, gananciaEscrita: null };
  });

  // A product photo with no name written on it: the inventory products it looks like (V5).
  if (leido && !deLaFoto?.productos.length) {
    const k = t.lineas.findIndex(sinNombrar);
    if (!t.lineas.length || k >= 0) {
      const opciones = parecidosDeLaFoto(leido, cat.productos);
      const l = k >= 0 ? t.lineas[k] : lineaVacia();
      const nueva: LineaTarjeta = {
        ...l,
        opciones,
        dicho: leido.nombre ?? l.dicho,
        dichoDe: leido.nombre ? "foto" : (l.dichoDe ?? null),
        descripcion: leido.descripcion ?? l.descripcion ?? null,
        nombre: "",
      };
      if (k >= 0) t.lineas[k] = nueva;
      else t.lineas.push(nueva);
    }
  }

  // V17: the method said for a fiado's or a layaway's abono («me dio 20 en efectivo») is the
  // abono's. Before 2026-12-30 it went to the card's payments, which a fiado never saves, and
  // «¿Cómo te pagó el abono?» could not be answered in words.
  // A method said NOW, alone, replaces the abono's: «el abono fue en efectivo» left «Pago móvil» on
  // the card without a word until 2026-12-31.
  const metodoAhora = fuentes.some((f) => f && f.metodo?.trim() && !f.pagos?.length);
  if (t.pago !== "contado" && t.abono && (!t.abono.metodo || metodoAhora) && t.pagos.length === 1 && (t.pagos[0].metodo || t.pagos[0].dicho)) {
    t.abono = { ...t.abono, metodo: t.pagos[0].metodo, dicho: t.pagos[0].dicho };
  }

  t = revisarSinCrear(t);
  t = conLaCaptura(t);
  return t;
}

function juntarNota(antes: string | null, nueva: string): string {
  if (!antes) return nueva.slice(0, 500);
  if (antes.toLowerCase().includes(nueva.toLowerCase())) return antes;
  return `${antes} ${nueva}`.slice(0, 500);
}

/**
 * The capture's bolívares go to the payment they belong to: the mobile payment, or the only one.
 * Without any payment yet, the capture is one: its method as printed, else «Pago móvil» for a
 * capture in bolívares.
 */
function conLaCaptura(t: Tarjeta): Tarjeta {
  const c = t.captura;
  if (!c) return t;
  if (t.pago !== "contado") {
    if (!t.abono) {
      t.abono = {
        metodo: metodoDicho(c.metodo, t.moneda) ?? (c.moneda === "VES" ? metodoDicho("pago móvil", t.moneda) : null),
        dicho: null,
        monto: c.moneda === t.moneda ? c.monto : null,
        bs: c.moneda === "VES" ? c.monto : null,
        ref: c.referencia?.trim() || null,
      };
    }
    return t;
  }
  const metodo = metodoDicho(c.metodo, t.moneda) ?? (c.moneda === "VES" ? metodoDicho("pago móvil", t.moneda) : null);
  if (!t.pagos.length) {
    t.pagos = [{ metodo, dicho: null, monto: null, bs: c.moneda === "VES" ? c.monto : null, ref: c.referencia?.trim() || null }];
    return t;
  }
  if (c.moneda !== "VES") return t;
  const k = t.pagos.findIndex((p) => p.metodo === "mobile_payment");
  const i = k >= 0 ? k : t.pagos.length === 1 ? 0 : -1;
  if (i >= 0 && t.pagos[i].bs == null) t.pagos[i] = { ...t.pagos[i], bs: c.monto, metodo: t.pagos[i].metodo ?? metodo, ref: c.referencia?.trim() || null };
  return t;
}

/** The catalogue's figures for a line, from `preciosParaElAsistente`. The said ones are kept. */
export function conElCatalogo(
  l: LineaTarjeta,
  cat: { unitPrice: number | null; unitCost: number | null; stock: number | null; supplier: string | null },
): LineaTarjeta {
  return {
    ...l,
    precioCatalogo: cat.unitPrice,
    costoCatalogo: cat.unitCost,
    stock: cat.stock,
    proveedorCatalogo: cat.supplier,
    precio: l.precioDe || l.precioDudoso != null ? l.precio : cat.unitPrice,
    precioDe: l.precioDe ?? (cat.unitPrice != null ? "catalogo" : null),
    costo: l.costoDe === "chat" || l.costoDe === "ganancia" ? l.costo : cat.unitCost,
    costoDe: l.costoDe === "chat" || l.costoDe === "ganancia" ? l.costoDe : cat.unitCost != null ? "catalogo" : null,
    proveedor: l.proveedorDe ? l.proveedor : cat.supplier,
    proveedorDe: l.proveedorDe ?? (cat.supplier ? "catalogo" : null),
  };
}

/** Picks one of the offered products for a line (V1, V5). */
export function elegirProducto(t: Tarjeta, linea: number, producto: { id: string; name: string; stock: number | null }): Tarjeta {
  const lineas = t.lineas.map((l, i) =>
    i === linea ? { ...l, productId: producto.id, nombre: producto.name, dicho: null, opciones: [], nuevo: false, sinCrear: false, stock: producto.stock, precioCatalogo: null, costoCatalogo: null } : l,
  );
  return { ...t, lineas };
}

/** «No es ninguno: crear producto» (V5, V6): the line is created on save with this name. */
export function crearEnLaTarjeta(t: Tarjeta, linea: number, nombre: string): Tarjeta {
  const lineas = t.lineas.map((l, i) => (i === linea ? { ...l, productId: null, nombre: nombre.slice(0, 120), opciones: [], nuevo: true } : l));
  return { ...t, lineas };
}

/** D48 answered on the card: the doubtful figure was for the whole line, or for each unit. */
export function elegirPrecio(t: Tarjeta, linea: number, es: "total" | "unidad", usdEur: UsdEurDecimals): Tarjeta {
  const lineas = t.lineas.map((l, i) => {
    if (i !== linea || l.precioDudoso == null) return l;
    const n = es === "total" ? l.cantidad || 1 : 1;
    const precioBs = l.precioDudosoBs != null ? l.precioDudosoBs / n : null;
    return { ...l, precio: roundMoney(l.precioDudoso / n, t.moneda, usdEur), precioBs, precioDudoso: null, precioDudosoBs: null };
  });
  const out = { ...t, lineas };
  pagoDelPrecioEnBs(out, { productos: [{ nombre: null, cantidad: null, precio: 1 }] }, lineas[linea]?.precioBs != null);
  return out;
}

/**
 * A cash sale priced in bolívares is paid in them: its one payment carries the typed total, so the
 * sale saves Bs. 949.000 as typed and never their conversion back (CLAUDE.md, «SIEMPRE MANDA EL
 * MONTO QUE TECLEÓ EL TENDERO»). Not over a capture's bolívares, which the card checks against the
 * price instead, and not when the payments were said with their own amounts. A price said later in
 * the book takes back what this set.
 */
function pagoDelPrecioEnBs(t: Tarjeta, fuente: VentaParaTarjeta, bs: boolean) {
  if (!fuente.productos.some((p) => p.precio != null)) return;
  if (!bs) {
    t.pagos = t.pagos.map((p) => (p.bsDelPrecio ? { ...p, bs: null, bsDelPrecio: false } : p));
    return;
  }
  if (t.pago !== "contado" || t.captura || fuente.pagos?.some((p) => p.monto != null)) return;
  if (!t.lineas.length || t.lineas.some((l) => l.precioBs == null)) return;
  const total = t.lineas.reduce((s, l) => s + l.precioBs! * (l.cantidad || 1), 0);
  if (!t.pagos.length) t.pagos = [{ metodo: null, dicho: null, monto: null, bs: total, bsDelPrecio: true }];
  else if (t.pagos.length === 1 && t.pagos[0].monto == null && (t.pagos[0].bs == null || t.pagos[0].bsDelPrecio)) {
    t.pagos[0] = { ...t.pagos[0], bs: total, bsDelPrecio: true };
  }
}

/** The owner's answer to «¿bolívares o dólares?»: what was held is applied in that currency. */
export function conMonedaElegida(t: Tarjeta, eleccion: "VES" | "LIBRO", cat: CatalogoDeTarjeta, usdEur: UsdEurDecimals): Tarjeta {
  const pendientes = t.montosSinMoneda ?? [];
  let out: Tarjeta = { ...t, montosSinMoneda: null };
  for (const v of pendientes) out = sumarALaTarjeta(out, { venta: { ...v, moneda: eleccion === "VES" ? "VES" : t.moneda } }, cat, usdEur);
  return out;
}

/** The first amount held without a currency, for the question («¿Los 949.000 son…?»). */
export function montoSinMoneda(t: Tarjeta): number | null {
  for (const v of t.montosSinMoneda ?? []) {
    const n = v.productos.find((p) => p.precio != null)?.precio ?? v.pagos?.find((p) => p.monto != null)?.monto ?? v.productos.find((p) => p.costo != null)?.costo ?? v.costo ?? v.ganancia ?? v.comision;
    if (n != null) return n;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// V7 · A NAME WITH TWO READINGS (frame `2874:43023`, D86). «vendí unas vans hillary en 55»: Hillary
// can be the model or the client. The frame's note: «Solo se pregunta cuando las dos lecturas
// existen: un producto y un cliente con ese nombre (perdonando la ortografía, «hillary» =
// «Hilary»). Con una sola, se elige sola y la tarjeta lo dice. Elegir «La clienta» deja la venta a
// su nombre y vuelve a preguntar qué se vendió.»
//
// THE WORD HAS TO BE A WHOLE WORD OF BOTH NAMES, not a fragment: the forgiving search alone would
// find a client «Vanessa» for «vans» and ask about every pair of Vans. «Forgiving» here is accents,
// case and doubled letters («hillary» = «Hilary»), which is the frame's example.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

const palabraLlana = (w: string) => foldForSearch(w).replace(/[^\p{L}\p{N}]/gu, "").replace(/(.)\1+/g, "$1");
const palabrasV7 = (s: string) => s.split(/\s+/).map(palabraLlana).filter((w) => w.length >= 3 && /\p{L}/u.test(w));
const tienePalabra = (nombre: string, w: string) => palabrasV7(nombre).includes(w);

/** The product a phrase names that carries the word: every word of the phrase is in its name. */
function productoCon(frase: string, w: string, productos: CatalogoDeTarjeta["productos"]): string | null {
  const dichas = palabrasV7(frase);
  const p = productos.find((x) => tienePalabra(x.name, w) && dichas.every((d) => tienePalabra(x.name, d) || forgivingScore(d, x.name) > 0));
  return p?.name ?? null;
}

/** V7: the word of this message that is both a product's and a client's, if there is one. */
export function dosLecturas(venta: VentaParaTarjeta | null, cat: CatalogoDeTarjeta): LecturaDudosa | null {
  if (!venta || !cat.clientes?.length) return null;
  const clienteCon = (w: string) => cat.clientes!.find((c) => tienePalabra(c.name, w)) ?? null;
  for (const p of venta.productos) {
    if (!p.nombre?.trim()) continue;
    // The model took the word as the client: «vans» and «hillary».
    const dicho = venta.cliente?.trim() ? palabrasV7(venta.cliente) : [];
    if (dicho.length === 1) {
      const producto = productoCon(`${p.nombre} ${venta.cliente}`, dicho[0], cat.productos);
      const cliente = clienteCon(dicho[0]);
      if (producto && cliente) return { palabra: venta.cliente!.trim(), venta, producto, cliente };
    }
    // The model took the word as part of the product: «vans hillary». A one-word product is only
    // its name, and is left to the product's own question (V5).
    if (venta.cliente?.trim()) continue;
    const crudas = p.nombre.trim().split(/\s+/);
    if (crudas.length < 2) continue;
    for (const cruda of crudas) {
      const w = palabraLlana(cruda);
      if (w.length < 3) continue;
      const cliente = clienteCon(w);
      if (!cliente) continue;
      const producto = productoCon(p.nombre, w, cat.productos);
      if (producto) return { palabra: cruda, venta, producto, cliente };
    }
  }
  return null;
}

/**
 * The owner's answer to V7. The product: the word stays in the product's name and is no client. The
 * client: the sale goes to them and the word leaves the product's name, so the card asks again what
 * was sold (the frame's note).
 */
export function conLecturaElegida(t: Tarjeta, eleccion: "producto" | "cliente", cat: CatalogoDeTarjeta, usdEur: UsdEurDecimals): Tarjeta {
  const d = t.lecturaDudosa;
  const out: Tarjeta = { ...t, lecturaDudosa: null };
  if (!d) return out;
  const w = palabraLlana(d.palabra);
  const comoCliente = d.venta.cliente?.trim() && palabraLlana(d.venta.cliente) === w;
  let venta: VentaParaTarjeta;
  if (eleccion === "producto") {
    venta = {
      ...d.venta,
      cliente: comoCliente ? null : d.venta.cliente,
      productos: comoCliente ? d.venta.productos.map((p, i) => (i === 0 && p.nombre ? { ...p, nombre: `${p.nombre} ${d.palabra}` } : p)) : d.venta.productos,
    };
  } else {
    venta = {
      ...d.venta,
      cliente: d.palabra,
      productos: d.venta.productos.map((p) => {
        if (!p.nombre) return p;
        const resto = p.nombre.split(/\s+/).filter((x) => palabraLlana(x) !== w).join(" ").trim();
        return { ...p, nombre: resto || null };
      }),
    };
  }
  let r = sumarALaTarjeta(out, { venta }, cat, usdEur);
  // «La clienta: Hillary Pérez»: the client the button named, when the word finds more than one.
  if (eleccion === "cliente" && !r.cliente && r.clienteOpciones.some((c) => c.id === d.cliente.id)) r = elegirCliente(r, d.cliente);
  return r;
}

/** «¿«María» es Mariela Guédez?» for one look-alike; «¿Cuál María es?» for several. */
export function preguntaDeCliente(t: Tarjeta): string {
  if (t.clienteOpciones.length === 1) return `¿«${t.clienteDicho ?? "el cliente"}» es ${t.clienteOpciones[0].name}?`;
  return `¿Cuál ${t.clienteDicho ?? "cliente"} es?`;
}

/**
 * «Ninguno de estos»: a cash sale goes on as «Venta de mostrador»; a fiado keeps the name said and
 * asks «No encontré a «María» en tus clientes. ¿A quién se lo fiaste?».
 */
export function ningunCliente(t: Tarjeta): Tarjeta {
  return t.pago === "fiado" ? { ...t, cliente: null, clienteOpciones: [] } : { ...t, cliente: null, clienteOpciones: [], clienteDicho: null };
}

export function elegirCliente(t: Tarjeta, cliente: { id: string; name: string }): Tarjeta {
  return { ...t, cliente, clienteOpciones: [] };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// THE FIGURES. Computed, never stored: the card stores what was said and looked up.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

export type CuentaDeLinea = { importe: number | null; costo: number | null; ganancia: number | null; pct: number | null };

export type Cuentas = {
  total: number;
  lineas: CuentaDeLinea[];
  /** Each payment's amount, the last one carrying what is missing. */
  montos: number[];
  descuadre: number;
  ganancia: number | null;
  pct: number | null;
  /** What stops «Guardar venta», in the order the card asks it. */
  faltan: string[];
  /** What deserves a second look and still lets the sale through. */
  avisos: string[];
  listo: boolean;
  /** A capture far from the price stops the sale until it is answered (`cuadre:` buttons). */
  cuadreDudoso: boolean;
  /**
   * V10: a capture that covers less than its payment at the rate (BCV, or the one he typed), within
   * the 20 % above which `cuadreDudoso` asks instead. Answered with `bcv:` buttons.
   */
  cobroCorto: CobroCorto | null;
  /** V11: the change given back, when the client handed over more than a one-payment cash sale. */
  vuelto: { recibido: number; monto: number; en: "USD" | "EUR" | "VES" | "COP" | null } | null;
};

export type CobroCorto = {
  i: number;
  /** Bolívares received, and what the payment needed at the rate. */
  bs: number;
  esperado: number;
  tasa: number;
  /** The rate is the one he typed, not the BCV's. */
  propia: boolean;
  /** What the capture is worth in the book, and what is missing, both rounded. */
  enLibro: number;
  falta: number;
  /**
   * «recibido»: no capture, he said the client handed over less than the price («me pagó con 10»
   * for $15). Same question, without «Cobré a otra tasa» (owner's decision of 2026-12-30: «Puede
   * ser un fiado o una venta de contado con descuento»). `bs`, `esperado` and `tasa` are 0.
   */
  origen?: "captura" | "recibido";
};

/** A rate as the frames write it: «950,0484», «945,45». Never fewer than two decimals. */
export function formatTasa(n: number): string {
  return new Intl.NumberFormat("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);
}

/** Bs. per $1 or €1, the label of V10b's field. */
export function rotuloDeTasa(moneda: PriceCurrency): string {
  return moneda === "EUR" ? "Bs. por €1" : "Bs. por $1";
}

export function cuentas(t: Tarjeta, usdEur: UsdEurDecimals, rates: BolivarRates | null): Cuentas {
  const m = t.moneda;
  const r = (n: number) => roundMoney(n, m, usdEur);
  const fmt = (n: number) => formatPriceAmount(n, m, usdEur);
  const lineas: CuentaDeLinea[] = t.lineas.map((l) => {
    const importe = l.precio != null ? r(l.cantidad * l.precio) : null;
    // The written profit sets this sale's cost (owner, «Costo de esta venta»), only above zero.
    const costo = l.costo ?? l.costoCatalogo;
    const ganancia = importe != null && costo != null ? r(importe - l.cantidad * costo - l.comision) : null;
    const pct = ganancia != null && costo != null && costo > 0 ? Math.round((ganancia / (l.cantidad * costo)) * 100) : null;
    return { importe, costo, ganancia, pct };
  });
  const total = r(lineas.reduce((s, c) => s + (c.importe ?? 0), 0));
  const gs = lineas.map((c) => c.ganancia);
  const ganancia = t.lineas.length && gs.every((g) => g != null) ? r((gs as number[]).reduce((a, b) => a + b, 0)) : null;
  const costoTotal = lineas.every((c) => c.costo != null) ? lineas.reduce((s, c, i) => s + (c.costo ?? 0) * t.lineas[i].cantidad, 0) : 0;
  const pct = ganancia != null && costoTotal > 0 ? Math.round((ganancia / costoTotal) * 100) : null;

  // Payments of a cash sale: one is the total; with more, the last without an amount is the rest.
  let montos: number[] = [];
  if (t.pago === "contado") {
    if (t.pagos.length <= 1) montos = [total];
    else {
      montos = t.pagos.map((p) => (p.monto != null ? r(p.monto) : 0));
      const ultimo = t.pagos.length - 1;
      if (t.pagos[ultimo].monto == null) {
        const otros = montos.slice(0, ultimo).reduce((a, b) => a + b, 0);
        montos[ultimo] = Math.max(0, r(total - otros));
      }
    }
  }
  const descuadre = t.pago === "contado" && t.pagos.length > 1 ? r(total - montos.reduce((a, b) => a + b, 0)) : 0;

  const faltan: string[] = [];
  const avisos: string[] = [];
  // V17: one of several sales of a message, asked first whatever the model read.
  if (t.pidiendoTipo && t.tipoDeTres) faltan.push(T.CONTADO_FIADO_O_APARTADO);
  if (!t.lineas.length) faltan.push("¿Qué vendiste? Mándame la foto del producto o escríbemelo.");
  t.lineas.forEach((l) => {
    if (sinNombrar(l)) {
      faltan.push(l.opciones.length ? `¿Cuál de tus productos es${l.dicho ? ` «${l.dicho}»` : ""}?` : "¿Qué producto es?");
    } else if (l.precio == null && l.precioDudoso != null) {
      faltan.push(`¿${fmt(l.precioDudoso)} es el total de los ${formatCantidad(l.cantidad)} o cada uno?`);
    } else if (l.precio == null) {
      faltan.push(`¿A cuánto vendiste ${l.nombre}?`);
    }
  });
  if (t.pago === "contado") {
    if (!t.pagos.length || t.pagos.some((p) => !p.metodo)) {
      const dicho = t.pagos.find((p) => !p.metodo && p.dicho)?.dicho;
      faltan.push(dicho ? `No conozco el método «${dicho}». ¿Cómo te pagó?` : "¿Cómo te pagó? Efectivo, pago móvil, punto…");
    }
    // Owner's decision of 2026-12-28, «No, debe cuadrar», with his words.
    if (t.pagos.length > 1 && Math.abs(descuadre) > moneyTolerance(m)) {
      const partes = t.pagos.map((p, i) => `${p.metodo ? methodLabel(p.metodo, m) : `Pago ${i + 1}`} ${fmt(montos[i])}`);
      faltan.push(`Los pagos no cuadran. ${partes.join(" + ")}, ${descuadre > 0 ? "faltan" : "sobran"} ${fmt(Math.abs(descuadre))}.`);
    }
    // A client named and not settled is asked here too: before 2026-12-30 a cash sale saved it as
    // «Venta de mostrador» without a word.
    if (!t.cliente && t.clienteOpciones.length) faltan.push(preguntaDeCliente(t));
    // A name said and not among his clients (none alike, or in the trash) leaves a walk-in sale: said,
    // not silent (found 2026-12-31 with «a María Pérez», whose client was in the trash).
    else if (!t.cliente && t.clienteDicho?.trim()) avisos.push(T.clienteNoEncontradoDeContado(t.clienteDicho.trim()));
  } else {
    const apartado = t.pago === "apartado";
    const aQuien = apartado ? "¿A quién se lo apartaste?" : "¿A quién se lo fiaste?";
    if (t.pidiendoTipo && !t.tipoDeTres) faltan.push(T.FIADO_O_APARTADO);
    if (!t.cliente) {
      faltan.push(
        t.clienteOpciones.length
          ? preguntaDeCliente(t)
          : t.clienteDicho
            ? `No encontré a «${t.clienteDicho}» en tus clientes. ${aQuien}`
            : aQuien,
      );
    }
    const abono = montoDelAbono(t, rates, usdEur);
    if (abono != null && abono > 0 && !t.abono?.metodo) faltan.push("¿Cómo te pagó el abono?");
    if (abono != null && abono >= total && total > 0) faltan.push("Si paga todo hoy, es de contado.");
    if (t.abono?.bs != null && !tasaDelLibro(t, rates)) faltan.push("Ahora mismo no tenemos la tasa del BCV para convertir los bolívares.");
    // V17: the day said, asked before it is used (owner's decision of 2026-12-30).
    if (t.fechaDicha) faltan.push(t.fechaDicha.fecha ? T.hastaElDia(fechaLarga(t.fechaDicha.fecha)) : T.queFechaEs(t.fechaDicha.dicho));
    if (apartado) {
      // A layaway reserves the inventory's units: a product sold without creating it, or brought from
      // a colleague, has none to reserve.
      for (const l of t.lineas) if (l.sinCrear || l.deOtroLado) faltan.push(T.paraApartar(l.nombre || "el producto"));
      if (!t.retencion) faltan.push(t.pidiendoRetencion ? T.QUE_PORCENTAJE : T.siCancela(primerNombreDe(t)));
      // The typed price is the one the layaway keeps; the catalogue's is said (owner's decision of
      // 2026-12-30: «lo que escribió, alerta el precio original pero manda el que escribió»).
      for (const l of t.lineas) {
        if (l.precio != null && l.precioCatalogo != null && Math.abs(l.precio - l.precioCatalogo) > 0.000001) {
          const dif = l.precio - l.precioCatalogo;
          const pct = Math.round((Math.abs(dif) / l.precioCatalogo) * 100);
          avisos.push(T.fichaDice(fmt(l.precioCatalogo), fmt(l.precio), `${dif < 0 ? "rebaja" : "aumento"} de ${fmt(Math.abs(dif))}, ${dif < 0 ? "−" : "+"}${pct} %`));
        }
      }
    }
  }

  // The capture against what it pays (D72, D85: «55$ BCV» is paid in bolívares at the BCV rate).
  // Far from the price, it is a STOP, not a warning (owner's decision of 2026-12-29, «Pregunta
  // antes»): the ron of that day was saved at $949.000,00 with a capture of Bs 1.900,00, because
  // «949.000» typed after a capture of Bs 949,00 was read as the price in dollars, and the yellow
  // warning let it through. Past 20 % the card asks «¿Cobraste …?» and «Guardar venta» stays off
  // until «Sí, guardar así» or a corrected price. Within 20 % (a rounded price, a small discount)
  // it is the warning it always was.
  const tasa = tasaDelLibro(t, rates);
  let cuadreDudoso = false;
  let cobroCorto: CobroCorto | null = null;
  if (t.pago === "contado" && tasa) {
    const aceptado = t.cuadreAceptado != null && t.cuadreAceptado === claveDeCuadre(t, total);
    // Two captures summed («Sumar los dos»): every payment has its bolívares, so what decides is
    // their sum against the total. Payment by payment, the last one would carry $0,00 for a
    // capture nobody accounted for, and say nothing.
    const todasConBs = t.pagos.length > 1 && t.pagos.every((p) => p.bs != null);
    if (todasConBs && total > 0 && !aceptado) {
      const sumaBs = t.pagos.reduce((s, p) => s + (p.bs ?? 0), 0);
      if (Math.abs(sumaBs - total * tasa) > total * tasa * DESCUADRE_QUE_PARA) {
        cuadreDudoso = true;
        faltan.push(`¿Cobraste ${fmt(total)}? Las capturas suman ${formatBs(sumaBs)}, unos ${fmt(r(sumaBs / tasa))}.`);
      }
    }
    t.pagos.forEach((p, i) => {
      if (p.bs == null) return;
      if (!(montos[i] > 0)) {
        if (!cuadreDudoso && !aceptado && p.bs > 0) {
          cuadreDudoso = true;
          faltan.push(`¿Cobraste ${fmt(total)}? La captura de ${formatBs(p.bs)} no cabe en la venta.`);
        }
        return;
      }
      if (todasConBs && cuadreDudoso) return;
      // V10c: the rate he typed for this payment, when he did; otherwise the BCV's.
      const suTasa = p.tasa != null && p.tasa > 0 ? p.tasa : tasa;
      const esperado = montos[i] * suTasa;
      const lejos = Math.abs(p.bs - esperado) > esperado * DESCUADRE_QUE_PARA;
      // Short by at least one unit of the book once rounded: the frame's own case is Bs. 252,66 on
      // Bs. 52.252,66 (0,48 %), which the old 0,5 % «✓» tolerance called a match.
      const enLibro = r(p.bs / suTasa);
      const falta = r(montos[i] - enLibro);
      if (lejos && !aceptado && p.tasa == null) {
        cuadreDudoso = true;
        faltan.push(`¿Cobraste ${fmt(montos[i])}? La captura dice ${formatBs(p.bs)}, unos ${fmt(r(p.bs / tasa))}.`);
      } else if (t.pagos.length === 1 && falta > moneyTolerance(m) && !cuadreDudoso && !aceptado) {
        // V10 (frame `2874:43155`): short of the price, within 20 %, is a question, not a warning.
        // The owner's decision of 2026-12-29 behind the frame: «no corrige solo». Not after «Sí,
        // guardar así» on a capture past 20 %: he already said those figures are right, and it stays
        // the warning it was.
        cobroCorto = { i, bs: p.bs, esperado, tasa: suTasa, propia: p.tasa != null, enLibro, falta };
        if (t.pidiendoRebaja) faltan.push(T.aCualRebaja(fmt(falta)));
        else if (t.pidiendoTasa?.i === i) faltan.push(t.pidiendoTasa.porConfirmar != null ? T.tasaLejos(formatTasa(t.pidiendoTasa.porConfirmar), formatTasa(tasa)) : T.A_QUE_TASA);
        else faltan.push(T.noCubre(elMetodo(p), p.tasa != null));
      } else if (Math.abs(p.bs - esperado) > Math.max(1, esperado * 0.005)) {
        avisos.push(`Recibiste ${formatBs(p.bs)}; a ${p.tasa != null ? "la tasa que pusiste" : "tasa BCV"} eran ${formatBs(esperado)}: ${p.bs < esperado ? "faltan" : "sobran"} ${formatBs(Math.abs(esperado - p.bs))}.`);
      }
    });
  }
  // V9: what he owes a colleague is asked before saving, never assumed either way. Left unanswered,
  // a debt he does owe would be saved nowhere and nothing would say so.
  for (const d of deudasDeTarjeta(t, usdEur)) {
    if (!d.respuesta) faltan.push(`¿Ya le pagaste los ${fmt(d.monto)} a ${d.proveedor}?`);
  }
  t.lineas.forEach((l) => {
    if (l.productId && !l.deOtroLado && l.stock != null && l.stock - l.cantidad < 0) avisos.push(`Tu inventario dice que quedan ${l.stock} de ${l.nombre}.`);
  });

  // V11: more than the price handed over is change, and the till keeps the price. Less than the price
  // is not change: said, not decided (NOT IN THE FRAMES, 2026-12-30), since it may be a fiado.
  let vuelto: Cuentas["vuelto"] = null;
  if (t.vuelto && t.pago === "contado" && t.pagos.length <= 1 && t.pagos.every((p) => p.bs == null) && total > 0) {
    const monto = r(t.vuelto.recibido - total);
    if (monto > moneyTolerance(m)) vuelto = { recibido: t.vuelto.recibido, monto, en: t.vuelto.en };
    else if (monto < -moneyTolerance(m) && t.pagos.length === 1 && !cobroCorto) {
      // Less than the price is a question, as V10's (owner's decision of 2026-12-30).
      cobroCorto = { i: 0, bs: 0, esperado: 0, tasa: 0, propia: false, enLibro: t.vuelto.recibido, falta: -monto, origen: "recibido" };
      faltan.push(t.pidiendoRebaja ? T.aCualRebaja(fmt(-monto)) : T.recibioMenos(fmt(t.vuelto.recibido), fmt(total)));
    } else if (monto < -moneyTolerance(m)) avisos.push(`Dijiste que te dio ${fmt(t.vuelto.recibido)}, menos que el total de ${fmt(total)}.`);
  }

  return { total, lineas, montos, descuadre, ganancia, pct, faltan, avisos, listo: faltan.length === 0 && total > 0, cuadreDudoso, cobroCorto, vuelto };
}

/**
 * Whether a message may be another sale (owner's decision of 2026-12-29): a capture where the card
 * has one, or a product photo where it already has a product. A first capture, or a product for a
 * card that has none, is the same sale, as D86 says (the three messages of one sale).
 */
export function puedeSerOtraVenta(t: Tarjeta, fotos: FotoDeTarjeta[], pagoLeido: PagoLeido | null): boolean {
  if (pagoLeido && t.captura) return true;
  return t.lineas.length > 0 && fotos.some((f) => f.kind === "producto");
}

/** How far a capture may be from the price, at the BCV rate, before the card asks (owner, 2026-12-29). */
export const DESCUADRE_QUE_PARA = 0.2;

/** The figures «Sí, guardar así» was given for: the total and every payment's bolívares. */
export function claveDeCuadre(t: Tarjeta, total: number): string {
  return `${t.moneda}|${total}|${t.pagos.map((p) => p.bs ?? "-").join(",")}`;
}

/**
 * A second capture for a sale that already has one (owner's decision of 2026-12-29): «Sumar los
 * dos» keeps both as two payments, each with its bolívares and its reference; «Solo …» keeps one,
 * and the photo of the other capture leaves the sale. Returns the card to add the message to, and
 * what of the message still goes in.
 *
 * Before this, the second capture replaced `captura` while the payment kept the FIRST capture's
 * bolívares (`conLaCaptura` fills only an empty one), so the ron of that day was saved with
 * Bs 1.900,00 from one capture and the reference of the other.
 */
export function juntarCapturas(
  base: Tarjeta,
  entrada: { fotos: FotoDeTarjeta[]; pagoLeido: PagoLeido },
  como: "sumar" | "vieja" | "nueva",
  rates: BolivarRates | null,
  usdEur: UsdEurDecimals,
): { base: Tarjeta; fotos: FotoDeTarjeta[]; pagoLeido: PagoLeido | null } {
  const t: Tarjeta = { ...base, lineas: base.lineas.map((l) => ({ ...l })), pagos: base.pagos.map((p) => ({ ...p })), fotos: [...base.fotos] };
  const vieja = base.captura;
  const nueva = entrada.pagoLeido;
  // The payment the old capture filled: the one holding its bolívares.
  const k = vieja && vieja.moneda === "VES" ? t.pagos.findIndex((p) => p.bs === vieja.monto) : -1;
  if (como === "vieja") {
    return { base: t, fotos: entrada.fotos.filter((f) => f.kind !== "pago"), pagoLeido: null };
  }
  if (como === "nueva") {
    t.fotos = t.fotos.filter((f) => f.kind !== "pago");
    t.captura = null;
    if (k >= 0) t.pagos[k] = { ...t.pagos[k], bs: null, ref: null };
    return { base: t, fotos: entrada.fotos, pagoLeido: nueva };
  }
  // «Sumar los dos». Every payment but the last needs its amount in the book: the old capture's is
  // its bolívares at today's rate, and the new capture's payment, last, carries the rest (D84).
  const tasa = tasaDelLibro(t, rates);
  const metodo = metodoDicho(nueva.metodo, t.moneda) ?? (nueva.moneda === "VES" ? metodoDicho("pago móvil", t.moneda) : null);
  if (!tasa || nueva.moneda !== "VES" || k < 0) {
    // Without the rate there is no amount for the first: one payment with both bolívares.
    if (k >= 0 && nueva.moneda === "VES") t.pagos[k] = { ...t.pagos[k], bs: (t.pagos[k].bs ?? 0) + nueva.monto };
    t.captura = nueva;
    t.fotos = [...t.fotos, ...entrada.fotos.filter((f) => !t.fotos.some((x) => x.path === f.path))].slice(0, MAX_FOTOS_TARJETA);
    return { base: t, fotos: [], pagoLeido: null };
  }
  t.pagos = t.pagos.map((p) => (p.monto == null && p.bs != null ? { ...p, monto: roundMoney(p.bs / tasa, t.moneda, usdEur) } : p));
  if (!t.pagos[k].ref && vieja?.referencia) t.pagos[k] = { ...t.pagos[k], ref: vieja.referencia.trim() };
  t.pagos.push({ metodo, dicho: null, monto: null, bs: nueva.monto, ref: nueva.referencia?.trim() || null });
  // The new capture becomes `captura` (its date warning, V12), its bolívares already in a payment.
  return { base: t, fotos: entrada.fotos, pagoLeido: nueva };
}

export function tasaDelLibro(t: Tarjeta, rates: BolivarRates | null): number | null {
  if (!rates) return null;
  return t.moneda === "EUR" ? rates.eur : t.moneda === "USD" ? rates.usd : null;
}

/** A fiado's abono in the book: typed in the book, or its bolívares at today's rate. */
export function montoDelAbono(t: Tarjeta, rates: BolivarRates | null, usdEur: UsdEurDecimals): number | null {
  const a = t.abono;
  if (!a) return null;
  if (a.monto != null) return roundMoney(a.monto, t.moneda, usdEur);
  const tasa = a.tasa != null && a.tasa > 0 ? a.tasa : tasaDelLibro(t, rates);
  return a.bs != null && tasa ? roundMoney(a.bs / tasa, t.moneda, usdEur) : null;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// WHAT THE CARD SAYS, row by row, in the order of the form it replaces (V1). Shared by the screen
// and by the turn's text (the grey «Versión anterior» and «Guardada» read it, and so does the search).
// ─────────────────────────────────────────────────────────────────────────────────────────────────

export type FilaDeTarjeta = { rotulo: string; valor: string; ayuda?: string; aviso?: boolean };

export function filasDeTarjeta(t: Tarjeta, c: Cuentas, usdEur: UsdEurDecimals, rates: BolivarRates | null): FilaDeTarjeta[] {
  const m = t.moneda;
  const fmt = (n: number) => formatPriceAmount(n, m, usdEur);
  const filas: FilaDeTarjeta[] = [];
  const varias = t.lineas.length > 1;
  t.lineas.forEach((l, i) => {
    const cu = c.lineas[i];
    const nombre = l.productId || l.nuevo || l.sinCrear ? l.nombre : l.dicho ? `«${l.dicho}»` : "Sin elegir";
    filas.push({
      rotulo: varias ? `Producto ${i + 1}` : "Producto",
      valor: `${nombre} × ${formatCantidad(l.cantidad)}`,
      ayuda: l.deOtroLado && (l.productId || l.nuevo)
        ? `No se descuenta de tu inventario: lo trajiste de ${proveedorDeOtroLado(l) ?? "otro lado"}.`
        : l.nuevo
        ? "No está en tu inventario: se crea al guardar."
        : l.sinCrear
          ? "Venta sin producto: no se agrega a tu inventario."
          : l.productId && l.stock != null
          ? `Del catálogo. Quedan ${formatCantidad(l.stock)}; al guardar quedarán ${formatCantidad(l.stock - l.cantidad)}.`
          : undefined,
    });
    if (l.precio != null) {
      let ayuda: string | undefined;
      // Said in bolívares: the typed figure, which is what the payment saves (2026-12-30).
      const enBs = l.precioBs != null ? `Lo dijiste en bolívares: ${formatBs(l.precioBs)}${l.cantidad !== 1 ? " c/u" : ""}, a tasa BCV` : null;
      // V17: on a layaway the catalogue's price is said once, in its notice (`fichaDice`), not here too
      // (the card said it twice until 2026-12-31).
      if (t.pago === "apartado" && l.precioDe !== "catalogo" && l.precioCatalogo != null && Math.abs(l.precio - l.precioCatalogo) > 0.000001) {
        ayuda = `${enBs ?? (l.precioDe === "foto" ? "Leído de la foto" : "Lo dijiste en el chat")}.`;
      } else if (l.precioDe !== "catalogo" && l.precioCatalogo != null && Math.abs(l.precio - l.precioCatalogo) > 0.000001) {
        const dif = l.precio - l.precioCatalogo;
        const pct = Math.round((Math.abs(dif) / l.precioCatalogo) * 100);
        ayuda = `${enBs ?? (l.precioDe === "foto" ? "Leído de la foto" : "Lo dijiste en el chat")}. En tu catálogo: ${fmt(l.precioCatalogo)} (${dif < 0 ? "rebaja" : "aumento"} de ${fmt(Math.abs(dif))}, ${dif < 0 ? "−" : "+"}${pct} %).`;
      } else if (enBs) ayuda = `${enBs}.`;
      else if (l.precioDe === "foto") ayuda = "Leído de la foto.";
      filas.push({ rotulo: varias ? `Precio ${i + 1}` : "Precio", valor: l.cantidad !== 1 ? `${fmt(l.precio)} c/u · ${fmt(cu.importe ?? 0)}` : fmt(l.precio), ayuda });
    }
  });
  if (varias) filas.push({ rotulo: "Total", valor: fmt(c.total) });

  if (t.pago === "contado") {
    if (t.pagos.length) {
      const valor = t.pagos
        .map((p, i) => `${p.metodo ? methodLabel(p.metodo, m) : (p.dicho ?? "Sin método")} ${t.pidiendoTasa?.i === i && p.bs != null ? `· ${formatBs(p.bs)}` : fmt(c.montos[i] ?? 0)}`)
        .join(" + ");
      const ayudas: string[] = [];
      const tasa = tasaDelLibro(t, rates);
      t.pagos.forEach((p, i) => {
        if (p.bs == null) return;
        // V10b: while the rate is asked, only what was received (frame `2875:43818`).
        if (t.pidiendoTasa?.i === i) {
          ayudas.push(`Recibiste ${formatBs(p.bs)}.`);
          return;
        }
        // V10c: the rate he typed, with today's BCV next to it (frame `2875:43876`).
        if (p.tasa != null && p.tasa > 0) {
          ayudas.push(`${formatBs(p.bs)} a la tasa que pusiste: ${formatTasa(p.tasa)}.${tasa ? ` BCV hoy: ${formatTasa(tasa)}.` : ""}`);
          return;
        }
        const esperado = tasa && c.montos[i] > 0 ? c.montos[i] * tasa : null;
        const cuadra = esperado != null && Math.abs(p.bs - esperado) <= Math.max(1, esperado * 0.005);
        // V10: short of the price, both figures and the difference (frame `2874:43155`).
        if (c.cobroCorto?.i === i && esperado != null && tasa) {
          ayudas.push(`Recibiste ${formatBs(p.bs)}; a tasa BCV (${formatTasa(tasa)}) eran ${formatBs(esperado)}: faltan ${formatBs(esperado - p.bs)} (${fmt(c.cobroCorto.falta)}).`);
          return;
        }
        ayudas.push(`Recibiste ${formatBs(p.bs)}${esperado != null ? `; a tasa BCV eran ${formatBs(esperado)}${cuadra ? " ✓" : ""}` : ""}.`);
      });
      if (c.vuelto) ayudas.push(fraseDelVuelto(t, c, usdEur, rates, true));
      if (c.cobroCorto?.origen === "recibido") ayudas.push(`Te dio ${fmt(c.cobroCorto.enLibro)}; faltan ${fmt(c.cobroCorto.falta)}.`);
      if (t.pagos.some((p) => p.metodo === "cashea")) ayudas.push(`Cashea te paga los ${fmt(c.montos[t.pagos.findIndex((p) => p.metodo === "cashea")])} después.`);
      filas.push({ rotulo: t.pagos.length > 1 ? "Pagos" : "Pago", valor, ayuda: ayudas.join(" ") || undefined });
    }
  } else {
    const apartado = t.pago === "apartado";
    filas.push({ rotulo: apartado ? "Apartado para" : "Fiado a", valor: t.cliente?.name ?? (t.clienteDicho ? `«${t.clienteDicho}»` : "Sin elegir") });
    // V17: the date he confirmed, or the one asked; otherwise the days of its kind.
    const plazo = t.fechaLimite
      ? `Hasta el ${fechaLarga(t.fechaLimite)}`
      : t.fechaDicha?.fecha
        ? `Hasta el ${fechaLarga(t.fechaDicha.fecha)}, por confirmar`
        : `${t.plazoDias} días`;
    filas.push({
      rotulo: apartado ? "Fecha límite" : "Plazo",
      valor: `${plazo}${t.cuotas > 1 ? ` · ${t.cuotas} cuotas` : ""}`,
      ayuda: apartado && !t.fechaLimite && !t.fechaDicha && !t.plazoDicho ? "Te propongo 30 días. Si es otra fecha, escríbemela." : undefined,
    });
    // What he paid today, saved as the sale's payment. NOT IN THE FRAMES: before 2026-12-30 the
    // card kept a fiado's capture as its abono and neither drew it nor saved it, so the client was
    // left owing the whole sale. «Me debe la diferencia» (V10) goes through here.
    const abono = montoDelAbono(t, rates, usdEur);
    if (t.abono && abono != null && abono > 0) {
      const a = t.abono;
      const queda = roundMoney(c.total - abono, m, usdEur);
      const ayudas: string[] = [];
      if (a.bs != null) ayudas.push(a.tasa != null ? `${formatBs(a.bs)} a la tasa que pusiste: ${formatTasa(a.tasa)}.` : `Recibiste ${formatBs(a.bs)}, a tasa BCV.`);
      if (queda > 0 && !apartado) ayudas.push(`Queda debiendo ${fmt(queda)}.`);
      // In a layaway every amount goes with its percentage (CLAUDE.md, «En el apartado, todo monto
      // va con su porcentaje»), from the one function both faces use.
      const pct = apartado ? ` · ${percentLabel(abono, c.total)} del total` : "";
      filas.push({ rotulo: "Abonó", valor: `${a.metodo ? methodLabel(a.metodo, m) : (a.dicho ?? "Sin método")} ${fmt(abono)}${pct}`, ayuda: ayudas.join(" ") || undefined });
    }
    if (apartado && c.total > 0) {
      const falta = roundMoney(c.total - (abono != null && abono > 0 ? abono : 0), m, usdEur);
      filas.push({ rotulo: "Falta", valor: `${fmt(falta)} · ${percentLabel(falta, c.total)} del total` });
      if (t.retencion) {
        filas.push({
          rotulo: "Si cancela",
          valor:
            t.retencion.tipo === "ninguna"
              ? "Le devuelves todo lo abonado"
              : `Retienes ${formatExactAmount(retentionAmountOfPercent(c.total, t.retencion.porcentaje, m), m, usdEur)} (${t.retencion.porcentaje} %)`,
        });
      }
    }
  }

  t.lineas.forEach((l, i) => {
    const cu = c.lineas[i];
    if (cu.costo != null) {
      const ayuda =
        l.deOtroLado && proveedorDeOtroLado(l) && l.costo != null && (l.costoDe === "chat" || l.costoDe === "ganancia")
          ? `Lo que te cobró ${proveedorDeOtroLado(l)}. Solo en esta venta.`
          : l.costoDe === "ganancia" && l.gananciaEscrita != null
          ? `Sale de la ganancia escrita (${fmt(l.gananciaEscrita)}). Solo en esta venta${l.costoCatalogo != null ? `; en tu catálogo cuesta ${fmt(l.costoCatalogo)}` : ""}.`
          : // Equal to the catalogue's (a product just created in V6's form with that cost): nothing
            // to tell apart, as the price row does.
            l.costoDe === "chat" && (l.costoCatalogo == null || Math.abs(l.costoCatalogo - cu.costo) > 0.000001)
            ? `Lo dijiste en el chat. Solo en esta venta${l.costoCatalogo != null ? `; en tu catálogo cuesta ${fmt(l.costoCatalogo)}` : ""}.`
            : undefined;
      filas.push({ rotulo: varias ? `Costo ${i + 1}` : "Costo", valor: fmt(cu.costo), ayuda });
    }
  });
  const comision = t.lineas.reduce((s, l) => s + l.comision, 0);
  if (comision > 0) filas.push({ rotulo: "Comisiones e impuestos", valor: fmt(comision), ayuda: "Se restan de la ganancia." });
  // V17: a layaway has no profit yet: Reportes counts it on the day it is delivered, so «Ganancia»
  // on its card would announce money the day's close will not show.
  if (c.ganancia != null && t.pago !== "apartado") filas.push({ rotulo: "Ganancia", valor: `${fmt(c.ganancia)}${c.pct != null ? ` · ${c.pct} % sobre el costo` : ""}` });

  const proveedores = [...new Set(t.lineas.map((l) => l.proveedor).filter((p): p is string => Boolean(p)))];
  if (proveedores.length) {
    const l = t.lineas.find((x) => x.proveedor === proveedores[0])!;
    // V9: the colleague he brought it from stays on this sale and never changes the catalogue, so
    // «Cambia el proveedor en tu catálogo» would be false. The frame draws the row with no help.
    const ayuda =
      !l.deOtroLado && (l.proveedorDe === "foto" || l.proveedorDe === "chat")
        ? `Lo entendí de lo que ${l.proveedorDe === "foto" ? "dice la foto" : "escribiste"}${l.proveedorCatalogo && l.proveedorCatalogo !== l.proveedor ? `. Cambia el proveedor en tu catálogo: hoy es ${l.proveedorCatalogo}` : ""}. Si no es el proveedor, dímelo.`
        : undefined;
    filas.push({ rotulo: "Proveedor", valor: proveedores.join(", "), ayuda });
  }
  // V9: what he said he still owes. It is saved with the sale and shown in Proveedores.
  for (const d of deudasDeTarjeta(t, usdEur)) {
    if (d.respuesta === "debe") filas.push({ rotulo: "Le debes", valor: `${fmt(d.monto)} a ${d.proveedor}`, ayuda: `Sale en Proveedores › ${d.proveedor} hasta que lo marques pagado.` });
    else if (d.respuesta === "pagada") filas.push({ rotulo: "A " + d.proveedor, valor: `Ya le pagaste los ${fmt(d.monto)}` });
  }
  if (t.pago === "contado") filas.push({ rotulo: "Cliente", valor: clienteDeContado(t) });
  if (t.nota) filas.push({ rotulo: "Nota", valor: t.nota });
  if (t.fotos.length) filas.push({ rotulo: "Fotos", valor: t.fotos.length === 1 ? "1 foto" : `${t.fotos.length} fotos` });
  return filas;
}

function formatCantidad(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toLocaleString("es-VE", { maximumFractionDigits: 3 });
}

/**
 * The card as the turn's text, one «Rótulo: valor» per line: what the grey «Versión anterior», the
 * «Guardada» card (V2, V4), the chat's search (V20) and the model's reading of a correction use.
 * The open card is drawn from the draft instead, with every row of V1.
 */
export function resumenDeTarjeta(t: Tarjeta, c: Cuentas, usdEur: UsdEurDecimals): string {
  const m = t.moneda;
  const fmt = (n: number) => formatPriceAmount(n, m, usdEur);
  const productos = t.lineas
    .map((l) => `${l.productId || l.nuevo || l.sinCrear ? l.nombre : (l.dicho ?? "Producto sin elegir")} × ${formatCantidad(l.cantidad)}`)
    .join(", ");
  const filas = [`Venta: ${productos || "Sin producto"} · ${fmt(c.total)}`];
  if (t.pago === "contado") {
    if (t.pagos.length) {
      const como = t.pagos.map((p, i) => `${p.metodo ? methodLabel(p.metodo, m) : (p.dicho ?? "Sin método")} ${fmt(c.montos[i] ?? 0)}`).join(" + ");
      filas.push(`${t.pagos.length > 1 ? "Pagos" : "Pago"}: ${como}`);
    }
  } else {
    filas.push(`${t.pago === "apartado" ? "Apartado para" : "Fiado a"}: ${t.cliente?.name ?? t.clienteDicho ?? "sin elegir"}`);
  }
  if (c.ganancia != null && t.pago !== "apartado") filas.push(`Ganancia: ${fmt(c.ganancia)}`);
  const prov = [...new Set(t.lineas.map((l) => l.proveedor).filter(Boolean))];
  if (prov.length) filas.push(`Proveedor: ${prov.join(", ")}`);
  for (const d of deudasDeTarjeta(t, usdEur)) if (d.respuesta === "debe") filas.push(`Le debes: ${fmt(d.monto)} a ${d.proveedor}`);
  if (t.nota) filas.push(`Nota: ${t.nota.replace(/\n+/g, " ")}`);
  return filas.join("\n");
}

/** Back from the text: the rows of a card that is no longer open. */
export function filasDelResumen(body: string): FilaDeTarjeta[] {
  return body
    .split("\n")
    .map((linea) => {
      const i = linea.indexOf(": ");
      return i > 0 ? { rotulo: linea.slice(0, i), valor: linea.slice(i + 2) } : null;
    })
    .filter((f): f is FilaDeTarjeta => f !== null);
}

/** What the chat draws for a card turn. Only the open one carries its full rows (V1). */
export type VistaTarjeta = {
  estado: "abierta" | "anterior" | "guardada" | "descartada";
  /** «3:42 p. m.», for «Guardada · 3:42 p. m.» (V4). */
  hora?: string | null;
  abierta?: {
    filas: FilaDeTarjeta[];
    faltan: string[];
    avisos: string[];
    listo: boolean;
    /** V10b: while the rate is asked the card shows only «Descartar» (frame `2875:43818`). */
    sinGuardar?: boolean;
    /** V13: «Venta 1 de 2», drawn with the frame's three rows instead of V1's. */
    lote?: { id: string; n: number; de: number; filas: FilaDeTarjeta[] } | null;
    /** V17: a layaway, «Así entendí el apartado» and «Guardar apartado». */
    apartado?: boolean;
  } | null;
};

/** `hoy`: the business's date, YYYY-MM-DD, for the «not today» warning of the form (D84). */
export function vistaAbierta(t: Tarjeta, usdEur: UsdEurDecimals, rates: BolivarRates | null, hoy?: string): VistaTarjeta {
  const c = cuentas(t, usdEur, rates);
  const avisos = [...c.avisos];
  if (hoy && t.captura?.fecha && t.captura.fecha !== hoy) {
    avisos.unshift(`La captura es del ${t.captura.fecha.split("-").reverse().join("/")}, no de hoy. Revisa que sea de esta venta.`);
  }
  return {
    estado: "abierta",
    abierta: {
      filas: filasDeTarjeta(t, c, usdEur, rates),
      faltan: c.faltan,
      avisos,
      listo: c.listo,
      ...(t.pidiendoTasa ? { sinGuardar: true } : {}),
      ...(t.pago === "apartado" ? { apartado: true } : {}),
      ...(t.lote ? { lote: { id: t.lote.id, n: t.lote.n, de: t.lote.de, filas: filasDelLote(t, c, usdEur, rates) } } : {}),
    },
  };
}

/**
 * V13's three rows (frame `2874:43312`): «Venta: Vans Hilary × 1 · $55,00», «Pago: Efectivo $55,00»,
 * «Cliente: María Rodríguez». A fiado says «Fiado a» instead of «Pago» and «Cliente» (NOT IN THE
 * FRAME, which draws two cash sales).
 */
export function filasDelLote(t: Tarjeta, c: Cuentas, usdEur: UsdEurDecimals, rates: BolivarRates | null = null): FilaDeTarjeta[] {
  const resumen = filasDelResumen(resumenDeTarjeta(t, c, usdEur));
  const de = (r: string) => resumen.find((f) => f.rotulo === r);
  const filas = [de("Venta"), de("Pagos") ?? de("Pago"), de("Fiado a") ?? de("Apartado para")].filter((f): f is FilaDeTarjeta => !!f);
  if (t.pago === "contado") filas.push({ rotulo: "Cliente", valor: clienteDeContado(t) });
  // V17, NOT IN V13's FRAME: a fiado or a layaway of the message shows what was paid today and, for
  // a layaway, what is left and its retention, from the full card's own rows (2026-12-31: the «Venta
  // 1 de 2» of a layaway said nothing of Ender's $20).
  if (t.pago !== "contado") {
    const completas = filasDeTarjeta(t, c, usdEur, rates);
    for (const r of ["Fecha límite", "Plazo", "Abonó", "Falta", "Si cancela"]) {
      const f = completas.find((x) => x.rotulo === r);
      if (f) filas.push({ rotulo: f.rotulo, valor: f.valor });
    }
  }
  return filas;
}

/**
 * Which open cards a new one turns grey (V2): every one, except (V13) the other cards of its own
 * message, which stay open together. A card of the message is replaced only by its own new version.
 */
export function reemplaza(nueva: VistaTarjeta, vieja: VistaTarjeta): boolean {
  const n = nueva.abierta?.lote;
  const v = vieja.abierta?.lote;
  if (!n || !v || n.id !== v.id) return true;
  return n.n === v.n;
}

/** A cash sale's client row: the name said, in quotes, while it is being asked. */
function clienteDeContado(t: Tarjeta): string {
  return t.cliente?.name ?? (t.clienteOpciones.length && t.clienteDicho ? `«${t.clienteDicho}»` : "Venta de mostrador");
}

/** Who a card of the message is for, as the chat names it: the client, or its products. */
export function quienDeLaTarjeta(t: Tarjeta): string {
  const cliente = t.cliente?.name ?? t.clienteDicho;
  if (cliente) return cliente;
  return t.lineas.map((l) => l.nombre || l.dicho || "").filter(Boolean).join(", ") || "sin producto";
}

/**
 * V13 «la gorra fue en 20» with two cards open (owner, 2026-12-30: «La que nombre»): the one card
 * whose product or client the text names, by word, forgiving spelling. Null when it names none or
 * more than one, and the chat asks.
 */
export function tarjetaNombrada<C extends { tarjeta: Tarjeta }>(abiertas: C[], texto: string): C | null {
  const del = new Set(searchWords(texto).filter((w) => w.length >= 3).map(soundOf));
  if (!del.size) return null;
  const palabrasDe = (t: Tarjeta) =>
    [...t.lineas.flatMap((l) => [l.nombre, l.dicho ?? ""]), t.cliente?.name ?? "", t.clienteDicho ?? ""]
      .flatMap((x) => searchWords(x))
      .filter((w) => w.length >= 3)
      .map(soundOf);
  const propias = abiertas.map((a) => new Set(palabrasDe(a.tarjeta)));
  // A word two cards share («vans» in both) names neither.
  const cuenta = new Map<string, number>();
  for (const p of propias) for (const w of p) cuenta.set(w, (cuenta.get(w) ?? 0) + 1);
  const nombradas = abiertas.filter((_, i) => [...propias[i]].some((w) => cuenta.get(w) === 1 && del.has(w)));
  return nombradas.length === 1 ? nombradas[0] : null;
}

/** Every line has its product (chosen, or to be created): the card can be drawn (V1). */
export function todasNombradas(t: Tarjeta): boolean {
  return t.lineas.length > 0 && t.lineas.every((l) => !sinNombrar(l));
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// WHAT THE TEXT ITSELF SAYS (2026-12-30). Read from the owner's words, not from the model: a model
// that fills «USD» for «949.000» is exactly how $949.000 got saved, and nothing would show it.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

const MARCAS_DE_MONEDA: [VentaParaTarjeta["moneda"] & string, RegExp][] = [
  ["USD", /\$|d[oó]lar|\busd\b|\bverdes?\b/i],
  ["EUR", /€|\beuros?\b|\beur\b/i],
  ["VES", MARCA_BS],
  ["COP", /\bpesos?\b|\bcop\b/i],
];

/**
 * The sale's currency as the WORDS say it. One currency written: that one, whatever the model read.
 * None written: none, so the card asks (owner's decision of 2026-12-30, «Siempre preguntar»).
 * Several: the model's, when it is one of them; it reads which amount each one goes with.
 */
export function conMonedaEscrita<V extends { moneda?: VentaParaTarjeta["moneda"]; recibidoBs?: number | null }>(venta: V | null, texto: string): V | null {
  if (!venta) return venta;
  // The bolívares of what was paid today are not the sale's currency: «le fié unas vans a Ender en
  // 70, me pagó 5.000 bs» read the whole sale in bolívares, «Precio $0,07, rebaja −100 %» (DEV,
  // 2026-12-31; owner's go-ahead «Sí, arréglalo»). With the abono read in bolívares, its clause is
  // left out, so «en 70» with nothing else written is asked like any amount with no currency.
  const leido = venta.recibidoBs != null && venta.recibidoBs > 0 ? sinElAbonoEnBs(texto) : texto;
  const escritas = MARCAS_DE_MONEDA.filter(([, re]) => re.test(leido)).map(([m]) => m);
  if (!escritas.length) return { ...venta, moneda: null };
  if (escritas.length === 1) return { ...venta, moneda: escritas[0] };
  return venta.moneda && escritas.includes(venta.moneda) ? venta : { ...venta, moneda: null };
}

/**
 * A message that asks something («¿cuántos zapatos me quedan?», «a cómo vendo el arroz»), as against
 * a bare name («Zapatos blancos») answering the chat's «¿Qué vendiste?».
 */
export function esPregunta(texto: string): boolean {
  return /[?¿]/.test(texto) || /^\s*(cu[aá]nt[oa]s?|qu[eé]|a\s+c[oó]mo|c[oó]mo|tengo|hay|quedan?|me\s+quedan?|d[oó]nde|cu[aá]l(es)?|precio\s+de)\b/i.test(texto);
}
