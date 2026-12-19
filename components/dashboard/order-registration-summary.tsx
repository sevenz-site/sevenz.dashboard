"use client";

import { tidyMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useRef, useSyncExternalStore } from "react";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { formatBs } from "@/lib/exchange-rate/format";
import {
  instantanea,
  suscribirseAlBorrador,
  type BorradorDeRegistro,
} from "@/lib/orders/borrador-de-registro";
import { partesDeLaLinea, totalesDeLasPartes, type PromoDelPedido } from "@/lib/orders/promo-del-pedido";
import {
  currencyName,
  formatPriceAmount,
  priceIn,
  type BolivarRates,
  type PriceCurrency,
} from "@/lib/products/price";

// WHAT THIS ORDER WOULD BECOME, PER CURRENCY — frame `1564:11979`, the block
// that appears inside «Pedido» once at least one line has been registered.
//
// Five figures, and the order of them is the frame's: «Total en X», «Abonó en
// X», «Debe (esta venta)», «Deuda antigua», «Deuda total». The last one is
// the only figure a shopkeeper actually tells the customer out loud, which is
// why it is the one in bold with its bolívares underneath.
//
// ===========================================================================
// IT COUNTS ONLY THE LINES ALREADY REGISTERED
//
// Not the whole order: the owner's decision of 2026-10-24 is that products
// left unregistered do not enter the sale. So a card that summed everything
// would be promising a debt the sale is not going to write.
//
// AND IT COUNTS THEM IN THE EDITED CURRENCY, not the sealed one. «Editar» can
// move a line from dollars to euros, and totalling it under the currency the
// customer originally saw would make this card disagree with the sale by a
// whole ledger.
export type LineaDelPedido = {
  id: string;
  // CT-184: for today's promotion on a quantity priced today. Optional: older callers.
  productId?: string | null;
  cantidad: number;
  precioUnitario: number;
  moneda: PriceCurrency;
  // CT-184: the line carried a promotion; priced like `registrarVenta` when its quantity changes.
  promo?: boolean;
};

// ── SE SUSCRIBE DE VERDAD DESDE EL 2026-10-26 ─────────────────────────
//
// Hasta ese día el primer argumento era un `() => () => {}`: un «no me avises
// nunca». Con eso, `getSnapshot` solo se vuelve a leer cuando React repinta
// el componente por otra razón, y editar una línea no es ninguna — la hoja se
// cierra, `router.refresh()` vuelve a pedir la pantalla al servidor, y el
// servidor no ve el borrador. La tarjeta se quedaba diciendo la cantidad
// vieja.
//
// Lo reportó el dueño con la captura: *«selecciono 4 > selecciono "Agregar" >
// Resultado: no se agregan»*. Se agregaba; no se contaba.
//
// `suscribirseAlBorrador` es el aviso que `sessionStorage` no da en la propia
// pestaña. Ver su comentario en `lib/orders/borrador-de-registro.ts`.
export function useBorrador(pedidoId: string): BorradorDeRegistro | null {
  const cache = useRef<BorradorDeRegistro | null | undefined>(undefined);
  return useSyncExternalStore(
    suscribirseAlBorrador,
    () => {
      cache.current = instantanea(pedidoId);
      return cache.current;
    },
    () => null,
  );
}

