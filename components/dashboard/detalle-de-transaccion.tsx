import { tidyMoney, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import { NotaYFotosDeLaVenta } from "@/components/dashboard/nota-y-fotos-de-la-venta";
import type { NotaYFotos } from "@/lib/sales/nota-y-fotos";
import Image from "next/image";
import Link from "next/link";
import { MetodoDePagoFila } from "@/components/dashboard/metodo-de-pago-fila";
import { ChevronRight } from "lucide-react";
import { EyeOff, ImageOff } from "lucide-react";
import { IconoDeAbono, IconoDeFiado } from "@/components/dashboard/iconos-de-movimiento";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ChipDeEstado } from "@/components/dashboard/chip-de-estado";
import { Fila, Grupo, NOMBRE_DE_MONEDA, TARJETA, TITULO_DE_SECCION } from "@/components/dashboard/detail-rows";
import { CuotasTable, FilaDeCuotas } from "@/components/dashboard/cuotas-table";
import {
  ProductosDelMovimiento,
  type NumerosDeLinea,
} from "@/components/dashboard/productos-del-movimiento";
import type { ProductoDeLaLinea } from "@/components/dashboard/foto-de-la-linea";
import type { ProductOrigin } from "@/lib/product-origin";
import type { FiadoAbierto } from "@/components/dashboard/tarjeta-de-fiado";
import { TarjetaDeAbono, type AbonoDirigido } from "@/components/dashboard/tarjeta-de-abono";
import { PaymentSummary, type PaymentLine } from "@/components/dashboard/payment-summary";
import { FilaDeTotal } from "@/components/dashboard/fila-de-total";
import { FilasDeGanancia } from "@/components/dashboard/filas-de-ganancia";
import type { TotalDeMoneda } from "@/lib/reports/transaction-profit";
import { formatBs, conHoy } from "@/lib/exchange-rate/format";
import { formatPlazoDias } from "@/lib/format";
import { Fecha } from "@/components/fecha";
import { formatLedgerAmount, type LedgerDisplay } from "@/lib/exchange-rate/movement-display";
import type { SaleLineRow } from "@/lib/sale-lines";
import type { ReturnMenuContext } from "@/components/dashboard/producto-mas-menu";
import { estadosDelFiado, pagadoDelFiado } from "@/lib/estado-del-plazo";
import type { LedgerCurrency, MovementCurrencyCode, MovementType } from "@/lib/types";

