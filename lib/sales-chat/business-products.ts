import type { UsdEurDecimals } from "@/lib/money/decimals";
import { formatCantidad } from "@/lib/products/cantidad";
import { ownerStockLabel } from "@/lib/products/availability";
import { formatPriceAmount, mismoNumero, priceFromCost, type BolivarRates, type CostCurrency, type PriceCurrency } from "@/lib/products/price";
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
import { forgivingSearch, searchWords } from "@/lib/search/forgiving";
import type { Periodo } from "@/lib/sales-chat/understand";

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

// ── V14 «¿A cuánto puedo dejarlo?» (D86, tanda 1, frame 2874:43371) ─────────────────────────────
//
// The lowest price before he loses money, to haggle with the client in front of him. Two lines:
// paid at once, the floor is the cost; through Cashea, the cost plus the commission he usually
// pays there, which is the average of the «Comisiones e impuestos» he typed on his Cashea sales.
// With no such sale the Cashea line is left out: a commission is never made up (the frame's note).

export type FloorFacts = {
  /** Each product's cost as its page holds it, or null when it has none (`costoDeLaFicha`). */
  costos: Record<string, { amount: number; currency: CostCurrency } | null>;
  /** 0.09 for 9 %; null without a Cashea sale with commissions typed. */
  casheaPct: number | null;
  rates: BolivarRates | null;
};

/** «Quedan 4.» as the frame writes it, not the catalogue's chip words. */
function quedan(cantidad: number | null): string {
  if (cantidad == null) return "Sin cantidad anotada.";
  if (cantidad <= 0) return "Agotado.";
  return `${cantidad === 1 ? "Queda" : "Quedan"} ${formatCantidad(cantidad)}.`;
}

/**
 * The price at which a sale through a channel taking `pct` of it still covers `cost`, rounded UP
 * to the cent: $45 at 9 % is $49,4505…, and $49,45 would lose a fraction of a cent (the frame's
 * $49,46). Pesos have no cents.
 */
export function floorWithCommission(cost: number, pct: number, currency: PriceCurrency): number {
  const step = currency === "COP" ? 1 : 0.01;
  return Math.ceil(cost / (1 - pct) / step - 1e-9) * step;
}

