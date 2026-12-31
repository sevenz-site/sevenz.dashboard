import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { countSummaryRows, readAllByIds, readAllPages, readAllPagesWithRetry } from "@/lib/supabase/read-all";
import { readWalkInClientId } from "@/lib/clients/walk-in";
import { buildOwnerRateContext, getOwnerRateContext, type OwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import type { ClientSummary } from "@/lib/types";
import type { BusinessRows } from "@/lib/sales-chat/business";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import { cargarInventario } from "@/lib/reports/inventario";
import { loadLowStockThreshold } from "@/lib/products/low-stock-threshold";
import type { PriceCurrency } from "@/lib/products/price";
import { loadOwnerPromotion } from "@/lib/promotions/owner";
import { ESTADOS_YA_ATENDIDOS } from "@/lib/orders/catalog-orders";
import type { BestSeller, FloorFacts, ProductFacts, ProductPromotion, StockRows, VentaDelProducto } from "@/lib/sales-chat/business-products";
import { costoDeLaFicha } from "@/lib/products/margin-price";
import { librosYTasas } from "@/lib/sales-chat/card-server";
import type { Periodo } from "@/lib/sales-chat/understand";
import { spanOfPeriod } from "@/lib/sales-chat/periods";
import { loadLiveLayawayCards } from "@/lib/layaways/load-cards";
import type { LayawayCard } from "@/lib/layaways/cards";
import { cargarProveedores } from "@/lib/reports/proveedores";
import type { Dinero } from "@/lib/reports/ganancia";
import { computeCreditScoresForClients } from "@/lib/credit-score-batch";
import type { CreditScoreResult } from "@/lib/credit-score";
import type { SupplierRow } from "@/lib/sales-chat/business-products";
import { loadPayables } from "@/lib/suppliers/payables";
import type { DeudaConProveedor } from "@/lib/suppliers/debt";

// THE ROWS `business.ts` ANSWERS FROM, READ TWO WAYS AND NEVER MIXED (MS-58, D78).
//
// · Inside Sevenz, with the SESSION'S client: the exact queries of Inicio and Clientes, so RLS is
//   the second lock and the figure is the screen's.
// · Over WhatsApp, where there is no session, through `sales_chat_business_rows` (migration 306)
//   for the one owner the server resolved from the sender's phone. Production gives the service
//   role no SELECT on these tables, so a direct `.from()` here would pass in dev and fail there.
//
// Either throws when it cannot read: a failed read is «No pude leer…», never an empty business
// that answers «nadie te debe nada».

export async function businessRowsInApp(supabase: SupabaseClient, ownerId: string, country: string | null): Promise<BusinessRows> {
  const [clients, walkInId, rate] = await Promise.all([
    // Inicio's read since v0.23.1: one retry, and the total from `countSummaryRows` instead of
    // `count: "exact"`, which computed every balance twice. A failure still throws («No pude…»).
    readAllPagesWithRetry<ClientSummary>(
      (from, to) =>
        supabase
          .from("client_summary")
          .select("*")
          .eq("owner_id", ownerId)
          .order("client_id")
          .range(from, to),
      { total: countSummaryRows(supabase, ownerId) },
    ),
    readWalkInClientId(supabase, ownerId),
    getOwnerRateContext(supabase, ownerId, { refresh: "background" }),
  ]);
  return { country, clients, walkInId, rate };
}

type Rows306 = {
  country: string | null;
  walk_in: string | null;
  clients: ClientSummary[] | null;
  settings: Record<string, unknown> | null;
};

export async function businessRowsForChat(ownerId: string): Promise<BusinessRows> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("sales_chat_business_rows", { p_owner: ownerId });
  if (error || !data) throw new Error(`sales_chat_business_rows: ${error?.message ?? "sin datos"}`);
  const r = data as Rows306;
  let rate = null;
  if (r.country === "VE") {
    // `get_current_bcv_rate` is granted to the service role (migration 256).
    const { data: current } = await service.rpc("get_current_bcv_rate").maybeSingle();
    rate = await buildOwnerRateContext(r.settings as Parameters<typeof buildOwnerRateContext>[0], current, { refresh: "background" });
  }
  return { country: r.country, clients: r.clients ?? [], walkInId: r.walk_in, rate };
}