// EL CUERPO DEL DETALLE DE UNA TRANSACCIÓN — frames `1465:18349` (abono) y
// `1463:18100` (fiado).
//
// ===========================================================================
// ERA UN DIÁLOGO Y AHORA ES UNA PANTALLA
//
// El dueño entregó los dos frames como pantallas completas —con su barra de
// volver y su «⋮»— y durante un día siguieron siendo un diálogo porque yo
// decidí por mi cuenta que el cambio de contenido se podía hacer sin mover el
// contenedor. Él lo reportó: *«¿por qué los detalles de las transacciones
// siguen siendo dialogs si te pasé pantallas?»*. Queda escrito porque el fallo
// no fue de maquetación: fue decidir solo algo que no me tocaba decidir.
//
// LO QUE EL CAMBIO COMPRA, además de parecerse al frame: una transacción pasa
// a tener dirección propia. Se puede recargar, volver a ella con el teléfono
// en la mano para enseñársela al cliente, o mandarla por un enlace — y desde
// la tarjeta «Abonó a» se puede navegar al fiado que pagó, que dentro de un
// diálogo obligaba a intercambiar su contenido.
//
// ===========================================================================
// UN SOLO CUERPO PARA LAS DOS SUPERFICIES
//
// Lo pintan la pantalla del dueño (`/transacciones/[id]`) y la del cliente
// (`/s/[token]/t/[id]`). Lo que cambia entre ellas no es el cuerpo: es qué
// datos llegan —el cliente no ve la nota del dueño ni los productos— y qué
// acciones hay arriba, que las pone cada página.
//
// ES UN COMPONENTE DE SERVIDOR, sin estado. Todo lo interactivo —el menú, la
// confirmación de borrado, el compartir— vive en la cabecera de cada página.
export type DatosDelDetalle = {
  /** Decimals for dollars and euros: the sale's, the layaway's or the business's own. */
  usdEur: UsdEurDecimals;
  type: MovementType;
  amount: number;
  // El libro al que pertenece (USD/EUR), o `null` en un negocio colombiano.
  currency: LedgerCurrency | null;
  description: string | null;
  // How an abono's money arrived (migration 214). Both faces pass it: owner's decision of
  // 2026-11-17, the client sees it as the owner does. Absent or null, the row is not drawn:
  // a payment recorded before that day has no method, and «—» would read as «none».
  paymentMethod?: string | null;
  // La nota interna. La pantalla del cliente NO la pasa — ni podría:
  // `get_shared_balance` no la devuelve.
  ownerNote?: string | null;
  /**
   * The sale's note and photos from the assistant's form (MS-58). ONLY the owner's page passes
   * it: the client's link never sees them (D36).
   */
  notaYFotos?: NotaYFotos | null;
  plazoDias: number | null;
  cuotas: number | null;
  cuotaDays?: number[] | null;
  // THE OLD DEBT A NEW CLIENT IS BORN WITH -- frame `1894:15287`, the
  // owner's request of 2026-10-31. Its type reads «Deuda antigua», it has no
  // products and no «Abonos relacionados». (Its «Cuotas —» row is no longer
  // its own: every fiado with no plazo draws one since the same day.)
  // Marked in the database (migration 167), never inferred from «no sale»:
  // every fiado typed before the sale flow has no sale either.
  deudaAntigua?: boolean;
  productos?: SaleLineRow[];
  // THE «⋮» OF EACH PRODUCT (migration 185). Only the owner's page passes it,
  // and only for a fiado that came from a sale.
  devolucion?: ReturnMenuContext | null;
  // ── EL COSTO, LA GANANCIA Y LA HOJA DEL PRODUCTO ──────────────────
  //
  // Encargo del dueño del 2026-12-10. SOLO LAS PASA SU CARA: este componente
  // lo monta también la del cliente, y sin estas props el costo no existe de
  // ese lado -- ni en la carga RSC, que es donde se leería aunque no se
  // pintara. El peor caso si se relaja: el cliente abre su enlace y ve el
  // margen del negocio, sin que nada se vea raro.
  numerosDeLinea?: Record<string, NumerosDeLinea> | null;
  fichasDeProducto?: Record<string, ProductoDeLaLinea> | null;
  /** Where a link to a product's sheet should return to (`lib/product-origin.ts`). Owner only. */
  desdeLaTransaccion?: ProductOrigin | null;
  // De la VENTA ENTERA y por moneda, no del libro que esta ficha enseña: lo
  // eligió el dueño ese día (*«ambas monedas si la venta incluyó ambas
  // monedas»*). Una por moneda presente.
  //
  // SIN FORMATEAR, A PROPÓSITO: las dibuja `FilasDeGanancia`, que es también
  // quien las formatea y quien decide su rótulo. Cuando esta pantalla recibía
  // la cifra ya hecha, el mapeo vivía en la página y la pantalla de contado se
  // quedó sin él. Ver el comentario de ese componente.
  gananciaTotal?: TotalDeMoneda[] | null;
  // The part of a sale settled with saldo a favor: nothing is owed on it, and
  // the row says why.
  pagadoConSaldo?: boolean;
  createdAt: string;
  // «TOTAL POR COBRAR»: what the BOOK owed in this currency right AFTER this
  // transaction -- its `running_balance`, the same figure as the «Por cobrar»
  // foot of its row in the history. Owner's decision of 2026-11-03, asked
  // with an old fiado on the table: «La de su tarjeta del historial». For the
  // newest transaction it is also the main «Por cobrar» card. For an abono
  // split into several lines, the balance after the LAST one.
  runningBalance: number;
  balanceLabel?: string;
  // «TOTAL» under a fiado's products: what THIS fiado still owes. It was the
  // value of «Total por cobrar» from 2026-10-20 to 2026-11-03 (see the
  // owner's page for why it was moved there); the owner kept the figure and
  // gave it its own row. `null`/absent draws no row.
  pendienteDelFiado?: number | null;
  // `undefined` quita la fila entera; `null` dibuja el hueco de «sin foto».
  photoUrl?: string | null;
  entryCurrency?: MovementCurrencyCode | null;
  entryAmount?: number | null;
  exchangeRateUsed?: number | null;
  ledger?: LedgerDisplay | null;
  // El fiado al que fue este abono, si fue a uno. Ver `TarjetaDeFiado`.
  fiadoAplicado?: FiadoAbierto | null;
  // SU FIADO EXISTIÓ Y SE BORRÓ. Distinto de `fiadoAplicado = null`, que
  // significa «nunca apuntó a ninguno»: los cientos de abonos anteriores a la
  // migración `126`, que la cola FIFO repartió sobre el saldo total.
  //
  // SIN ESTA DISTINCIÓN LA FICHA MENTÍA. Un abono cuyo fiado se borró caía en
  // el mismo sitio que aquellos y decía «Abonó a: Repartidos al saldo total»,
  // que es falso: ese abono se dirigió a un fiado concreto, y lo que pasó es
  // que ese fiado ya no está. Encontrado el 2026-10-23 siguiendo el 404 que
  // reportó el dueño.
  fiadoBorrado?: boolean;
  // A dónde lleva esa tarjeta. Cada superficie tiene su ruta.
  hrefDelFiado?: string | null;
  // Ver `mostrarPendiente` en `TarjetaDeFiado`.
  // EL ABONO PARCIAL QUE SE HIZO AL REGISTRAR EL FIADO, que es lo que el
  // frame llama «Abonó» en un cargo. Respuesta del dueño el 2026-10-20,
  // preguntado: *«Abonó corresponde al abono parcial que hizo al registrar el
  // fiado, sino hizo abono (= 0) al realizar el fiado entonces el valor de ese
  // campo será = 0 y se mostrará en 0»*.
  //
  // CERO SE DIBUJA, no se esconde: esa fue la instrucción literal. Una fila
  // ausente y una fila en cero contestan cosas distintas — la primera deja al
  // tendero sin saber si se abonó algo y no se guardó.
  //
  // Sale de `sale_payments` de la venta que originó el cargo: la migración
  // `124` escribe el movimiento por LO QUE QUEDA, nunca por el total, así que
  // lo pagado en el momento no está en `movements` y hay que ir a buscarlo.
  abonoInicial?: number | null;
  // LOS BOLÍVARES QUE SE TECLEARON AL COMPRAR, si se pagó así. Mandan sobre
  // la conversión: regla crítica del 2026-10-24. `null` cuando no se tecleó
  // en bolívares, o cuando los pagos de ese libro mezclan formas y no hay una
  // cifra tecleada que describa la suma.
  abonoInicialBs?: number | null;
  // LOS ABONOS DIRIGIDOS A ESTE FIADO, el reflejo de `fiadoAplicado`. Encargo
  // del dueño el 2026-10-20: *«Detalle de los fiados también deben mostrar la
  // lista de lo que se ha abonado (mismo patrón como abono muestra los
  // fiados)»*.
  //
  // CADA UNO TRAE SU `href` YA RESUELTO y no se pasa una función que lo
  // construya: este es un componente de cliente, y una función no cruza desde
  // un componente de servidor. Es la misma razón por la que `hrefDelFiado` es
  // una cadena y no un callback.
  //
  // Vacío NO es lo mismo que ausente: una lista vacía dibuja «Todavía sin
  // abonos», que es una respuesta; `undefined` es para una superficie que no
  // puede contestar la pregunta y entonces no la plantea.
  abonosRecibidos?: AbonoDirigido[];
  // CÓMO SE LLEGA A LA FICHA DE UN ABONO desde esta pantalla. Lo trae quien
  // monta el componente porque las dos vistas tienen rutas distintas:
  // `/transacciones/<id>` en la del tendero y `/s/<token>/t/<id>` en la del
  // cliente. `null` deja las tarjetas sin enlace, como estaban.
  hrefDeUnAbono?: ((movementId: string) => string) | null;
  // ── LAS LÍNEAS DE UN ABONO, TODAS ───────────────────────────────────
  //
  // Encargo del dueño el 2026-10-30 (screen «Abono V9», `1864:15646`): un
  // abono repartido es UNA transacción y su ficha enseña el reparto entero.
  // Con esto, un abono se dibuja con `PaymentSummary` —que explica qué cambió
  // y por qué— en vez del resumen en caja de `1580:11677`. Un abono sin
  // repartir llega con una sola línea.
  //
  // OPCIONAL a propósito: sin él, la ficha de un abono se dibuja como hasta
  // hoy, que es lo que pasa en cualquier superficie que todavía no lo mande.
  lineasDelAbono?: PaymentLine[];
  // ── ¿ESTA PANTALLA PUEDE EDITAR? ────────────────────────────────────
  //
  // `false` en la del CLIENTE. Lo reportó el dueño el 2026-10-21: sus
  // tarjetas de abono enseñaban el «⋮» con «Editar abono» y «Eliminar
  // abono». El detalle entero está en `tarjeta-de-abono.tsx`, incluido por
  // qué es obligatoria y no tiene valor por defecto.
  // `conAcciones` SE FUE EL 2026-10-24: lo único que encendía era el «⋮» de
  // las filas de abono, y esas filas ya no lo llevan — sus acciones viven en
  // la ficha del propio abono. La vista del cliente deja de tener que
  // acordarse de apagar nada, porque no hay nada que apagar.
};

