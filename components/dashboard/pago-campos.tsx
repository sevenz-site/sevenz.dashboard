"use client";

// THE PAYMENT FIELDS OF A SALE — «¿Cuánto paga?», the amount with its
// currency, the equivalence, the photo and the note.
//
// ===========================================================================
// WHY THIS LIVES IN ITS OWN FILE SINCE 2026-10-24
//
// It was a local `PagoSheet` inside `nueva-venta.tsx`, and the catalogue
// order's step 2/2 (frame `1564:11028`) is the same screen: the same two
// chips, the same amount in bolívares, the same BCV-forecast checkbox, the
// same equivalence. Copying it would have been six hundred lines of MONEY
// logic in two places -- the `StickyActions` failure this repo already paid
// for twice, with the rounding of a real shopkeeper's cash on the line.
//
// So the fields moved here and `PagoSheet` is now a Sheet around them. The
// only thing the two callers do not share is their frame: one is a bottom
// sheet, the other a full screen with its own «1/2 · 2/2» chrome.

import { moneyDecimals, roundMoney, tidyMoney, moneyTolerance, moneyUnit, splitMoney, widenDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState } from "react";
import { Banknote, CalendarClock, Check, ChevronDown, X } from "lucide-react";
import { IconoDeFiado } from "@/components/dashboard/iconos-de-movimiento";
import { ChipDePago } from "@/components/dashboard/chip-de-pago";
import { Button } from "@/components/ui/button";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AttachmentUploader } from "@/components/dashboard/attachment-uploader";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { CuotasSelect } from "@/components/dashboard/cuotas-select";
import { CuotasCalendario } from "@/components/dashboard/cuotas-calendario";
import { cuotaDaysError } from "@/lib/cuotas-dates";
import { PlazoPagoSelect } from "@/components/dashboard/plazo-pago-select";
import { useGroupedAmount } from "@/hooks/use-grouped-amount";
import { MetodoDePagoField } from "@/components/dashboard/metodo-de-pago-field";
import type { PaymentMethod } from "@/lib/payments/methods";
import { FALTA_METODO, mostrarCampoDeMetodo } from "@/lib/payments/required-method";
import { formatCalendarDate } from "@/lib/format";
import { DEFAULT_PLAZO_PAGO } from "@/lib/types";
import {
  formatAmountForInput,
  formatPriceAmount,
  parseMoneyInput,
  type BolivarRates,
  type PriceCurrency,
} from "@/lib/products/price";
import { MovementDescriptionField } from "@/components/dashboard/movement-description-field";
import { ColumnaDeTotalDelPie } from "@/components/dashboard/columna-de-total-del-pie";
import { AvisoDePromocion } from "@/components/dashboard/aviso-de-promocion";
import { onlyModeNote, totalPercentOff } from "@/lib/promotions/channels";
import { bolivaresEnLibro } from "@/lib/exchange-rate/monto-en-bolivares";

// CAPITALISED, UNLIKE `currencyName()` in `lib/products/price.ts`, which
// returns a lowercase word for use inside a sentence. Here it is a label on
// its own and the frames write it with a capital. Exported because
// `nueva-venta.tsx` labels its cards with the same map, and two copies would
// drift the day a currency is added.
export const NOMBRE: Partial<Record<PriceCurrency, string>> = {
  USD: "Dólares",
  EUR: "Euros",
  COP: "Pesos",
};

// ── «PAGAR» ────────────────────────────────────────────────────────────
//
// UN FORMULARIO CON DOS RAMAS — frames `1389:9222` (contado) y `1389:9296`
// (fiado o crédito). «Ambos es el mismo formulario, lo que cambia son los
// campos según si selecciona "de contado" o "fiado o crédito"» — el dueño,
// 2026-10-18.
//
// ===========================================================================
// POR QUÉ UNA MONEDA PUEDE LLEVAR LAS DOS COSAS
//
// La hoja se abre desde la tarjeta de una moneda y registra UNA de las dos, la
// que diga el chip. Pero la misma moneda admite las dos a la vez, y ese es el
// caso que el dueño describió con sus palabras el 2026-10-17: «una compra por
// 10 USD puede abonar 5 y quedar debiendo 5». Se abre la hoja dos veces —una
// de contado por 5, otra a crédito por 5— y la tarjeta enseña las dos.
//
// Por eso `PasoPago` guarda DOS huecos por moneda y no uno. Con un solo hueco,
// registrar el fiado borraría el abono que acaba de entrar en la caja.
//
// ===========================================================================
// «MONTO» Y «EQUIVALENCIA» SON LAS DOS CARAS DEL MISMO DINERO
//
// Lo que el cliente entrega y lo que entra en el libro. En un negocio
// venezolano suelen ser distintas —paga en bolívares, el libro es en dólares—
// y las dos se guardan: `entry_amount` con su moneda es lo que de verdad pasó
// de mano a mano, y es el registro más defendible en una disputa (migración
// `022`); `amount` es lo que descuenta de la venta.
//
// LA EQUIVALENCIA SE PUEDE CORREGIR A MANO, y no es un descuido del frame:
// el tendero puede aceptar unos bolívares de menos y dar la cuenta por
// cerrada. El servidor sella la tasa pero NO divide una cifra por la otra —
// hacerlo convertía una venta pagada completa en un fiado de un céntimo.
// LO QUE SE REGISTRA EN UNA MONEDA: UNA COSA, no dos.
//
// Lo tuve dos días como dos huecos —un cobro y un fiado por separado— y el
// dueño lo corrigió el 2026-10-18 con una regla que los une: «al seleccionar
// "De contado" en el input de monto se pone el monto total; si el monto se
// edita a un monto diferente al total, entonces debe seleccionarse el chip
// "Fiado o crédito"».
//
// O sea que EL CHIP NO ES UN CAMPO, ES UNA CONSECUENCIA: paga todo o no paga
// todo. `amount` es lo que entrega hoy y el resto —total menos eso— es la
// deuda, calculada, nunca tecleada aparte. Con dos huecos se podía registrar
// 5,84 de cobro y 2,03 de fiado sobre una venta de 5,84; con uno, eso es
// inexpresable.
export type Registro = {
  // Lo que entra HOY en el libro de esta moneda.
  amount: number;
  // Lo que de verdad entregaron, y en qué. `null` = en la moneda del libro.
  entryCurrency: "VES" | null;
  entryAmount: number | null;
  // Solo valen si `amount` no cubre el total. Si lo cubre, no hay fiado que
  // pactar y el servidor los ignora porque no escribe ningún cargo.
  plazo: string;
  cuotas: string;
  // The cuotas' due days typed by hand, as whole days after the fiado is written; the last is
  // the term (owner's request of 2026-12-11, see `lib/cuotas-dates.ts`). Null or absent: the
  // automatic dates. Optional so a draft saved before it reopens.
  cuotaDays?: number[] | null;
  usarPrevista: boolean;
  // El comprobante. Va a `sale_payments.photo_path` si hubo cobro, y a
  // `movements.photo_path` del cargo si quedó deuda.
  photoPath: string | null;
  description: string;
  // How the money arrived (migration 214). `null` when nothing is paid today: a fiado with no
  // money down has no method, and the field is not drawn. Optional because a catalogue order's
  // draft saved before 2026-11-17 comes back without it.
  paymentMethod?: PaymentMethod | null;
};