/** Part 2 (D81): products and orders. Only inside Sevenz for now: no definer function reads them yet. */
export type ProductSources = {
  stock: () => Promise<StockRows>;
  products: () => Promise<{ all: ProductFacts[]; umbral: number; promo: ProductPromotion }>;
  /** `null`: since the first sale, Reportes' default when no date is chosen. */
  bestSellers: (periodo: Periodo | null) => Promise<BestSeller[]>;
  openOrders: () => Promise<number>;
  // Part 3.
  layaways: () => Promise<LayawayCard[]>;
  stockMoney: () => Promise<{ dinero: Dinero[]; ganancia: Dinero[] }>;
  score: (row: ClientSummary, rate: OwnerRateContext | null) => Promise<CreditScoreResult | null>;
  suppliers: (periodo: Periodo | null) => Promise<SupplierRow[]>;
  /** V16: what he owes his suppliers (migration 311), as Proveedores reads it. */
  debts: () => Promise<DeudaConProveedor[]>;
  /** V14: each product's cost and the Cashea commission he usually pays. */
  floor: () => Promise<FloorFacts>;
  /** V15: the live sales of one product in a period, newest first, with their notes. */
  soldOf: (productId: string, periodo: Periodo | null) => Promise<VentaDelProducto[]>;
};

type Session = Parameters<typeof cargarInventario>[0]["supabase"];

