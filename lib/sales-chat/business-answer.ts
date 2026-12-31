import "server-only";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import { permissionLabel, type PermissionKey } from "@/lib/permissions/catalog";
import {
  breakdownAnswer,
  clientDebtAnswer,
  clientesDeLaLista,
  clientsNamed,
  overdueAnswer,
  rateAnswer,
  topDebtorsAnswer,
  totalOwedAnswer,
  unpaidDaysAnswer,
  type BusinessRows,
  type ListaDelAsistente,
  type PeriodBreakdown,
} from "@/lib/sales-chat/business";
import { helpAnswer, helpTopic, HELP_INDEX_URL } from "@/lib/sales-chat/help";
import { clientHref } from "@/lib/client-origin";
import { productHref } from "@/lib/product-origin";
import { hrefDeSeccion } from "@/lib/reports/secciones";
import {
  bestSellersAnswer,
  layawaysAnswer,
  openOrdersAnswer,
  floorAnswer,
  productForDetail,
  soldAnswer,
  stockForDetailAnswer,
  type PedidoDeVentas,
  productAnswer,
  productsNamed,
  scoreAnswer,
  stockAnswer,
  stockMoneyAnswer,
  suppliersAnswer,
} from "@/lib/sales-chat/business-products";
import type { ProductSources } from "@/lib/sales-chat/business-read";
import type { Intencion, Periodo } from "@/lib/sales-chat/understand";
import * as T from "@/lib/sales-chat/text";
import { proveedoresNombrados, supplierDebtAnswer } from "@/lib/sales-chat/business-debts";
import { supplierHref } from "@/lib/suppliers/routes";
import { zonaDelNegocio } from "@/lib/format";

// ONE QUESTION ABOUT THE BUSINESS, ANSWERED THE SAME IN SEVENZ AND ON WHATSAPP (MS-58, D78-D80).
//
// The two doors differ only in how they read (`business-read.ts`) and in who may ask: inside
// Sevenz the session's permissions, over WhatsApp the owner, who holds them all.
//
// EACH QUESTION NEEDS THE PERMISSION THAT OPENS ITS SCREEN (D79, owner's decision of 2026-12-28,
// «Empleados con sus permisos»). Asked without it, the answer names the permission and who grants
// it, and nothing is read: an employee without «Ver el capital por cobrar» never gets the total.

export type BusinessQuestion = Extract<
  Intencion,
  {
    tipo:
      | "consulta" | "cobros" | "por_cobrar" | "deuda_cliente" | "quien_debe_mas" | "vencidos" | "sin_pagar" | "tasa" | "ayuda"
      | "agotados" | "producto" | "precio_minimo" | "vendidos_producto" | "mas_vendidos" | "pedidos"
      | "apartados" | "capital" | "puntaje" | "proveedores" | "deuda_proveedor";
  }
>;

export const BUSINESS_TYPES: readonly string[] = [
  "consulta", "cobros", "por_cobrar", "deuda_cliente", "quien_debe_mas", "vencidos", "sin_pagar", "tasa", "ayuda",
  "agotados", "producto", "precio_minimo", "vendidos_producto", "mas_vendidos", "pedidos",
  "apartados", "capital", "puntaje", "proveedores", "deuda_proveedor",
];

export function isBusinessQuestion(i: Intencion): i is BusinessQuestion {
  return BUSINESS_TYPES.includes(i.tipo);
}