// LAS CUOTAS, TAL COMO LAS CALCULA LA BASE. Migración `118`: «el vencimiento
// de la cuota i es created_at + plazo_dias * i / cuotas». Aquí se repite para
// ENSEÑARLAS antes de guardar, que es lo que el frame pide — no para decidir
// nada, porque quien decide es el `check` de la migración.
//
// Se reparte en partes iguales y el resto se le suma a la ÚLTIMA: tres cuotas
// de 10 son 3,33 · 3,33 · 3,34, no tres de 3,33 que suman 9,99. Ese céntimo
// perdido es el que hace que un cliente que pagó todo siga debiendo.
//
// Split at the ledger's precision with `splitMoney`: three decimals for dollars and euros
// (owner's decision of 2026-12-17), so $10 in three is 3,333 · 3,333 · 3,334.
function calendarioDeCuotas(
  monto: number,
  plazoDias: number | null,
  cuotas: number,
  currency: PriceCurrency,
): { numero: number; vence: string | null; monto: number }[] {
  const n = Math.max(1, cuotas);
  const partes = splitMoney(monto, n, currency, widenDecimals(2, [monto]));
  const hoy = Date.now();
  return Array.from({ length: n }, (_, i) => ({
    numero: i + 1,
    vence:
      plazoDias == null
        ? null
        : new Date(hoy + (plazoDias * (i + 1) * 86400000) / n).toISOString(),
    monto: partes[i],
  }));
}

