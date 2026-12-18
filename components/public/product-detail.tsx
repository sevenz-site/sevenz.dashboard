"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { CatalogProductOpenedEvent, sendPublicEvent } from "@/components/public/public-event";
import { useMemo, useState } from "react";
import { StockBadge } from "@/components/stock-badge";
import { CircleCheck, Minus, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useCarrito } from "@/lib/cart/store";
import { useKeyboardOpen } from "@/hooks/use-keyboard-open";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { formatBsHoy } from "@/lib/exchange-rate/format";
import {
  formatComputedAmount, formatPriceAmount,
  priceIn,
  type BolivarRates,
  type PriceCurrency,
} from "@/lib/products/price";
import { formatCantidad } from "@/lib/products/cantidad";
import {
  cantidadMinima,
  escalonParaCantidad,
  monedasDelBloque,
  precioEnMoneda,
  type BloquePrecio,
  type ProductoPublico,
} from "@/lib/products/public-pricing";
import { applyPromotion } from "@/lib/promotions/pricing";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";

// EL DETALLE DE UN PRODUCTO, LO QUE VE EL CLIENTE FINAL. Frame 1192:4185,
// pantalla `1190:5833`.
//
// ===========================================================================
// LOS DOS PRECIOS SE VEN; UNA SOLA MONEDA SE ELIGE
//
// Dos correcciones del dueño sobre el frame, en dos días, y la segunda matiza
// a la primera. Las dos quedan escritas porque juntas son la regla:
//
//   2026-10-14 — «el frame muestra precio al mayor y al detal a verse en
//   conjunto pero está mal, se ve uno o el otro». Se construyó así.
//
//   2026-10-15 — «ve los dos precios a la vez pero puede seleccionar solo una
//   moneda de pago, no las dos, es un error del frame». O sea: el error del
//   frame no eran los dos bloques, era que cada uno traía su propia lista de
//   monedas y se podían elegir dos cosas a la vez.
//
// So: **both prices are always shown**, so the customer sees what they save by
// ordering more; and **there is a single currency selector**.
//
//   3. 2026-10-15, later — «este producto tiene varias monedas seteadas en su
//   configuración, pero en el catálogo al cliente solo le aparece Dólar».
//
// WHAT THIS COMMENT SAID BEFORE WAS FALSE, and it is written down because it
// is the reason the previous decision came out the way it did. It claimed that
// offering every currency and converting «le enseñaría al cliente un importe
// en euros que el tendero nunca escribió», and the owner chose to offer only
// the hand-pinned ones on the strength of that sentence.
//
// It is untrue: the shopkeeper's own form -- `producto-flujo.tsx`,
// where it paints every enabled currency -- already shows them exactly that
// conversion, computed with `priceIn` and marked with a chain icon. The euro
// amount is not a number behind anyone's back; it is the same number, under
// the same rule, that the shopkeeper sees and accepts when they enable the
// currency.
//
// So the selector offers **the currencies the shopkeeper enabled** on the
// product, and the tier only decides the amount. The rule lives in
// `lib/products/public-pricing.ts` and not here: it is the one part of this
// screen that can be wrong without anybody finding out -- a customer who sees
// the wrong price closes the page and that is that -- so it is a pure function
// with its own suite, `qa:precio-publico`.
//
// ===========================================================================
// «AGREGAR» YA GUARDA EN EL CARRITO (entregable C, 2026-10-15)
//
// Estuvo apagado desde el entregable B, con su motivo al lado: un botón que
// falta no se distingue de uno que no cargó.
//
// Lo que guarda es `{ producto, cantidad, moneda, comentario }` y NO el
// precio. La razón está en la cabecera de `lib/cart/cart.ts` y vale la pena no
// redescubrirla: el escalón depende de la cantidad TOTAL, así que añadir 3 y
// luego 3 más son 6 — y a 6 el precio cambia. Un precio congelado aquí sería
// el de detal para una cantidad que ya es de mayor.

// SE EXPORTA desde el 2026-10-18: el carrito de la venta enseña las mismas
// filas en su hoja de «Selecciona moneda» (frame `1389:8910`), y dos tablas
// con los mismos rótulos acaban diciendo cosas distintas el día que una se
// toque.
export const ETIQUETA_MONEDA: Record<string, string> = {
  USD: "Paga en USD",
  EUR: "Paga en EURO",
  COP: "Paga en pesos",
  VES: "Paga en bolívares",
};

