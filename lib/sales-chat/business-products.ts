import type { UsdEurDecimals } from "@/lib/money/decimals";
import { formatCantidad } from "@/lib/products/cantidad";
import { ownerStockLabel } from "@/lib/products/availability";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { applyPromotion } from "@/lib/promotions/pricing";
import { foldForSearch } from "@/lib/search/fold";
import { LAYAWAY_STATUS_LABEL } from "@/lib/layaways/book";
import type { LayawayCard } from "@/lib/layaways/cards";
import { sortForList } from "@/lib/layaways/cards";
import { layawayWords } from "@/lib/layaways/naming";
import { percentLabel } from "@/lib/layaways/percent";
import { dayLabel } from "@/lib/promotions/rules";
import { formatDinero, type Dinero } from "@/lib/reports/ganancia";
import { formatPercent } from "@/lib/products/price";
import type { CreditScoreResult } from "@/lib/credit-score";
import { forgivingSearch } from "@/lib/search/forgiving";

// THE WHOLE BUSINESS, PART 2 (MS-58, D81): products and orders. Pure, like `business.ts`: each
// answer is built from the rows the screen itself reads (`business-read.ts` says which), so the
// assistant cannot say «quedan 12» while Catálogo says «Agotado: 0».
//
//   · Out of stock / running low: Reportes › Inventario's two sheets (`cargarInventario`), the
//     same buckets as Catálogo's chip (`stockState`).
//   · One product: what its page shows: the stock chip's words, the prices the owner typed for
//     «al detal» and «al mayor» in their own currency, and the promotion it is in.
//   · Best sellers: Reportes › Inventario's «Más vendidos», in units, returns subtracted.
//   · Orders: the count on Inicio's «Pedidos» card (`countUnregisteredOrders`).

const SHOWN = 5;

export type StockRow = { nombre: string; cantidad: number | null };
export type StockRows = { umbral: number; agotadas: StockRow[]; porAgotarse: StockRow[] };

function list(rows: string[], shownMax = SHOWN): string {
  const shown = rows.slice(0, shownMax).map((r) => `• ${r}.`);
  if (rows.length > shownMax) shown.push(`• Y ${rows.length - shownMax} más.`);
  return shown.join("\n");
}

const productos = (n: number) => `${n} ${n === 1 ? "producto" : "productos"}`;

export function stockAnswer(s: StockRows): string {
  if (!s.agotadas.length && !s.porAgotarse.length) {
    return s.umbral > 0
      ? "No tienes productos agotados ni por agotarse."
      : "No tienes productos agotados.";
  }
  const parts: string[] = [];
  if (s.agotadas.length) parts.push(`Agotados: ${productos(s.agotadas.length)}.\n${list(s.agotadas.map((r) => r.nombre))}`);
  if (s.porAgotarse.length) {
    parts.push(
      `Por agotarse (${formatCantidad(s.umbral)} o menos): ${productos(s.porAgotarse.length)}.\n` +
        list(s.porAgotarse.map((r) => `${r.nombre}: ${r.cantidad === 1 ? "queda" : "quedan"} ${formatCantidad(r.cantidad ?? 0)}`)),
    );
  }
  return parts.join("\n\n");
}

export type ProductFacts = {
  id: string;
  nombre: string;
  cantidad: number | null;
  detal: { amount: number; currency: PriceCurrency } | null;
  mayor: { amount: number; currency: PriceCurrency } | null;
};
export type ProductPromotion = { name: string; retail: Record<string, number>; wholesale: Record<string, number> } | null;

function oneProduct(p: ProductFacts, umbral: number, promo: ProductPromotion, usdEur: UsdEurDecimals): string {
  const lines = [`• ${ownerStockLabel(p.cantidad, umbral)}.`];
  const tiers = [
    ["Al detal", "al detal", p.detal, promo?.retail[p.id]],
    ["Al mayor", "al mayor", p.mayor, promo?.wholesale[p.id]],
  ] as const;
  for (const [rotulo, , base] of tiers) {
    if (base) lines.push(`• ${rotulo}: ${formatPriceAmount(base.amount, base.currency, usdEur)}.`);
  }
  if (!p.detal && !p.mayor) lines.push("• Sin precio anotado.");
  // CLAUDE.md, «Todo descuento se ve»: the price before, the % and the discounted one.
  for (const [, rotulo, base, pct] of tiers) {
    if (!base || !promo || typeof pct !== "number" || pct <= 0) continue;
    const ahora = applyPromotion(base.amount, pct, base.currency, usdEur);
    lines.push(
      `• En la promoción «${promo.name}», ${rotulo}: ${formatPriceAmount(ahora, base.currency, usdEur)} (−${pct} %, antes ${formatPriceAmount(base.amount, base.currency, usdEur)}).`,
    );
  }
  return `${p.nombre}:\n${lines.join("\n")}`;
}

/** The products a name finds, as `productAnswer` finds them: shared with its «Ver ficha». */
export function productsNamed(all: ProductFacts[], name: string): ProductFacts[] {
  const q = foldForSearch(name);
  if (!q) return [];
  const exact = all.filter((p) => foldForSearch(p.nombre) === q);
  return exact.length === 1 ? exact : forgivingSearch(name, all, (p) => p.nombre);
}