/** The permission each question needs: the one behind the screen that shows the same figure. */
export const PERMISSION_FOR: Record<BusinessQuestion["tipo"], PermissionKey | PermissionKey[] | "member"> = {
  // Reportes › Cierres: the closes these two quote.
  consulta: "reports.closings",
  cobros: "reports.closings",
  // Inicio's «Por cobrar» card.
  por_cobrar: "metrics.receivable",
  // A client's balance, and the lists sorted and judged by it.
  deuda_cliente: "clients.balance",
  quien_debe_mas: "clients.balance",
  vencidos: "clients.balance",
  sin_pagar: "clients.balance",
  // Shows nothing of the business: Inicio's rate strip and the public help centre.
  tasa: "member",
  ayuda: "member",
  // Part 2 (D81). Reportes › Inventario, where the two sheets and «Más vendidos» live.
  agotados: "reports.inventory",
  mas_vendidos: "reports.inventory",
  // Catálogo and the product's page: its stock chip and prices. Its cost is not said.
  producto: "catalog.view",
  // V14: the answer says the cost, so the costs box too, as the product's page asks to show it.
  precio_minimo: ["catalog.view", "catalog.costs"],
  // V15: units sold, as Reportes › Inventario's «Más vendidos» shows them.
  vendidos_producto: "reports.inventory",
  // Pedidos.
  pedidos: "orders.view",
  // Part 3. /apartados and Inicio's card.
  apartados: "layaways.view",
  // «Dinero en inventario» is in Reportes › Inventario, and it is what the stock COST: an employee
  // without «Ver costos y ganancia» never sees a cost anywhere else either.
  capital: ["reports.inventory", "catalog.costs"],
  // The client's page shows it to whoever holds this box.
  puntaje: "clients.credit_score",
  // Reportes › Proveedores, whose box already requires the costs one.
  proveedores: ["reports.suppliers", "catalog.costs"],
  // V16: what he owes a colleague is what the product cost him, so the costs box, as Proveedores'
  // «Le debes» asks.
  deuda_proveedor: "catalog.costs",
};

const TITULO_PROVEEDORES: Record<Periodo, string> = {
  hoy: "Tus proveedores, con el margen de lo vendido hoy:",
  ayer: "Tus proveedores, con el margen de lo vendido ayer:",
  semana: "Tus proveedores, con el margen de lo vendido esta semana:",
  mes: "Tus proveedores, con el margen de lo vendido este mes:",
};

export type BusinessSources = {
  country: string | null;
  now: Date;
  usdEur: UsdEurDecimals;
  /** Whether whoever asked holds a permission. Over WhatsApp, always the owner. */
  allows: (key: PermissionKey) => boolean;
  rows: () => Promise<BusinessRows>;
  /** The close's four rows for a period. Absent where it cannot be read yet (WhatsApp). */
  breakdown?: (periodo: Periodo) => Promise<PeriodBreakdown>;
  /** The sales answer, which each door already builds from the close (C2). */
  sales: (periodo: Periodo) => Promise<string>;
  negocio?: string | null;
  /** Part 2 (D81). Absent where it cannot be read yet (WhatsApp): the answer is then `null`. */
  products?: ProductSources;
};

const TITULO_VENDIDOS: Record<Periodo, string> = {
  hoy: "Lo más vendido hoy:",
  ayer: "Lo más vendido ayer:",
  semana: "Lo más vendido esta semana:",
  mes: "Lo más vendido este mes:",
};

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// EVERY ANSWER CARRIES THE BUTTON TO ITS SOURCE. Owner's hard rule of 2026-12-29, after «¿Cuáles
// clientes tienen más de 30 días sin pagar?» came back as five names and «Y 33 clientes más, en
// Clientes» with nothing to tap: *«rompió la regla dura que debe tener … de que debe enviar el
// botón»*. It was D85's case 4 («toda respuesta lleva el botón a su fuente») and nothing enforced it.
//
// ENFORCED BY THE TYPE, not by remembering: an answer is built with `con(texto, fuente)`, whose
// source is required. Only a failure or a missing permission is built without one (`sinFuente`),
// and those say nothing about the business. A new question type has to pick its source to
// compile, and `qa:chat-ventas` answers every type from fixture rows and fails on one without it.
//
// A list (who owes most, overdue, days without paying) opens the whole of it in a sheet, «Ver lista
// completa», as the owner asked; everything else links to the screen that shows the same figure.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

export type FuenteDeRespuesta =
  | { tipo: "enlace"; href: string; titulo: string }
  | { tipo: "lista"; lista: ListaDelAsistente; titulo: string }
  // V15: the sales of one product, in a sheet in the chat (owner, 2026-12-30, «Hoja nueva en el chat»).
  | { tipo: "ventas"; pedido: PedidoDeVentas; titulo: string };