export function ProductDetail({
  cantidadInicial,
  monedaInicial,
  token,
  productId,
  producto,
  rates,
  stock,
  umbralDeStock = 0,
  mostrarDisponible = true,
  isPreview = false,
  volverAlCatalogo,
  alAgregar,
  monedasPermitidas,
  rotuloDeMonedaFija,
  monedaExtra,
  promoPercent,
}: {
  token: string;
  productId: string;
  /** El «avísame cuando queden N o menos» del negocio, desde la migración `164`. Cero --el valor por defecto-- = nada se pone ámbar, que es como se comportaba esta pantalla antes de ella. */
  umbralDeStock?: number;
  /**
   * `false` cuando quien monta esta ficha YA dibuja su propio chip de
   * existencias encima. Lo pasan las dos pantallas del tendero que reutilizan
   * este componente --la hoja de producto de una venta y la de editar una
   * línea de pedido--, que tienen el suyo junto al título.
   *
   * Hasta el 2026-10-29 esas dos enseñaban las dos cosas: la pastilla con la
   * cifra y, unos píxeles más abajo, un «Disponible» en negrita que no añadía
   * nada. Se veía como un descuido y lo era; lo que lo hacía invisible es que
   * los dos dibujos eran distintos. Al unificar el chip quedaban dos píldoras
   * idénticas pegadas, que es lo que obligó a mirarlo.
   */
  mostrarDisponible?: boolean;
  producto: ProductoPublico;
  // LA VISTA PREVIA DEL TENDERO MIRA Y NO TOCA. Decisión del dueño el
  // 2026-10-17: «el dueño solo puede ver la pantalla del listado de productos
  // y detalle de producto, el resto del flujo no».
  //
  // No es una restricción de seguridad —nada impide escribir la URL del
  // carrito— sino de honestidad: lo que el tendero revisa tiene que ser lo
  // que su cliente verá, y un carrito a medias lleno por él mismo mientras
  // prueba no es eso. Además «Agrega comentarios al dueño» mostrado AL dueño
  // no significa nada.
  //
  // Llega resuelto desde el servidor para que el botón no llegue a pintarse.
  isPreview?: boolean;
  // El catálogo al que volver tras añadir, con el marcador si lo había. Sin
  // esto, añadir algo devolvía a la vista NORMAL y el tendero perdía su
  // previa a mitad — el mismo `CT-95` por la puerta de al lado.
  volverAlCatalogo?: string;
  // ── EL MISMO DETALLE, DENTRO DE UNA VENTA DEL TENDERO ───────────────
  //
  // Cuando viene, «Agregar» NO toca el carrito del cliente ni navega: entrega
  // la línea a quien monte esta pantalla. Lo usa el asistente de venta desde
  // el 2026-10-18, a petición del dueño — «al seleccionar el producto
  // redirigirás al mismo detalle del producto que se muestra en el catálogo».
  //
  // SE REUTILIZA ESTE COMPONENTE Y NO SE COPIA porque es literalmente la misma
  // pantalla: los escalones, el mínimo de mayoreo, las monedas con sus
  // equivalencias en bolívares y el aviso rojo por debajo del mínimo son
  // reglas de precio que no pueden tener dos versiones. El día que una cambie
  // y la otra no, el tendero cobraría un precio y su cliente vería otro.
  //
  // Y EL CAMBIO ES ADITIVO A PROPÓSITO: sin esta prop, todo lo de abajo se
  // comporta exactamente como antes. Esta pantalla la ven clientes reales, así
  // que la forma de tocarla es que lo que ya funciona no dependa de lo nuevo.
  alAgregar?: (linea: { productId: string; quantity: number; currency: PriceCurrency }) => void;
  // ── OPENING ON A LINE THAT ALREADY EXISTS ───────────────────────────
  //
  // The catalogue opens this screen to CREATE a line, so it starts at the
  // wholesale minimum and with no currency chosen. The catalogue order's
  // «Editar» (frame `1566:13300`) opens it to CHANGE one that exists, and
  // starting at the minimum there would silently turn an order of five into
  // an order of one — no error, no warning, a figure the shopkeeper never
  // typed. Added 2026-10-24 for exactly that.
  //
  // Both are optional and both default to the old behaviour, so the screen a
  // real customer sees does not depend on anything new.
  cantidadInicial?: number;
  monedaInicial?: PriceCurrency;
  // LAS MONEDAS QUE SE PUEDEN ELEGIR, cuando quien mira no es el cliente. Va
  // junto a `alAgregar` y por el mismo motivo: el libro del tendero no admite
  // bolívares ni USDT. Sin ella, esta pantalla ofrecería una moneda que la
  // venta rechaza al guardar.
  monedasPermitidas?: PriceCurrency[];
  // WHY THERE IS ONE CURRENCY AND NO CHOICE, said on the currency row instead of
  // its amount. Set only by the order's «Agregar al pedido» (frame `2211:22392`,
  // 2026-11-19): «Paga en USD · Moneda del pedido». The amount is already two
  // rows up, on the tier, so the row's job there is to say the currency is fixed.
  rotuloDeMonedaFija?: string;
  // A CURRENCY OFFERED EVEN IF THE TIER DOES NOT ENABLE IT, as long as it has a
  // price (pinned, base, or converted with today's rate). Only the order's
  // «Agregar al pedido» and its added lines' «Cambiar» pass it (2026-11-19):
  // the product enters in the order block's currency, which the owner's frame
  // converts when the product is priced in another one. Without it, opening
  // «Cambiar» on such a line would silently select another currency. The
  // customer's catalogue never passes it.
  monedaExtra?: PriceCurrency;
  // NO `baseCurrency` NOR `currencies` AS PROPS SINCE MIGRATION 114. Both
  // belong to the TIER now and travel inside each `BloquePrecio`, so this
  // screen cannot hold one base while showing two tiers' prices -- which is
  // the mistake that would quote a wholesale price in the retail currency and
  // look entirely plausible doing it.
  //
  // null en un negocio colombiano: no hay equivalencias que enseñar.
  rates: BolivarRates | null;
  stock: number | null;
  // CT-184: the promotion's % per tier. From the customer's product page (stored by
  // `create_catalog_order_core`), and since 2026-11-28 from the owner's sale and an order's
  // «Agregar al pedido» too (stored by `registrarVenta`), which displaced «solo catálogo» of
  // 2026-11-27. The order line editor does not pass it: its line keeps the sealed price. This
  // only shows the figure; the server decides it.
  promoPercent?: { retail: number | null; wholesale: number | null };
}) {
  const usdEur = useUsdEurDecimals();
  const { agregar, lineas: lineasDelCarrito } = useCarrito(token);
  const router = useRouter();
  const minimo = cantidadMinima(producto);
  // THE MINIMUM, UNLESS SOMEBODY IS COMING BACK TO A LINE THAT ALREADY HAS A
  // QUANTITY. See `cantidadInicial`: the catalogue opens at the minimum, the
  // order's «Editar» opens at what the customer asked for.
  const [cantidad, setCantidad] = useState(String(cantidadInicial ?? minimo));
  const [comentario, setComentario] = useState("");

  const n = Number(cantidad.replace(",", ".")) || 0;
  const escalon = escalonParaCantidad(producto, n);
  const bloque = escalon === "wholesale" ? producto.wholesale : producto.retail;
  const monedas = useMemo(
    () => {
      const delBloque = monedasDelBloque(bloque, rates, usdEur);
      const todas =
        monedaExtra &&
        !delBloque.includes(monedaExtra) &&
        precioEnMoneda(bloque, monedaExtra, rates, usdEur) != null
          ? [...delBloque, monedaExtra]
          : delBloque;
      // SIN FILTRO, LO DE SIEMPRE: el cliente paga en lo que el producto
      // ofrezca, bolívares y USDT incluidos.
      if (!monedasPermitidas) return todas;
      // CON FILTRO —la venta del tendero— SOLO LAS QUE SU LIBRO SABE GUARDAR.
      // `movements.currency` admite dólares y euros, o nada en un negocio
      // colombiano; ni bolívares ni USDT son un libro. Sin esto, esta pantalla
      // ofrecería al tendero cobrar en bolívares y `registrarVenta` lo
      // rechazaría después de haber montado el carrito: ofrecer lo que el
      // servidor rechaza es mover el fallo a más tarde, no evitarlo.
      return todas.filter((c) => monedasPermitidas.includes(c));
    },
    [bloque, rates, monedasPermitidas, monedaExtra, usdEur],
  );

  // LA MONEDA ELEGIDA NO ES UN ESTADO INDEPENDIENTE, y eso evita un fallo que
  // sí lo sería: si el cliente elige euros con 3 unidades y luego sube a 6, el
  // escalón cambia y puede que el de mayor no tenga euros. Guardar su elección
  // a secas dejaría seleccionada una moneda que ya no está en la lista.
  //
  // AND IT MATTERS MORE SINCE MIGRATION 114, not less. The two tiers now have
  // genuinely different currency lists -- that is the whole point of it -- so
  // crossing the wholesale threshold can drop the currency the customer had
  // chosen. Before 114 the lists only differed by which prices happened to
  // resolve; now they differ because the shopkeeper said so.
  //
  // Se guarda la PREFERENCIA y se resuelve contra lo que hay: si su moneda
  // sigue disponible, se respeta; si no, la primera del escalón nuevo.
  const [preferida, setPreferida] = useState<PriceCurrency | null>(monedaInicial ?? null);
  const moneda =
    preferida != null && monedas.includes(preferida) ? preferida : monedas[0];

  const porDebajoDelMinimo = cantidad.trim() !== "" && n < minimo;

  // `exacto` TELLS A TYPED PRICE FROM A COMPUTED ONE, which is why it
  // travels. Since 2026-10-15 the chosen currency can be a computed one too
  // -- the selector now offers the enabled ones, not just the pinned ones --
  // so this marker went from being a detail of the other tier to being the
  // normal case. Showing both numbers alike would pass off as the
  // shopkeeper's a price that is not.
  //
  // NO 1:1 RATE FALLBACK. It used to pass `rates ?? { usd: 1, eur: 1, usdt:
  // null }`, which was harmless only because no computed currency was ever
  // offered: the base and the pinned ones do not read the rate. With
  // conversion as the main path, that fallback would have offered euros at
  // parity with the dollar -- EUR 45.50 for a USD 45.50 product -- to any
  // Venezuelan business missing its BCV rate, and it would have looked like a
  // real price. `precioEnMoneda` returns null in that case, and a currency
  // with no number is not offered.
  const pctDe = (t: "retail" | "wholesale") => promoPercent?.[t] ?? null;

  function precioEn(
    b: BloquePrecio | null,
    c: PriceCurrency,
    t: "retail" | "wholesale",
  ): { texto: string; antes: string | null; bs: string | null; exacto: boolean } | null {
    // `b.base` AND NOT A SHARED ONE (114). Each tier is priced in its own
    // currency, so asking this with the other tier's base is the silent
    // mispricing the block shape exists to prevent.
    const lista = precioEnMoneda(b, c, rates, usdEur);
    if (lista == null || b == null) return null;
    const pct = pctDe(t);
    const amount = applyPromotion(lista, pct, c, usdEur);
    const exacto = c === b.base || b.pinned[c] != null;
    const texto = formatPriceAmount(amount, c, usdEur);
    const antes = pct ? formatPriceAmount(lista, c, usdEur) : null;
    if (rates == null || c === "VES") return { texto, antes, bs: null, exacto };
    const enBs = priceIn("VES", { amount, currency: c }, rates, usdEur);
    return {
      texto,
      antes,
      bs: enBs.amount == null ? null : formatBsHoy(enBs.amount),
      exacto,
    };
  }

  const total = (() => {
    // SIN TOTAL SI LA CANTIDAD NO VALE. Con el mínimo en 12 y un 3 escrito, la
    // pantalla decía «Agregar $12.00» debajo de un aviso en rojo que decía que
    // no se puede pedir 3 — dos mensajes contradictorios, y el que manda es el
    // que está en el botón. Importará más en el entregable C, cuando el botón
    // haga algo.
    if (porDebajoDelMinimo) return null;
    if (bloque == null || moneda == null) return null;
    // ONE PLACE COMPUTES THE UNIT PRICE. This used to ask `priceIn` again
    // with its own rate fallback, so the button could state an amount the
    // price block above was not showing.
    const lista = precioEnMoneda(bloque, moneda, rates, usdEur);
    if (lista == null || escalon == null) return null;
    const unidad = applyPromotion(lista, pctDe(escalon), moneda, usdEur);
    return formatComputedAmount(unidad * Math.max(n, 0), moneda, usdEur);
  })();

  const paso = (delta: number) =>
    setCantidad((prev) => {
      const actual = Number(String(prev).replace(",", ".")) || 0;
      return String(Math.max(minimo, actual + delta));
    });

  // ── ¿EL TECLADO ESTÁ TAPANDO LA FILA DE ABAJO? ──────────────────────
  //
  // El porqué entero está pegado a la fila, más abajo. En una línea: se
  // esconde con el teclado arriba, SALVO cuando quien lo levantó es su propio
  // campo de cantidad -- esconderla ahí le quitaría al cliente el campo que
  // está rellenando.
  //
  // CÓMO SE SABE QUE EL FOCO ESTÁ EN LA BARRA: lo dice el propio campo con un
  // `onFocus`/`onBlur`, no una consulta al DOM.
  //
  // La primera versión leía `document.activeElement` y preguntaba si la barra
  // lo contenía, con una `ref`. Compila y funciona, y el lint de React la
  // rechaza con razón: leer una `ref` durante la pintura es leer algo que
  // React no ha sincronizado todavía, así que el resultado depende del orden
  // en que le toque pintar. Un evento del campo es un dato, no una
  // suposición.
  //
  // UN SOLO CAMPO LO NECESITA porque es el único de la barra que levanta
  // teclado: los «+» y «−» y «Agregar» son botones.
  const [focoEnLaCantidad, setFocoEnLaCantidad] = useState(false);
  const tecladoAbierto = useKeyboardOpen();
  const barraTapada = tecladoAbierto && !focoEnLaCantidad;

  return (
    <div className="flex flex-col gap-5">
      {isPreview || alAgregar ? null : (
        <CatalogProductOpenedEvent token={token} productId={productId} />
      )}
      {/* EL DISPONIBLE, SIN CIFRA, igual que la etiqueta del catálogo.
          Decisión del dueño el 2026-10-15: dice si hay o no hay, nunca cuánto.
          El porqué está en `app/c/[token]/page.tsx`, donde vive la etiqueta.

          Y DE PASO ARREGLA UN DESCUADRE que la cifra escondía: esto se pintaba
          con `stock != null`, así que un producto con CERO existencias decía
          «Disponible: 0» aquí mientras su tarjeta del catálogo decía «No
          disponible». Dos pantallas del mismo producto, una diciendo que hay y
          la otra que no, a un cliente que está decidiendo si pedirlo.

          Sigue sin bloquear: el número no lo mantiene nadie (`CT-59`), así que
          se deja pedir de más y solo se avisa. */}
      {mostrarDisponible ? (
        <StockBadge quantity={stock} threshold={umbralDeStock} audience="customer" />
      ) : null}

      {bloque == null ? (
        <p className="text-sm text-muted-foreground">
          Este producto no tiene precio publicado ahora mismo. Escríbele al
          negocio.
        </p>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          {/* LOS DOS ESCALONES, SIEMPRE QUE EXISTAN. Lo pidió el dueño el
              2026-10-15: que el cliente vea lo que se ahorra pidiendo más, sin
              tener que descubrirlo subiendo la cantidad a ciegas. El que
              aplica ahora va en negrita; el otro, apagado. */}
          <div className="flex flex-col gap-1.5">
            {(["retail", "wholesale"] as const).map((t) => {
              const b = t === "retail" ? producto.retail : producto.wholesale;
              if (b == null) return null;
              const p = moneda == null ? null : precioEn(b, moneda, t);
              if (p == null) return null;
              const aplica = t === escalon;
              return (
                <div
                  key={t}
                  className="flex items-baseline justify-between gap-3"
                >
                  <span
                    className={`flex min-w-0 items-baseline gap-1.5 truncate text-sm ${
                      aplica ? "font-semibold" : "text-muted-foreground"
                    }`}
                  >
                    {/* EL CHECK VERDE MARCA EL PRECIO QUE SE ESTÁ APLICANDO.
                        Del frame, a petición del dueño el 2026-10-15.

                        NO ES SOLO ADORNO: hasta ahora la única diferencia
                        entre las dos líneas era la negrita y el gris, y eso
                        es una señal débil — en una pantalla al sol, o para
                        quien no distingue bien los contrastes, las dos líneas
                        se parecen demasiado para decidir cuánto va a pagar.

                        `aria-hidden` en el icono y la frase en un `sr-only`
                        al lado: un lector de pantalla no anuncia un SVG, así
                        que sin esa frase la información de cuál aplica
                        existiría solo en píxeles.

                        El verde no sale de un token semántico de tema, por lo
                        mismo que las etiquetas de inventario: esta página la
                        ve un cliente que no eligió el tema de nadie, y el
                        verde tiene que significar lo mismo en claro y en
                        oscuro. */}
                    {aplica ? (
                      <>
                        <CircleCheck
                          className="size-4 shrink-0 translate-y-0.5 text-emerald-600"
                          aria-hidden="true"
                        />
                        <span className="sr-only">
                          Precio que se te aplica:{" "}
                        </span>
                      </>
                    ) : null}
                    <span className="truncate">
                      {t === "wholesale"
                        ? "Precio al mayor"
                        : "Precio al detal"}
                      {t === "wholesale" &&
                      producto.wholesale_min_quantity != null ? (
                        <span className="text-xs font-normal text-muted-foreground">
                          {" "}
                          desde {producto.wholesale_min_quantity}
                        </span>
                      ) : null}
                      {/* CT-184, frame 12 as approved on 2026-11-28: when the wholesale price
                          carries its own % (migration 230), each row says its own; with one %
                          for both, the chip by the title already says it. */}
                      {pctDe(t) != null && pctDe("retail") !== pctDe("wholesale") ? (
                        <PromoChip percent={pctDe(t)!} className="ml-1.5 align-middle" />
                      ) : null}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 text-right text-sm tabular-nums ${aplica ? "font-semibold" : "text-muted-foreground"}`}
                  >
                    {/* «aprox.» SOLO EN EL ESCALON QUE NO APLICA, y solo si su
                        precio en esta moneda salió de la tasa y no de lo que
                        el tendero escribió. Sin esa palabra, un número
                        calculado se lee como un precio prometido. */}
                    {p.exacto ? null : <span className="text-xs">aprox. </span>}
                    {p.antes ? (
                      <PromoPrice before={p.antes} className="justify-end">
                        <span>{p.texto}</span>
                      </PromoPrice>
                    ) : (
                      p.texto
                    )}
                    {p.bs ? (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {p.bs}
                      </span>
                    ) : null}
                  </span>
                </div>
              );
            })}
          </div>

          {/* UN SOLO SELECTOR, con las monedas del escalón que aplica. El
              error del frame era tener uno por bloque: dos listas invitan a
              elegir dos veces y solo se paga una.

              CON UNA SOLA MONEDA NO SE DIBUJA EL BOTÓN. Decisión del dueño el
              2026-10-15: si no hay nada que elegir, un radio marcado le pide
              al cliente que confirme algo que ya está decidido, y un control
              que no hace nada enseña que los controles de esta pantalla no
              hacen nada.

              LA FILA SÍ SE QUEDA, con su bandera y su importe. Es la que dice
              en qué moneda se paga, y esa información hace falta aunque no
              haya elección — sobre todo en un negocio venezolano, donde el
              cliente no puede dar por hecho cuál es.

              Y SIN `<label>` CUANDO NO HAY `<input>`: una etiqueta sin control
              al que apuntar es HTML roto, y un lector de pantalla la anuncia
              como si hubiera algo que activar. */}
          <div className="flex flex-col gap-0.5 border-t pt-2">
            {monedas.map((c) => {
              const p = escalon == null ? null : precioEn(bloque, c, escalon);
              if (p == null) return null;
              const elegida = c === moneda;
              const hayQueElegir = monedas.length > 1;
              const Fila = hayQueElegir ? "label" : "div";
              return (
                <Fila
                  key={c}
                  className={`flex items-center justify-between gap-3 py-1.5 ${
                    hayQueElegir ? "cursor-pointer" : ""
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {hayQueElegir ? (
                      <input
                        type="radio"
                        name="moneda"
                        checked={elegida}
                        onChange={() => setPreferida(c)}
                        className="size-4 shrink-0 accent-foreground"
                      />
                    ) : null}
                    <CurrencyFlagIcon currency={c} />
                    <span className="truncate text-sm">
                      {ETIQUETA_MONEDA[c] ?? `Paga en ${c}`}
                    </span>
                  </span>
                  {rotuloDeMonedaFija && !hayQueElegir ? (
                    <span className="shrink-0 text-right text-xs text-muted-foreground">
                      {rotuloDeMonedaFija}
                    </span>
                  ) : (
                    <span className="shrink-0 text-right text-sm tabular-nums">
                      {p.texto}
                      {p.bs ? (
                        <span className="block text-xs text-muted-foreground">
                          {p.bs}
                        </span>
                      ) : null}
                    </span>
                  )}
                </Fila>
              );
            })}
          </div>
        </div>
      )}

      {/* TODO LO QUE SIGUE ES HACER UN PEDIDO, y en la vista previa del
          tendero no se pinta. Decisión del dueño el 2026-10-17.

          Él nombró dos cosas —«Agregar» y el campo de la cantidad— y el
          criterio con el que las nombró: «el dueño solo puede ver la pantalla
          del listado de productos y detalle de producto, el resto del flujo
          no». Los comentarios entran por ese criterio, no por su lista: un
          campo que dice «Agrega comentarios al dueño» enseñado AL dueño, que
          además no va a ninguna parte, es peor que no estar. Queda escrito
          por si prefiere lo contrario.

          NO ES UN CANDADO DE SEGURIDAD y no pretende serlo: quien escriba a
          mano la URL del carrito llega igual. Es que lo que el tendero revisa
          tiene que ser lo que su cliente verá, y un carrito que él mismo
          llenó probando no es eso. */}
      {/* NI EN LA VISTA PREVIA NI EN UNA VENTA DEL TENDERO. «Agrega
          comentarios al dueño» enseñado AL dueño no significa nada — es la
          misma razón por la que la vista previa lo esconde, aplicada a quien
          está cobrando en vez de a quien está revisando. */}
      {isPreview || alAgregar ? null : (
        <div className="flex flex-col gap-2">
          <Label htmlFor="comentario">Comentarios</Label>
          <Textarea
            id="comentario"
            value={comentario}
            onChange={(e) => setComentario(e.target.value)}
            placeholder="Agrega comentarios al dueño"
            rows={3}
          />
        </div>
      )}

      {/* ── LA FILA DE ABAJO SE PEGA AL FONDO, A 40px ─────────────────
          Petición del dueño el 2026-10-25: *«input "+ 00 -" y botón "Agregar
          $00" deben estar también a 40 px de distancia del fondo de la
          pantalla (ajustar también en el carrito)»*. Es la misma regla que
          `DESIGN-SYSTEM.md` recoge para los botones de abajo, aplicada aquí.

          `sticky` Y NO `fixed`: esto vive dentro de una hoja que se desplaza
          —la del carrito del cliente y la de «Editar pedido» del tendero— y
          un `fixed` se saldría de ella para pegarse a la ventana.

          SE AJUSTA EN LOS DOS SITIOS DE UNA VEZ porque es el mismo
          componente, que es justo por lo que él pudo pedirlo en una frase.

          ── Y SE ESCONDE CON EL TECLADO ARRIBA, PERO NO SIEMPRE ───────
          Añadido el 2026-10-26 (`PR-H1`). Esta barra tenía las clases de
          `StickyActions` COPIADAS A MANO --hasta el `pb-[calc(...2.5rem)]`
          carácter por carácter-- y no lo único que el original añade:
          esconderse cuando el teclado tapa la pantalla. Es el fallo que el
          dueño ha reportado TRES veces, y la segunda de esas tres fue
          exactamente esto: una pantalla con las clases copiadas.

          POR QUÉ NO SE PUEDE MONTAR `StickyActions` TAL CUAL: su contenido va
          en columna (`flex-col gap-4`) y esta fila va en línea --el contador
          «- 00 +» a la izquierda y «Agregar $00» a la derecha--. Meterla ahí
          cambiaría la maqueta que el dueño pidió el 2026-10-25.

          Y POR QUÉ NO BASTA CON `useKeyboardOpen` A SECAS, que es la trampa:
          **el campo de la cantidad vive DENTRO de esta barra**. Esconderla
          mientras se teclea en él le quitaría al cliente el campo que está
          rellenando -- un fallo peor que el que se arregla. Así que se mira
          también DÓNDE está el foco: con el teclado arriba la barra se va
          solo si quien lo levantó es otro campo, que aquí es el de
          «Comentarios». */}
      {isPreview || barraTapada ? null : (
        <div className="sticky bottom-0 -mx-4 flex items-center gap-3 bg-background px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+2.5rem)]">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-10 shrink-0"
              onClick={() => paso(-1)}
              aria-label="Quitar uno"
            >
              <Minus className="size-4" />
            </Button>
            <input
              inputMode="numeric"
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
              // ESTE CAMPO MANTIENE LA BARRA EN PIE. Ver `barraTapada`: la
              // fila se esconde con el teclado arriba, salvo cuando quien lo
              // levantó es él -- esconderla aquí le quitaría al cliente el
              // campo que está rellenando.
              onFocus={() => setFocoEnLaCantidad(true)}
              onBlur={() => setFocoEnLaCantidad(false)}
              aria-label="Cantidad"
              aria-invalid={porDebajoDelMinimo}
              className={`h-10 w-16 rounded-md border bg-background text-center text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                porDebajoDelMinimo ? "border-destructive" : ""
              }`}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-10 shrink-0"
              onClick={() => paso(1)}
              aria-label="Agregar uno"
            >
              <Plus className="size-4" />
            </Button>
          </div>

          <Button
            type="button"
            className="h-12 flex-1"
            /* NO SE PUEDE AÑADIR UNA CANTIDAD QUE NO VALE. Es el mismo criterio
             que el total: con un 3 escrito bajo un mínimo de 12, el botón no
             puede ofrecer meterlo en el carrito mientras un aviso en rojo dice
             que no se puede pedir. `total` ya es null en ese caso. */
            disabled={bloque == null || moneda == null || total == null}
            onClick={() => {
              if (bloque == null || moneda == null || total == null) return;
              // EN UNA VENTA DEL TENDERO la línea sale por aquí y no se toca
              // nada más: ni el carrito del cliente en `localStorage`, ni el
              // aviso, ni la navegación. El asistente de venta guarda su
              // carrito en memoria y se encarga de volver a la cuadrícula.
              if (alAgregar) {
                alAgregar({ productId, quantity: n, currency: moneda });
                return;
              }
              agregar({
                productId,
                quantity: n,
                currency: moneda,
                comment: comentario.trim() === "" ? null : comentario.trim(),
              });
              // HOW MANY GET AS FAR AS WANTING SOMETHING: the step of the catalogue
              // funnel between looking and asking. This same screen also serves the
              // shopkeeper's sale and preview, which return above or never get here.
              if (!isPreview) {
                sendPublicEvent(token, "catalog_product_added", {
                  product_id: productId,
                  cart_lines: lineasDelCarrito.length + (lineasDelCarrito.some((l) => l.productId === productId) ? 0 : 1),
                });
              }
              toast.success("Agregado a tu carrito", {
                description: `${formatCantidad(n)} · ${total}`,
                // ARRIBA. Abajo se solapaba con la píldora «Ver carrito», que es
                // fija y aparece justo al añadir — el aviso tapaba el botón que
                // acababa de ganarse su sitio.
                //
                // This toast was the only one moved up, deliberately, so as not
                // to move every owner toast for one client toast. On 2026-11-02
                // the owner asked for exactly that («arregla el solape de avisos
                // en las otras pantallas»), so the root `Toaster` now opens every
                // toast at the top (components/ui/sonner.tsx) and this one no
                // longer needs its own `position`.
              });
              // SE VUELVE AL CATÁLOGO, a petición del dueño el 2026-10-15.
              //
              // Quien acaba de añadir algo no quiere seguir mirando lo que ya
              // añadió: quiere seguir comprando. Quedándose aquí, el único
              // camino de vuelta era la flecha de arriba, y la pantalla seguía
              // ofreciendo «Agregar» sobre un producto que ya está dentro — que
              // es como se añade lo mismo dos veces sin querer.
              //
              // EL CARRITO NO SE PIERDE Y NO HAY QUE HACER NADA PARA ELLO: vive
              // en `localStorage`, no en el estado de esta pantalla. Esa es
              // justamente la propiedad que hace que esto sea un `push` y no
              // haya que pasar nada por la URL.
              //
              // El aviso sobrevive al salto porque el `Toaster` está en el
              // layout raíz, así que el cliente lee «Agregado a tu carrito» ya
              // en el catálogo — que es donde le sirve de confirmación.
              router.push(volverAlCatalogo ?? `/c/${token}`);
            }}
          >
            <Plus className="size-4" /> Agregar {total ?? ""}
          </Button>
        </div>
      )}

      {/* EN ROJO Y SOLO CUANDO HAY UN NÚMERO POR DEBAJO. Lo pidió el dueño el
          2026-10-14 para el producto que solo se vende al mayor: ahí no hay
          otro precio al que caer, así que pedir menos no significa nada. */}
      {porDebajoDelMinimo ? (
        <p className="text-xs leading-relaxed text-destructive">
          Este producto se vende desde {minimo} unidades.
        </p>
      ) : null}
    </div>
  );
}
