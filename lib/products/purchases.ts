import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import { readAllPages } from "@/lib/supabase/read-all";
import { getBolivarRates } from "@/lib/products/catalog";
import { supplierKey } from "@/lib/products/ai-reading";
import { hasPinnedPrice, purchaseDay, type PricedProduct, type PricedTier } from "@/lib/products/cost-change";
import type { BolivarRates, CostCurrency, PriceCurrency } from "@/lib/products/price";
import type { Purchase } from "@/lib/products/purchase";

// WHAT HE BOUGHT AND AT WHAT COST (owner, 2026-12-27; migration 299): the reads behind «Compras» in a
// product and in a supplier, and behind the cost an invoice changes. With the session's own client:
// the explicit `owner_id` first, RLS second.

const COLUMNS =
  "id, product_id, quantity, unit_cost, currency, kept_cost, kept_currency, invoice_id, supplier_name, document_number, document_date, created_at, products(name), supplier_records(supplier_name, document_number, document_date)";

type Row = {
  id: string;
  product_id: string;
  quantity: number;
  unit_cost: number | null;
  currency: string | null;
  kept_cost: number | null;
  kept_currency: string | null;
  invoice_id: string | null;
  supplier_name: string | null;
  document_number: string | null;
  document_date: string | null;
  created_at: string;
  products: { name: string } | null;
  supplier_records: { supplier_name: string | null; document_number: string | null; document_date: string | null } | null;
};

function toPurchase(r: Row): Purchase | null {
  // Before migration 299 only what the invoice printed was kept.
  const cost = r.kept_cost ?? r.unit_cost;
  const currency = r.kept_cost != null ? r.kept_currency : r.currency;
  if (cost == null || !(Number(cost) > 0) || !currency) return null;
  // The invoice AS CORRECTED wins; the copy is for when it was deleted.
  const paper = r.supplier_records ?? r;
  return {
    id: r.id,
    productId: r.product_id,
    productName: r.products?.name ?? "",
    day: purchaseDay(paper.document_date, r.created_at),
    createdAt: r.created_at,
    supplierName: paper.supplier_name,
    documentNumber: paper.document_number,
    invoiceId: r.supplier_records ? r.invoice_id : null,
    quantity: Number(r.quantity),
    cost: Number(cost),
    currency: currency as PriceCurrency,
  };
}

const newestFirst = (a: Purchase, b: Purchase) => b.day.localeCompare(a.day) || b.createdAt.localeCompare(a.createdAt);

// A FAILED READ IS LOGGED AND SHOWS NO «Compras»: it must not take the product or the supplier down.
async function read(supabase: SupabaseClient, ownerId: string, productId?: string): Promise<Purchase[]> {
  try {
    const rows = await readAllPages<Row>((from, to) => {
      let q = supabase.from("stock_entries").select(COLUMNS).eq("owner_id", ownerId);
      if (productId) q = q.eq("product_id", productId);
      return q.order("id").range(from, to) as never;
    });
    return rows.flatMap((r) => toPurchase(r) ?? []).sort(newestFirst);
  } catch (e) {
    console.error("[purchases]", e instanceof Error ? e.message : e);
    return [];
  }
}

export const loadProductPurchases = (supabase: SupabaseClient, ownerId: string, productId: string) => read(supabase, ownerId, productId);

export const loadSupplierPurchases = async (supabase: SupabaseClient, ownerId: string, key: string) =>
  (await read(supabase, ownerId)).filter((p) => p.supplierName && supplierKey(p.supplierName) === key);

/** The rates a cost is compared with; null in Colombia, where nothing is converted. */
export async function ratesForCosts(supabase: SupabaseClient, ownerId: string): Promise<BolivarRates | null> {
  const context = await getOwnerRateContext(supabase, ownerId, { refresh: "background" });
  return context ? getBolivarRates(context.effectiveRate) : null;
}

type PricedRow = {
  id: string;
  cost: number | null;
  cost_currency: string | null;
  price_retail: number | null;
  price_wholesale: number | null;
  base_currency_retail: string | null;
  base_currency_wholesale: string | null;
  margin_retail_pct: number | null;
  margin_wholesale_pct: number | null;
};

/** Cost, prices, margins and latest purchase of these products. THROWS: the save depends on it. */
export async function loadPricedProducts(supabase: SupabaseClient, ownerId: string, ids: string[]): Promise<Record<string, PricedProduct>> {
  const out: Record<string, PricedProduct> = {};
  // In hundreds: the ids travel in the address.
  for (let i = 0; i < ids.length; i += 100) {
    const some = ids.slice(i, i + 100);
    const [products, overrides, purchases] = await Promise.all([
      readAllPages<PricedRow>((from, to) =>
        supabase
          .from("products")
          .select("id, cost, cost_currency, price_retail, price_wholesale, base_currency_retail, base_currency_wholesale, margin_retail_pct, margin_wholesale_pct", { count: "exact" })
          .eq("owner_id", ownerId)
          .is("trashed_at", null)
          .in("id", some)
          .order("id")
          .range(from, to),
      ),
      // To the last one: a hand-written price missing here would let the invoice overwrite it.
      readAllPages<{ product_id: string; tier: string; amount: number }>((from, to) =>
        supabase
          .from("product_price_overrides")
          .select("product_id, tier, amount", { count: "exact" })
          .in("product_id", some)
          .order("product_id")
          .order("tier")
          .order("currency")
          .range(from, to),
      ),
      readAllPages<{ product_id: string; document_date: string | null; created_at: string }>((from, to) =>
        supabase.from("stock_entries").select("product_id, document_date, created_at").eq("owner_id", ownerId).in("product_id", some).order("id").range(from, to),
      ),
    ]);
    for (const p of products) {
      const tier = (t: "retail" | "wholesale"): PricedTier | null => {
        const price = p[`price_${t}`], currency = p[`base_currency_${t}`], margin = p[`margin_${t}_pct`];
        if (price == null || !currency) return null;
        const typed = overrides.filter((o) => o.product_id === p.id && o.tier === t).map((o) => Number(o.amount));
        return { price: Number(price), currency: currency as PriceCurrency, margin: margin == null ? null : Number(margin), pinned: hasPinnedPrice(Number(price), typed) };
      };
      const days = purchases.filter((e) => e.product_id === p.id).map((e) => purchaseDay(e.document_date, e.created_at));
      out[p.id] = {
        cost: p.cost == null ? null : Number(p.cost),
        costCurrency: p.cost_currency as CostCurrency | null,
        retail: tier("retail"),
        wholesale: tier("wholesale"),
        lastPurchase: days.length > 0 ? days.reduce((a, b) => (a > b ? a : b)) : null,
      };
    }
  }
  return out;
}