export function DetalleDeTransaccion({
  usdEur,
  type,
  amount,
  currency = null,
  description,
  paymentMethod = null,
  ownerNote = null,
  notaYFotos = null,
  plazoDias,
  cuotas,
  cuotaDays = null,
  deudaAntigua = false,
  productos = [],
  devolucion = null,
  numerosDeLinea = null,
  fichasDeProducto = null,
  desdeLaTransaccion = null,
  gananciaTotal = null,
  pagadoConSaldo = false,
  createdAt,
  runningBalance,
  balanceLabel = "Total por cobrar",
  pendienteDelFiado = null,
  photoUrl,
  entryCurrency = null,
  entryAmount = null,
  exchangeRateUsed = null,
  ledger = null,
  fiadoAplicado = null,
  fiadoBorrado = false,
  hrefDelFiado = null,
  abonoInicial = null,
  abonoInicialBs = null,
  abonosRecibidos,
  hrefDeUnAbono = null,
  lineasDelAbono,
}: DatosDelDetalle) {
  // EL ABONO CON SU REPARTO, frame V9. Cuando es así, dos cosas de esta ficha
  // no se dibujan: el resumen en caja y el grupo de plazo y cuotas, que era el
  // de UN fiado. Ver `PaymentSummary`.
  const conReparto = type === "payment" && lineasDelAbono != null && lineasDelAbono.length > 0;
  const ledgerAmount = formatLedgerAmount(amount, currency, ledger, usdEur);
// ── UN SALDO A FAVOR NO SE ESCRIBE CON UN MENOS ────────────────────
  //
  // Reportado por el dueño el 2026-10-23, con la captura de un abono antiguo:
  // «Total por cobrar −$178.00» en verde, y debajo «Bs. −157.748,42». Dos
  // signos menos bajo un rótulo que dice «por cobrar».
  //
  // EL NÚMERO ERA CORRECTO Y LA PANTALLA MENTÍA IGUAL: el cliente tiene 178
  // dólares A FAVOR —pagó de más— y eso en la base es un saldo negativo. Pero
  // «por cobrar −178» no se lee como «te sobran 178»; se lee como un error de
  // la app, o peor, como una deuda con el signo al revés.
  //
  // LA CIFRA VA EN ABSOLUTO Y LO QUE EXPLICA EL SIGNO ES EL CHIP, que es lo
  // que el dueño pidió: *«pongámosle el chip "A favor" debajo de la
  // equivalencia»*. El verde se queda, y ahora dice lo mismo que el chip en
  // vez de contradecir al rótulo.
  const aFavor = runningBalance < 0;
  const balance = formatLedgerAmount(Math.abs(runningBalance), currency, ledger, usdEur);

  // En qué moneda se escribió este movimiento. Solo tiene sentido en un negocio
  // que lleva divisas; en uno colombiano hay una sola moneda y decirlo sería
  // responder una pregunta que nadie se hace.
  const monedaRegistrada: MovementCurrencyCode | null = currency ? (entryCurrency ?? currency) : null;

  // `monto`, `monedaDelMonto` y `equivalente` se fueron el 2026-10-24 con el
  // rediseño del resumen (frame `1580:11677`): la fila «Abonó» pasó a enseñar
  // la cifra del LIBRO arriba y los bolívares debajo, que es justo al revés
  // de lo que esas tres variables servían. Lo que las sustituye —y por qué
  // invertirlo solo se pudo hacer hoy— está en `bolivaresDelAbono`.

  // EL MISMO RÓTULO QUE LA FILA DEL HISTORIAL: «Fiado · lo que se llevó».
  // Los productos de su venta si los trae, lo que el tendero escribió si no,
  // y «Fiado» a secas cuando no hay ninguno de los dos — que sigue siendo
  // cierto.
  const tituloDelFiado = (() => {
    if (!fiadoAplicado) return "Fiado";
    const detalle =
      fiadoAplicado.productos.length > 0
        ? fiadoAplicado.productos.join(", ")
        : (fiadoAplicado.descripcion ?? "");
    return detalle ? `Fiado · ${detalle}` : "Fiado";
  })();

  // ── LOS BOLÍVARES DE ESTE ABONO: LOS TECLEADOS, SI LOS HAY ──────────
  //
  // Regla crítica del 2026-10-24 («siempre manda el monto que tecleó el
  // tendero»): si pagó en bolívares, esa es su cifra y se repite tal cual.
  // Solo cuando no la hay se convierte con la tasa que el abono selló — que
  // es la única forma de dar bolívares de un abono tecleado en divisa.
  const bolivaresDelAbono =
    monedaRegistrada === "VES" && entryAmount != null
      ? formatBs(entryAmount)
      : exchangeRateUsed != null && currency
        ? formatBs(amount * exchangeRateUsed)
        : null;

  // ── CÓMO LLEGÓ ESTE ABONO: DENTRO DEL PLAZO O PASADO ────────────────
  //
  // Del fiado que pagó y con la MISMA función que pinta los chips de la lista
  // de arriba, para que el mismo abono no salga «Dentro del plazo» en una
  // pantalla y «Plazo vencido» en la otra.
  //
  // Se le pasa este abono como único de la lista: lo que se juzga es su
  // fecha contra el plazo del fiado, y los demás abonos no cambian eso.
  const estadoDeEsteAbono =
    type === "payment" && fiadoAplicado && fiadoAplicado.plazoDias != null
      ? (estadosDelFiado({
          createdAt: fiadoAplicado.fecha,
          plazoDias: fiadoAplicado.plazoDias,
          cuotas: fiadoAplicado.cuotas ?? 1,
          cuotaDays: fiadoAplicado.cuotaDays ?? null,
          amount: fiadoAplicado.amount,
          abonos: [{ fecha: createdAt, amount }],
          // A directed abono lives in its fiado's book, so this movement's currency is the
          // fiado's: three decimals in dollars and euros (owner's decision of 2026-12-17).
          currency,
        }).abonos[0] ?? null)
      : null;

  // EL ACUERDO: de un fiado, el suyo; de un abono dirigido, el del fiado que
  // pagó. Un abono nunca tuvo plazo propio —son columnas del cargo y la
  // restricción de la base las rechaza en otra cosa— así que esto rellena tres
  // filas que en un abono salían vacías. Y la tabla de cuotas se cuenta desde
  // la fecha del FIADO: los vencimientos se pactaron el día de la compra.
  const acuerdo = fiadoAplicado
    ? {
        plazoDias: fiadoAplicado.plazoDias,
        cuotas: fiadoAplicado.cuotas,
        cuotaDays: fiadoAplicado.cuotaDays ?? null,
        desde: fiadoAplicado.fecha,
        importe: fiadoAplicado.amount,
        // FROM AN ABONO, THE FIADO IT PAID, AS IT STANDS TODAY. Until 2026-11-22 this was zero
        // and the table drew every cuota unpaid, so an abono that settled cuota 1 showed it
        // «Vencida». `pending` comes with `fiadoAplicado` on both sides (owner and client).
        pagado: pagadoDelFiado(fiadoAplicado.amount, fiadoAplicado.pending, currency),
      }
    : {
        plazoDias,
        cuotas,
        cuotaDays,
        desde: createdAt,
        importe: amount,
        // THE FIADO'S OWN STATE, from what it still owes (`pagadoDelFiado`, owner's decision of
        // 2026-11-22). NOT the payment at the sale: the fiado is stored for what was left after
        // it, so it pays no cuota. Without `pending` (client's view before migration 132) it
        // falls back to the directed payments, the best this screen can say.
        pagado:
          pendienteDelFiado != null
            ? pagadoDelFiado(amount, pendienteDelFiado, currency)
            : (abonosRecibidos ?? []).reduce((suma, a) => suma + a.amount, 0),
      };

  // ── EL CHIP DE CADA ABONO ────────────────────────────────────────────
  //
  // Mide el estado de LA CUOTA QUE ESE ABONO CUBRIÓ, no el del fiado entero.
  // Es la respuesta del dueño el 2026-10-20, preguntada antes de construirlo
  // porque había dos lecturas: *«El chip mide el estado de la cuota que
  // cubrió, si está en el plazo de la fecha de la cuota que se estableció en
  // la sección de cuotas»*.
  //
  // Sin cuotas pactadas no hay ninguna fecha intermedia contra la que juzgar,
  // así que cada abono se mide contra el plazo entero: eso es un fiado de una
  // sola cuota, que es lo que se le pasa.
  // ── LOS ABONOS, DE MÁS ANTIGUO A MÁS NUEVO ──────────────────────────
  //
  // Instrucción del dueño el 2026-10-21: *«organiza las cards de abonos en el
  // detalle de los fiados en lectura descendente, es decir, la más antigua
  // arriba y la más nueva abajo. Incluyendo la del abono al día de la
  // compra»*. La del día de la compra es la primera por definición: se pagó
  // en el mismo acto de comprar, así que nada la precede.
  //
  // Y ESE ORDEN ARREGLA ADEMÁS UN CRUCE QUE NO SE VEÍA. `estadosDelFiado`
  // ordena los abonos ascendente por dentro para recorrerlos, y devuelve sus
  // estados EN ESE ORDEN. La consulta los traía descendente, así que
  // `estadoDeCadaAbono[i]` emparejaba el chip del abono más viejo con la
  // tarjeta del más nuevo. Con dos abonos «Dentro del plazo» —el caso de la
  // captura del dueño— no se distingue; el día que uno venza y otro no, los
  // dos chips salen cambiados. Ordenar aquí hace que el índice signifique lo
  // mismo en los dos sitios.
  const abonosEnOrden = [...(abonosRecibidos ?? [])].sort((a, b) =>
    a.fecha.localeCompare(b.fecha),
  );

  const estadoDeCadaAbono =
    type === "charge" && plazoDias != null && abonosRecibidos
      ? estadosDelFiado({
          createdAt,
          plazoDias,
          cuotas: cuotas ?? 1,
          cuotaDays,
          amount,
          // WITHOUT the payment at the sale in front, since 2026-11-22: it pays no cuota (see
          // `pagadoDelFiado`), and putting it first pushed every abono's chip one cuota later.
          abonos: abonosEnOrden.map((a) => ({ fecha: a.fecha, amount: a.amount })),
          currency,
        }).abonos
      : [];

  // FECHA Y TIPO VAN DENTRO DE LA PRIMERA TARJETA, bajo el titulo del
  // resumen -- el orden del frame `2625:26686` que el dueno ajusto el
  // 2026-12-11 («Ficha de transaccion: casos layout segemntado»). Estaban
  // sueltos encima de la tarjeta desde el 2026-11-04.
  //
  // EN UNA VARIABLE Y NO ESCRITO DOS VECES: un abono repartido dibuja
  // `PaymentSummary` en lugar de esta tarjeta, y las dos ramas necesitan
  // estas dos filas. Copiarlas es justo como se separan dos pantallas que
  // tienen que decir lo mismo.
  const fechaYTipo = (
    <>
      <Fila nombre="Fecha"><Fecha iso={createdAt} /></Fila>
      {/* «TIPO» GOES UNDER «FECHA» ON EVERY TRANSACTION, owner's decision of
          2026-11-04 (frame «Abono V10», `2013:22646`). Frame V9 had moved it
          inside the abono's summary, so the abono read differently from the
          fiado. */}
      <Fila nombre="Tipo">
        <span className="inline-flex items-center gap-1.5">
          {type === "payment" ? "Abono" : deudaAntigua ? "Deuda antigua" : "Fiado / Crédito"}
          {/* EL «%» DEL ABONO Y LA FLECHA DEL FIADO, como los frames. El
              abono llevaba una flecha hacia abajo hasta el 2026-10-19, y era
              la misma familia que la del fiado: dos flechas opuestas se
              distinguen mirándolas, no de un vistazo. Es el mismo par que ya
              usa la hoja de «Registrar». */}
          {type === "charge" ? (
            <IconoDeFiado className="size-4 text-destructive" aria-hidden />
          ) : (
            // AZUL Y NO VERDE, por instrucción del dueño el 2026-10-20.
            //
            // THE ABONO IS GREEN AGAIN since 2026-10-21, by the owner's
            // decision, and this icon follows the rest of the app. It was
            // blue for three days, between his 2026-10-18 decision and this
            // one; before that it was the old `text-money-in` green.
            //
            // `emerald-700` AND NOT THE `emerald-600` IT USED TO BE: that
            // one measured 3,65:1 against white, under the 4,5:1 floor in
            // `DESIGN-SYSTEM.md`. Restoring the previous green literally
            // would bring back a contrast defect that had always been
            // there. The 700 gives 5,36:1.
            <IconoDeAbono className="size-4 text-emerald-700 dark:text-emerald-400" aria-hidden />
          )}
        </span>
      </Fila>
      {/* AQUÍ ESTUVO «Moneda registrada», retirada el 2026-10-20 a petición
          del dueño: *«Campo moneda registrada no va, eliminalo»*.

          POR QUÉ ESTABA, para quien se plantee devolverla: decía en qué
          moneda se tecleó el movimiento, que en un negocio venezolano puede
          no ser la del libro —se escribe en bolívares y se guarda en
          dólares—. Esa pregunta la siguen contestando las dos filas que
          quedan dentro del resumen: «Tasa del día» y «Equivalencia», que
          solo aparecen cuando hubo conversión, y ahora también la bandera
          pegada al monto. O sea que no se pierde el dato, se deja de decir
          dos veces.

          `monedaRegistrada` NO se borra: lo siguen usando `monto` y
          `equivalente` para decidir si enseñan bolívares o divisa. */}
    </>
  );

  return (
    <dl className="flex flex-col gap-4">

      {conReparto ? (
        <PaymentSummary usdEur={usdEur}
          createdAt={createdAt}
          currency={currency}
          ledger={ledger}
          lines={lineasDelAbono}
          saldoDelLibro={runningBalance}
          encabezado={<Grupo>{fechaYTipo}</Grupo>}
        />
      ) : (
      /* LA TARJETA DEL RESUMEN. El frame la dibuja con su marco y su título:
          «Resumen de abono» cuando es un pago, «Resumen de compra en X» cuando
          es un fiado. */
      <>
      <div className={`${TARJETA} gap-1.5`}>
        <p className={`py-2 ${TITULO_DE_SECCION}`}>
          {/* LOS DOS NOMBRAN SU LIBRO desde el 2026-10-24 — frame
              `1580:11677` dice «Resumen de abono en Dólares». Con dos libros
              abiertos, «Resumen de abono» a secas no dice de cuál habla, y es
              lo primero que hay que saber para leer las cifras de debajo. */}
          {`Resumen de ${type === "payment" ? "abono" : "compra"}${
            currency ? ` en ${NOMBRE_DE_MONEDA[currency]}` : ""
          }`}
        </p>

        {/* FECHA Y TIPO, bajo el título -- orden del frame `2625:26686`. */}
        <Grupo>{fechaYTipo}</Grupo>

        {/* A QUÉ FIADO FUE ESTE ABONO. Pedido del dueño el 2026-10-19: *«dentro
            del resumen del abono se debe mostrar el card del fiado al que se le
            abonó, al seleccionar el card se debe abrir el detalle de ese
            fiado»*. Es la MISMA tarjeta de la pantalla 1/3. */}
        {/* NOTHING WAS BOUGHT IN AN OLD DEBT, so no products -- the frame
            drops them. It has no sale anyway; the guard says it on purpose. */}
        {productos.length > 0 && !deudaAntigua ? (
          <ProductosDelMovimiento
            productos={productos}
            formatearMonto={(n) => formatLedgerAmount(n, currency, ledger, usdEur).primary}
            devolucion={devolucion}
            numeros={numerosDeLinea}
            fichas={fichasDeProducto}
            desde={desdeLaTransaccion}
          />
        ) : null}

        {/* ── «GANANCIA» DE LA VENTA, POR MONEDA ───────────────────────
            Encargo del dueño del 2026-12-10, y su decisión sobre el alcance:
            *«Ganancia total de la venta entera por libro/moneda. Muestra solo
            la moneda de la venta, ambas monedas si la venta incluyó ambas
            monedas»*.

            VA DEBAJO DE LOS PRODUCTOS Y ANTES DE «TOTAL», porque es la suma
            de lo que está justo encima. «Total» habla de lo que el cliente
            debe; esto, de lo que le quedó al negocio: dos cifras distintas
            que no se pueden confundir si están rotuladas y seguidas.

            UNA FILA POR MONEDA Y NUNCA UNA SUMA: dólares y euros son dos
            libros, la regla de toda la app.

            CONSECUENCIA QUE EL DUEÑO ELIGIÓ SABIÉNDOLA: en un fiado en euros
            nacido de una venta mixta, aquí sale también la fila en dólares,
            que no es del libro que esta ficha enseña. */}
        {/* EL DIBUJO Y LOS RÓTULOS VIVEN EN `FilasDeGanancia`, no aquí: es un
            valor que sale en más de una pantalla, y escribirlo suelto dentro de
            este componente es justo lo que dejó la pantalla de contado sin él
            durante seis días. Lo que se queda aquí es DÓNDE va, que sí es
            propio de esta ficha. */}
        <FilasDeGanancia totales={gananciaTotal} ledger={ledger} usdEur={usdEur} />

        {/* «TOTAL», RIGHT UNDER THE PRODUCTS -- owner's request of
            2026-11-03: what this fiado still owes, which «Total por cobrar»
            showed until that day. Drawn in every fiado, products or not: a
            fiado typed by hand or an old debt still owes something, and
            hiding the row there would hide the figure. */}
        {type === "charge" && pendienteDelFiado != null ? (
          (() => {
            const t = formatLedgerAmount(pendienteDelFiado, currency, ledger, usdEur);
            return (
              <FilaDeTotal
                rotulo="Total"
                cifra={t.primary}
                bolivares={t.secondary ? conHoy(t.secondary) : null}
                moneda={currency}
                tono={pendienteDelFiado > moneyTolerance(currency) ? "debe" : "neutro"}
              />
            );
          })()
        ) : null}

        {/* «Abonó» — UNA SOLA SECCIÓN, CON TARJETAS O CON CIFRA.
            Frames `1463:18100` (nodo `1463:18127`), `1465:18349` (nodo
            `1465:18372`) y `1479:9456` (nodo `1479:9479`).

            LOS TRES FRAMES TIENEN UN SOLO «Abonó», y eso es lo que decide la
            forma de este bloque. Estuvo dos veces --el rótulo de la lista y la
            fila del importe-- y se leía como un error de la app.

              · ABONO: la cifra es lo que se pagó, el monto del movimiento.
              · FIADO CON ABONOS DIRIGIDOS: las tarjetas, sin cifra. El frame
                `1479:9456` deja el rótulo solo y pone las tarjetas debajo.
              · FIADO SIN ABONOS DIRIGIDOS: la cifra del abono parcial que se
                hizo AL REGISTRARLO, y CERO SE DIBUJA -- instrucción del dueño
                el 2026-10-20: *«será = 0 y se mostrará en 0»*. El frame
                `1463:18100` enseña ahí un importe, no un texto.

            NO HAY FILA «Monto» EN NINGÚN FRAME: el importe del fiado no se
            repite, porque lo que queda vivo es «Total por cobrar».
            Since 2026-11-03 what the fiado still owes is the «Total» row
            under the products, and «Total por cobrar» is the book's. */}
        {/* «Abonos» EN TODO FIADO, tenga abonos dirigidos o no. Hasta el
            2026-10-21 esta sección solo salía si había alguno y, si no, caía
            en la fila «Abonó» de abajo. Ahora el frame `1510:9784` pone
            SIEMPRE una primera tarjeta —la de lo que se entregó al comprar— y
            esa tarjeta existe aunque valga cero: instrucción del dueño, *«si
            el abono fue 0 entonces tanto el valor de la moneda como la tasa
            serán 0»*.

            Un cero DIBUJADO y una sección ausente no dicen lo mismo: la
            primera contesta «no entregó nada al comprar» y la segunda deja al
            tendero sin saber si se abonó algo que no se guardó. Es la misma
            razón por la que la fila «Abonó» dibujaba su cero, y por eso esa
            fila se queda sin trabajo y desaparece. */}
        {/* NO «Abonos relacionados» IN AN OLD DEBT -- frame `1894:15287`.
            Its first card is the payment made «al día de la compra», and an
            old debt has no purchase: it drew a «+€0,00» row for a moment that
            never happened. The cost, said out loud: abonos aimed at this
            debt are not listed here. They still count -- in «Total» (and,
            since 2026-11-03, in the book's «Total por cobrar») and in the
            «Estado» column of the cuotas table below. */}
        {pagadoConSaldo ? (
          <p className="py-1 text-xs leading-4 text-muted-foreground">Pagado con saldo a favor</p>
        ) : null}

      </div>

      {/* «ABONOS RELACIONADOS», EN SU PROPIA TARJETA. La condición envuelve al
          `div` y no al revés: un fiado sin abonos no puede dejar un recuadro
          vacío con su borde dibujado. */}
      {deudaAntigua ? null : type === "charge" ? (
          <div className={`${TARJETA} gap-2`}>
            {/* «Abonos relacionados», EN 14 REGULAR — frame `1510:9784`, nodo
                `1510:9786`. Encargo del dueño el 2026-10-23, y el nombre no
                es cosmético: desde ese día cada tarjeta ABRE la ficha de su
                abono, así que la sección dejó de ser una lista de cifras y
                pasó a ser un índice de transacciones relacionadas — igual que
                «Fiado relacionado» en la ficha de un abono, que es su espejo.

                Antes decía «Abonos», y antes de eso «Abonó», que es el rótulo
                de la FILA de un fiado sin abonos dirigidos. Las tres son
                cosas distintas y conviene que se llamen distinto. */}
            {/* EN 16 SEMIBOLD desde el 2026-12-11, no en 14 regular: el dueño
                lo señaló como título de sección. Ver `TITULO_DE_SECCION`. */}
            <dt className={`py-1 ${TITULO_DE_SECCION}`}>Abonos relacionados</dt>
            {/* SIN `gap`: las filas se separan con su propia línea de arriba
                —frame `1599:11697`— y un hueco además dejaría la línea
                flotando en medio de la nada. */}
            <dd className="flex flex-col">
              {/* LA PRIMERA ES LA DE LA COMPRA, y va siempre. Su «movimiento»
                  no existe —ese pago vive en `sale_payments`, por la `124`—
                  así que lleva el id del propio fiado como clave y no ofrece
                  menú: no hay nada suyo que editar ni borrar.

                  SU TASA ES LA DEL FIADO (`exchangeRateUsed`), que es la que
                  se selló ese día. Con cero abonado los bolívares salen cero,
                  que es lo que el dueño pidió literalmente.

                  PERO SOLO DONDE HAY BOLÍVARES. El `: 0` se escribió mirando
                  un negocio venezolano y hacía que un fiado COLOMBIANO sin
                  abono inicial dibujara «Bs. 0,00 al día de la compra» —
                  medido en dev el 2026-10-22, en la ficha del cliente y en la
                  del dueño, que comparten este componente. `0` no es `null`
                  para `TarjetaDeAbono`: cualquier número hace que dibuje la
                  línea, y 0 × 0 es 0.

                  `currency != null` ES la prueba de «este negocio tiene
                  bolívares», no un atajo: un libro venezolano es 'USD' o
                  'EUR' y el colombiano viaja NULL. Es la misma normalización
                  que `qa:currency` vigila desde el 2026-09-11. */}
              <TarjetaDeAbono
                inicial
                abono={{
                  // CLAVE SINTÉTICA: este pago no tiene fila en `movements`,
                  // así que no tiene id. Solo la usa `AbonoAcciones`, que
                  // aquí no se dibuja.
                  movementId: "abono-inicial",
                  fecha: createdAt,
                  currency,
                  amount: abonoInicial ?? 0,
                  descripcion: null,
                  tasaSellada:
                    (abonoInicial ?? 0) > moneyTolerance(currency)
                      ? exchangeRateUsed
                      : currency != null
                        ? 0
                        : null,
                  // ── LOS BOLÍVARES QUE TECLEÓ AL COMPRAR ──────────────
                  //
                  // Mandan sobre `tasaSellada`, que es una reconversión. Sin
                  // esto, Bs. 1.000 entregados al registrar la venta salían
                  // aquí como «Bs. 1.003,02» — €1,01 × 993,088.
                  //
                  // Lo reportó el dueño el 2026-10-24, el mismo día que pidió
                  // la regla, y sobre un camino que la auditoría de esa regla
                  // no había mirado: se revisó el reparto, el historial y la
                  // fila de contado, y NO el pago del momento de la compra,
                  // que vive en `sale_payments` y se dibuja aquí.
                  entryCurrency: abonoInicialBs != null ? "VES" : null,
                  entryAmount: abonoInicialBs,
                }}
                // LO QUE QUEDÓ TRAS EL PAGO DE LA COMPRA, que es `amount` tal
                // cual: la migración `124` escribe el movimiento por lo que
                // queda, así que ese importe YA es «el fiado menos lo que
                // entregó». Añadido el 2026-10-21 a petición del dueño, para
                // que la primera tarjeta lleve el mismo rótulo que las otras.
                //
                // Con cero abonado dice lo mismo que el fiado entero, y es
                // correcto: no entregó nada, así que quedó debiendo todo.
              />
              {/* ── LO QUE QUEDABA TRAS CADA ABONO, EN ORDEN ────────────
                  La lista llega del más NUEVO al más viejo, así que se recorre
                  al revés para ir restando: se parte del importe del fiado
                  menos lo que se entregó al comprar, y cada abono —de los
                  antiguos hacia los recientes— descuenta lo suyo.

                  SE CALCULA AQUÍ Y NO EN LA TARJETA porque cada tarjeta sola
                  no puede saberlo: necesita los abonos ANTERIORES a ella. */}
              {(() => {
                const porAbono = new Map<string, number>();
                // SE PARTE DE `amount` TAL CUAL, sin restarle el abono de la
                // compra. Ese pago YA está descontado: la migración `124`
                // escribe el movimiento por LO QUE QUEDA de la venta, no por
                // su total. Restarlo otra vez lo contaba dos veces.
                //
                // SE VIO PORQUE LA ÚLTIMA TARJETA NO CUADRABA CON «Total por
                // cobrar», que es la comprobación que esta cifra trae de
                // serie: en el fiado del Casco salía «Debe $22.09» sobre un
                // total de $23.23 — exactamente el $1.14 de la compra, restado
                // de más.
                //
                // YA NO HACE FALTA DARLE LA VUELTA A LA LISTA: desde el
                // 2026-10-21 llega del más antiguo al más nuevo, que es el
                // orden en que hay que ir restando.
                let queda = amount ?? 0;
                for (const a of abonosEnOrden) {
                  // At the book's precision (the business's two or three decimals in dollars and euros).
                  queda = tidyMoney(queda - a.amount, currency);
                  porAbono.set(a.movementId, queda);
                }
                return abonosEnOrden.map((a, i) => (
                  <TarjetaDeAbono
                    key={a.movementId}
                    abono={a}
                    estado={estadoDeCadaAbono[i]}
                    href={hrefDeUnAbono ? hrefDeUnAbono(a.movementId) : null}
                  />
                ));
              })()}
            </dd>
          </div>
        ) : (
          /* ── «ABONÓ», CON SU CHIP Y SU CIFRA — frame `1580:11677` ─────
             Rediseñada el 2026-10-24. La fila va entre dos líneas y con más
             aire (`py-4`), porque es la cifra por la que se abre esta
             pantalla.

             ── LA CIFRA GRANDE ES LA DEL LIBRO, Y ESTO SE INVIRTIÓ ────────
             Hasta hoy arriba iba lo TECLEADO —bolívares si se pagó así— y
             debajo la moneda del libro. El frame lo pone al revés, y ahora se
             puede hacer sin perder nada: desde el arreglo de los montos
             tecleados, la línea de bolívares de abajo ES la que el tendero
             escribió, no una reconversión. Invertirlo antes habría puesto
             arriba una cifra honesta y debajo una inventada.

             EL CHIP DICE CÓMO LLEGÓ ESE ABONO —dentro del plazo o pasado— y
             sale del fiado que pagó, con la misma función que pinta los chips
             de la lista de arriba. Sin fiado al que aplicarse, no hay plazo
             que juzgar y no se dibuja. */
          <div className="flex items-center justify-between gap-4 border-y py-4">
            <span className="flex flex-col items-start gap-1">
              <span className="text-xs leading-4 text-muted-foreground">Abonó</span>
              {estadoDeEsteAbono ? <ChipDeEstado estado={estadoDeEsteAbono} /> : null}
            </span>
            <span className="inline-flex flex-col items-end gap-1">
              <span className="inline-flex items-center gap-1 text-base font-semibold tabular-nums text-money-in">
                +{ledgerAmount.primary}
                {currency ? <CurrencyFlagIcon currency={currency} className="size-4" /> : null}
              </span>
              {/* «al día del abono» PEGADO A LA CIFRA, no como rótulo suelto:
                  califica a ESTA cantidad, y lo que dice es que sale de la
                  tasa que el abono SELLÓ, no de la de hoy. */}
              {bolivaresDelAbono ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {bolivaresDelAbono} al día del abono
                </span>
              ) : null}
            </span>
          </div>
        )}

        {/* ── «ABONÓ A FIADO», UNA FILA Y NO UNA TARJETA — frame `1580:11677`
            ───────────────────────────────────────────────────────────────
            Vuelve DENTRO del resumen, entre la cifra y el total, y en forma
            de fila: nombre del fiado, su fecha y un chevron.

            ESTO DESPLAZA LO DE AYER y las dos quedan escritas. El 2026-10-23
            el dueño pidió la tarjeta «al final, debajo de la foto», porque
            metida entre las cifras del abono un importe en rojo se mezclaba
            con las que se estaban leyendo. El frame de hoy la resuelve de
            otra manera: sin tarjeta y sin importe, solo el nombre y la fecha,
            no hay cifra con la que confundirse. Preguntado y confirmado por
            él el 2026-10-24.

            SIN FIADO, LAS DOS FRASES DE SIEMPRE: «Repartidos al saldo total»
            para los cientos de abonos que la cola FIFO repartió, y «Un fiado
            que se eliminó» cuando sí eligió uno y ese fiado ya no está — esa
            segunda importa, porque ese dinero sigue descontando del saldo y
            es justo lo que nadie ve si no se dice aquí. */}
        {type === "payment" ? (
          fiadoAplicado && hrefDelFiado ? (
            <Link
              href={hrefDelFiado}
              className="flex items-center justify-between gap-3 py-2 transition-colors active:bg-muted/60"
            >
              <span className="text-xs leading-4 text-muted-foreground">Abonó a fiado</span>
              <span className="flex items-center gap-2">
                <span className="flex min-w-0 flex-col items-end">
                  <span className="truncate text-sm">{tituloDelFiado}</span>
                  <span className="text-xs text-muted-foreground">
                    <Fecha iso={fiadoAplicado.fecha} />
                  </span>
                </span>
                <ChevronRight className="size-6 shrink-0 text-muted-foreground" aria-hidden="true" />
              </span>
            </Link>
          ) : (
            <Fila nombre="Abonó a">
              {fiadoBorrado ? (
                <span className="flex flex-col items-end gap-0.5">
                  <span>Un fiado que se eliminó</span>
                  <span className="text-xs text-muted-foreground">
                    Este abono sigue descontándose del saldo
                  </span>
                </span>
              ) : (
                "Repartidos al saldo total"
              )}
            </Fila>
          )
        ) : null}

      <div className={`${TARJETA} gap-1.5`}>
        {/* «TOTAL POR COBRAR», DENTRO DE LA TARJETA Y EN GRANDE — el frame lo
            pone ahí, separado por una línea. No es un dato más del movimiento:
            es en qué queda la cuenta después de él, y es lo que casi todo el
            mundo abre esta pantalla para mirar. */}
        {/* El chip «A favor» va DEBAJO DE LA EQUIVALENCIA, donde lo pidió el
            dueño: la cifra dice cuánto y el chip dice de quién es. Sin él, un
            «por cobrar» en verde sobre una cuenta que no debe nada es un dato
            sin explicación. Lo dibuja `FilaDeTotal`. */}
        <FilaDeTotal
          sinLinea
          rotulo={balanceLabel}
          cifra={balance.primary}
          bolivares={balance.secondary ? conHoy(balance.secondary) : null}
          moneda={currency}
          tono={runningBalance > 0 ? "debe" : runningBalance < 0 ? "a_favor" : "neutro"}
          aFavor={aFavor}
        />

        {/* EL ACUERDO, EN LA MISMA TARJETA QUE «Total por cobrar» -- frame
            `2625:26686`. Estaban sueltos debajo de la ficha hasta el
            2026-12-11. Aquí dentro `conReparto` ya es falso: esta rama es la
            que se dibuja cuando NO hay reparto, así que la condición que
            llevaban encima sobraba. */}
        <Fila nombre="Plazo de pago">{formatPlazoDias(acuerdo.plazoDias)}</Fila>
        {/* «Cuotas —» IN EVERY FIADO WITH NO PLAZO. Asked for the old debt on
            2026-10-31 -- frame `1894:15287`, «igual al plazo de pago cuando no
            se registra» -- and extended by the owner the same day to every
            fiado: «Sí agrega al fiado normal sin plazo el campo de cuota con
            "-"». With a plazo, `CuotasTable` below already draws its own
            «Cuotas» row («3 cuotas», or «Pago único»), so this one only covers
            the case where that table is not drawn at all. Writing it whenever
            it was an old debt printed «Cuotas» twice -- seen on 2026-10-31 in
            the first screenshot, with a test that had passed.

            ONLY A FIADO, as he said it. An abono draws the plazo of the fiado
            it paid, and that case was not part of the request. */}
        {type === "charge" && acuerdo.plazoDias == null ? <Fila nombre="Cuotas">—</Fila> : null}
        {/* Y CON PLAZO, LA FILA DE LA TABLA, aquí y no allí: el frame la pone
            junto a «Plazo de pago», que es la otra mitad del mismo acuerdo. */}
        {acuerdo.plazoDias != null ? <FilaDeCuotas cuotas={acuerdo.cuotas ?? 1} /> : null}
      </div>
      </>
      )}

      {/* «PRÓXIMAS CUOTAS», SU PROPIA TARJETA. La condición del plazo sube al
          envoltorio: sin plazo no hay tabla, y una tarjeta vacía dibujaría un
          recuadro con borde y nada dentro. */}
      {conReparto || acuerdo.plazoDias == null ? null : (
      <div className={`${TARJETA} gap-1.5`}>
        {/* UN PAGO ÚNICO TAMBIÉN ES UNA CUOTA, Y TIENE FECHA. Reportado por
            el dueño el 2026-10-21: *«cuando la cuota es "Pago único" no se
            está mostrando en el detalle del fiado la fecha de la cuota, esta
            debe mostrarse en función del plazo del pago»*.

            La puerta pedía `cuotas != null`, y «Pago único» guarda NULL: la
            acción solo admite de 2 a 36, así que el 1 no llega nunca a la
            base. O sea que el caso más corriente —un fiado a 7 días sin
            repartir— era justo el que se quedaba sin decir qué día vence.

            `?? 1` Y NO UNA RAMA APARTE: la fórmula de `calcularCuotas` ya da
            la respuesta correcta para una sola —`plazoDias * 1 / 1` es el
            final del plazo— y es la MISMA expresión que usan la migración
            `118` para pintar «Plazo vencido» y la `120` para decidir el día
            del aviso por WhatsApp. Calcular esta fecha aparte sería la cuarta
            copia de algo que ya está escrito tres veces de acuerdo. */}
        <CuotasTable
            sinFilaDeCuotas
            currency={currency ?? null}
            createdAt={acuerdo.desde}
            plazoDias={acuerdo.plazoDias}
            cuotas={acuerdo.cuotas ?? 1}
            cuotaDays={acuerdo.cuotaDays}
            amount={acuerdo.importe}
            formatearMonto={(n) => formatLedgerAmount(n, currency, ledger, usdEur).primary}
            // LO ABONADO A ESTE FIADO, para la columna «Estado». Son las dos
            // cosas que lo pagan: el abono del momento de la venta (la `129`)
            // y los dirigidos que vinieron después.
            //
            // EN UN ABONO SE PASAN LOS DEL FIADO QUE PAGÓ, no los suyos, por
            // lo mismo que el plazo y las cuotas salen de ahí: la tabla
            // describe el acuerdo de ese fiado, no el de este movimiento.
          pagado={acuerdo.pagado}
        />
      </div>
      )}

      <Grupo>
        {type === "payment" ? <MetodoDePagoFila metodo={paymentMethod} bookCurrency={currency} /> : null}
        <dt className="text-xs leading-5 text-muted-foreground">Descripción</dt>
        <dd className="text-sm break-words">{description || "—"}</dd>

        {/* La nota del dueño, y se dice en voz alta que el cliente no la ve.
            Sin esa frase el dueño no tiene forma de saberlo, y la duda le quita
            al campo justo lo que lo hace útil. */}
        {ownerNote ? (
          <>
            <dt className="pt-2 text-xs leading-5 text-muted-foreground">Nota</dt>
            <dd className="flex flex-col gap-0.5">
              <span className="text-sm break-words">{ownerNote}</span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <EyeOff className="size-3" aria-hidden />
                Solo tú ves esto
              </span>
            </dd>
          </>
        ) : null}

        {/* The empty «Sin foto adjunta» box gives way to the sale's own photos (MS-58): «Foto: Sin
            foto adjunta» right above «Fotos» with a photo read as a contradiction (2026-12-28).
            The fiado's own photo, when it has one, still shows. */}
        {photoUrl !== undefined && (photoUrl || !notaYFotos?.fotos.length) ? (
          <>
            <dt className="pt-2 text-xs leading-5 text-muted-foreground">Foto</dt>
            <dd>
              {photoUrl ? (
                <a href={photoUrl} target="_blank" rel="noopener noreferrer">
                  <Image
                    src={photoUrl}
                    alt="Foto de la transacción"
                    width={640}
                    height={360}
                    unoptimized
                    className="h-[137px] w-full rounded-xl border object-cover"
                  />
                </a>
              ) : (
                // El hueco dibujado en vez de una raya. Un «—» se lee como
                // «este dato no aplica»; el recuadro dice que aquí cabe una
                // foto y este movimiento no la tiene, que es lo que hace falta
                // saber cuando se busca el respaldo de un fiado.
                <div className="flex h-24 w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed bg-muted/40 text-muted-foreground">
                  <ImageOff className="size-5" aria-hidden />
                  <span className="text-xs">Sin foto adjunta</span>
                </div>
              )}
            </dd>
          </>
        ) : null}

        {notaYFotos ? <NotaYFotosDeLaVenta {...notaYFotos} /> : null}
      </Grupo>

    </dl>
  );
}
