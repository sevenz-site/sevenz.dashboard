"use client";

import { roundMoney, moneyTolerance } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import Link from "next/link";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OrderCurrencyRemoveButton } from "@/components/dashboard/order-currency-remove-button";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { useBorrador } from "@/components/dashboard/order-registration-summary";
import { lineasAgregadasEn } from "@/lib/orders/borrador-de-registro";
import { formatBs } from "@/lib/exchange-rate/format";
import { formatCantidad } from "@/lib/products/cantidad";
import { useOrderPromo } from "@/components/dashboard/order-promo-context";
import { partesDeLaLinea, totalesDeLasPartes } from "@/lib/orders/promo-del-pedido";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import {
  tieneAlgoQueCobrar,
  type BloqueDeMoneda,
} from "@/lib/orders/bloques-de-moneda";
import {
  currencyName,
  formatComputedAmount, formatPriceAmount,
  priceIn,
  type BolivarRates,
} from "@/lib/products/price";

// ONE CURRENCY BLOCK OF `1/4 Pedido` — frame `1654:15548` («Order Section»),
// read with the desktop bridge on 2026-10-25.
//
// ===========================================================================
// THIS CARD IS `CT-147`
//
// Before it, the screen drew one card PER PRODUCT and each one was registered
// on its own: eight products meant sixteen screens, and two of them in the
// same currency with different terms meant one of the terms was silently
// dropped. The owner: *«el registro/pago debería hacerse por moneda no por
// producto (…) no puede salir a producción así»*.
//
// So the unit of work is this card. Its «Registrar» opens `2/4` for the whole
// block, and the term is asked once, at `3/4`, for everything in it.
//
// ===========================================================================
// «REGISTRAR» OR «EDITAR», AND WHAT THAT PAIR MEANS
//
// The frame draws the dollar block with «Editar» and the euro block with
// «Registrar». Asked which state that was, the owner answered on 2026-10-25
// that the dollar block **is not registered yet**: nothing is written until
// the last block is filled in and the flow finishes.
//
// So the pair is about the DRAFT, not the ledger: «Registrar» on a block
// nobody has filled in, «Editar» on one that already has an amount waiting.
// Which is also why this card has to be a client component — only the browser
// knows what is in the draft.
function conMayuscula(palabra: string): string {
  return palabra.charAt(0).toUpperCase() + palabra.slice(1);
}

