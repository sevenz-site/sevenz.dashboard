import { roundMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { applyPromotion, type PromoCurrency } from "@/lib/promotions/pricing";
import {
  holds,
  lineUnitPrice,
  reaches,
  totalsByMode,
  type ChannelLine,
  type PromotionChannels,
} from "@/lib/promotions/channels";
import type { OwnerPromotion } from "@/lib/promotions/owner";

// WHAT A CATALOGUE ORDER CHARGES WHILE IT IS BEING REGISTERED, WITH ITS PROMOTIONS (CT-184,
// migrations 228, 231 and 232). The registration screens draw it; `registrarVenta` charges it,
// with the same rules written there:
//
//   · A line the customer ordered keeps the price the order sealed -- discounted, if it carried
//     the promotion -- while its currency and quantity are the ones ordered. Whether that
//     discount survives depends on how the order is registered, through the ORDER's promotion
//     channels (owner's answer of 2026-11-28: «debe seleccionar también si a fiado o de
//     contado y ahí se decide»).
//   · A promotion line whose quantity changed: what was ordered at the sealed price, the rest
//     at today's («2 rebajados y 1 normal», 2026-11-27).
//   · Anything else -- extra units, a line edited out of its sealed price, a product added --
//     goes at «su precio de hoy», which carries TODAY's promotion through the catalogue
//     channels while it is on (CLAUDE.md, «UN DESCUENTO VA CON SU PRODUCTO», 2026-11-28).
//
// The figures are display only: none of them travels to the server.

export type PromoDelPedido = {
  // Today's promotion, for what is priced today.
  hoy: OwnerPromotion | null;
  // The channels of the promotion the order was placed in. All on when it had none, or when
  // it was deleted since: the sealed discount then stays, as `registrarVenta` keeps it.
  canales: PromotionChannels;
  // The order lines that carried a promotion: their list price and %, by line id.
  selladas: Record<string, { listPrice: number; percent: number }>;
};

/** One piece of a line: a quantity at one price, with what the promotion did to it. */
export type ParteDeLinea = ChannelLine & { percent: number | null };

export function partesDeLaLinea({
  lineaId,
  productId,
  cantidad,
  cantidadPedida,
  moneda,
  monedaSellada,
  precioSellado,
  precioDeHoy,
  tier,
  promo,
}: {
  lineaId: string;
  productId: string | null;
  cantidad: number;
  // null for a product added while registering: the customer never ordered it.
  cantidadPedida: number | null;
  moneda: string;
  monedaSellada: string | null;
  precioSellado: number | null;
  // Today's list price for this quantity and currency (the draft's `unitPrice`), when known.
  precioDeHoy: number | null | undefined;
  tier: "retail" | "wholesale" | null | undefined;
  promo: PromoDelPedido | null;
}, usdEur: UsdEurDecimals): ParteDeLinea[] {
  const sellada = promo?.selladas[lineaId];
  const mismaMoneda = monedaSellada != null && String(moneda) === String(monedaSellada);
  const parteSellada = (n: number): ParteDeLinea => ({
    quantity: n,
    unitPrice: precioSellado ?? 0,
    listPrice: sellada ? sellada.listPrice : null,
    percent: sellada ? sellada.percent : null,
    cash: promo?.canales.catalogCash ?? true,
    credit: promo?.canales.catalogCredit ?? true,
    layaway: promo?.canales.catalogLayaway ?? true,
  });
  const parteDeHoy = (n: number): ParteDeLinea => {
    const lista = precioDeHoy ?? precioSellado ?? 0;
    const hoy = promo?.hoy;
    const pct =
      hoy && productId && reaches(hoy.channels, "catalog") ? (hoy[tier ?? "retail"][productId] ?? null) : null;
    if (!pct || !hoy) return { quantity: n, unitPrice: lista, listPrice: null, percent: null, cash: true, credit: true, layaway: true };
    return {
      quantity: n,
      unitPrice: applyPromotion(lista, pct, moneda as PromoCurrency, usdEur),
      listPrice: lista,
      percent: pct,
      cash: holds(hoy.channels, "catalog", "cash"),
      credit: holds(hoy.channels, "catalog", "credit"),
      layaway: holds(hoy.channels, "catalog", "layaway"),
    };
  };

  if (cantidadPedida == null || precioSellado == null || !mismaMoneda) return [parteDeHoy(cantidad)];
  if (cantidad === cantidadPedida) return [parteSellada(cantidad)];
  if (sellada) {
    const n = Math.min(cantidad, cantidadPedida);
    return cantidad > n ? [parteSellada(n), parteDeHoy(cantidad - n)] : [parteSellada(n)];
  }
  // «B) Manda la edición» (2026-10-26): a line without a promotion whose quantity changed is
  // priced today, whole.
  return [parteDeHoy(cantidad)];
}

/**
 * A line's or a block's totals de contado, a fiado and as a layaway (CT-186, frame 14), and
 * before any discount.
 */
export function totalesDeLasPartes(
  partes: readonly ParteDeLinea[],
  // The block's currency, for rounding at its precision (USD/EUR 3, COP 2, VES 4: owner's
  // decision of 2026-12-17). Optional only so a caller not yet passing it keeps two decimals.
  usdEur: UsdEurDecimals, currency?: string | null,
): {
  cash: number;
  credit: number;
  layaway: number;
  list: number;
} {
  const { cash, credit } = totalsByMode(partes, usdEur, currency);
  const list = partes.reduce((s, p) => s + p.quantity * (p.listPrice ?? p.unitPrice), 0);
  // THE LAYAWAY TOTAL, the way `crearApartado` adds it up: each part rounded to cents, then the
  // sum, with the discount only where the order's promotion reaches «como apartado»
  // (`catalogLayaway`, migration 238). If the screen summed differently, the layaway sheet would
  // promise one «Falta para retirar» and the server would store another.
  const r = (n: number) => roundMoney(n, currency, usdEur);
  const layaway = r(partes.reduce((s, p) => s + r(p.quantity * lineUnitPrice(p, "layaway")), 0));
  return { cash, credit, layaway, list: r(list) };
}

/** The products whose discount depends on how the block is paid: the pay step's warning. */
export function avisoDeLasPartes(
  partesPorLinea: readonly { nombre: string; partes: readonly ParteDeLinea[] }[],
): { pcts: number[]; nombres: string[] } | null {
  const pcts: number[] = [];
  const nombres: string[] = [];
  for (const l of partesPorLinea) {
    const p = l.partes.find((x) => x.percent && (!x.cash || !x.credit));
    if (p?.percent) {
      pcts.push(p.percent);
      nombres.push(l.nombre);
    }
  }
  return nombres.length > 0 ? { pcts, nombres } : null;
}

/**
 * The lines whose discount holds de contado or a fiado but not when the order is registered as a
 * layaway (`catalog_layaway` off, migration 238), for the layaway's note «El 50% de descuento no
 * aplica al apartado» (owner's choice of 2026-12-27, «Avisar en pantalla»).
 */
export function avisoApartadoDeLasPartes(
  partesPorLinea: readonly { nombre: string; partes: readonly ParteDeLinea[] }[],
): { pcts: number[]; nombres: string[] } | null {
  const pcts: number[] = [];
  const nombres: string[] = [];
  for (const l of partesPorLinea) {
    const p = l.partes.find((x) => x.percent && x.layaway !== true && (x.cash || x.credit));
    if (p?.percent) {
      pcts.push(p.percent);
      nombres.push(l.nombre);
    }
  }
  return nombres.length > 0 ? { pcts, nombres } : null;
}