// THE PER-CURRENCY ROLL-UP, computed from the draft and the order's lines.
// Exportada desde que el «Continuar» del pie necesitaba esta misma cuenta.
// Ese botón se quitó el 2026-10-25 --el sitemap no lo dibuja--, pero la
// función se queda exportada: es la única cuenta de «qué hay resuelto» del
// flujo, y tenerla en un sitio es lo que impide que dos pantallas se
// contradigan sobre lo mismo.
export function resumirPorMoneda(
  lineas: LineaDelPedido[],
  borrador: BorradorDeRegistro | null,
  // CT-184: the order's promotions (`useOrderPromo`), so this total is the de-contado figure
  // the screens show. Without it, sealed prices and the draft's `unitPrice`, as before.
  usdEur: UsdEurDecimals, promo: PromoDelPedido | null = null,
): Map<PriceCurrency, { total: number; abonado: number }> {
  const porMoneda = new Map<
    PriceCurrency,
    { total: number; abonado: number }
  >();
  if (!borrador) return porMoneda;

  // ── EL ABONO ES DE LA MONEDA, NO DE LA LÍNEA — `CT-147` ─────────────
  //
  // Antes cada línea traía su propio abono y esto los sumaba. Desde el
  // 2026-10-25 el tendero teclea UNA cifra por moneda, así que el total se
  // sigue sumando línea a línea pero el abono se lee una sola vez por
  // bloque. Sumarlo por línea ahora multiplicaría el abono por el número de
  // productos de esa moneda -- y el tendero vería su deuda saldada con un
  // pago que no hizo.
  for (const linea of lineas) {
    const edicion = borrador.editadas?.[linea.id];
    const moneda =
      (edicion?.currency as PriceCurrency | undefined) ?? linea.moneda;
    // Una moneda que el tendero todavía no ha rellenado no entra: esta
    // tarjeta dice qué va a ser la venta, y eso aún no lo es.
    if (!borrador.monedas[moneda]) continue;
    const cantidad = edicion?.quantity ?? linea.cantidad;
    // EL PRECIO DE LA EDICIÓN MANDA, igual que en las otras tres cifras del
    // flujo: una línea que subió al mínimo de mayoreo cuesta menos por
    // unidad, y esta tarjeta dice en qué va a quedar la deuda del cliente.
    // CT-184: a promotion line keeps the sealed price for what was ordered (owner's decision
    // of 2026-11-27) and the rest is priced today, with today's promotion (2026-11-28); a line
    // moved to another currency has no sealed price there. `partesDeLaLinea` is the one rule,
    // shared with every other figure of the flow.
    const total = totalesDeLasPartes(
      partesDeLaLinea({
        lineaId: linea.id,
        productId: linea.productId ?? null,
        cantidad,
        cantidadPedida: linea.cantidad,
        moneda,
        monedaSellada: linea.moneda,
        precioSellado: linea.precioUnitario,
        precioDeHoy: edicion?.unitPrice,
        tier: edicion?.tier,
        promo,
      }, usdEur),
      usdEur, moneda,
    ).cash;

    const acc = porMoneda.get(moneda) ?? { total: 0, abonado: 0 };
    // At the currency's precision (USD/EUR 3, COP 2, VES 4): owner's decision of 2026-12-17.
    acc.total = tidyMoney(acc.total + total, moneda);
    porMoneda.set(moneda, acc);
  }
  // THE PRODUCTS ADDED ON STEP 1/3 (2026-11-19) are part of what this sale
  // charges, so they count towards whether something is left on credit -- the
  // «mala paga» warning reads this. Same rule as above: only currencies with a
  // payment already typed.
  for (const a of Object.values(borrador.agregadas ?? {})) {
    const moneda = a.currency as PriceCurrency;
    if (!borrador.monedas[moneda]) continue;
    const total = totalesDeLasPartes(
      partesDeLaLinea({
        lineaId: "agregada",
        productId: a.productId,
        cantidad: a.quantity,
        cantidadPedida: null,
        moneda,
        monedaSellada: null,
        precioSellado: null,
        precioDeHoy: a.unitPrice ?? 0,
        tier: a.tier,
        promo,
      }, usdEur),
      usdEur, moneda,
    ).cash;
    const acc = porMoneda.get(moneda) ?? { total: 0, abonado: 0 };
    acc.total = tidyMoney(acc.total + total, moneda);
    porMoneda.set(moneda, acc);
  }
  // Y el abono, una vez por moneda, después de haber sumado los totales.
  for (const [moneda, acc] of porMoneda) {
    acc.abonado = tidyMoney(borrador.monedas[moneda]?.amount ?? 0, moneda);
  }
  return porMoneda;
}

// ── ¿ESTE REGISTRO DEJA ALGO DEBIENDO? ────────────────────────────────
//
// LO QUE DECIDE SI SALE EL AVISO DE «MALA PAGA», y por eso se calcula con la
// misma función que dibuja las cifras del flujo: un aviso que apareciera con
// otra cuenta que la pantalla diría lo contrario de lo que el tendero ve.
//
// SOLO CUANDO SE FÍA, que es lo que hacía el diálogo original de
// `add-movement-dialog.tsx` --`isFlagged && type === "charge"`--: un abono y
// una venta pagada entera no prestan nada, así que avisar ahí sería una alarma
// que suena siempre. Y una alarma que suena siempre se deja de leer, que es
// exactamente lo que no puede pasarle a esta.
//
// LAS LÍNEAS SIN PRODUCTO NO ENTRAN, y eso lo filtra quien llama: una línea
// descatalogada no se cobra, así que contarla inventaría una deuda y el aviso
// saldría sobre una venta de contado.
//
// EN LA DUDA, AVISA: si una moneda del borrador no tiene líneas que sumar
// --porque la edición las movió a otra-- su total sale 0 y su abono también,
// así que no cuenta como fiado. Eso es correcto, y el sesgo general es el
// bueno: pasarse de avisar cuesta un toque, quedarse corto cuesta el dinero
// que la marca existe para no prestar.
export function quedaFiado(
  lineas: LineaDelPedido[],
  borrador: BorradorDeRegistro | null,
  usdEur: UsdEurDecimals, promo: PromoDelPedido | null = null,
): boolean {
  // De contado when the payment covers the de-contado total; anything less is a fiado
  // (lib/promotions/channels.ts), so comparing against that total is the whole question.
  for (const [moneda, { total, abonado }] of resumirPorMoneda(lineas, borrador, usdEur, promo)) {
    // A CURRENCY SET ASIDE AS A LAYAWAY LENDS NOTHING (CT-186, frame 14): the goods stay on the
    // shelf until it is paid, so it does not ask the «mala paga» question. The sale wizard does
    // the same (`marcadaYFiando` in `nueva-venta.tsx`).
    if (borrador?.monedas[moneda]?.apartado) continue;
    if (tidyMoney(total - abonado, moneda) > 0) return true;
  }
  return false;
}