export function productSourcesInApp(
  supabase: Session,
  ownerId: string,
  country: string | null,
  usdEur: UsdEurDecimals,
  now: Date,
): ProductSources {
  // A period over the business's own days (`spanOfPeriod`); none is Reportes' default, everything.
  const rangoDe = (periodo: Periodo | null) => {
    if (!periodo) return { desde: new Date(0), hasta: now, total: true };
    const s = spanOfPeriod(periodo, now, country);
    return { desde: new Date(s.desdeUtc), hasta: new Date(new Date(s.hastaExclusivoUtc).getTime() - 1) };
  };
  return {
    // Reportes › Inventario's sheets. The range does not move these buckets, so an empty one
    // keeps the sales out of the read.
    stock: async () => {
      const inv = await cargarInventario({ supabase, ownerId, rango: { desde: now, hasta: now }, rates: null }, usdEur);
      return { umbral: inv.umbral, agotadas: inv.agotadasLista, porAgotarse: inv.porAgotarseLista };
    },
    // The product page's own fields: the prices typed «al detal» and «al mayor», in their currency.
    products: async () => {
      const [rows, umbral, promo] = await Promise.all([
        readAllPages<Record<string, unknown>>((from, to) =>
          supabase
            .from("products")
            .select("id, name, stock_opening, price_retail, base_currency_retail, price_wholesale, base_currency_wholesale", { count: "exact" })
            .eq("owner_id", ownerId)
            .is("trashed_at", null)
            .order("name")
            .range(from, to),
        ),
        loadLowStockThreshold(supabase, ownerId),
        loadOwnerPromotion(supabase),
      ]);
      const price = (amount: unknown, currency: unknown) =>
        amount != null && currency ? { amount: Number(amount), currency: currency as PriceCurrency } : null;
      const all: ProductFacts[] = rows.map((p) => ({
        id: p.id as string,
        nombre: p.name as string,
        cantidad: p.stock_opening == null ? null : Number(p.stock_opening),
        detal: price(p.price_retail, p.base_currency_retail),
        mayor: price(p.price_wholesale, p.base_currency_wholesale),
      }));
      return { all, umbral, promo };
    },
    // Reportes › Inventario's «Más vendidos», over the business's own days (`spanOfPeriod`).
    bestSellers: async (periodo) => {
      const rango = rangoDe(periodo);
      const inv = await cargarInventario({ supabase, ownerId, rango, rates: null }, usdEur);
      return inv.masVendidos;
    },
    // Inicio's «Pedidos» card, with one difference on purpose: a failed read throws («No pude
    // leer…») instead of counting zero, which here would read «No tienes pedidos sin atender».
    openOrders: async () => {
      const { count, error } = await supabase
        .from("catalog_orders")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", ownerId)
        .not("status", "in", ESTADOS_YA_ATENDIDOS);
      if (error) throw new Error(error.message);
      return count ?? 0;
    },
    // Inicio's card, /apartados and the client's page read their layaways with this one function,
    // which throws on a failed read.
    layaways: () => loadLiveLayawayCards(supabase, ownerId, { country }),
    // «Dinero en inventario»: today's stock at today's cost, so the range does not move it.
    stockMoney: async () => {
      const inv = await cargarInventario({ supabase, ownerId, rango: { desde: now, hasta: now }, rates: null }, usdEur);
      return { dinero: inv.dineroEnInventario, ganancia: inv.gananciaEstimadaPorMoneda };
    },
    // The score Clientes and Inicio show (the batch reads every page and fails closed: an empty
    // result means it could not be read, and then nothing is said, rather than «Sin historial»).
    score: async (row, rate) => {
      const all = await computeCreditScoresForClients(supabase, [row], rate?.effectiveRate ?? null);
      return all[row.client_id] ?? null;
    },
    // Reportes › Proveedores, with the rates Reportes passes (a margin across two currencies is
    // weighed in bolívares).
    suppliers: async (periodo) => {
      const rate = await getOwnerRateContext(supabase, ownerId, { refresh: "background" });
      const rates = rate ? { usd: rate.effectiveRate.usd, eur: rate.effectiveRate.eur } : null;
      const rows = await cargarProveedores({ supabase, ownerId, rango: rangoDe(periodo), rates }, usdEur);
      return rows.map((r) => ({ nombre: r.nombre, productos: r.productos, margenPct: r.margenPct, sinProveedor: r.sinProveedor }));
    },
    debts: () => loadPayables(supabase, ownerId),
    // V14 «¿A cuánto puedo dejarlo?». Costs as the product's page holds them (today's: the floor is
    // about the next sale, CLAUDE.md «lo que hay hoy»). The Cashea %: of every live sale of his paid
    // (wholly or partly) through Cashea with «Comisiones e impuestos» typed, the commission over the
    // sale's total, averaged sale by sale, so a sale in euros and one in dollars never get added up.
    soldOf: (productId, periodo) => ventasDelProducto(supabase, ownerId, productId, rangoDe(periodo)),
    floor: async () => {
      const [costRows, libros, conComision] = await Promise.all([
        readAllPages<Record<string, unknown>>((from, to) =>
          supabase
            .from("products")
            .select("id, cost, cost_currency", { count: "exact" })
            .eq("owner_id", ownerId)
            .is("trashed_at", null)
            .order("id")
            .range(from, to),
        ),
        librosYTasas(supabase as never, ownerId),
        readAllPages<Record<string, unknown>>((from, to) =>
          supabase
            .from("sale_lines")
            .select("sale_id, sales!inner(owner_id, deleted_at)", { count: "exact" })
            .gt("commission", 0)
            .eq("sales.owner_id", ownerId)
            .is("sales.deleted_at", null)
            .order("id")
            .range(from, to),
        ),
      ]);
      const costos: FloorFacts["costos"] = {};
      for (const r of costRows) costos[r.id as string] = costoDeLaFicha({ cost: r.cost as number | null, cost_currency: r.cost_currency as string | null });
      const conIds = [...new Set(conComision.map((r) => r.sale_id as string))];
      let casheaPct: number | null = null;
      if (conIds.length) {
        const pagos = await readAllByIds<Record<string, unknown>>(conIds, (batch, from, to) =>
          supabase.from("sale_payments").select("sale_id", { count: "exact" }).in("sale_id", batch).eq("payment_method", "cashea").order("id").range(from, to),
        );
        const cashea = [...new Set(pagos.map((r) => r.sale_id as string))];
        if (cashea.length) {
          const lineas = await readAllByIds<Record<string, unknown>>(cashea, (batch, from, to) =>
            supabase.from("sale_lines").select("sale_id, quantity, unit_price, commission", { count: "exact" }).in("sale_id", batch).order("id").range(from, to),
          );
          const porVenta = new Map<string, { total: number; comision: number }>();
          for (const l of lineas) {
            const v = porVenta.get(l.sale_id as string) ?? { total: 0, comision: 0 };
            v.total += Number(l.quantity) * Number(l.unit_price);
            v.comision += Number(l.commission ?? 0);
            porVenta.set(l.sale_id as string, v);
          }
          const ratios = [...porVenta.values()].filter((v) => v.total > 0 && v.comision > 0 && v.comision < v.total).map((v) => v.comision / v.total);
          if (ratios.length) casheaPct = ratios.reduce((a, b) => a + b, 0) / ratios.length;
        }
      }
      return { costos, casheaPct, rates: libros.rates };
    },
  };
}

