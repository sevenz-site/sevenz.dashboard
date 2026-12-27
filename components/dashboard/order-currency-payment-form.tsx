"use client";

import { moneyTolerance } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { leerUnaVezAlEntrar } from "@/lib/suscripcion-de-almacenamiento";
import { useRouter } from "next/navigation";
import { finishFlow } from "@/lib/navigation/finished-flows";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { setOrderPaymentMode } from "@/components/dashboard/order-payment-mode";
import { PagoCampos, type Registro } from "@/components/dashboard/pago-campos";
import {
  quedaFiado,
  useBorrador,
  type LineaDelPedido,
} from "@/components/dashboard/order-registration-summary";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  borrarBorrador,
  fijarPagoDeMoneda,
  leerBorrador,
  leerPagoDeMoneda,
  type PagoDeMoneda,
} from "@/lib/orders/borrador-de-registro";
import { registrarTodoElPedido } from "@/lib/orders/registrar-todo";
import { totalesDelBloque, type LineaSelladaDelBloque } from "@/lib/orders/bloques-de-moneda";
import { useOrderPromo } from "@/components/dashboard/order-promo-context";
import { useZonaDelNegocio } from "@/components/fecha";
import { LayawayPaymentFields, type LayawayDraft } from "@/components/dashboard/layaway-payment-fields";
import { layawayWords } from "@/lib/layaways/naming";
import { businessToday } from "@/lib/promotions/rules";
import {
  formatPriceAmount,
  type BolivarRates,
  type PriceCurrency,
} from "@/lib/products/price";

// STEP `3/4 Pago` OF REGISTERING A CATALOGUE ORDER — frame `1653:12718`,
// read with the desktop bridge on 2026-10-25.
//
// ===========================================================================
// ONE PAYMENT FOR THE WHOLE CURRENCY, WHICH IS `CT-147`
//
// This screen used to be «2/2 Abono» and belonged to ONE LINE. Asking per
// line meant asking for the term per line, and `registrarVenta`'s credit has
// always been per currency: two dollar lines with different terms and one of
// them was dropped on the way in. The app then kept a deadline the shopkeeper
// never agreed to, and the status chip stopped warning about a fiado that was
// overdue for him three weeks earlier.
//
// So the amount, the term and the instalments are asked ONCE, for the whole
// block, and `total` is the block's total. There is nothing left to reconcile.
//
// THE CREDIT FIELDS ARE THE SALE WIZARD'S, the owner's decision of
// 2026-10-25 asked because `3/4 Pago` only draws its «De contado» state: at
// «Fiado o crédito» it shows *lo mismo que el asistente de venta*. It does,
// literally — `PagoCampos` is that component.
//
// ===========================================================================
// IT WRITES NOTHING. IT FILLS IN A DRAFT.
//
// The sitemap's arrow from «Pagar $00.00» points BACK at the order
// (`1564:11979`), not forward at a receipt — the sale is written three
// screens later, at «Registrar y finalizar». So what this collects lives in
// `sessionStorage` until then; see `lib/orders/borrador-de-registro.ts` for
// why that is safe and what is lost if the browser drops it.
//
// ===========================================================================
// THE FIELDS ARE THE SALE WIZARD'S, NOT A COPY OF THEM
//
// `PagoCampos` is the same component the «Registrar pago» sheet of
// `/ventas/nueva` mounts, extracted on 2026-10-24 precisely so this screen
// would not become a second copy of six hundred lines of money logic. The two
// chips, the amount in bolívares, the BCV-forecast checkbox and the
// equivalence all behave here exactly as they do there — including the
// owner's rule of 2026-10-18 that the chip is a consequence of the amount and
// not a field of its own.