export function productAnswer(
  all: ProductFacts[],
  name: string,
  umbral: number,
  promo: ProductPromotion,
  usdEur: UsdEurDecimals,
): string {
  // Catálogo's own search (CLAUDE.md, «LA BÚSQUEDA DE PRODUCTOS…»): «harinas» finds «Harina de
  // maíz 1 kg», a typo still finds it. A name written whole wins over the ones it is part of.
  const q = foldForSearch(name);
  const found = productsNamed(all, name);
  if (!q || !found.length) return `No tienes ningún producto que se llame «${name}».`;
  if (found.length === 1) return oneProduct(found[0], umbral, promo, usdEur);
  const nombres = found.map((p) => `${p.nombre}: ${ownerStockLabel(p.cantidad, umbral)}`);
  return `Tienes ${productos(found.length)} con ese nombre:\n${list(nombres)}\nEscribe el nombre completo para ver su precio.`;
}

export type BestSeller = { nombre: string; unidades: number; unidad: string | null };

export function bestSellersAnswer(titulo: string, rows: BestSeller[]): string {
  const vendidos = rows.filter((r) => r.unidades > 0);
  if (!vendidos.length) return `${titulo}\nNo vendiste productos del catálogo en ese tiempo.`;
  const lines = vendidos.slice(0, SHOWN).map((r, i) => {
    const cantidad = formatCantidad(r.unidades);
    const unidad = r.unidad?.trim() || (r.unidades === 1 ? "unidad" : "unidades");
    return `${i + 1}. ${r.nombre}: ${cantidad} ${unidad}.`;
  });
  return `${titulo}\n${lines.join("\n")}`;
}

export function openOrdersAnswer(n: number): string {
  if (n <= 0) return "No tienes pedidos sin atender.";
  if (n === 1) return "Tienes 1 pedido sin atender. Míralo en Pedidos.";
  return `Tienes ${n} pedidos sin atender. Míralos en Pedidos.`;
}

// ── PART 3 (D81): layaways, the money in stock, a client's score, suppliers ─────────────────

/**
 * The open layaways as /apartados lists them (`sortForList`: ready to hand over first, then
 * overdue), each «what is left» with its % of that currency's total (CLAUDE.md, «En el apartado,
 * todo monto va con su porcentaje»). `cliente` narrows them to one customer, as the client's page.
 */
export function layawaysAnswer(cards: LayawayCard[], country: string | null, usdEur: UsdEurDecimals, cliente: string | null): string {
  const w = layawayWords(country);
  const q = cliente ? foldForSearch(cliente) : "";
  const mine = q ? cards.filter((c) => foldForSearch(c.clientName).includes(q)) : cards;
  if (!mine.length) {
    return q ? `${cliente} no tiene ${w.plural.toLowerCase()} abiertos.` : `No tienes ${w.plural.toLowerCase()} abiertos.`;
  }
  const line = (c: LayawayCard) => {
    const falta = c.remaining.length
      ? `falta ${c.remaining.map((r) => `${formatPriceAmount(r.amount, r.currency as PriceCurrency, usdEur)} (${percentLabel(r.amount, r.total)})`).join(" y ")}`
      : "no falta nada";
    // The card's «Fecha límite»: none once it is paid and only waits to be handed over.
    const fecha = c.status === "paid_to_deliver" ? "" : `, vence el ${dayLabel(c.deadline, true)}`;
    // What is still on hold, as the card lists it: «Leche (1), Queso (2)».
    const cosas = c.products.length ? ` (${c.products.map((p) => `${p.name}: ${formatCantidad(p.quantity)}`).join(", ")})` : "";
    return `${c.clientName}${cosas}: ${LAYAWAY_STATUS_LABEL[c.status]}, ${falta}${fecha}`;
  };
  const sorted = sortForList(mine);
  const head = `${w.plural} abiertos: ${sorted.length}.`;
  return `${head}\n${list(sorted.map(line))}`;
}

/**
 * Reportes › Inventario's «Dinero en inventario»: what the stock on the shelf cost, each currency
 * on its own line (never added), and the estimated profit its written margins would leave.
 */
export function stockMoneyAnswer(dinero: Dinero[], ganancia: Dinero[], usdEur: UsdEurDecimals): string {
  if (!dinero.length) return "Todavía no tienes mercancía con costo anotado.";
  const lines = [`Dinero en inventario, lo que te costó la mercancía que tienes hoy:`, ...dinero.map((d) => `• ${formatDinero(d, usdEur)}.`)];
  if (ganancia.length) {
    lines.push(`Si la vendes con los márgenes que anotaste, ganarías unos ${ganancia.map((d) => formatDinero(d, usdEur)).join(" y ")}.`);
  }
  return lines.join("\n");
}

/** A client's score, as their page shows it: the number out of 1000, the tier and the reasons. */
export function scoreAnswer(nombre: string, r: CreditScoreResult): string {
  if (r.tier === "Sin historial") return `${nombre} todavía no tiene historial: su puntaje empieza en ${r.score} de 1000.`;
  const motivos = r.breakdown.map((b) => `• ${b.label}: ${b.detail}.`);
  return `${nombre}: ${r.score} de 1000, ${r.tier}.\n${motivos.join("\n")}`;
}

export type SupplierRow = { nombre: string; productos: number; margenPct: number | null; sinProveedor: boolean };

/** Reportes › Proveedores: each with its products and the REAL margin of what sold in the span. */
export function suppliersAnswer(titulo: string, rows: SupplierRow[]): string {
  if (!rows.length) return "Todavía no tienes productos con proveedor anotado.";
  const lines = rows.map((r) => {
    // «—» on the screen: nothing of theirs sold in the span, so there is no margin to tell.
    const margen = r.margenPct == null ? "sin ventas para calcular el margen" : `margen ${formatPercent(r.margenPct)}`;
    return `${r.nombre}: ${productos(r.productos)}, ${margen}`;
  });
  // All of them, as Reportes lists them («Sin proveedor» last); a shop rarely has more than ten.
  return `${titulo}\n${list(lines, 10)}`;
}
