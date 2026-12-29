import "server-only";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import { permissionLabel, type PermissionKey } from "@/lib/permissions/catalog";
import {
  breakdownAnswer,
  clientDebtAnswer,
  overdueAnswer,
  rateAnswer,
  topDebtorsAnswer,
  totalOwedAnswer,
  type BusinessRows,
  type PeriodBreakdown,
} from "@/lib/sales-chat/business";
import { helpAnswer } from "@/lib/sales-chat/help";
import { bestSellersAnswer, openOrdersAnswer, productAnswer, stockAnswer } from "@/lib/sales-chat/business-products";
import type { ProductSources } from "@/lib/sales-chat/business-read";
import type { Intencion, Periodo } from "@/lib/sales-chat/understand";
import * as T from "@/lib/sales-chat/text";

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
      | "consulta" | "cobros" | "por_cobrar" | "deuda_cliente" | "quien_debe_mas" | "vencidos" | "tasa" | "ayuda"
      | "agotados" | "producto" | "mas_vendidos" | "pedidos";
  }
>;

const BUSINESS_TYPES: readonly string[] = [
  "consulta", "cobros", "por_cobrar", "deuda_cliente", "quien_debe_mas", "vencidos", "tasa", "ayuda",
  "agotados", "producto", "mas_vendidos", "pedidos",
];

export function isBusinessQuestion(i: Intencion): i is BusinessQuestion {
  return BUSINESS_TYPES.includes(i.tipo);
}

/** The permission each question needs: the one behind the screen that shows the same figure. */
export const PERMISSION_FOR: Record<BusinessQuestion["tipo"], PermissionKey | "member"> = {
  // Reportes › Cierres: the closes these two quote.
  consulta: "reports.closings",
  cobros: "reports.closings",
  // Inicio's «Por cobrar» card.
  por_cobrar: "metrics.receivable",
  // A client's balance, and the lists sorted and judged by it.
  deuda_cliente: "clients.balance",
  quien_debe_mas: "clients.balance",
  vencidos: "clients.balance",
  // Shows nothing of the business: Inicio's rate strip and the public help centre.
  tasa: "member",
  ayuda: "member",
  // Part 2 (D81). Reportes › Inventario, where the two sheets and «Más vendidos» live.
  agotados: "reports.inventory",
  mas_vendidos: "reports.inventory",
  // Catálogo and the product's page: its stock chip and prices. Its cost is not said.
  producto: "catalog.view",
  // Pedidos.
  pedidos: "orders.view",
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

/**
 * The sentence for a business question, or `null` when this door cannot answer it yet (the
 * caller then says where it can). Never throws: a failed read is «No pude…».
 */
export async function answerBusinessQuestion(q: BusinessQuestion, s: BusinessSources): Promise<string | null> {
  const needed = PERMISSION_FOR[q.tipo];
  if (needed !== "member" && !s.allows(needed)) return T.sinPermiso(permissionLabel(needed));

  if (q.tipo === "ayuda") return helpAnswer(q.tema);

  if (q.tipo === "consulta") {
    try {
      return await s.sales(q.periodo);
    } catch (e) {
      console.error("[chat] cierre:", e instanceof Error ? e.message : e);
      return T.NO_PUDE;
    }
  }

  if (q.tipo === "cobros") {
    if (!s.breakdown) return null;
    try {
      const d = await s.breakdown(q.periodo);
      return breakdownAnswer(T.tituloDelPeriodo({ periodo: q.periodo, now: s.now, country: s.country, negocio: s.negocio }), d, s.country, s.usdEur);
    } catch (e) {
      console.error("[chat] desglose:", e instanceof Error ? e.message : e);
      return T.NO_PUDE_NEGOCIO;
    }
  }

  if (q.tipo === "agotados" || q.tipo === "producto" || q.tipo === "mas_vendidos" || q.tipo === "pedidos") {
    const p = s.products;
    if (!p) return null;
    try {
      if (q.tipo === "agotados") return stockAnswer(await p.stock());
      if (q.tipo === "pedidos") return openOrdersAnswer(await p.openOrders());
      if (q.tipo === "mas_vendidos") {
        // Reportes' own default: with no period chosen, everything since the first sale.
        const titulo = q.periodo ? TITULO_VENDIDOS[q.periodo] : "Lo más vendido desde que empezaste:";
        return bestSellersAnswer(titulo, await p.bestSellers(q.periodo));
      }
      const { all, umbral, promo } = await p.products();
      return productAnswer(all, q.producto, umbral, promo, s.usdEur);
    } catch (e) {
      console.error("[chat] productos:", e instanceof Error ? e.message : e);
      return T.NO_PUDE_NEGOCIO;
    }
  }

  let rows: BusinessRows;
  try {
    rows = await s.rows();
  } catch (e) {
    console.error("[chat] negocio:", e instanceof Error ? e.message : e);
    return T.NO_PUDE_NEGOCIO;
  }
  const lead = s.negocio ? `${s.negocio}:\n` : "";
  switch (q.tipo) {
    case "por_cobrar":
      return lead + totalOwedAnswer(rows, s.usdEur);
    case "deuda_cliente":
      return lead + clientDebtAnswer(rows, q.cliente, s.usdEur);
    case "quien_debe_mas":
      return lead + topDebtorsAnswer(rows, s.usdEur);
    case "vencidos":
      return lead + overdueAnswer(rows, s.usdEur);
    case "tasa":
      return rateAnswer(rows);
  }
}
