"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { costoDeLaFicha } from "@/lib/products/margin-price";
import { conHoy } from "@/lib/exchange-rate/format";
import { forwardRef } from "react";
import { ChevronRight, ImageOff } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
// LAS DOS FILAS VIVEN FUERA desde el 2026-10-26, porque la ficha del producto
// del lado del dueno (frame 1730:14329) dibuja exactamente las mismas.
import { BloqueDePrecios, Fila } from "@/components/dashboard/product-detail-rows";
import { PRODUCT_PHOTO_BOX, ProductPhoto } from "@/components/product-photo";
import { ProductThumbnail } from "@/components/product-thumbnail";
import {
  formatPriceAmount,
  type BolivarRates,
  type PriceCurrency,
  type PriceTier,
} from "@/lib/products/price";
import { roundMoney } from "@/lib/money/decimals";
import type { OrderProductRow } from "@/lib/orders/catalog-orders";
import { EmptyState } from "@/components/dashboard/empty-state";
import { DescriptionText } from "@/components/description-text";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";

// WHAT THEY ASKED FOR, IN DETAIL — frame 1371:7229, the owner's request of
// 2026-10-17. A line of an order opens and shows the product.
//
// ===========================================================================
// THE TWO HALVES OF THIS DIALOG ANSWER TWO DIFFERENT QUESTIONS, and keeping
// them apart is the whole design:
//
//   · THE «Pedido» CARD IS SEALED. How many, at what price, at which tier --
//     what the customer actually agreed to, stored in `catalog_order_items`
//     at the moment of ordering and never recomputed. Its bolívar line is the
//     exception and says so in the word "hoy": the figure is sealed, what it
//     is worth in bolívares today is not.
//
//   · EVERYTHING BELOW IS TODAY'S CATALOGUE. Stock, cost, supplier, margins
//     and prices are the shopkeeper's own numbers, and he is reading them to
//     decide whether to fulfil this order. A stock of "12" from last Tuesday
//     helps nobody; a frozen cost or margin would be actively misleading.
//
// The owner chose this on 2026-10-17 after the frame contradicted an earlier
// decision of his own to seal the descriptive fields too. Both are on the
// record: the earlier one was mine to propose, and his frame is more specific
// and more recent. WHAT IT COSTS is that changing a product's photo or
// description changes what an old order's dialog shows -- which is why the
// catalogue block carries its own heading rather than blending into the card.
//
// ===========================================================================
// A DELETED PRODUCT IS A REAL STATE, not an error. `catalog_order_items`
// keeps the name and the price, so the row in the list still reads and the
// sealed card still works. Only the catalogue half is missing, and the dialog
// says that in a sentence instead of opening half empty with blank rows.