export function OrderCurrencyPaymentForm({
  pedidoId,
  moneda,
  ownerId,
  lineas,
  rates,
  prevista,
  hrefCliente,
  hrefPedido,
  monedas,
  lineasDelPedido,
  fichas,
  country,
}: {
  pedidoId: string;
  moneda: PriceCurrency;
  ownerId: string;
  // The business's country: «Apartado» or «Plan separe» (`layawayWords`), and the business's
  // today for the layaway's deadline (`businessToday`).
  country: string | null;
  // ── EL TOTAL SE CALCULA AQUÍ, NO LLEGA HECHO ──────────────────────
  //
  // Llegaba del servidor y por eso estaba MAL después de editar una línea:
  // el 2026-10-25 se midió un bloque cuya tarjeta decía «€17,52» con el
  // botón diciendo «Pagar €5,84» justo debajo. Y no era cosmético: este
  // número es el TECHO de lo que `PagoCampos` deja cobrar, así que el
  // tendero no habría podido cobrar una venta de 17,52.
  //
  // El servidor manda las líneas selladas; el borrador —que solo el
  // navegador ve— las corrige donde «Editar pedido» tocó algo. Es la misma
  // cuenta que `OrderTotalCard`, y por eso las dos leen lo mismo.
  lineas: LineaSelladaDelBloque[];
  rates: BolivarRates | null;
  prevista: { fecha: string; usd: number; eur: number } | null;
  // La pantalla del cliente, con su ficha emparejada si la había.
  hrefCliente: string;
  hrefPedido: string;
  // Todas las monedas del pedido, para saber si esta era la última.
  monedas: string[];
  // ── LO QUE EL AVISO DE «MALA PAGA» NECESITA ─────────────────────────
  //
  // ESTA PANTALLA TAMBIÉN ESCRIBE LA VENTA, y ahí está la mitad que se olvida:
  // en la segunda pasada de un pedido de dos monedas el cliente ya está en el
  // borrador, así que el paso del cliente NO se vuelve a mostrar y el registro
  // sale de aquí. Un aviso montado solo en esa pantalla no saldría nunca justo
  // en el caso de dos monedas.
  //
  // Es la regla de `CLAUDE.md`: *«un campo nuevo entra por TODAS las puertas
  // de su acción»*. Las puertas de este registro son dos y esta es la segunda.
  lineasDelPedido: LineaDelPedido[];
  // LAS FICHAS EMPAREJADAS POR DOCUMENTO, con su marca. Vacío cuando no hay
  // ninguna o hay varias: entonces se crea un cliente nuevo, que no tiene
  // marca que avisar.
  //
  // UNA LISTA Y NO UNA SOLA, desde el 2026-10-26 (`PR-E3`). Con varias fichas
  // compartiendo los dígitos, el tendero elige una en el paso del cliente y
  // esa elección vive en el BORRADOR, que el servidor no ve. Con una sola
  // ficha aquí, la segunda pasada de un pedido de dos monedas se quedaba sin
  // el aviso de «mala paga» justo en ese caso: el servidor mandaba `null`
  // porque no sabía cuál era. Mandándolas todas, el navegador empareja por el
  // `fichaId` del borrador, que es quien lo sabe.
  fichas: {
    id: string;
    name: string;
    marcada: boolean;
    /** Cuándo se marcó, de `client_flags`. `null` si no consta. */
    marcadaEl?: string | null;
    /** Lo que debe EN EL LIBRO DE ESTA PANTALLA. 0 o negativo = no debe. */
    debe?: number;
  }[];
}) {
  const usdEur = useUsdEurDecimals();
  const zona = useZonaDelNegocio();
  const [cerrando, setCerrando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [avisando, setAvisando] = useState(false);

  const borradorDeLineas = useBorrador(pedidoId);
  // `true` only once the browser renders: see the comment above `PagoCampos`.
  const enElNavegador = useSyncExternalStore(leerUnaVezAlEntrar, () => true, () => false);
  // THE SAME FUNCTION AS `OrderTotalCard`, edited prices and added products
  // included: this number is the CEILING of what may be charged, so a ceiling
  // below the card's figure would stop the shopkeeper charging the sale the
  // card above is showing.
  // CT-184 (migration 232): de contado and a fiado, which differ when the order's promotion
  // holds for one payment kind only. `PagoCampos` decides the chip against the first and
  // computes a fiado's debt on the second -- the rule `registrarVenta` charges by.
  const promoDelPedido = useOrderPromo();
  const totales = totalesDelBloque(lineas, moneda, borradorDeLineas, usdEur, promoDelPedido);
  const total = totales.cash;
  const router = useRouter();

  // THE DRAFT IS READ THROUGH `useSyncExternalStore`, the house pattern of
  // `abono-reparto.tsx` and `abono-monto.tsx`, and the two halves of it both
  // matter here.
  //
  // THE SERVER SNAPSHOT IS `null`, because `sessionStorage` does not exist
  // there. Reading it during render instead would make the first client paint
  // disagree with the server's HTML and React would throw the tree away —
  // with the amount field's value inside it.
  //
  // AND THE CLIENT SNAPSHOT IS CACHED IN A `ref`, because it must be the SAME
  // reference on every render: `leerPagoDeLinea` parses JSON and hands back a
  // fresh object each call, which React compares with `Object.is` and repaints
  // forever. Reading once on entry is also correct on its own terms — from
  // here on the fields own the value, and this screen is the only writer.
  const cache = useRef<PagoDeMoneda | null | undefined>(undefined);
  const inicial = useSyncExternalStore(
    leerUnaVezAlEntrar,
    () => {
      if (cache.current === undefined)
        cache.current = leerPagoDeMoneda(pedidoId, moneda);
      return cache.current;
    },
    () => null,
  );

  // ── «APARTADO» / «PLAN SEPARE», PER CURRENCY (CT-186, frame 14) ──────
  //
  // Owner's decision of 2026-12-04: «cada moneda es una operación independiente, al registrar los
  // dólares puede ver la opción de apartado junto a de contado y fiado, también pasaría lo mismo
  // al registrar los euros». So this screen offers the third chip, and choosing it swaps
  // `PagoCampos` for the layaway's fields, scoped to THIS block only.
  //
  // THIS DEPARTS FROM FRAME 14, which draws one sheet with both totals: there, a two-currency
  // order would be one layaway. The owner's answer came after the frame, and it is the one built.
  //
  // IT STAYS A DRAFT, like any other payment of this flow: the layaway is written at the end,
  // by `registrarTodoElPedido`, with the rest of the order.
  const words = layawayWords(country);
  // `null` until the shopkeeper touches a chip: then the SAVED draft decides. Not a `useState`
  // initializer, because on a full page load the first render is the hydration one, where
  // `inicial` is still the server's null (the trap described above `PagoCampos` below).
  const [eleccion, setModo] = useState<"pago" | "apartado" | null>(null);
  const modo = eleccion ?? (inicial?.apartado ? "apartado" : "pago");
  const [tipoAlVolver, setTipoAlVolver] = useState<"contado" | "credito" | undefined>(undefined);
  // The «Total a pagar» card above follows this choice (owner, 2026-12-27): see order-payment-mode.ts.
  useEffect(() => {
    setOrderPaymentMode(pedidoId, moneda, modo);
    return () => setOrderPaymentMode(pedidoId, moneda, null);
  }, [pedidoId, moneda, modo]);

  function guardarApartado(d: LayawayDraft) {
    // The payment fields empty and ignored: the server reads `apartado` (see `PagoDeMoneda`).
    void guardar({
      amount: 0,
      entryCurrency: null,
      entryAmount: null,
      plazo: "",
      cuotas: "",
      usarPrevista: false,
      photoPath: null,
      description: "",
      paymentMethod: null,
      apartado: d,
    });
  }

  async function guardar(r: Registro | PagoDeMoneda) {
    // A payment saved through `PagoCampos` ends a drafted layaway of this currency: the object
    // replaces the whole entry, `apartado` included.
    fijarPagoDeMoneda(pedidoId, moneda, r);

    // ── EL ROMBO DEL SITEMAP, RESUELTO AQUÍ ──────────────────────────
    //
    // «¿Hay más de una moneda en el pedido?» --`1654:15724`-- y su respuesta
    // depende del BORRADOR, que solo el navegador ve. Tres salidas:
    const borrador = leerBorrador(pedidoId);
    const faltan = monedas.filter((m) => borrador?.monedas[m] == null);

    // 1. SIN CLIENTE TODAVÍA: la pantalla del cliente, que es el paso 4/4.
    if (!borrador?.cliente) {
      router.push(hrefCliente);
      return;
    }

    // 2. CON CLIENTE Y MONEDAS PENDIENTES: de vuelta al pedido, a por la
    //    siguiente. ESTE PASO NO VUELVE A PEDIR EL CLIENTE, que es la nota
    //    escrita encima de la flecha: *«el flujo pasa a ser de 4/4 pasos a
    //    3/3 porque la pantalla de Registrar cliente ya no se muestra porque
    //    registró el cliente en el primer pedido»*.
    if (faltan.length > 0) {
      router.push(hrefPedido);
      router.refresh();
      return;
    }

    // 3. ERA LA ÚLTIMA: se guarda todo. Aquí no hay más pantallas que pasar,
    //    así que pedir otra vez los datos del cliente solo para tener dónde
    //    poner el botón sería un paso de más -- justo el que el dueño mandó
    //    quitar al rediseñar esto.
    //
    //    ANTES DE ESCRIBIR, EL AVISO DE «MALA PAGA»: si la deuda va a una
    //    ficha marcada y queda algo debiendo, se pregunta. Ver el diálogo al
    //    final de este fichero.
    //    SE RESUELVE CON EL BORRADOR QUE ACABA DE LEERSE, no con el de la
    //    pintura: entre que la pantalla se dibujó y el tendero tocó el botón,
    //    el cliente pudo cambiar --el lápiz de la tarjeta lleva al paso del
    //    cliente y vuelve--. La decisión de avisar se toma con el dato del
    //    momento, no con el del render.
    const marcadaAhora =
      fichas.find((f) => f.id === borrador.cliente?.fichaId)?.marcada === true;
    if (marcadaAhora && quedaFiado(lineasDelPedido, borrador, usdEur, promoDelPedido)) {
      setAvisando(true);
      return;
    }
    await cerrarVenta(borrador);
  }

  // LO QUE ESCRIBE LA VENTA, aparte para que el diálogo de «mala paga» pueda
  // llamarlo tal cual al confirmar. Una copia dentro del diálogo sería dos
  // caminos que escriben dinero, y uno de los dos se quedaría atrás.
  // LA FICHA QUE EL BORRADOR DICE, que es la única que importa aquí: el
  // tendero pudo elegirla entre varias, o haber pedido una cuenta separada
  // --y entonces no hay ninguna emparejada y no hay nada que avisar--.
  const fichaDelBorrador =
    fichas.find((f) => f.id === leerBorrador(pedidoId)?.cliente?.fichaId) ?? null;

  // ── EL AVISO SOBRE EL BOTON — encargo del dueno el 2026-10-28 ───────
  //
  // *«al marcar "Fiado o credito" deberia aparecer support text error sobre
  // el boton "Pagar $100.00". Mencionando <nombre del cliente> fue marcado
  // como mala paga el 00 sept. 0000. Debe $00.00 (el mensaje no bloquea el
  // registro solo notifica, tampoco reemplaza la modal de alerta de mala
  // paga, complementa)»*.
  //
  // NO BLOQUEA Y NO SUSTITUYE AL DIALOGO: son dos cosas distintas en dos
  // momentos distintos. Este texto aparece mientras el tendero DECIDE --en
  // cuanto marca que queda debiendo-- y el dialogo sale al CONFIRMAR. Quitar
  // el dialogo dejaria la decision sin su ultima parada; quitar el texto
  // dejaria al tendero enterandose despues de haber elegido.
  //
  // TRES BORDES, y los tres salen de datos que pueden faltar:
  //
  //   · **Sin ficha elegida todavia** --el pedido empareja con varias y el
  //     tendero aun no ha pasado por el 3/3-- no hay a quien nombrar, asi que
  //     no sale nada. El aviso de ese caso ya lo da la tarjeta del 1/x:
  //     «Una de esas fichas esta marcada como Mala paga».
  //   · **Sin fecha** (marca anterior a `client_flags`, o fila que falta): se
  //     escribe la frase sin ella en vez de inventar un dia.
  //   · **Sin deuda** --cero, o saldo A FAVOR-- se omite esa frase entera.
  //     «Debe $0,00» bajo un rotulo de mala paga se lee como un fallo, y
  //     «Debe -$178,00» todavia peor: `CLAUDE.md` ya tiene escrito que un
  //     saldo a favor no se escribe con un menos.
  // ── A QUIEN DESCRIBE EL AVISO, QUE NO ES SIEMPRE EL DEL BORRADOR ────
  //
  // `fijarCliente` SOLO CORRE EN EL PASO 3/3, y este es el 2/3. O sea que en
  // la primera pasada el borrador todavia no tiene cliente, y mirar solo ahi
  // dejaria el aviso sin salir NUNCA la primera vez -- justo cuando el
  // tendero esta decidiendo si fia. Medido leyendo quien llama a
  // `fijarCliente`: un unico sitio, `order-client-step.tsx`.
  //
  // Asi que:
  //
  //   · **Con cliente en el borrador** manda el borrador, incluida su
  //     respuesta negativa: `fichaId` nulo es «cuenta separada», o sea que la
  //     ficha emparejada NO es a quien se le fia y no hay nada que avisar.
  //   · **Sin cliente todavia y UNA sola coincidencia**, esa es. No hay
  //     ambiguedad posible: el pedido trae un documento que empareja con una
  //     ficha.
  //   · **Sin cliente y VARIAS**, no se nombra a nadie. Elegir una seria
  //     acusar a quien quiza no es, y ese caso ya lo avisa la tarjeta del
  //     `1/x`: «Una de esas fichas esta marcada como Mala paga».
  const fichaParaElAviso = leerBorrador(pedidoId)?.cliente
    ? fichaDelBorrador
    : fichas.length === 1
      ? fichas[0]
      : null;

  const avisoMalaPaga = (() => {
    if (!fichaParaElAviso?.marcada) return null;
    const cuando = fichaParaElAviso.marcadaEl
      ? ` el ${new Intl.DateTimeFormat("es-VE", {
          day: "numeric",
          month: "short",
          year: "numeric",
          // In the business's zone, like every date since PL-1 (2026-10-30).
          timeZone: zona,
        }).format(new Date(fichaParaElAviso.marcadaEl))}`
      : "";
    const debe = Number(fichaParaElAviso.debe ?? 0);
    const deuda = debe > 0 ? ` Debe ${formatPriceAmount(debe, moneda, usdEur)}.` : "";
    return (
      <p className="text-xs leading-4 text-destructive" role="status">
        {fichaParaElAviso.name} fue marcado como mala paga{cuando}.{deuda}
      </p>
    );
  })();

  async function cerrarVenta(borrador: NonNullable<ReturnType<typeof leerBorrador>>) {
    setCerrando(true);
    setError(null);
    const resultado = await registrarTodoElPedido(pedidoId, borrador, monedas);
    if (!resultado.ok) {
      setCerrando(false);
      setError(resultado.error);
      // SI ALGO LLEGÓ A GUARDARSE, la pantalla de detrás ya no es la misma:
      // dejarla vieja es cómo el tendero registra dos veces lo que ya está
      // escrito.
      if (resultado.monedasHechas.length > 0) router.refresh();
      return;
    }
    // EL BORRADOR SE BORRA SOLO DESPUÉS DE QUE LA VENTA ATERRICE.
    borrarBorrador(pedidoId);
    // The first operation's success screen: a sale's summary, or the layaway's (frame 14).
    finishFlow("order");
    router.push(resultado.destino);
    router.refresh();
  }

  return (
    <>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {/* NOT BEFORE THE BROWSER HAS READ THE DRAFT. `PagoCampos` seeds «Monto»
          from `total` ONCE, in a `useState`. On a full page load the first
          render is the hydration one, where `useBorrador` returns the server's
          snapshot (null): the total is the sealed one, without the «−/+» edits
          and without the products added on step 1/3. The field kept that figure
          and the chip read it as a partial payment. Seen on 2026-11-19 taking the
          release captures: «Fiado o crédito» with $14,55 typed on a $17,85 sale,
          one tap away from registering $3,30 on credit nobody asked for. Coming
          from «Confirmar y continuar» (a client navigation) it never showed,
          which is why it went unseen since the edits landed. A saved payment
          (`inicial`) had the same problem on a reload. One frame without the
          fields, the same trade `abono-monto.tsx` makes for its ceiling. */}
      {enElNavegador && modo === "apartado" ? (
        <LayawayPaymentFields
          words={words}
          ownerId={ownerId}
          // THIS BLOCK ONLY: the layaway of this currency. Its total is the layaway one, with
          // the order's promotion only where it reaches «como apartado» (migration 238).
          // With the note when a discount did not reach «como apartado» (owner, 2026-12-27).
          totales={[
            {
              currency: moneda,
              amount: totales.layaway,
              listTotal: totales.list,
              pcts: totales.pcts,
              sinPromo:
                totales.avisoApartado &&
                totales.layaway > Math.min(totales.cash, totales.credit) + moneyTolerance(moneda)
                  ? { ...totales.avisoApartado, desde: Math.min(totales.cash, totales.credit) }
                  : null,
            },
          ]}
          rates={rates}
          prevista={prevista}
          today={businessToday(country)}
          inicial={inicial?.apartado ?? null}
          botonPegadoAbajo
          etiquetaBoton={cerrando ? "Registrando…" : undefined}
          onTipo={(tipo) => {
            setTipoAlVolver(tipo);
            setModo("pago");
          }}
          onGuardar={guardarApartado}
        />
      ) : enElNavegador ? (
        <PagoCampos
          moneda={moneda}
          ownerId={ownerId}
          total={total}
          totalAFiado={totales.credit}
          avisoPromo={totales.aviso}
          rates={rates}
          prevista={prevista}
          // A drafted layaway is not a payment: coming back from it, the fields start fresh.
          inicial={inicial?.apartado ? null : inicial}
          tipoInicial={tipoAlVolver}
          // The third chip, «Apartado» / «Plan separe» (frame 14, per currency).
          apartado={{ texto: words.noun, onElegir: () => setModo("apartado") }}
          // «Total a pagar» YA ESTÁ ARRIBA, dibujado por la página como en el
          // frame. La tarjeta de total de los campos sería la misma cifra otra
          // vez.
          mostrarTotal={false}
          // PEGADO ABAJO A 40px, encargo del dueño el 2026-10-27. Es una
          // pantalla completa: su botón estaba al final de la columna, a 160px
          // de desplazamiento a 375x812. La hoja del asistente de venta no lo
          // pide, por eso es una prop y no el comportamiento por defecto.
          botonPegadoAbajo
          avisoSiFiado={avisoMalaPaga}
          onGuardar={guardar}
          // THE FIGURE IS IN THE LABEL, as the frame writes it: «Pagar $00.00».
          // It is the BLOCK's total and not what is typed into the amount field —
          // the frame's own caption is the ceiling, which is what the shopkeeper
          // is confirming against.
          etiquetaBoton={
            cerrando
              ? "Registrando…"
              : `Pagar ${formatPriceAmount(total, moneda, usdEur)}`
          }
          // CT-184: a fiado that loses the discount shows its own total in the button and in a
          // «Total a fiar» card (frame 29), not the de-contado one of the card above.
          etiquetaBotonAFiado={
            cerrando ? "Registrando…" : `Pagar ${formatPriceAmount(totales.credit, moneda, usdEur)}`
          }
        />
      ) : null}

      {/* ── EL MISMO AVISO QUE EL PASO DEL CLIENTE, EN LA OTRA PUERTA ──
          Las dos pantallas escriben la venta, así que las dos preguntan. El
          texto es el del diálogo que vivía en `add-movement-dialog.tsx` hasta
          el 2026-10-24; ver el comentario largo en `order-client-step.tsx`
          para por qué desapareció y qué costó.

          NO SE EXTRAE A UN COMPONENTE COMPARTIDO, y es una decisión: son diez
          líneas de JSX sin estado propio, y lo que de verdad no puede
          separarse --cuándo sale el aviso-- ya vive en UNA función,
          `quedaFiado`. Un componente para esto escondería la condición en un
          tercer fichero sin quitar ninguna de las dos llamadas. */}
      <AlertDialog open={avisando} onOpenChange={setAvisando}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {fichaDelBorrador?.name} está marcado como Mala paga
            </AlertDialogTitle>
            <AlertDialogDescription>
              Revisa el motivo en su historial. ¿Fiarle de todas formas?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cerrando}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={cerrando}
              onClick={(e) => {
                e.preventDefault();
                setAvisando(false);
                const borrador = leerBorrador(pedidoId);
                // EL BORRADOR SE VUELVE A LEER aquí y no se guarda en el
                // estado: entre abrir el diálogo y confirmarlo no hay nada que
                // lo cambie, y leerlo otra vez es lo que hace imposible
                // escribir una venta con una copia vieja.
                if (!borrador) {
                  setError(
                    "Se perdió lo que llevabas registrado. Vuelve al pedido y empieza de nuevo.",
                  );
                  return;
                }
                void cerrarVenta(borrador);
              }}
            >
              Fiar de todas formas
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