/**
 * V15: the live sales of one product (its lines by `product_id`) in a range, one row per sale with
 * its units added up, newest first. Read with the session; the owner is checked explicitly on the
 * sale. Each row opens as the chat's «Ver venta» does: the fiado it left, or the sale in its book.
 * Shared by the answer and the sheet behind «Ver ventas» (`ventasDelProductoEnElChat`).
 */
export async function ventasDelProducto(
  supabase: Session,
  ownerId: string,
  productId: string,
  rango: { desde: Date; hasta: Date },
): Promise<VentaDelProducto[]> {
  const lineas = await readAllPages<Record<string, unknown>>((from, to) =>
    supabase
      .from("sale_lines")
      .select("id, sale_id, quantity, currency, sales!inner(owner_id, deleted_at, created_at, note)", { count: "exact" })
      .eq("product_id", productId)
      .eq("sales.owner_id", ownerId)
      .is("sales.deleted_at", null)
      .gte("sales.created_at", rango.desde.toISOString())
      .lte("sales.created_at", rango.hasta.toISOString())
      .order("id")
      .range(from, to),
  );
  const porVenta = new Map<string, { at: string; cantidad: number; nota: string | null; libro: string }>();
  for (const l of lineas) {
    const venta = l.sales as { created_at: string; note: string | null };
    const v = porVenta.get(l.sale_id as string) ?? { at: venta.created_at, cantidad: 0, nota: venta.note, libro: l.currency as string };
    v.cantidad += Number(l.quantity);
    porVenta.set(l.sale_id as string, v);
  }
  const ids = [...porVenta.keys()];
  const fiados = ids.length
    ? await readAllByIds<Record<string, unknown>>(ids, (batch, from, to) =>
        supabase.from("movements").select("id, sale_id", { count: "exact" }).in("sale_id", batch).eq("type", "charge").is("deleted_at", null).order("id").range(from, to),
      )
    : [];
  const fiadoDe = new Map(fiados.map((m) => [m.sale_id as string, m.id as string]));
  return ids
    .map((id) => {
      const v = porVenta.get(id)!;
      const fiado = fiadoDe.get(id);
      return {
        saleId: id,
        at: v.at,
        cantidad: v.cantidad,
        nota: v.nota,
        // The sale page's segment is the book in lower case (`usd`, `eur`, `cop`), as the chat's own
        // «Ver venta» builds it; «USD» is a 404 there.
        href: fiado ? `/transacciones/${fiado}?volver=asistente` : `/transacciones/venta/${id}/${v.libro.toLowerCase()}?volver=asistente`,
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}
