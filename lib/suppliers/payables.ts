import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllPages, readAllByIds } from "@/lib/supabase/read-all";
import { withOrigin } from "@/lib/transaction-origin";
import { bookSegment } from "@/lib/returns/read";
import type { DeudaConProveedor } from "@/lib/suppliers/debt";

// WHAT HE OWES A SUPPLIER (MS-58, V9 and V16, migration 311): the debts he said at a sale from the
// assistant («Le debo $40,00»), read with the owner's session (RLS second, `owner_id` first).
//
// A DELETED SALE TAKES ITS DEBT OUT: the debt is read through its sale and only a live sale counts,
// so a restored sale brings it back, as its stock does. Before migration 311 runs, the table does
// not exist: the read fails, it is logged, and Proveedores shows what it always did.

type Row = {
  id: string;
  sale_id: string;
  supplier_key: string;
  supplier_name: string;
  product_name: string | null;
  currency: "USD" | "EUR" | "COP";
  amount: number | string;
  paid_at: string | null;
  created_at: string;
  sales: { created_at: string } | { created_at: string }[] | null;
};

export async function loadPayables(supabase: SupabaseClient, ownerId: string, key?: string | null): Promise<DeudaConProveedor[]> {
  let rows: Row[];
  try {
    rows = await readAllPages<Row>((from, to) => {
      let q = supabase
        .from("supplier_payables")
        .select("id, sale_id, supplier_key, supplier_name, product_name, currency, amount, paid_at, created_at, sales!inner(created_at)")
        .eq("owner_id", ownerId)
        .is("sales.deleted_at", null);
      if (key) q = q.eq("supplier_key", key);
      return q.order("created_at", { ascending: false }).order("id").range(from, to);
    });
  } catch (e) {
    console.error("[proveedores] cuentas por pagar:", e instanceof Error ? e.message : e);
    return [];
  }
  if (!rows.length) return [];

  // A fiado sale opens on its charge, a cash one on the sale itself, as the chat's «Ver venta» does.
  const ids = [...new Set(rows.map((r) => r.sale_id))];
  const fiadoDe = new Map<string, string>();
  try {
    const fiados = await readAllByIds<{ id: string; sale_id: string }>(ids, (batch, from, to) =>
      supabase.from("movements").select("id, sale_id").in("sale_id", batch).eq("type", "charge").is("deleted_at", null).order("id").range(from, to),
    );
    for (const m of fiados) fiadoDe.set(m.sale_id, m.id);
  } catch (e) {
    // Without it every link opens the sale's own page, which is right for a cash sale.
    console.error("[proveedores] fiados de las deudas:", e instanceof Error ? e.message : e);
  }

  return rows.map((r) => {
    const venta = Array.isArray(r.sales) ? r.sales[0] : r.sales;
    const origen = `proveedor-${r.supplier_key}` as const;
    const fiado = fiadoDe.get(r.sale_id);
    return {
      id: r.id,
      saleId: r.sale_id,
      supplierKey: r.supplier_key,
      supplierName: r.supplier_name,
      productName: r.product_name,
      currency: r.currency,
      amount: Number(r.amount),
      paidAt: r.paid_at,
      saleAt: venta?.created_at ?? r.created_at,
      href: withOrigin(fiado ? `/transacciones/${fiado}` : `/transacciones/venta/${r.sale_id}/${bookSegment(r.currency)}`, origen),
    };
  });
}