export function floorAnswer(
  all: ProductFacts[],
  name: string,
  promo: ProductPromotion,
  f: FloorFacts,
  usdEur: UsdEurDecimals,
  /**
   * Whether whoever asked can write the cost: the owner, or an employee holding «Editar productos»
   * with «Ver costos y ganancia» (EMPLEADOS-PLAN, «Editar producto»: without the costs box the saved
   * cost is not touched). Owner, 2026-12-30: «empleado también puede establecer costo si el dueño
   * le asigna el permiso».
   */
  puedeAnotarCosto = true,
): string {
  const found = productsNamed(all, name);
  if (!foldForSearch(name) || !found.length) return `No tienes ningún producto que se llame «${name}».`;
  if (found.length > 1) {
    return `Tienes ${productos(found.length)} con ese nombre:\n${list(found.map((p) => p.nombre))}\nEscribe el nombre completo para ver a cuánto puedes dejarlo.`;
  }
  const p = found[0];
  const costo = f.costos[p.id] ?? null;
  // The price it is sold at «al detal»; the wholesale one only when there is no other.
  const precio = p.detal ?? p.mayor;
  const rotulo = p.detal ? "precio" : "precio al mayor";
  const fmt = (n: number, c: PriceCurrency) => formatPriceAmount(n, c, usdEur);
  const enPrecio = precio ?? (costo && costo.currency !== "OTHER" ? { amount: 0, currency: costo.currency } : null);
  // The cost in the price's currency: the same number between dollar and euro (`mismoNumero`), at
  // today's rate otherwise, and then the rest says «hoy» (CLAUDE.md, «hoy» se escribe de una forma).
  const piso = costo && enPrecio ? priceFromCost(costo.amount, costo.currency, 0, enPrecio.currency, f.rates, usdEur) : null;
  const convertido = !!costo && !!enPrecio && costo.currency !== enPrecio.currency && !mismoNumero(costo.currency, enPrecio.currency);

  const head = [
    precio ? `${rotulo} ${fmt(precio.amount, precio.currency)}` : "sin precio anotado",
    !costo
      ? "sin costo anotado"
      : costo.currency === "OTHER"
        ? "costo en otra moneda"
        : `costo ${fmt(costo.amount, costo.currency)}${convertido && piso != null && enPrecio ? ` (${fmt(piso, enPrecio.currency)} hoy)` : ""}`,
  ].join(", ");
  const lines: string[] = [];
  if (!costo) {
    lines.push(
      puedeAnotarCosto
        ? "• Anota su costo en la ficha y te digo por debajo de cuánto pierdes."
        : "• Pídele al dueño que anote su costo en la ficha y te digo por debajo de cuánto pierdes.",
    );
  } else if (piso == null || !enPrecio) {
    lines.push("• No puedo compararlo con el precio: su costo está en otra moneda o no tengo la tasa de hoy.");
  } else {
    const c = enPrecio.currency;
    lines.push(`• De contado, por debajo de ${fmt(piso, c)} pierdes.`);
    if (f.casheaPct != null && f.casheaPct > 0 && f.casheaPct < 1) {
      const pct = Math.round(f.casheaPct * 1000) / 10;
      lines.push(`• Con Cashea pagas en promedio ${formatPercent(pct)} de comisión: por debajo de ${fmt(floorWithCommission(piso, f.casheaPct, c), c)} pierdes.`);
    }
    // NOT IN THE FRAME: a product in a running promotion is sold below its price, maybe below cost.
    // CLAUDE.md, «Todo descuento se ve»: the % and the price before go with it.
    const pctPromo = promo?.retail[p.id];
    if (promo && p.detal && typeof pctPromo === "number" && pctPromo > 0 && p.detal.currency === c) {
      const ahora = applyPromotion(p.detal.amount, pctPromo, p.detal.currency, usdEur);
      const pierde = Math.round((piso - ahora) * 100) / 100;
      lines.push(
        `• En la promoción «${promo.name}» lo vendes a ${fmt(ahora, c)} (−${pctPromo} %, antes ${fmt(p.detal.amount, c)})` +
          (pierde > 0 ? `: pierdes ${fmt(pierde, c)} en cada uno.` : "."),
      );
    }
  }
  return `${p.nombre}: ${head}. ${quedan(p.cantidad)}\n${lines.join("\n")}`;
}

// ── V15 «Contar por talla, con la ortografía que sea» (D86, frame 2874:43403) ─────────────────────
//
// Size and colour go to the sale's note (D86, owner's decision of 2026-12-28), so «¿cuántas vans
// jilary talla 39 vendí este mes?» counts the units of the product the name finds (forgiving the
// spelling) and, of those, the ones whose sale's note says «39». ONE FUNCTION FOR THE ANSWER AND
// THE SHEET behind «Ver ventas» (owner's decision of 2026-12-30, «Hoja nueva en el chat»), so the
// sheet cannot list a different 3.
//
// KNOWN EDGES, said where they bite: the note is the SALE's, not the line's, so a sale of two
// products with «Talla: 39» counts 39 for both; «Talla: 39 y 40» on a sale of two counts both as
// 39; a unit given back is still counted, as the sheet lists the sale it was sold in.

/** One sale of the product: what the sheet lists, newest first. `href` opens it, as «Ver venta». */
export type VentaDelProducto = { saleId: string; at: string; cantidad: number; nota: string | null; href: string };

/** What «Ver ventas» asks for. Stored in the turn's button, so the sheet reads it fresh later. */
export type PedidoDeVentas = { productId: string; nombre: string; detalle: string | null; periodo: Periodo | null };

const LITTLE = new Set(["talla", "tallas", "color", "colores", "de", "del", "la", "el", "n", "numero", "num"]);

/** «talla 39» → ["39"]: the words of a detail that have to appear in a note or a name. */
export function detailWords(detalle: string | null): string[] {
  return detalle ? searchWords(detalle).filter((w) => !LITTLE.has(w)) : [];
}