function Fila({
  nombre,
  children,
  fuerte = false,
}: {
  nombre: React.ReactNode;
  children: React.ReactNode;
  fuerte?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-1">
      <span className={fuerte ? "text-base font-semibold" : "text-xs"}>
        {nombre}
      </span>
      <span className={fuerte ? "text-base font-semibold" : "text-xs"}>
        {children}
      </span>
    </div>
  );
}

export function OrderRegistrationSummary({
  pedidoId,
  lineas,
  // What this client already owed, per currency, BEFORE this sale. Empty when
  // the order matched no ficha or matched several: there is no single person
  // whose debt this is, and picking one would be a coin flip.
  deudaAntigua,
  rates,
}: {
  pedidoId: string;
  lineas: LineaDelPedido[];
  deudaAntigua: Partial<Record<PriceCurrency, number>>;
  rates: BolivarRates | null;
}) {
  const usdEur = useUsdEurDecimals();
  const borrador = useBorrador(pedidoId);
  const porMoneda = resumirPorMoneda(lineas, borrador, usdEur);
  if (porMoneda.size === 0) return null;

  return (
    <>
      {[...porMoneda.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([moneda, { total, abonado }]) => {
          const debeEstaVenta = tidyMoney(total - abonado, moneda);
          const antigua = deudaAntigua[moneda] ?? 0;
          const deudaTotal = tidyMoney(debeEstaVenta + antigua, moneda);
          const enBs =
            rates && moneda !== "VES"
              ? (priceIn("VES", { amount: total, currency: moneda }, rates, usdEur)
                  ?.amount ?? null)
              : null;
          const totalEnBs =
            rates && moneda !== "VES"
              ? (priceIn("VES", { amount: deudaTotal, currency: moneda }, rates, usdEur)
                  ?.amount ?? null)
              : null;
          const nombre = currencyName(moneda);

          return (
            <div
              key={moneda}
              className="flex flex-col rounded-[10px] border px-4 py-2"
            >
              <div className="flex items-start justify-between gap-2 py-2">
                <div className="flex min-w-0 flex-col gap-1">
                  {/* `capitalize` ONLY ON THE CURRENCY. It was on the card
                      and it title-cased every label inside it — «Debe (Esta
                      Venta)», «Deuda Antigua». `currencyName` returns a
                      lowercase word because it is written to sit inside a
                      sentence; here it is a proper noun at the end of one. */}
                  <span className="text-sm">
                    Total en <span className="capitalize">{nombre}</span>
                  </span>
                  <span className="flex items-center gap-1 text-base font-semibold tabular-nums">
                    <CurrencyFlagIcon
                      currency={moneda}
                      className="size-4 shrink-0"
                    />
                    {formatPriceAmount(total, moneda, usdEur)}
                  </span>
                  {enBs != null ? (
                    <span className="pl-5 text-xs text-muted-foreground tabular-nums">
                      {formatBs(enBs)}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t py-3 tabular-nums">
                <Fila
                  nombre={
                    <>
                      Abonó en <span className="capitalize">{nombre}</span>
                    </>
                  }
                >
                  {formatPriceAmount(abonado, moneda, usdEur)}
                </Fila>
              </div>

              <div className="flex flex-col gap-2 border-t pt-3 tabular-nums">
                <Fila nombre="Debe (esta venta)">
                  {formatPriceAmount(debeEstaVenta, moneda, usdEur)}
                </Fila>
                {/* A CREDIT IS NOT WRITTEN WITH A MINUS. The repo's rule of
                    2026-10-23: «Por cobrar −$178.00» does not read as «you are
                    178 ahead», it reads as a broken app or a debt with the
                    sign backwards. The absolute value, and the word carries
                    the sign. */}
                <Fila nombre="Deuda antigua">
                  {formatPriceAmount(Math.abs(antigua), moneda, usdEur)}
                  {antigua < 0 ? (
                    <span className="text-money-in"> a favor</span>
                  ) : null}
                </Fila>
                <div className="flex items-start justify-between gap-1 pt-1">
                  <span className="text-base font-semibold">Deuda total</span>
                  <span className="flex flex-col items-end">
                    <span className="text-base font-semibold tabular-nums">
                      {formatPriceAmount(Math.abs(deudaTotal), moneda, usdEur)}
                      {deudaTotal < 0 ? (
                        <span className="text-money-in"> a favor</span>
                      ) : null}
                    </span>
                    {totalEnBs != null ? (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {formatBs(Math.abs(totalEnBs))}
                      </span>
                    ) : null}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
    </>
  );
}