export type RespuestaDelNegocio = { texto: string; fuente: FuenteDeRespuesta | null };

function con(texto: string, fuente: FuenteDeRespuesta): RespuestaDelNegocio {
  return { texto, fuente };
}

/** Only for a failure or a missing permission: neither shows anything of the business. */
function sinFuente(texto: string): RespuestaDelNegocio {
  return { texto, fuente: null };
}

/** Button labels fit WhatsApp's 20 characters, so both doors say the same words. */
const VER_LISTA = "Ver lista completa";
const VER_CLIENTES: FuenteDeRespuesta = { tipo: "enlace", href: "/clients", titulo: "Ver clientes" };
const CIERRE: Record<Periodo, { seccion: "cierre-del-dia" | "cierre-de-la-semana" | "cierre-del-mes"; titulo: string }> = {
  hoy: { seccion: "cierre-del-dia", titulo: "Ver cierre del día" },
  ayer: { seccion: "cierre-del-dia", titulo: "Ver cierre del día" },
  semana: { seccion: "cierre-de-la-semana", titulo: "Ver cierre semanal" },
  mes: { seccion: "cierre-del-mes", titulo: "Ver cierre del mes" },
};

function delCierre(periodo: Periodo): FuenteDeRespuesta {
  return { tipo: "enlace", href: hrefDeSeccion(CIERRE[periodo].seccion), titulo: CIERRE[periodo].titulo };
}

/** A list's sheet when it has anyone in it; an empty list links to Clientes instead. */
function deLaLista(rows: BusinessRows, lista: ListaDelAsistente, usdEur: UsdEurDecimals): FuenteDeRespuesta {
  return clientesDeLaLista(rows, lista, usdEur).length ? { tipo: "lista", lista, titulo: VER_LISTA } : VER_CLIENTES;
}

const INVENTARIO: FuenteDeRespuesta = { tipo: "enlace", href: hrefDeSeccion("metricas-inventario"), titulo: "Ver inventario" };

/**
 * The answer to a business question and the button to its source, or `null` when this door cannot
 * answer it yet (the caller then says where it can). Never throws: a failed read is «No pude…».
 */