/** Whether a note (or a product's name) carries the detail: every word of it, whole. */
export function carriesDetail(text: string | null, detalle: string | null): boolean {
  const want = detailWords(detalle);
  if (!want.length || !text) return false;
  const have = new Set(searchWords(text));
  return want.every((w) => have.has(w));
}

/**
 * The product a question is about, and whether its detail is already in the name: «Vans Hilary 39»
 * found by «vans jilary» + «talla 39» is THE 39, and then the whole stock and every sale are 39s.
 */
export function productForDetail(all: ProductFacts[], name: string, detalle: string | null):
  | { tipo: "uno"; producto: ProductFacts; enElNombre: boolean }
  | { tipo: "varios"; productos: ProductFacts[] }
  | { tipo: "ninguno" } {
  const found = productsNamed(all, name);
  if (!found.length) return { tipo: "ninguno" };
  const conDetalle = detailWords(detalle).length ? found.filter((p) => carriesDetail(p.nombre, detalle)) : [];
  if (conDetalle.length === 1) return { tipo: "uno", producto: conDetalle[0], enElNombre: true };
  if (found.length === 1) return { tipo: "uno", producto: found[0], enElNombre: carriesDetail(found[0].nombre, detalle) };
  return { tipo: "varios", productos: found };
}

/** The sales the sheet lists: all of them, or those whose note carries the detail. */
export function ventasConDetalle(ventas: VentaDelProducto[], detalle: string | null): VentaDelProducto[] {
  return detailWords(detalle).length ? ventas.filter((v) => carriesDetail(v.nota, detalle)) : ventas;
}

const sumar = (v: VentaDelProducto[]) => v.reduce((a, x) => a + x.cantidad, 0);

const CUANDO: Record<Periodo, string> = { hoy: "Hoy", ayer: "Ayer", semana: "Esta semana", mes: "Este mes" };

/** «La talla la leí…», «El color lo leí…», or plainly «Lo leí…» for any other detail. */
function leidoDeLaNota(detalle: string): string {
  const w = foldForSearch(detalle);
  if (/^talla|talla/.test(w)) return "La talla la leí de la nota de cada venta.";
  if (/^color|color/.test(w)) return "El color lo leí de la nota de cada venta.";
  return "Lo leí de la nota de cada venta.";
}

export function soldAnswer(p: ProductFacts, ventas: VentaDelProducto[], detalle: string | null, enElNombre: boolean, periodo: Periodo | null): string {
  const cuando = periodo ? CUANDO[periodo] : "Desde que empezaste";
  const total = sumar(ventas);
  if (total <= 0) return `${cuando} no vendiste ${p.nombre}.`;
  const d = detalle?.trim().toLowerCase() || null;
  if (!d || !detailWords(d).length || enElNombre) return `${cuando} vendiste ${formatCantidad(total)} ${p.nombre}.`;
  const conDetalle = sumar(ventasConDetalle(ventas, d));
  return `${cuando} vendiste ${formatCantidad(conDetalle)} ${p.nombre} ${d}, de ${formatCantidad(total)} ${p.nombre} en total. ${leidoDeLaNota(d)}`;
}

/** V15's second answer: the stock, and why a size kept in the notes cannot be counted in it. */
export function stockForDetailAnswer(p: ProductFacts, detalle: string, enElNombre: boolean): string {
  const d = detalle.trim().toLowerCase();
  const cuantas =
    p.cantidad == null ? `${p.nombre} no tiene cantidad anotada.` : p.cantidad <= 0 ? `${p.nombre} está agotado.` : `${p.cantidad === 1 ? "Queda" : "Quedan"} ${formatCantidad(p.cantidad)} ${p.nombre}.`;
  if (enElNombre) return cuantas;
  const w = foldForSearch(d);
  const lleva = /talla/.test(w) ? "tallas" : /color/.test(w) ? "colores" : "ese detalle";
  return `${cuantas} Tu inventario no lleva ${lleva}, así que no sé cuántas son ${d}.`;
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
