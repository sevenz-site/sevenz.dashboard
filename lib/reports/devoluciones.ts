import type { SupabaseClient } from "@supabase/supabase-js";
import type { LineaVendida } from "@/lib/reports/ganancia";

// WHAT CAME BACK IN A RANGE, for Reportes. Owner's decision of 2026-11-03: the
// figures fall ON THE DAY OF THE RETURN, not on the day of the sale, so a month
// already looked at does not change afterwards. A day with many returns can
// therefore come out negative, and that was accepted with the choice.
//
// WHICH FIGURE MOVES, given what each card means since 2026-10-29:
//
//   «Devoluciones en X»   the whole value of what came back, and the only card
//                         that says so. It is NOT the sum of the two below: a
//                         return also lands on other fiados or as saldo a favor.
//   Chart «Transacciones» one count per return, the event and not its ledger
//                         lines, the same way a split abono counts once.
//   «Ventas»              falls by `to_cash` of a return of a CASH sale, and by
//                         nothing else. It is the money collected de contado,
//                         and a sale paid with saldo a favor adds nothing to it.
//                         With a $10 shirt: money back reads $0; swapped for
//                         another $10 shirt through a saldo a favor reads $10;
//                         swapped for $15 trousers reads $15. Each is exactly
//                         what stayed in the till. Owner's three cases of
//                         2026-11-04, migration 186. `ventasDelPeriodo` (the
//                         Inicio) has to say the same.
//   «Fiados en X»         falls by `to_own`: what stopped being owed on that
//                         fiado. What went to other fiados or a favor was
//                         already paid money, not lending undone.
//   «Abonos en X»         falls by `to_cash` of a return of a FIADO, the only
//                         money that left the till. The rest never entered it.
//   Catálogo              falls by the value, when the sale came from an order.
//   Ganancia, Más         fall per line: a return is a sold line with a negative
//   vendidos, Proveedores quantity, and `cuentasPorProducto` needs no change.
//
// «Inventario» itself needs nothing here: the shelf moved in the database.

export type ReturnOfRange = {
  createdAt: string;
  productId: string | null;
  // As sold. A product renamed or binned since still reads as what came back.
  productName: string;
  quantity: number;
  unitPrice: number;
  // What the line it undoes froze. It has to be the same cost, or returning one unit would
  // take back a different profit from the one the sale added.
  unitCost: number | null;
  // Same reason: it undoes a sale of that supplier, whoever supplies the product today.
  supplier: string | null;
  amount: number;
  // `sale_lines` spelling: 'USD' | 'EUR' | 'COP'.
  currency: string;
  toOwn: number;
  toCash: number;
  // How that cash went back (migration 214), or null: a return from before 2026-11-17, or one
  // that handed no cash back.
  refundMethod: string | null;
  fromCatalog: boolean;
  // It hangs from a fiado. If not, it came from a sale paid in full.
  fromFiado: boolean;
};

// The embedded line, which PostgREST hands back as an object or a one-row list.
function lineaDeLaVenta(linea: unknown) {
  return (Array.isArray(linea) ? linea[0] : linea) as
    | { unit_cost: number | string | null; supplier: string | null }
    | null;
}

function frozenCost(linea: unknown): number | null {
  const fila = lineaDeLaVenta(linea);
  return fila?.unit_cost == null ? null : Number(fila.unit_cost);
}

export async function cargarDevoluciones(
  supabase: SupabaseClient,
  {
    ownerId,
    desdeIso,
    hastaIso,
    clientId = null,
    productId = null,
  }: {
    ownerId: string;
    desdeIso: string;
    hastaIso: string;
    clientId?: string | null;
    productId?: string | null;
  },
): Promise<ReturnOfRange[]> {
  let q = supabase
    .from("sale_returns")
    .select(
      "created_at, product_id, product_name, quantity, unit_price, amount, currency, to_own, to_cash, refund_method, charge_movement_id, sales!inner(catalog_order_id), sale_lines(unit_cost, supplier)",
    )
    .eq("owner_id", ownerId)
    .is("deleted_at", null)
    .gte("created_at", desdeIso)
    .lte("created_at", hastaIso);
  if (clientId) q = q.eq("client_id", clientId);
  if (productId) q = q.eq("product_id", productId);

  const { data, error } = await q;
  // SAME LESSON AS THE REST OF REPORTES (2026-10-27): a discarded error draws
  // believable figures.
  if (error) throw new Error(`reportes: devoluciones: ${error.message}`);

  return (data ?? []).map((r) => ({
    createdAt: r.created_at as string,
    productId: (r.product_id as string | null) ?? null,
    productName: r.product_name as string,
    quantity: Number(r.quantity),
    unitPrice: Number(r.unit_price),
    unitCost: frozenCost(r.sale_lines),
    supplier: lineaDeLaVenta(r.sale_lines)?.supplier ?? null,
    amount: Number(r.amount),
    currency: (r.currency as string | null) ?? "COP",
    toOwn: Number(r.to_own),
    toCash: Number(r.to_cash),
    refundMethod: (r.refund_method as string | null) ?? null,
    fromCatalog: Boolean((r.sales as unknown as { catalog_order_id: string | null } | null)?.catalog_order_id),
    fromFiado: r.charge_movement_id != null,
  }));
}

/**
 * «Más devueltos»: units per product, most first, the name breaking ties so the
 * order is the same on every load. A line with no product behind it cannot be
 * attributed, the same as in «Más vendidos».
 */
export function rankingDeDevueltos(devoluciones: ReturnOfRange[]) {
  const porProducto = new Map<string, { id: string; nombre: string; unidades: number }>();
  for (const d of devoluciones) {
    if (!d.productId) continue;
    const fila = porProducto.get(d.productId);
    if (fila) fila.unidades += d.quantity;
    else porProducto.set(d.productId, { id: d.productId, nombre: d.productName, unidades: d.quantity });
  }
  return [...porProducto.values()].sort(
    (a, b) => b.unidades - a.unidades || a.nombre.localeCompare(b.nombre, "es"),
  );
}

/** Returns as sold lines with a negative quantity. */
export function lineasDevueltas(devoluciones: ReturnOfRange[]): (LineaVendida & { supplier: string | null })[] {
  return devoluciones
    .filter((d) => d.productId)
    .map((d) => ({
      productId: d.productId as string,
      currency: d.currency,
      unitPrice: d.unitPrice,
      quantity: -d.quantity,
      unitCost: d.unitCost,
      // A return gives back the goods, not what Cashea or the bank kept: the commission stays on
      // its sale line and is not undone here.
      commission: null,
      supplier: d.supplier,
    }));
}