export async function answerBusinessQuestion(q: BusinessQuestion, s: BusinessSources): Promise<RespuestaDelNegocio | null> {
  const needed = PERMISSION_FOR[q.tipo];
  if (needed !== "member") {
    const missing = (Array.isArray(needed) ? needed : [needed]).find((k) => !s.allows(k));
    if (missing) return sinFuente(T.sinPermiso(permissionLabel(missing)));
  }

  if (q.tipo === "ayuda") {
    const t = helpTopic(q.tema);
    return con(helpAnswer(q.tema), { tipo: "enlace", href: t ? `${HELP_INDEX_URL}/${t.slug}` : HELP_INDEX_URL, titulo: "Ver en la Ayuda" });
  }

  if (q.tipo === "consulta") {
    try {
      return con(await s.sales(q.periodo), delCierre(q.periodo));
    } catch (e) {
      console.error("[chat] cierre:", e instanceof Error ? e.message : e);
      return sinFuente(T.NO_PUDE);
    }
  }

  if (q.tipo === "cobros") {
    if (!s.breakdown) return null;
    try {
      const d = await s.breakdown(q.periodo);
      return con(breakdownAnswer(T.tituloDelPeriodo({ periodo: q.periodo, now: s.now, country: s.country, negocio: s.negocio }), d, s.country, s.usdEur), delCierre(q.periodo));
    } catch (e) {
      console.error("[chat] desglose:", e instanceof Error ? e.message : e);
      return sinFuente(T.NO_PUDE_NEGOCIO);
    }
  }

  if (
    q.tipo === "agotados" || q.tipo === "producto" || q.tipo === "precio_minimo" || q.tipo === "vendidos_producto" || q.tipo === "mas_vendidos" || q.tipo === "pedidos" ||
    q.tipo === "apartados" || q.tipo === "capital" || q.tipo === "proveedores" || q.tipo === "deuda_proveedor"
  ) {
    const p = s.products;
    if (!p) return null;
    try {
      if (q.tipo === "agotados") return con(stockAnswer(await p.stock()), INVENTARIO);
      if (q.tipo === "pedidos") return con(openOrdersAnswer(await p.openOrders()), { tipo: "enlace", href: "/productos/ordenes", titulo: "Ver pedidos" });
      if (q.tipo === "apartados") return con(layawaysAnswer(await p.layaways(), s.country, s.usdEur, q.cliente), { tipo: "enlace", href: "/apartados", titulo: "Ver apartados" });
      if (q.tipo === "capital") {
        const m = await p.stockMoney();
        return con(stockMoneyAnswer(m.dinero, m.ganancia, s.usdEur), INVENTARIO);
      }
      if (q.tipo === "deuda_proveedor") {
        // V16 (frame `2874:43442`). One supplier named and found: his page, which shows the same
        // «Le debes». The frame's «Ver Leonardo en Proveedores» does not fit WhatsApp's 20 letters
        // (the rule of 2026-12-29), so it reads «Ver proveedor».
        const deudas = await p.debts();
        const texto = supplierDebtAnswer(deudas, q.proveedor, s.usdEur, zonaDelNegocio(s.country), s.now);
        const uno = proveedoresNombrados(deudas, q.proveedor);
        return con(
          texto,
          uno?.length === 1
            ? { tipo: "enlace", href: `${supplierHref(uno[0].key)}?volver=asistente`, titulo: "Ver proveedor" }
            : { tipo: "enlace", href: "/proveedores", titulo: "Ver proveedores" },
        );
      }
      if (q.tipo === "proveedores") {
        const titulo = q.periodo ? TITULO_PROVEEDORES[q.periodo] : "Tus proveedores, con el margen de lo vendido desde que empezaste:";
        return con(suppliersAnswer(titulo, await p.suppliers(q.periodo)), { tipo: "enlace", href: "/proveedores", titulo: "Ver proveedores" });
      }
      if (q.tipo === "mas_vendidos") {
        // Reportes' own default: with no period chosen, everything since the first sale.
        const titulo = q.periodo ? TITULO_VENDIDOS[q.periodo] : "Lo más vendido desde que empezaste:";
        return con(bestSellersAnswer(titulo, await p.bestSellers(q.periodo)), { tipo: "enlace", href: hrefDeSeccion("mas-vendidos"), titulo: "Ver más vendidos" });
      }
      const { all, umbral, promo } = await p.products();
      // V15 (frame 2874:43403): units sold, and of those the ones whose note carries the size; and
      // the stock asked with a size, which the inventory does not keep unless the name says it.
      const detalle = q.tipo === "vendidos_producto" || q.tipo === "producto" ? (q.detalle ?? null) : null;
      if (q.tipo === "vendidos_producto" || (q.tipo === "producto" && detalle)) {
        const r = productForDetail(all, q.producto, detalle);
        if (r.tipo === "uno") {
          const ficha: FuenteDeRespuesta = { tipo: "enlace", href: productHref(r.producto.id, { kind: "pantalla", key: "asistente" }), titulo: "Ver ficha" };
          if (q.tipo === "producto") return con(stockForDetailAnswer(r.producto, detalle!, r.enElNombre), ficha);
          const ventas = await p.soldOf(r.producto.id, q.periodo);
          const texto = soldAnswer(r.producto, ventas, detalle, r.enElNombre, q.periodo);
          // Owner's decision of 2026-12-30: «Ver ventas» opens a sheet in the chat with those sales.
          // With none to list, the product's page instead of an empty sheet.
          return con(
            texto,
            ventas.length
              ? { tipo: "ventas", titulo: "Ver ventas", pedido: { productId: r.producto.id, nombre: r.producto.nombre, detalle: r.enElNombre ? null : detalle, periodo: q.periodo } }
              : ficha,
          );
        }
        if (r.tipo === "varios") {
          const nombres = r.productos.map((x) => x.nombre);
          return con(
            `Tienes ${nombres.length} productos con ese nombre:\n${nombres.slice(0, 5).map((n) => `• ${n}.`).join("\n")}${nombres.length > 5 ? `\n• Y ${nombres.length - 5} más.` : ""}\nEscribe el nombre completo.`,
            { tipo: "enlace", href: "/productos", titulo: "Ver catálogo" },
          );
        }
        return con(`No tienes ningún producto que se llame «${q.producto}».`, { tipo: "enlace", href: "/productos", titulo: "Ver catálogo" });
      }
      const found = productsNamed(all, q.producto);
      return con(
        q.tipo === "precio_minimo"
          ? floorAnswer(all, q.producto, promo, await p.floor(), s.usdEur, s.allows("catalog.edit") && s.allows("catalog.costs"))
          : productAnswer(all, q.producto, umbral, promo, s.usdEur),
        found.length === 1
          ? { tipo: "enlace", href: productHref(found[0].id, { kind: "pantalla", key: "asistente" }), titulo: "Ver ficha" }
          : { tipo: "enlace", href: "/productos", titulo: "Ver catálogo" },
      );
    } catch (e) {
      console.error("[chat] productos:", e instanceof Error ? e.message : e);
      return sinFuente(T.NO_PUDE_NEGOCIO);
    }
  }

  let rows: BusinessRows;
  try {
    rows = await s.rows();
  } catch (e) {
    console.error("[chat] negocio:", e instanceof Error ? e.message : e);
    return sinFuente(T.NO_PUDE_NEGOCIO);
  }
  const lead = s.negocio ? `${s.negocio}:\n` : "";
  switch (q.tipo) {
    case "por_cobrar":
      return con(lead + totalOwedAnswer(rows, s.usdEur), { tipo: "enlace", href: hrefDeSeccion("cartera"), titulo: "Ver por cobrar" });
    case "deuda_cliente": {
      const found = clientsNamed(rows, q.cliente);
      return con(
        lead + clientDebtAnswer(rows, q.cliente, s.usdEur),
        found.length === 1 ? { tipo: "enlace", href: clientHref(found[0].client_id, "asistente"), titulo: "Ver cliente" } : VER_CLIENTES,
      );
    }
    case "quien_debe_mas":
      return con(lead + topDebtorsAnswer(rows, s.usdEur), deLaLista(rows, { tipo: "debe_mas" }, s.usdEur));
    case "vencidos":
      return con(lead + overdueAnswer(rows, s.usdEur), deLaLista(rows, { tipo: "vencidos" }, s.usdEur));
    case "sin_pagar":
      return con(lead + unpaidDaysAnswer(rows, q.dias, s.usdEur), deLaLista(rows, { tipo: "sin_pagar", dias: q.dias }, s.usdEur));
    case "tasa":
      return con(rateAnswer(rows), { tipo: "enlace", href: "/dashboard", titulo: "Ver en Inicio" });
    case "puntaje": {
      if (!s.products) return null;
      const found = clientsNamed(rows, q.cliente);
      if (!found.length) return con(`No tienes ningún cliente que se llame «${q.cliente.trim()}».`, VER_CLIENTES);
      if (found.length > 1) {
        const nombres = found.slice(0, 5).map((r) => `• ${r.name}.`).join("\n");
        return con(`Tienes ${found.length} clientes con «${q.cliente.trim()}» en el nombre:\n${nombres}\nEscribe el nombre completo para ver su puntaje.`, VER_CLIENTES);
      }
      try {
        const r = await s.products.score(found[0], rows.rate);
        return r
          ? con(lead + scoreAnswer(found[0].name, r), { tipo: "enlace", href: clientHref(found[0].client_id, "asistente"), titulo: "Ver cliente" })
          : sinFuente(T.NO_PUDE_NEGOCIO);
      } catch (e) {
        console.error("[chat] puntaje:", e instanceof Error ? e.message : e);
        return sinFuente(T.NO_PUDE_NEGOCIO);
      }
    }
  }
}