export function OrderCurrencyBlockCard({
  pedidoId,
  bloque,
  rates,
  hrefRegistrar,
  sePuedeQuitar,
}: {
  pedidoId: string;
  bloque: BloqueDeMoneda;
  rates: BolivarRates | null;
  hrefRegistrar: string;
  // ── ¿SE PUEDE QUITAR ESTA MONEDA? ─────────────────────────────────
  //
  // `false` cuando es la única que le queda al pedido: entonces el botón no
  // se dibuja. Decisión del dueño el 2026-10-26 --un pedido vacío no se puede
  // registrar y no tiene nada que enseñar, así que ofrecerlo sería llevarlo a
  // un callejón--.
  //
  // LO DECIDE LA PÁGINA Y NO ESTA TARJETA porque la pregunta es sobre el
  // pedido entero y cada tarjeta solo conoce su bloque. La acción del
  // servidor lo vuelve a comprobar: esta pantalla puede ser una pestaña vieja
  // que todavía dibuja dos.
  sePuedeQuitar: boolean;
}) {
  const usdEur = useUsdEurDecimals();
  const borrador = useBorrador(pedidoId);
  const yaTieneMonto = borrador?.monedas?.[bloque.moneda] != null;
  const registrable = tieneAlgoQueCobrar(bloque);
  // The block's total as the server drew it, plus what was added on step 1/3.
  // ORDERED LINES ARE LEFT AS THEY WERE: this card has never applied «Editar»,
  // and changing that is not part of the 2026-11-19 request.
  const agregadas = lineasAgregadasEn(borrador, bloque.moneda);
  // CT-184: what the promotions did. An ordered line shows the % and list price the order
  // sealed; an added one is priced today, with today's promotion (`partesDeLaLinea`). Both
  // de contado, like the rest of the flow until the payment says otherwise.
  const promo = useOrderPromo();
  const sellada = (id: string) => promo?.selladas[id] ?? null;
  const deAgregada = (a: (typeof agregadas)[number]) =>
    totalesDeLasPartes(
      partesDeLaLinea({
        lineaId: a.id,
        productId: a.productId,
        cantidad: a.quantity,
        cantidadPedida: null,
        moneda: bloque.moneda,
        monedaSellada: null,
        precioSellado: null,
        precioDeHoy: a.unitPrice ?? 0,
        tier: a.tier,
        promo,
      }, usdEur),
      usdEur, bloque.moneda,
    );
  const pctDeAgregada = (a: (typeof agregadas)[number]) =>
    a.productId && promo?.hoy ? (promo.hoy[a.tier ?? "retail"][a.productId] ?? null) : null;
  // Rounded at the block currency's precision (USD/EUR 3, COP 2, VES 4): owner's decision of
  // 2026-12-17. A flat 2 here also cut bolívar blocks to céntimos.
  const total = roundMoney(
    bloque.total + agregadas.reduce((s, a) => s + deAgregada(a).cash, 0),
    bloque.moneda, usdEur,
  );
  const sinDescuento = roundMoney(
    bloque.lineas.reduce(
      (s, l) => s + (l.productId ? (sellada(l.id)?.listPrice ?? l.precioUnitario) * l.cantidad : 0),
      0,
    ) + agregadas.reduce((s, a) => s + deAgregada(a).list, 0),
    bloque.moneda, usdEur,
  );

  // `?.amount ?? null`: `priceIn` devuelve null cuando no hay tasa para esa
  // moneda, que en un negocio colombiano es SIEMPRE —no hay bolívares que
  // enseñar— y en uno venezolano es el rato en que el BCV no contesta. Las
  // dos salen igual: sin la línea de abajo, no con un cero.
  const enBs = rates
    ? (priceIn("VES", { amount: total, currency: bloque.moneda }, rates, usdEur)
        ?.amount ?? null)
    : null;

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2.5 pb-4">
        {/* «en Dólares», con MAYÚSCULA, que es como lo escribe el frame
            (`1654:15548`). `currencyName` devuelve la palabra en minúscula
            porque en el resto de la app va dentro de una frase; aquí es el
            final de un título. */}
        <h3 className="flex-1 text-base font-semibold">
          Resumen de pedido en {conMayuscula(currencyName(bloque.moneda))}
        </h3>
        <CurrencyFlagIcon currency={bloque.moneda} className="size-6 shrink-0" />
      </div>

      {/* THE THREE COLUMNS OF THE FRAME, and their widths are its: the name
          takes about 40% and the two figures split the rest. `tabular-nums`
          so a column of amounts lines up, which the frame gets for free from
          its own font and a browser does not. */}
      <div className="flex flex-col gap-2 pb-3">
        <div className="flex gap-1.5 text-xs text-muted-foreground">
          <span className="flex-[1.4]">Producto</span>
          <span className="flex-1 text-right">Cantidad</span>
          <span className="flex-1 text-right">Por pagar</span>
        </div>
        {bloque.lineas.map((l) => (
          <div key={l.id} className="flex gap-1 text-xs">
            <span className="flex-[1.4] truncate">{l.nombre}</span>
            <span className="flex-1 text-right tabular-nums">
              {formatCantidad(l.cantidad)}
            </span>
            <span className="flex-1 text-right tabular-nums">
              {l.productId == null ? (
                // A LINE WHOSE PRODUCT LEFT THE CATALOGUE. The owner's
                // decision of 2026-10-24 is that it is excluded and said so —
                // here that is a dash instead of a figure, because a price
                // for something that cannot be sold would be a promise.
                <span className="text-muted-foreground">—</span>
              ) : (
                <span className="inline-flex flex-wrap items-center justify-end gap-1">
                  {sellada(l.id) ? <PromoChip percent={sellada(l.id)!.percent} /> : null}
                  <PromoPrice
                    before={sellada(l.id) ? formatComputedAmount(sellada(l.id)!.listPrice * l.cantidad, bloque.moneda, usdEur) : null}
                  >
                    {formatComputedAmount(l.precioUnitario * l.cantidad, bloque.moneda, usdEur)}
                  </PromoPrice>
                </span>
              )}
            </span>
          </div>
        ))}
        {/* THE PRODUCTS ADDED ON STEP 1/3 (owner's request of 2026-11-19),
            after the ordered ones as on that screen. Without them this card
            would total less than the sale it registers. They come from the
            draft; their price is the one the step showed, and the server
            prices them again on its own. */}
        {agregadas.map((a) => (
          <div key={a.id} className="flex gap-1 text-xs">
            <span className="flex-[1.4] truncate">{a.nombre}</span>
            <span className="flex-1 text-right tabular-nums">
              {formatCantidad(a.quantity)}
            </span>
            <span className="inline-flex flex-1 flex-wrap items-center justify-end gap-1 tabular-nums">
              {pctDeAgregada(a) && deAgregada(a).list > deAgregada(a).cash ? <PromoChip percent={pctDeAgregada(a)!} /> : null}
              <PromoPrice
                before={deAgregada(a).list > deAgregada(a).cash + moneyTolerance(bloque.moneda) ? formatPriceAmount(deAgregada(a).list, bloque.moneda, usdEur) : null}
              >
                {formatPriceAmount(deAgregada(a).cash, bloque.moneda, usdEur)}
              </PromoPrice>
            </span>
          </div>
        ))}
      </div>

      <div className="flex items-start justify-between gap-1 border-t pt-2">
        <span className="text-base font-semibold">Total</span>
        <div className="flex flex-col items-end gap-1">
          <PromoPrice before={sinDescuento > total + moneyTolerance(bloque.moneda) ? formatPriceAmount(sinDescuento, bloque.moneda, usdEur) : null}>
            <span className="text-base font-semibold tabular-nums">
              {formatPriceAmount(total, bloque.moneda, usdEur)}
            </span>
          </PromoPrice>
          {enBs != null ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatBs(enBs)}
            </span>
          ) : null}
        </div>
      </div>

      {/* ── LOS DOS BOTONES, A MEDIO ANCHO CADA UNO ──────────────────
          Frames `1708:15285` (pre-registrado) y `1708:15082` (por
          registrar), medidos: fila horizontal, 16px entre ellos, 16 de aire
          arriba y los dos del mismo ancho. «Eliminar» va en plano --sin
          relleno ni borde-- y al lado el de siempre: relleno oscuro para
          «Registrar», con borde para «Editar».

          «ELIMINAR» A LA IZQUIERDA, que es donde lo pone el frame. No es
          indiferente: el pulgar derecho cae antes en la derecha, y ahí está
          el botón que NO destruye nada. */}
      <div className="flex gap-4 pt-4">
        {registrable && sePuedeQuitar ? (
          <OrderCurrencyRemoveButton
            pedidoId={pedidoId}
            moneda={bloque.moneda}
            // CUÁNTOS SE LLEVA, para que el diálogo lo diga. «¿Seguro?» a
            // secas es una frase que se toca sin leer.
            cuantosProductos={bloque.lineas.length + agregadas.length}
            className="h-10 flex-1"
          />
        ) : null}
        {registrable ? (
          <Button
            variant={yaTieneMonto ? "outline" : "default"}
            className="h-10 flex-1"
            asChild
          >
            <Link href={hrefRegistrar}>
              {yaTieneMonto ? <Pencil className="size-5" /> : <Plus className="size-5" />}
              {/* ── «EDITAR» SE QUEDA, Y ESO CORRIGE LO DE ESTA MAÑANA ──
                  El 2026-10-28 puse aquí «Registrar y finalizar» cuando era
                  la última moneda, para cerrar un camino que no se veía. El
                  dueño lo revisó ese mismo día con su frame `1782:14792` y
                  decidió otra cosa, mejor: el botón de ACABAR va abajo, a lo
                  ancho de la pantalla, y esta tarjeta conserva su «Editar».
                  Sus palabras: *«mantener el botón de "Editar" para editar el
                  pedido en esa moneda»*.
                  Y tiene razón: este botón edita UNA moneda, y acabar es una
                  acción sobre el PEDIDO. Dos alcances, dos sitios. */}
              {yaTieneMonto ? "Editar" : "Registrar"}
            </Link>
          </Button>
        ) : (
          // NO BUTTON AT ALL, and a reason instead. Offering «Registrar» on a
          // block the server is going to refuse teaches the shopkeeper that
          // the app's buttons sometimes do nothing — and the refusal would
          // arrive three screens later, after they filled in an amount.
          <p className="text-xs text-muted-foreground">
            Ninguno de estos productos sigue en tu catálogo, así que no hay
            nada que cobrar en {currencyName(bloque.moneda).toLowerCase()}.
          </p>
        )}
      </div>
    </div>
  );
}