export function PagoCampos({
  etiquetaBoton,
  bolivaresTecleados = null,
  // ── EL BOTÓN, PEGADO ABAJO A 40px ─────────────────────────────────
  //
  // Encargo del dueño el 2026-10-27: *«pega el botón Pagar abajo a 40px de
  // distancia del fondo de la pantalla»*. Los 40px no se escriben aquí: los
  // pone `StickyActions`, que es el componente que ya los tiene medidos.
  //
  // ES UNA PROP Y NO EL COMPORTAMIENTO POR DEFECTO porque este componente
  // tiene DOS usos y solo uno es una pantalla:
  //
  //   · El paso `2/x` del pedido --una pantalla completa-- lo pide. Su botón
  //     estaba al final de la columna, a 160px de desplazamiento a 375x812,
  //     que es lo que el dueño vio.
  //   · El «Registrar pago» del asistente de venta vive dentro de una HOJA
  //     que ya termina abajo. Una barra pegada dentro de otra cosa pegada no
  //     añade nada y le quitaría a la hoja su propio pie.
  //
  // Y NO SON SOLO 40px: `StickyActions` se esconde con el teclado arriba.
  // Esta pantalla tiene el campo del monto, así que sin eso el botón se
  // quedaría flotando encima del teclado justo mientras se teclea el dinero
  // --el fallo que el dueño ha reportado tres veces--.
  botonPegadoAbajo = false,
  ocupado = false,
  destructivoSiFiado = false,
  avisoSiFiado,
  mostrarTotal = true,
  pideDescripcion = true,
  moneda,
  ownerId,
  total,
  rates,
  prevista,
  inicial,
  onGuardar,
  totalAFiado,
  avisoPromo = null,
  listas = null,
  etiquetaBotonAFiado,
  apartado,
  tipoInicial,
}: {
  // The layaway chip (CT-186). Absent, the sheet is exactly what it was.
  apartado?: { texto: string; onElegir: () => void };
  // Coming back from the layaway fields through «Fiado o crédito» (CT-186): with no registered
  // payment the amount would start at the total, which IS «De contado», so the chip that was
  // touched would not be the one lit. «credito» starts the field empty, as `ponerTipo` does.
  // Ignored when `inicial` is given: a registered payment says what it was.
  tipoInicial?: "contado" | "credito";
  // The button's label when the payment makes it a fiado whose total differs (frame 29).
  etiquetaBotonAFiado?: string;
  // ── WHEN A PROMOTION HOLDS ONLY DE CONTADO OR ONLY A FIADO (CT-184, migration 232) ──
  //
  // `total` is then the de-contado total and this one the a-fiado total; absent, they are the
  // same. The chip is still decided against `total` («paga todo o no paga todo»), and the
  // debt and the instalments of a fiado are computed on this one. The rule is
  // `lib/promotions/channels.ts`, the one `registrarVenta` applies.
  totalAFiado?: number;
  // The products whose discount depends on how it is paid, and their %, for the warning of
  // frames 28 and 29 («A fiado, Aceite vegetal 1 L va a su precio de siempre…»).
  avisoPromo?: { pcts: number[]; nombres: string[] } | null;
  // THE TOTALS BEFORE ANY DISCOUNT, de contado and a fiado, and every discounted line's %: the
  // footer's «Total» strikes the list total and puts its «−X%» beside it. Owner's choice of
  // 2026-12-27 («Avisar en pantalla»): the footer read «$5,00» with nothing saying it was a
  // $10 product at −50%, so touching «Apartado» (where the promotion did not reach) looked like
  // the app doubling the price. Absent (the order's pay step, whose footer has no «Total»): nothing.
  listas?: { contado: number; fiado: number; pcts: number[] } | null;
  moneda: PriceCurrency;
  // Para el subidor de la foto, que escribe en el bucket de este negocio.
  ownerId: string;
  // Lo que suma la venta en esta moneda, para la tarjeta de arriba.
  total: number;
  rates: BolivarRates | null;
  prevista: { fecha: string; usd: number; eur: number } | null;
  inicial: Registro | null;
  onGuardar: (r: Registro) => void;
  // THE TOTAL CARD AT THE TOP. The sheet needs it: it covers the whole phone,
  // so without it the figure being paid against is off-screen. The order's
  // step 2/2 does NOT, because its own frame (`1564:11028`) already opens with
  // the sealed line -- product, quantity and «Por pagar» -- and drawing both
  // would show the same amount twice, one of them with a heading the frame
  // never had.
  botonPegadoAbajo?: boolean;
  // ── EL AVISO QUE SOLO APLICA SI QUEDA DEBIENDO ──────────────────────
  //
  // Encargo del dueno el 2026-10-28: con una ficha de mala paga, al marcar
  // «Fiado o credito» sale un texto de apoyo SOBRE el boton de pagar.
  //
  // LO DIBUJA ESTE COMPONENTE Y NO QUIEN LO LLAMA, por dos razones que son
  // la misma:
  //
  //   1. **La condicion vive aqui.** «De contado» o «Fiado o credito» no es
  //      un estado del padre: lo deduce `esContado` de lo que hay escrito en
  //      el campo del monto. Exponerlo hacia fuera serian dos copias de esa
  //      cuenta, y la de fuera se quedaria atras.
  //   2. **Tiene que ir DENTRO de `StickyActions`.** `CLAUDE.md` lo tiene
  //      escrito con sus tres fechas: lo que va pegado abajo --boton, aviso,
  //      casilla, error-- entra entero, o con el teclado arriba el aviso tapa
  //      tanto como taparia el boton. La captura del 2026-10-21 era
  //      exactamente eso.
  //
  // Es un nodo y no un texto para que quien llama decida el tono y las
  // palabras sin que este fichero tenga que conocer el caso.
  avisoSiFiado?: React.ReactNode;
  // The button saves the whole sale and it is being saved: disabled meanwhile. Only the sale's
  // «Registrar pago» without cards passes it (2026-12-11), where this button ends the step.
  ocupado?: boolean;
  // RED ON A FIADO TO A MALA PAGA, as the cards' «Finalizar» was. Only where this button closes
  // the sale; the warning dialog itself is the caller's.
  destructivoSiFiado?: boolean;
  mostrarTotal?: boolean;
  /** False in a sale with no product: its description was asked in «Monto» and names the sale. */
  pideDescripcion?: boolean;
  // THE SUBMIT LABEL. The sheet in the sale wizard says «Pagar»; the full
  // screen of frame `1564:11028` says «Pagar $00.00», with the figure. One
  // prop instead of two copies of six hundred lines.
  etiquetaBoton?: string;
  // THE BOLÍVARES THE SHOPKEEPER TYPED FOR THIS TOTAL: a sale with no product typed in bolívares
  // (2026-12-17). Used only while they still convert to exactly `total`: then the amount opens
  // on them and the footer shows them, instead of a reconversion of `total` that would read
  // Bs. 10.001,87 for Bs. 10.000 typed (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ»).
  bolivaresTecleados?: number | null;
}) {
  const usdEur = useUsdEurDecimals();
  const tasa = rates ? (moneda === "EUR" ? rates.eur : rates.usd) : null;
  // Null once saldo a favor, a promotion or anything else makes `total` another figure.
  const bsDelTotal =
    bolivaresTecleados != null &&
    rates &&
    (moneda === "USD" || moneda === "EUR") &&
    bolivaresEnLibro(bolivaresTecleados, moneda, rates, usdEur) === total
      ? bolivaresTecleados
      : null;
  // THE PREVISTA'S RATE FOR THIS BOOK. Until 2026-11-29 the sheet only had the prevista's date:
  // the box was drawn and sent, but every bolívar was converted with `tasa`, today's, so ticking
  // it changed nothing on screen and the payment was sealed at today's rate (owner's report that
  // day, with a screenshot of €2,80 staying €2,80). `tasa` stays today's for the «hoy» figures;
  // what is CHARGED goes through `tasaDeCobro`, below.
  const tasaPrevista = prevista ? (moneda === "EUR" ? prevista.eur : prevista.usd) : null;

  // ── EN QUÉ MONEDA LE ENTREGAN ───────────────────────────────────────
  //
  // BOLÍVARES POR DEFECTO, por decisión del dueño el 2026-10-18: «la moneda
  // por defecto en el monto a pagar debe ser Bolívares».
  //
  // Y no es una preferencia de pantalla, es cómo se cobra de verdad en
  // Venezuela: el libro está en dólares o en euros, pero lo que pasa de mano a
  // mano son bolívares. Arrancar en la moneda del libro le pedía al tendero
  // cambiar el selector en casi todos los cobros.
  //
  // Sin tasa —un negocio colombiano— no hay bolívares que ofrecer: cae en la
  // moneda del libro y el selector no se pinta.
  const entregaInicial: "VES" | PriceCurrency = inicial
    ? inicial.entryCurrency === "VES"
      ? "VES"
      : moneda
    : tasa
      ? "VES"
      : moneda;

  // EL MONTO ARRANCA EXPRESADO EN LA MONEDA DE ENTREGA, y esto no sobra: con
  // bolívares por defecto, sembrarlo con lo que falta EN EL LIBRO abriría la
  // hoja enseñando «5,84» con la etiqueta «Bolívares» — una cifra mil veces
  // más pequeña de la que el tendero va a recibir, y perfectamente creíble.
  //
  // Y ARRANCA CON EL TOTAL, no con cero: «al seleccionar "De contado" en el
  // input de monto se pone el monto total de pago» (el dueño, 2026-10-18). Le
  // pagan todo en la mayoría de las ventas, así que el caso corriente es cero
  // teclas.
  // CÓMO SE ESCRIBE EN EL CAMPO: con separador de miles y 4 decimales como
  // mucho. Petición del dueño el 2026-10-23, al ver que la hoja se abría
  // enseñando `5760,4761499999` — el total de la venta multiplicado por la
  // tasa, con toda la cola que deja la multiplicación.
  //
  // NO ES SOLO FEO: una cifra de catorce dígitos en el campo donde el tendero
  // escribe lo que le acaban de poner en la mano no se lee como «el total», se
  // lee como que la app calculó algo raro. Y cobrar es el momento en que menos
  // margen hay para dudar.
  //
  // CUATRO DECIMALES ES LA PRECISIÓN DE LA BASE, no un recorte a ojo:
  // `unit_price` y los precios de producto son `numeric(14, 4)`. El quinto
  // dígito no se iba a guardar de ninguna forma. En bolívares, además, un
  // diezmilésimo no existe.
  const COMO_SE_ESCRIBE = { miles: true, maxDecimales: 4 } as const;

  // The whole total, in bolívares at today's rate, is what the shopkeeper already typed: «De
  // contado» puts that figure back, not a reconversion (Bs. 10.000,3894 for Bs. 10.000 typed,
  // found 2026-12-17 tapping the chip).
  const enEntrega = (enElLibro: number) =>
    entregaInicial === "VES" && bsDelTotal != null && !inicial?.usarPrevista && Math.abs(enElLibro - total) < moneyTolerance(moneda)
      ? formatAmountForInput(bsDelTotal, COMO_SE_ESCRIBE)
      : formatAmountForInput(
          entregaInicial === "VES" && tasa
            ? enElLibro * (inicial?.usarPrevista && tasaPrevista ? tasaPrevista : tasa)
            : enElLibro,
          COMO_SE_ESCRIBE,
        );

  const [monedaEntrega, setMonedaEntrega] = useState<"VES" | PriceCurrency>(
    entregaInicial,
  );
  const [monto, setMonto] = useState(() =>
    inicial?.entryAmount != null
      ? formatAmountForInput(inicial.entryAmount, COMO_SE_ESCRIBE)
      : !inicial && tipoInicial === "credito"
        ? ""
        : !inicial && bsDelTotal != null && entregaInicial === "VES"
          ? formatAmountForInput(bsDelTotal, COMO_SE_ESCRIBE)
          : enEntrega(inicial?.amount ?? total),
  );
  // ── EL CURSOR, QUE HAY QUE DEVOLVER A MANO ────────────────────────────
  //
  // El campo es controlado: React vuelve a pintar su `value` en cada tecla y
  // deja el cursor AL FINAL. Mientras el texto no cambiaba de forma eso no se
  // notaba; agrupando, cada millar que aparece lo empujaría y corregir un
  // dígito del medio sería imposible.
  //
  // Va en un `useLayoutEffect` y no en el propio `onChange` porque el valor
  // nuevo todavía no está en el DOM cuando el manejador corre: colocarlo allí
  // lo pone sobre el texto viejo y React lo pisa al repintar.
  // Todo eso lo hace `useGroupedAmount`, que nació el 2026-10-24 al llevar la
  // agrupación a los campos de dinero que faltaban: estas líneas estaban
  // copiadas en tres pantallas, idénticas, y un diff entre ellas no enseñaba
  // nada. Es la lección de `StickyActions` escrita en CLAUDE.md.
  // The cap follows the currency being typed: the business's two or three decimals in dollars and euros,
  // four in bolívares, two in pesos. A fourth decimal typed in dollars was rounded away on save.
  const { ref: refMonto, onChange: alTeclearMonto } = useGroupedAmount(
    monto,
    setMonto,
    moneyDecimals(monedaEntrega, usdEur),
  );

  const [usarPrevista, setUsarPrevista] = useState(
    inicial?.usarPrevista ?? false,
  );
  // THE RATE THE BOLÍVARES ARE CONVERTED WITH: the prevista when the box is ticked, today's
  // otherwise. One name for every conversion of what is charged (the equivalence and the
  // currency switch), so they cannot disagree with each other or with what the server seals.
  const tasaDeCobro = usarPrevista && tasaPrevista ? tasaPrevista : tasa;
  const [photoPath, setPhotoPath] = useState<string | null>(
    inicial?.photoPath ?? null,
  );
  const [plazo, setPlazo] = useState(inicial?.plazo ?? DEFAULT_PLAZO_PAGO);
  const [cuotas, setCuotasElegidas] = useState(inicial?.cuotas ?? "1");
  // Manual dates belong to one term and one number of cuotas: changing either drops them.
  const [cuotaDays, setCuotaDays] = useState<number[] | null>(inicial?.cuotaDays ?? null);
  const setCuotas = (v: string) => {
    setCuotasElegidas(v);
    setCuotaDays(null);
  };
  const [descripcion, setDescripcion] = useState(inicial?.description ?? "");
  // THE METHOD THE SHOPKEEPER PICKED, or null while he has not touched the field. While null, the
  // field shows the default for the currency being typed: Pago móvil for bolívares, Efectivo for
  // dollars or euros (owner's decision of 2026-11-17). Once he picks one, changing the currency
  // does not undo his choice: «en euro o dólares puede seleccionar pago móvil».
  const [metodoElegido, setMetodoElegido] = useState<PaymentMethod | null>(
    inicial?.paymentMethod ?? null,
  );

  // LAS DOS CIFRAS SON DOS HECHOS DISTINTOS, y la segunda se CALCULA:
  //
  //   «Monto»        lo que el cliente puso en la mano, en la moneda en que lo
  //                  puso. Va a `entry_amount` / `entry_currency`, que es el
  //                  registro más defendible en una disputa (migración `022`).
  //   «Equivalencia» lo que eso vale en el libro. Va a `amount`, y es lo que
  //                  descuenta de la venta.
  //
  // EN EL FRAME ES UNA CIFRA, NO UNA CASILLA — cambió así el 2026-10-18,
  // después de que yo la hubiera hecho editable. La versión editable permitía
  // expresar un descuento («recibo 10 y doy la cuenta por cerrada en 9,50»),
  // pero abría la puerta a que el libro y lo entregado contaran historias
  // distintas sin que nada chille. Se sigue el frame.
  const entregaEnOtraMoneda = monedaEntrega === "VES";
  // `parseMoneyInput`: a grouped field, where «12,345» is twelve (owner's decision of 2026-12-17
  // gives dollars and euros three decimals), never twelve thousand.
  const entregado = parseMoneyInput(monto) ?? 0;

  // EL CÉNTIMO QUE CONVIERTE UNA VENTA PAGADA EN UN FIADO, y por qué hay un
  // ajuste aquí: 5.756,66 Bs a 985,73 son 5,8399… que redondea a 5,84 y
  // cuadra. Pero no siempre cae así — con otras cifras la división deja 19,99
  // sobre un total de 20, y la venta nace con un fiado de 0,01 que nadie
  // entiende y nadie cobra.
  //
  // Siendo la equivalencia una cifra calculada, el tendero ya no puede
  // corregirla a mano, así que el ajuste tiene que estar aquí: si lo convertido
  // queda a un céntimo de lo que falta, se usa lo que falta. Un céntimo de
  // holgura sobre una conversión no inventa dinero; un fiado fantasma sí
  // ensucia el saldo de alguien para siempre.
  const convertido = entregaEnOtraMoneda && tasaDeCobro ? entregado / tasaDeCobro : entregado;

  // EL CÉNTIMO QUE CONVIERTE UNA VENTA PAGADA EN UN FIADO. 5.756,66 Bs a
  // 985,73 dan 5,8399… que redondea bien, pero con otras cifras la división
  // deja 19,99 sobre un total de 20 y la venta nace con un fiado de 0,01 que
  // nadie entiende y nadie cobra. Siendo la equivalencia calculada, el tendero
  // no puede corregirla, así que el ajuste está aquí.
  // The snap is one unit of the ledger and the rounding its precision: $0,001 for dollars and
  // euros since the owner's decision of 2026-12-17 (it was one cent).
  const enElLibro =
    total > 0 && Math.abs(convertido - total) <= moneyUnit(moneda, usdEur)
      ? total
      : roundMoney(convertido, moneda, usdEur);

  // ── EL CHIP NO SE ELIGE: SE DEDUCE DEL MONTO ──────────────────────
  //
  // Regla del dueño, 2026-10-18: «al seleccionar "De contado" en el input de
  // monto se pone el monto total de pago; si el monto se edita a un monto
  // diferente al total, entonces debe seleccionarse el chip "Fiado o
  // crédito"».
  //
  // Así que no hay un estado `tipo` que pueda discrepar de la cifra: paga todo
  // o no paga todo, y el chip lo dice. Es lo que hace imposible el caso que el
  // dueño vio en una captura —«Cobrado €5,84 · Fiado €2,03» sobre una venta de
  // 5,84— porque ya no hay dos cifras que puedan sumarse de más.
  const esContado = Math.abs(enElLibro - total) <= moneyTolerance(moneda);
  const deMas = enElLibro - total > moneyTolerance(moneda);
  // WHAT THIS CURRENCY ADDS UP TO with the payment as it stands: de contado, `total`; a fiado,
  // the a-fiado total when a promotion makes them differ.
  const aFiado = totalAFiado ?? total;
  const totalVigente = esContado ? total : aFiado;
  const difiere = Math.abs(aFiado - total) > moneyTolerance(moneda);
  // A discount only a fiado, paid whole today: `registrarVenta` refuses it, so the button too.
  const fiadoSinDeuda = !esContado && difiere && aFiado < total && enElLibro >= aFiado - moneyTolerance(moneda);

  // ── CERO ENTREGADO ES UNA VENTA VÁLIDA: ES UN FIADO ENTERO ──────────
  //
  // Era `enElLibro > 0 && entregado > 0 && !deMas` hasta el 2026-10-19, y con
  // eso UNA VENTA 100 % FIADA NO SE PODÍA REGISTRAR. `entregado` es lo que el
  // cliente paga en el acto, así que al pulsar «Fiado o crédito» —que vacía el
  // campo— valía 0 y el botón «Pagar» no se habilitaba nunca. Y el paso 3 no
  // deja avanzar sin decidir esa tarjeta, así que las dos puertas quedaban
  // cerradas a la vez y la venta no tenía salida: el tendero solo podía
  // inventarse un abono que el cliente no hizo, o abandonarla.
  //
  // FIAR ES EL PRODUCTO, así que esto bloqueaba el caso corriente —«llévatelo
  // y me pagas el viernes»— mientras el abono parcial, que es el menos
  // frecuente, sí funcionaba. Medido en dev el 2026-10-19: campo vacío,
  // deshabilitado; con un 0 escrito, deshabilitado; con 5 de 7,50, habilitado.
  //
  // Y EL SERVIDOR SIEMPRE LO ADMITIÓ. `registrarVenta` guarda una venta con
  // `pagos: []` sin protestar — `qa/venta-accion.mjs` lo prueba en varios
  // casos. Era solo la pantalla, que es la misma forma del fallo de las cuotas
  // del 2026-10-16: la acción lista y el formulario no.
  //
  // POR QUÉ NO HABÍA QUE PROTEGER UN ESTADO «SIN TOCAR», que es para lo que
  // parecía estar `entregado > 0`: el campo NACE con el total entero (ver
  // `useState` de `monto` más arriba), así que el diálogo abre ya en «De
  // contado». Llegar a cero exige un acto deliberado — pulsar el chip de
  // crédito, o vaciar con la X. No hay ambigüedad que defender.
  //
  // `>= 0` Y NO SOLO `!deMas`: `parseAmount` devuelve el número tal cual, así
  // que un «-5» escrito a mano pasaría como un pago negativo. Esa puerta se
  // queda cerrada.
  // Dates typed by hand that cannot be saved hold the button; the table says why.
  const fechasMal = !esContado && cuotaDays != null && cuotaDaysError(cuotaDays, Number(cuotas) || 1) != null;
  const listo = enElLibro >= 0 && !deMas && !fiadoSinDeuda && !fechasMal;

  // NO MONEY TODAY, NO METHOD: a fiado with nothing paid has nothing that arrived.
  const hayCobro = enElLibro > 0;
  // THE FIELD IS SHOWN FROM WHAT WAS TYPED, the method is SENT from what is booked.
  // Owner's request of 2026-11-26: with «Fiado o crédito» and any amount above zero, the
  // method field shows, as with «De contado». It used to follow `hayCobro`, so an amount
  // in bolívares worth less than a cent (Bs. 1 is $0.0011, booked as $0.00) hid it, which
  // is what he saw. Asked that day what to do with such an amount, he chose to show the
  // method anyway. What is saved does not change: with $0.00 booked there is no payment
  // row, so no method is sent, exactly as before (the 100 % fiado path the server has
  // always accepted).
  const pideMetodo = entregado > 0;
  // EMPTY UNTIL CHOSEN (2026-11-26, see `lib/payments/methods.ts`). A draft that already carries
  // one (the order's payment step reopened) keeps it.
  const metodo: PaymentMethod | null = metodoElegido;
  const [faltaMetodo, setFaltaMetodo] = useState(false);

  // ── «¿CÓMO PAGA?» STARTS WITH NOTHING CHOSEN, AND IS REQUIRED ─────────────────────────────
  //
  // Owner's rule of 2026-12-17, with frame `2711:27100` drawing the three chips empty: «las
  // opciones de ¿Cómo paga? están todas deseleccionadas por defecto y es obligatorio seleccionar
  // una, sino selecciona se marcan en rojo igual a input de método de pago». Until then the chip
  // was only the consequence of the amount (see `esContado`), so the screen opened with «De
  // contado» lit and one tap saved a cash sale nobody had decided on.
  //
  // WHAT DID NOT CHANGE: the amount still opens with the total (the frame draws it filled), and
  // once a chip is chosen the lit one still follows the amount, so the case `esContado` prevents
  // («Cobrado €5,84 · Fiado €2,03» on a 5,84 sale) stays impossible. A payment reopened to be
  // changed (`inicial`), or a chip touched on the layaway's fields (`tipoInicial`), already says
  // how it is paid, and opens chosen.
  const [tipoElegido, setTipoElegido] = useState(inicial != null || tipoInicial != null);
  const [faltaTipo, setFaltaTipo] = useState(false);
  // THE CREDIT BRANCH ONLY ONCE «Fiado o crédito» IS CHOSEN: an amount typed under the total
  // with no chip lit would otherwise open the term and installments under a question nobody
  // answered.
  const conCredito = tipoElegido && !esContado;

  const plazoDias =
    plazo && plazo !== "sin_especificar" && Number.isFinite(Number(plazo))
      ? Number(plazo)
      : null;
  // LO QUE QUEDARÁ DEBIENDO, que es sobre lo que se reparten las cuotas.
  const debe = tidyMoney(totalVigente - enElLibro, moneda);
  const calendario = esContado
    ? []
    : calendarioDeCuotas(debe, plazoDias, Number(cuotas) || 1, moneda);
  // Manual dates only count while their table is on screen: a fiado with a term and more than
  // one cuota. Anything else sends the automatic dates, as before.
  const conFechasAMano = !esContado && plazoDias != null && calendario.length > 1 && cuotaDays != null;

  // TOCAR UN CHIP ES ESCRIBIR EN EL MONTO, porque el chip es la consecuencia.
  //
  // «De contado» pone el total: es la regla del dueño, y el caso corriente.
  // «Fiado o crédito» VACÍA el campo para que escriba lo que de verdad le
  // dieron — dejarlo con el total sería un chip que dice «no paga todo» sobre
  // una cifra que es todo, y el propio chip saltaría de vuelta.
  function ponerTipo(siguiente: "contado" | "credito") {
    setTipoElegido(true);
    setFaltaTipo(false);
    if (siguiente === "contado") {
      // IN THE CURRENCY AND AT THE RATE ON SCREEN NOW, not the ones the screen opened with. Until
      // 2026-12-18 it used the opening ones: switched to dollars, «De contado» wrote the total's
      // bolívares as dollars ($2.728,234 on a $2,900 sale), and with the prevista ticked it wrote
      // today's bolívares, which at that rate fall short and turn a cash sale into a fiado.
      // The total goes in whole: cut to the business's two decimals, one of $0,125 would be $0,13.
      setMonto(
        monedaEntrega !== "VES"
          ? formatAmountForInput(total, COMO_SE_ESCRIBE)
          : usarPrevista && tasaPrevista
            ? formatAmountForInput(total * tasaPrevista, COMO_SE_ESCRIBE)
            : formatAmountForInput(bsDelTotal ?? (tasa ? total * tasa : total), COMO_SE_ESCRIBE),
      );
      return;
    }
    if (esContado) setMonto("");
  }

  // THE BOLÍVARES OF THE FOOTER'S «TOTAL»: as typed, while they are the whole total; otherwise at
  // the rate being charged. With the prevista ticked that is not today's, so no «hoy»: at today's
  // rate a sale paid in full read «Total Bs. 1.223» beside «Paga ahora Bs. 1.240».
  const conPrevista = usarPrevista && tasaPrevista != null && entregaEnOtraMoneda;
  const totalTecleado = !conPrevista && bsDelTotal != null && Math.abs(totalVigente - total) <= moneyTolerance(moneda);
  const tasaDelPie = conPrevista ? tasaPrevista : tasa;
  const bsDelTotalDelPie = totalTecleado ? bsDelTotal : tasaDelPie ? totalVigente * tasaDelPie : null;
  const totalSinHoy = totalTecleado || conPrevista;
  // «PAGA AHORA» IS THE TOTAL'S OWN FIGURE when it is the whole total: the app wrote those
  // bolívares, nobody typed them, so they say «hoy» as the total does. Anything else typed in
  // bolívares is shown as typed.
  const pagaElTotal = entregaEnOtraMoneda
    ? bsDelTotalDelPie != null && Math.abs(entregado - bsDelTotalDelPie) < 0.0001
    : enElLibro === totalVigente;

  // The list total of the way being paid, only when it is above what is charged.
  const listaDeModo = listas ? (esContado ? listas.contado : listas.fiado) : null;
  const listaDelPie =
    listaDeModo != null && listaDeModo > totalVigente + moneyTolerance(moneda) ? listaDeModo : null;

  // THE WARNING OF FRAMES 28 AND 29 (approved 2026-11-28): the total changed because the
  // discount does not hold for this way of paying, and it names what lost it.
  const nombres = avisoPromo?.nombres ?? [];
  const lista = nombres.length > 1 ? `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}` : (nombres[0] ?? "");
  const va = nombres.length > 1 ? "van" : "va";
  const avisoDeModo =
    tipoElegido && avisoPromo && difiere && nombres.length > 0
      ? !esContado && aFiado > total
        ? {
            titulo: onlyModeNote("cash", avisoPromo.pcts).replace(/\.$/, ""),
            texto: `A fiado, ${lista} ${va} a su precio de siempre: el total pasa de ${formatPriceAmount(total, moneda, usdEur)} a ${formatPriceAmount(aFiado, moneda, usdEur)}.`,
          }
        : esContado && total > aFiado
          ? {
              titulo: onlyModeNote("credit", avisoPromo.pcts).replace(/\.$/, ""),
              texto: `De contado, ${lista} ${va} a su precio de siempre: el total es ${formatPriceAmount(total, moneda, usdEur)}.`,
            }
          : null
      : null;

  return (
    <div className="flex flex-col gap-5">
      {avisoDeModo ? <AvisoDePromocion titulo={avisoDeModo.titulo} texto={avisoDeModo.texto} /> : null}
      {/* «TOTAL A FIAR» (frame 29): where the total card is off -- the order's pay step, whose
          card above shows the de-contado total --, a fiado whose total changed says its own. */}
      {!mostrarTotal && difiere && conCredito ? (
        <div className="flex items-center justify-between gap-2 rounded-[10px] border px-4 py-3">
          <span className="text-sm text-muted-foreground">Total a fiar</span>
          <span className="text-base font-semibold tabular-nums">{formatPriceAmount(aFiado, moneda, usdEur)}</span>
        </div>
      ) : null}
      {/* THE TOTAL MOVED TO THE FOOTER, beside the button (frame `2711:27100`, 2026-12-17). It
          was a card here, above the payment, since 2026-10-18. `mostrarTotal` still decides
          whether it is drawn: the order's pay step keeps it off, its page draws its own. */}

      {/* «¿CÓMO PAGA?», A CARD OF ITS OWN (frame `2711:27100`). It was «¿Cuánto paga?», inside
          one card with the amount under a «Detalles de pago» heading, until 2026-12-17. */}
      <div id={`pago-tipo-${moneda}`} className="flex flex-col gap-2 rounded-[10px] border p-4">
        <p className="text-base font-semibold">¿Cómo paga?</p>
        <div role="group" aria-label="¿Cómo paga?" className="flex flex-wrap gap-2">
          {[
            { valor: "contado" as const, texto: "De contado", Icono: Check },
            { valor: "credito" as const, texto: "Fiado o crédito", Icono: IconoDeFiado },
          ].map(({ valor, texto, Icono }) => (
            // `ChipDePago` since 2026-12-17: these two were a hand copy of it, so the red of a
            // missing choice would have reached only the third.
            <ChipDePago
              key={valor}
              texto={texto}
              activo={tipoElegido && (valor === "contado") === esContado}
              invalido={faltaTipo}
              onClick={() => ponerTipo(valor)}
            >
              {/* EL GLIFO DE CADA CHIP: un visto para el contado y la libreta del fiado para el
                  crédito, en rojo porque es el que deja deuda. ERA UN PORCENTAJE hasta el
                  2026-10-29, cuando el dueño unificó el icono del fiado en toda la app (ver
                  `iconos-de-movimiento.tsx`). The frame of 2026-12-17 draws them black; the
                  colours are that earlier decision, kept. */}
              <Icono
                className={`size-4 shrink-0 ${valor === "credito" ? "text-destructive" : "text-money-in"}`}
                aria-hidden="true"
              />
            </ChipDePago>
          ))}
          {/* THE THIRD CHIP, «Apartado» / «Plan separe» (CT-186, frame 1). Only where the caller
              passes it. It is never active here: touching it swaps these fields for
              `LayawayPaymentFields`, which draws it on. */}
          {apartado ? (
            <ChipDePago texto={apartado.texto} activo={false} invalido={faltaTipo} onClick={apartado.onElegir}>
              <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
            </ChipDePago>
          ) : null}
        </div>
        {faltaTipo ? (
          <p role="alert" className="text-xs text-destructive">
            Selecciona cómo paga.
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 rounded-[10px] border p-4">
          <div className="flex flex-col gap-1">
            {/* «ABONO» WITH «FIADO O CRÉDITO» CHOSEN, «Monto» otherwise. Owner's request of
                2026-12-27: «el label "Monto" en fiado o crédito cambiarlo por "Abono"». It is the
                chip's own condition (`conCredito`), so the label and the lit chip never disagree:
                typing the whole total flips both to «De contado». */}
            <Label htmlFor="pago-monto" className="text-base leading-6 font-semibold">
              {conCredito ? "Abono" : "Monto"}
            </Label>
            <div className="flex items-start gap-1">
              {/* LA «X» PARA VACIARLO DE UN TOQUE, a petición del dueño el
                      2026-10-18.

                      POR QUÉ HACE FALTA AQUÍ Y NO EN OTROS CAMPOS: este llega
                      RELLENO —con el total de la venta cuando se elige «De
                      contado»— y lo normal es querer otra cifra. Sin esto hay
                      que borrar dígito a dígito con el teclado numérico
                      abierto, que es donde «20000» tarda cinco toques en
                      desaparecer.

                      `onMouseDown` con `preventDefault` para no robarle el foco
                      al campo: sin eso el teclado del teléfono se cierra al
                      tocar la cruz y hay que volver a abrirlo para escribir. */}
              <div className="relative min-w-0 flex-1">
                <Input
                  id="pago-monto"
                  ref={refMonto}
                  className={monto ? "pr-9" : undefined}
                  inputMode="decimal"
                  value={monto}
                  // SE AGRUPA MIENTRAS SE TECLEA, a petición del dueño el
                  // 2026-10-23. El hook le pasa el valor ANTERIOR además
                  // del nuevo, y no es un capricho de la firma: tecleando
                  // `12345`, al llegar el `5` el texto crudo es `1.2345`,
                  // que leído solo no se distingue de «uno coma dos tres
                  // cuatro cinco».
                  onChange={alTeclearMonto}
                  placeholder="00"
                />
                {monto ? (
                  <button
                    type="button"
                    aria-label="Borrar el monto"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setMonto("")}
                    className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              {/* EL SELECTOR SOLO CON TASA. Sin ella no hay bolívares que
                      ofrecer, y un desplegable de una sola opción no decide
                      nada. */}
              {/* EN LAS DOS RAMAS. Lo tenía solo en el contado y los dos
                      frames lo dibujan igual: un fiado pactado en bolívares es
                      tan posible como un cobro en bolívares, y la deuda se
                      guarda convertida al libro exactamente igual. */}
              {/* EL DESPLEGABLE DEL DESIGN SYSTEM, NO EL NATIVO.
                      Instrucción del dueño el 2026-10-23 con la captura: un
                      `<select>` abre la rueda gris del sistema operativo —otra
                      tipografía, otros colores, otro radio— en medio de una
                      pantalla que es toda de la app.

                      ES EL MISMO MONTAJE QUE `abono-monto.tsx`, a propósito y
                      no por copiar: botón `outline` de 40px con la bandera, el
                      nombre y el chevron, y los ítems con su bandera. Los dos
                      campos preguntan lo mismo —«¿en qué moneda te lo
                      entregan?»— en dos flujos distintos, así que tienen que
                      verse iguales. Si a uno hay que cambiarle algo, al otro
                      también. */}
              {tasa ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-9 shrink-0 gap-2"
                      aria-label="Moneda que te entrega"
                    >
                      <CurrencyFlagIcon
                        currency={monedaEntrega === "VES" ? "VES" : moneda}
                        className="size-4 shrink-0"
                      />
                      <span className="text-xs">
                        {monedaEntrega === "VES"
                          ? "Bolívares"
                          : (NOMBRE[moneda] ?? moneda)}
                      </span>
                      <ChevronDown
                        className="size-4 shrink-0 opacity-60"
                        aria-hidden="true"
                      />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {([moneda, "VES"] as const).map((opcion) => (
                      <DropdownMenuItem
                        key={opcion}
                        onSelect={() => {
                          const siguiente = opcion as "VES" | PriceCurrency;
                          if (siguiente === monedaEntrega || !tasa) return;
                          // SE REEXPRESA LA CIFRA AL CAMBIAR. Dejar
                          // 5.756,66 rotulado «Dólares» no sería un fallo
                          // silencioso —el tope de la venta lo frena— pero
                          // sí un susto, y obliga a reteclear lo que la
                          // app ya sabe convertir.
                          // LA SEGUNDA PUERTA AL MISMO CAMPO, y la que más
                          // decimales suelta: dividir entre la tasa deja
                          // cola casi siempre. Si esta se quedara sin
                          // `COMO_SE_ESCRIBE`, el campo se vería bien al
                          // abrir y se ensuciaría al tocar el desplegable
                          // — que es peor que verse mal desde el principio.
                          const actual = parseMoneyInput(monto) ?? 0;
                          const t = tasaDeCobro ?? tasa;
                          setMonto(
                            formatAmountForInput(
                              siguiente === "VES"
                                ? actual * t
                                : actual / t,
                              // The target currency's decimals: three in dollars and euros
                              // since 2026-12-17, four in bolívares.
                              { miles: true, maxDecimales: moneyDecimals(siguiente, usdEur) },
                            ),
                          );
                          setMonedaEntrega(siguiente);
                        }}
                      >
                        <CurrencyFlagIcon
                          currency={opcion === "VES" ? "VES" : moneda}
                          className="size-4 shrink-0"
                        />
                        {opcion === "VES"
                          ? "Bolívares"
                          : (NOMBRE[moneda] ?? moneda)}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </div>

          {entregaEnOtraMoneda ? (
            <p className="text-xs leading-4 text-muted-foreground">
              Un pago parcial queda guardado en {NOMBRE[moneda] ?? moneda} a la
              tasa equivalente.
            </p>
          ) : null}

          {/* LA PREVISTA SOLO SI EXISTE, y solo si hay algo que convertir.
                  Es una CASILLA y no una cifra: el navegador no manda ningún
                  número, solo pide que se use la tasa que el servidor ya tiene
                  guardada. */}
          {prevista && entregaEnOtraMoneda ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox
                checked={usarPrevista}
                onCheckedChange={(v) => {
                  const marcada = v === true;
                  // THE FULL TOTAL FOLLOWS THE RATE; A FIGURE THE SHOPKEEPER CHOSE DOES NOT. The
                  // sheet opens with the whole total already in bolívares, at today's rate. Left
                  // alone, ticking the box would turn that cash sale into a fiado of a few cents
                  // (the same bolívares buy less at the prevista), which nobody asked for. So when
                  // the field still holds the whole total at the rate in use, it is re-expressed
                  // at the new one and the sale stays de contado. Any other figure was decided by
                  // the shopkeeper and is kept as typed: only its equivalence changes («SIEMPRE
                  // MANDA EL MONTO QUE TECLEÓ EL TENDERO»).
                  const antes = usarPrevista && tasaPrevista ? tasaPrevista : tasa;
                  const despues = marcada && tasaPrevista ? tasaPrevista : tasa;
                  const actual = parseMoneyInput(monto);
                  // `total`, the figure the field opens with, and not `totalVigente`, which
                  // already depends on the chip this very amount decides.
                  if (antes && despues && actual != null && total > 0
                    && Math.abs(actual - total * antes) < 0.005) {
                    setMonto(formatAmountForInput(total * despues, COMO_SE_ESCRIBE));
                  }
                  setUsarPrevista(marcada);
                }}
              />
              Aplicar tasa BCV prevista para el {formatCalendarDate(prevista.fecha)}
            </label>
          ) : null}

          {/* LA EQUIVALENCIA, SIEMPRE VISIBLE Y SIEMPRE CALCULADA. Es lo
                  que va a quedar escrito en el libro, así que se enseña grande
                  y en verde —`money-in`, el token con el que esta app pinta el
                  dinero que entra; el frame la fija en #176349—. No se puede
                  teclear: ver el comentario de `enElLibro`. */}
          <div className="flex items-center justify-between gap-2 py-2">
            <span className="flex flex-col justify-center gap-[3px]">
              <span className="text-xs font-medium">Equivalencia</span>
              <span className="text-xl font-semibold tabular-nums text-money-in">
                {formatPriceAmount(enElLibro, moneda, usdEur)}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-xs">
              {NOMBRE[moneda] ?? moneda}
              <CurrencyFlagIcon currency={moneda} className="size-4" />
            </span>
          </div>

          {deMas ? (
            <p className="text-xs text-destructive">
              No puedes cobrar más de {formatPriceAmount(total, moneda, usdEur)}.
            </p>
          ) : null}
          {fiadoSinDeuda ? (
            <p className="text-xs text-destructive">
              Ese descuento es solo para ventas a fiado: tiene que quedar algo por pagar. Si paga todo hoy, son{" "}
              {formatPriceAmount(total, moneda, usdEur)} de contado.
            </p>
          ) : null}
        </div>
      </div>

      {/* «MÉTODO DE PAGO», under the amount it describes (owner's request of 2026-11-17). Only
          when something is paid today: a fiado with nothing down has no method to ask for. */}
      {pideMetodo ? (
        <MetodoDePagoField
          id={`pago-metodo-${moneda}`}
          bookCurrency={moneda}
          value={metodo}
          onValueChange={(m) => {
            setMetodoElegido(m);
            setFaltaMetodo(false);
          }}
          error={faltaMetodo && !metodo ? FALTA_METODO : null}
        />
      ) : null}

      {/* ── LA RAMA DEL CRÉDITO ────────────────────────────────────── */}
      {conCredito ? (
        <>
          <PlazoPagoSelect
            value={plazo}
            onValueChange={(v) => {
              setPlazo(v);
              setCuotaDays(null);
              // Sin plazo no hay nada que repartir, así que las cuotas
              // vuelven a pago único — el `check` de la `118` lo exige, y
              // si no, el campo se esconde con un número dentro que nadie
              // acaba de decidir.
              if (v === "" || v === "sin_especificar") setCuotas("1");
            }}
          />
          <CuotasSelect
            value={cuotas}
            onValueChange={setCuotas}
            plazoDias={plazoDias}
          />

          {/* EL CALENDARIO, que es lo que convierte «3 cuotas en 30 días»
                  en algo que el tendero puede repetirle a su cliente. Se pinta
                  solo cuando hay plazo: sin fecha, una tabla de vencimientos
                  son tres rayas. */}
          {plazoDias != null && calendario.length > 1 ? (
            <CuotasCalendario
              monto={debe}
              moneda={moneda}
              plazoDias={plazoDias}
              cuotas={calendario.length}
              dias={cuotaDays}
              onDiasChange={setCuotaDays}
              idPrefix={`pago-${moneda}`}
            />
          ) : null}
        </>
      ) : null}

      {/* FOTO (OPCIONAL) — está en los DOS frames y se me había quedado
              fuera entera; lo corrigió el dueño el 2026-10-18.

              `AttachmentUploader` es el mismo que usa el comprobante de un
              movimiento: ya resuelve subir desde la galería o abrir la cámara
              en un teléfono, y sube al bucket que la ficha del movimiento lee.
              Rehacerlo aquí habría sido copiar esa lógica para que un día una
              de las dos deje de abrir la cámara. */}
      <div className="flex flex-col gap-2">
        <Label>Foto (opcional)</Label>
        <AttachmentUploader
          ownerId={ownerId}
          value={photoPath}
          onChange={setPhotoPath}
        />
      </div>

      {pideDescripcion ? (
        <div className="flex flex-col gap-1">
          <MovementDescriptionField id="pago-nota" value={descripcion} onChange={setDescripcion} />
        </div>
      ) : null}

      <Pie pegado={botonPegadoAbajo}>
        {/* ENCIMA DEL BOTON Y DENTRO DEL PIE. Fuera del pie se quedaria
            arriba, lejos del dedo y del momento en que se decide; y en una
            pantalla que se desplaza, directamente fuera de la vista. */}
        {conCredito && avisoSiFiado ? avisoSiFiado : null}
        {/* «TOTAL» AND «PAGA AHORA» OVER THE BUTTON. Owner's request of 2026-12-18: «debe mostrar
            el total de la venta y el monto que se va a abonar en el momento, sea pago total,
            abono o fiado también en ambas monedas». Two figures do not fit beside a button at
            375px, so it went under them, full width; from frame `2711:27100` (2026-12-17) until
            then the total alone sat beside it. The total is the one this payment adds up to
            (`totalVigente`: a fiado with a promotion for cash only shows its own). The order's pay
            step has its total in the page and in its button's label, and keeps the button alone. */}
        <div className="flex flex-col gap-3">
          {mostrarTotal ? (
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <ColumnaDeTotalDelPie
                className="min-w-fit"
                totales={[
                  {
                    currency: moneda,
                    amount: totalVigente,
                    bolivares: bsDelTotalDelPie,
                    bsSinHoy: totalSinHoy,
                    antes: listaDelPie != null ? formatPriceAmount(listaDelPie, moneda, usdEur) : null,
                    pct: listaDelPie != null ? totalPercentOff(totalVigente, listaDelPie, listas?.pcts ?? []) : null,
                  },
                ]}
              />
              <ColumnaDeTotalDelPie
                className="min-w-fit"
                etiqueta="Paga ahora"
                dineroQueEntra
                totales={[
                  {
                    currency: moneda,
                    amount: enElLibro,
                    bolivares: pagaElTotal
                      ? bsDelTotalDelPie
                      : entregaEnOtraMoneda
                        ? entregado
                        : tasa
                          ? enElLibro * tasa
                          : null,
                    bsSinHoy: pagaElTotal ? totalSinHoy : entregaEnOtraMoneda,
                  },
                ]}
              />
            </div>
          ) : null}
          <Button
            type="button"
            className="h-10 w-full"
            variant={destructivoSiFiado && conCredito ? "destructive" : undefined}
            disabled={!listo || ocupado}
            onClick={() => {
              // THE TWO REQUIRED CHOICES, BOTH MARKED AT ONCE, and the screen goes to the first:
              // the chips sit above the method. The method is required wherever it shows
              // (2026-11-26): any amount above zero, also one worth $0.00.
              const faltaElTipo = !tipoElegido;
              const faltaElMetodo = pideMetodo && !metodo;
              if (faltaElTipo || faltaElMetodo) {
                setFaltaTipo(faltaElTipo);
                setFaltaMetodo(faltaElMetodo);
                mostrarCampoDeMetodo(faltaElTipo ? `pago-tipo-${moneda}` : `pago-metodo-${moneda}`);
                return;
              }
              onGuardar({
                // LO QUE ENTRA HOY EN EL LIBRO. Lo que falte hasta el total es
                // la deuda, y la calcula el servidor: aquí no se teclea.
                amount: roundMoney(enElLibro, moneda, usdEur),
                entryCurrency: entregaEnOtraMoneda ? "VES" : null,
                // LO ENTREGADO SE GUARDA SIEMPRE, no solo en bolívares. Con la
                // misma moneda coincide con `amount` salvo por el ajuste del
                // céntimo; en bolívares es la única constancia de cuántos
                // cambiaron de mano, que es para lo que existe `entry_amount`
                // desde la migración `022` — una tasa se revisa, un billete
                // contado no.
                entryAmount: entregado,
                // EL PLAZO Y LAS CUOTAS VIAJAN SIEMPRE y el servidor los ignora
                // cuando no hay deuda que pactar, porque entonces no escribe
                // ningún cargo. Limpiarlos aquí según el chip obligaría a
                // volver a elegirlos si el tendero baja el monto y lo sube.
                // With dates typed by hand the term is the last one (owner: «el plazo pasa a ser el
                // día 40»), and the days travel with it.
                plazo: conFechasAMano && cuotaDays ? String(cuotaDays[cuotaDays.length - 1]) : plazo,
                cuotas,
                cuotaDays: conFechasAMano ? cuotaDays : null,
                // ONLY WHILE THE BOX IS ON SCREEN. Ticked and then the currency switched back to the
                // book's, the box disappears but the state stays true; sent anyway, it would seal the
                // fiado left over at the prevista with nothing on screen saying so.
                usarPrevista: usarPrevista && prevista != null && entregaEnOtraMoneda,
                photoPath,
                description: descripcion.trim(),
                paymentMethod: hayCobro ? metodo : null,
              });
            }}
          >
            {mostrarTotal ? <Banknote className="size-6" aria-hidden="true" /> : null}
            {(conCredito && difiere && etiquetaBotonAFiado) || etiquetaBoton || "Pagar"}
          </Button>
        </div>
      </Pie>
    </div>
  );
}

// ── EL PIE: `StickyActions` O NADA, Y NUNCA SUS CLASES COPIADAS ───────
//
// Un envoltorio de tres líneas en vez de un `botonPegadoAbajo ? <Sticky…>`
// repetido alrededor del botón: con el ternario habría que escribir el botón
// dos veces, y dos copias de un botón que escribe dinero es exactamente la
// clase de duplicado que este fichero nació para quitar.
//
// SIN PEGAR DEVUELVE A SUS HIJOS TAL CUAL, no un `<div>` vacío: dentro de la
// hoja del asistente de venta, un contenedor de más rompería el `gap` de la
// columna que lo envuelve.
function Pie({
  pegado,
  children,
}: {
  pegado: boolean;
  children: React.ReactNode;
}) {
  if (!pegado) return <>{children}</>;
  return <StickyActions>{children}</StickyActions>;
}