export function OrderProductSheet({
  nombreEnElPedido,
  cantidad,
  precioUnitario,
  moneda,
  escalon,
  comentario,
  producto,
  rates,
  children,
}: {
  // Lo SELLADO. Llega de `catalog_order_items` y no se recalcula.
  nombreEnElPedido: string;
  cantidad: number;
  precioUnitario: number;
  moneda: PriceCurrency;
  escalon: PriceTier;
  comentario: string | null;
  // El catálogo de HOY. null = el producto ya no está.
  producto: OrderProductRow | null;
  rates: BolivarRates | null;
  children: React.ReactNode;
}) {
  const usdEur = useUsdEurDecimals();
  // At the line currency's precision (USD/EUR 3, COP 2, VES 4): owner's decision of 2026-12-17.
  const totalLinea = roundMoney(cantidad * precioUnitario, moneda, usdEur);

  // EL EQUIVALENTE EN BOLÍVARES ES EL DE HOY, y la palabra «hoy» no es
  // decorado: el monto está sellado y su valor en bolívares no, porque la
  // tasa se mueve todos los días. Decisión del dueño el 2026-10-17, y el
  // frame lo escribe con esa misma palabra.
  const bsPorUnidad =
    rates == null
      ? null
      : moneda === "USD"
        ? rates.usd
        : moneda === "EUR"
          ? rates.eur
          : null;
  const enBolivares = bsPorUnidad == null ? null : totalLinea * bsPorUnidad;

  const foto = producto?.photo_path || null;

  const baseDetal =
    producto?.price_retail != null && producto.base_currency_retail
      ? { amount: Number(producto.price_retail), currency: producto.base_currency_retail as PriceCurrency }
      : null;
  const baseMayor =
    producto?.price_wholesale != null && producto.base_currency_wholesale
      ? { amount: Number(producto.price_wholesale), currency: producto.base_currency_wholesale as PriceCurrency }
      : null;

  return (
    // ── UNA HOJA Y NO UN DIÁLOGO — frame `1519:11100` ────────────────────
    //
    // Instrucción del dueño el 2026-10-24: *«Detalle del producto es un
    // componente Sheet»*, y el frame lo dibuja pegado abajo, con sus esquinas
    // superiores redondeadas.
    //
    // ES LA MISMA RAZÓN QUE EL BUSCADOR DE CLIENTE del 2026-10-22, escrita en
    // su propio archivo: un diálogo se centra en la pantalla, y en un teléfono
    // una ficha larga —aquí son nueve filas y una foto— se centra sobre un
    // alto que no le cabe y deja el título por encima del borde, sin forma de
    // subir hasta él. Una hoja nace pegada abajo y crece hacia arriba, que es
    // por donde ya crecía.
    //
    // `max-h-[90svh]` Y NO `85vh`: `vh` mide el viewport GRANDE —el que habría
    // si la barra del navegador estuviera escondida— así que en un teléfono
    // con la barra a la vista ese 85% es más alto que la pantalla. `svh` mide
    // el que de verdad se ve. Es el mismo problema del `100vh` que CLAUDE.md
    // ya nombra para iPhone.
    <Sheet>
      <SheetTrigger asChild>{children}</SheetTrigger>
      <SheetContent side="bottom" className="max-h-[90svh] overflow-y-auto rounded-t-xl">
        <SheetHeader>
          <SheetTitle>Detalle del producto</SheetTitle>
        </SheetHeader>

        {/* ── LOS 16px DE LOS LADOS, QUE UNA HOJA NO TRAE ──────────────────
            `SheetHeader` trae su propio `p-4`; `SheetContent` NO trae ninguno,
            y `DialogContent` —de donde viene este contenido— sí lo traía. Al
            pasar a hoja el 2026-10-24, las filas quedaron pegadas a los dos
            bordes y los valores de la derecha se salían de la pantalla.

            Es el mismo arreglo, por la misma razón, que el buscador de cliente
            lleva escrito desde el 2026-10-23, y la regla de `DESIGN-SYSTEM.md`:
            16px a los lados, todas las pantallas.

            VA AQUÍ Y NO EN `SheetContent`: ese componente lo usan todas las
            hojas de la app y varias ponen su propio relleno dentro. Cambiarlo
            allí sumaría dos rellenos en todas ellas. */}
        <div className="flex flex-col gap-4 px-4 pb-6">

        {/* EL NOMBRE ES EL DEL PEDIDO, no el del catálogo. Si el tendero
            renombró el producto después, lo que el cliente pidió se llamaba
            así -- y ésa es la fila que tiene que poder reconocer. */}
        <h2 className="text-2xl leading-8">{nombreEnElPedido}</h2>

        {foto ? (
          <ProductPhoto
            path={foto}
            alt={nombreEnElPedido}
            width={656}
            height={656}
            className={`${PRODUCT_PHOTO_BOX} h-auto rounded-[10px] border`}
          />
        ) : (
          // El hueco dibujado en vez de nada, igual que en la ficha de un
          // movimiento sin foto: dice que aquí cabe una foto y este producto
          // no la tiene.
          <div className={`flex ${PRODUCT_PHOTO_BOX} flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed bg-muted/40 text-muted-foreground`}>
            <ImageOff className="size-5" aria-hidden />
            <span className="text-xs">Sin foto</span>
          </div>
        )}

        {/* LO SELLADO, en su propia tarjeta y separado de todo lo demás. */}
        <div className="flex items-center gap-1.5 rounded-[10px] border px-4 py-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">Pedido</span>
            <span className="text-xl leading-7 text-money-in tabular-nums">
              {cantidad} × {formatPriceAmount(precioUnitario, moneda, usdEur)}
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {escalon === "wholesale" ? "al mayor" : "al detal"}
            </span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col items-end justify-center gap-0.5">
            {/* LA BANDERA AL BORDE DERECHO: esta columna es `items-end`. Ver
                `DESIGN-SYSTEM.md`, regla del dueño del 2026-10-24. */}
            <span className="flex items-center gap-1 text-sm tabular-nums">
              {formatPriceAmount(totalLinea, moneda, usdEur)}
              <CurrencyFlagIcon currency={moneda} />
            </span>
            {enBolivares != null ? (
              <span className="w-full text-right text-xs text-muted-foreground tabular-nums">
                {conHoy(formatPriceAmount(enBolivares, "VES", usdEur))}
              </span>
            ) : null}
          </div>
        </div>

        {/* EL COMENTARIO DEL CLIENTE, cuando lo escribió. No está en el frame
            porque el mock no tiene ninguno, pero la lista ya lo enseña y
            quitarlo del detalle lo escondería justo donde se mira de cerca.
            `whitespace-pre-line` por la misma razón que en la lista: sus
            saltos de línea son parte de lo que pidió. */}
        {comentario ? (
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-muted-foreground">Comentario</span>
            <p className="text-sm leading-snug break-words whitespace-pre-line">{comentario}</p>
          </div>
        ) : null}

        {producto == null ? (
          <EmptyState
            title="Este producto ya no está en tu catálogo"
            subtitle="El pedido conserva lo que se acordó."
          />
        ) : (
          <>
            <div className="flex flex-col">
              <Fila nombre="Disponible en inventario">
                {producto.stock_opening == null ? "—" : producto.stock_opening}
              </Fila>
              <Fila
                nombre="Costo"
                bandera={
                  producto.cost != null && producto.cost_currency && producto.cost_currency !== "OTHER"
                    ? (producto.cost_currency as PriceCurrency)
                    : undefined
                }
              >
                {producto.cost == null
                  ? "—"
                  : producto.cost_currency === "OTHER"
                    ? // La moneda «Otro» se escribe a mano y no tiene bandera
                      // ni formato: se enseña tal cual la tecleó el tendero.
                      `${producto.cost} ${producto.cost_currency_other ?? ""}`.trim()
                    : formatPriceAmount(Number(producto.cost), producto.cost_currency as PriceCurrency, usdEur)}
              </Fila>
              <Fila nombre="Proveedor">{producto.supplier?.trim() || "No registrado"}</Fila>
              {producto.unit?.trim() ? <Fila nombre="Unidad">{producto.unit}</Fila> : null}
              {producto.description?.trim() ? (
                <div className="flex flex-col gap-1 py-2">
                  <span className="text-xs text-muted-foreground">Descripción</span>
                  <DescriptionText text={producto.description} />
                </div>
              ) : null}
            </div>

            <BloqueDePrecios
              costo={costoDeLaFicha(producto)}
              titulo="Venta al detal"
              margenLabel="Margen al detal"
              margen={producto.margin_retail_pct == null ? null : Number(producto.margin_retail_pct)}
              base={baseDetal}
              rates={rates}
              overrides={producto.overrides?.retail as Partial<Record<PriceCurrency, number>> | undefined}
            />
            {/* «Margen al mayor», y el frame dice «Margen al detal» en los dos
                bloques. Corregido a petición del dueño el 2026-10-17: repetir
                la etiqueta haría que los dos márgenes se leyeran como el
                mismo número puesto dos veces. */}
            <BloqueDePrecios
              costo={costoDeLaFicha(producto)}
              titulo="Venta al mayor"
              margenLabel="Margen al mayor"
              margen={
                producto.margin_wholesale_pct == null ? null : Number(producto.margin_wholesale_pct)
              }
              base={baseMayor}
              rates={rates}
              overrides={producto.overrides?.wholesale as Partial<Record<PriceCurrency, number>> | undefined}
            />
          </>
        )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// LA FILA DE LA LISTA, que es lo que abre el diálogo. Vive aquí y no en la
// página porque las dos piezas son una sola cosa: una fila que no abre nada
// no necesitaría ni la miniatura ni el chevron.
//
// REENVÍA LA REF Y ESPARCE LAS PROPS, y las dos cosas son obligatorias aquí.
// `DialogTrigger asChild` no envuelve a su hijo: lo CLONA y le cuelga sus
// manejadores y su ref. Un componente que no los acepta se renderiza
// perfectamente y no abre nada -- que es exactamente lo que pasó la primera
// vez que se probó esta fila: ni error en consola, ni aviso, solo un botón
// que no hacía nada al tocarlo.
export const OrderProductRowButton = forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<"button"> & {
    nombre: string;
    cantidad: number;
    precioUnitario: number;
    moneda: PriceCurrency;
    escalon: PriceTier;
    fotoPath: string | null;
    // CT-184: what the promotion did to this line, as the order sealed it (frame 18).
    precioDeLista?: number | null;
    porcentaje?: number | null;
  }
>(function OrderProductRowButton(
  { nombre, cantidad, precioUnitario, moneda, escalon, fotoPath, precioDeLista = null, porcentaje = null, ...props },
  ref,
) {
  const usdEur = useUsdEurDecimals();
  const total = roundMoney(cantidad * precioUnitario, moneda, usdEur);
  const conDescuento = porcentaje != null && precioDeLista != null;

  return (
    <button
      {...props}
      ref={ref}
      type="button"
      className="flex w-full items-center justify-between gap-2 rounded-[10px] border p-2 text-left hover:bg-muted/40"
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {/* The list's small square, so it fills (owner, 2026-12-13; see `PRODUCT_LIST_FIT`). It
            drew the full photo until then; the thumbnail is lighter and falls back to it. */}
        {fotoPath ? (
          <ProductThumbnail
            path={fotoPath}
            alt=""
            width={80}
            height={80}
            fit="list"
            className="size-10 shrink-0 rounded border"
          />
        ) : (
          <span className="flex size-10 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
            <ImageOff className="size-4" aria-hidden />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-base font-semibold">{nombre}</span>
          <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {/* THE DISCOUNT IS SEEN (CLAUDE.md, «Todo descuento se ve», 2026-11-28). */}
            {conDescuento ? <PromoChip percent={porcentaje} /> : null}
            <PromoPrice before={conDescuento ? formatPriceAmount(precioDeLista, moneda, usdEur) : null}>
              <span>
                {cantidad} × {formatPriceAmount(precioUnitario, moneda, usdEur)}
              </span>
            </PromoPrice>
            <span>· {escalon === "wholesale" ? "al mayor" : "al detal"}</span>
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="flex flex-col items-end">
          <span className="flex items-center gap-1 text-sm tabular-nums">
            <CurrencyFlagIcon currency={moneda} />
            {formatPriceAmount(total, moneda, usdEur)}
          </span>
          {conDescuento ? (
            <s className="text-xs text-muted-foreground tabular-nums">
              <span className="sr-only">Antes </span>
              {formatPriceAmount(roundMoney(cantidad * precioDeLista, moneda, usdEur), moneda, usdEur)}
            </s>
          ) : null}
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </span>
    </button>
  );
});
