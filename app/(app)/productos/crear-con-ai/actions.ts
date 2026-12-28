"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { trackServer } from "@/lib/mixpanel-server";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { readAllPages } from "@/lib/supabase/read-all";
import type { CatalogProduct, ReadCurrency } from "@/lib/products/ai-reading";
import { readOwnerCountry } from "@/lib/owner-country";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import type { BolivarRates } from "@/lib/products/price";
import { costChange, purchaseDay, type CostChange, type PricedProduct } from "@/lib/products/cost-change";
import { loadPricedProducts, ratesForCosts } from "@/lib/products/purchases";

export type AddStockInput = {
  productId: string;
  quantity: number;
  source: "invoice" | "photo";
  receiptKey: string | null;
  supplierName: string | null;
  documentNumber: string | null;
  documentDate: string | null;
  currency: ReadCurrency | null;
  unitCost: number | null;
  rawText: string | null;
  // What it cost him in the currency he keeps this invoice in (`costToKeep`), and the invoice.
  keptCost: number | null;
  keptCurrency: ReadCurrency | null;
  invoiceId: string | null;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const COST_CURRENCIES: Record<"CO" | "VE", readonly ReadCurrency[]> = { CO: ["COP"], VE: ["USD", "EUR", "VES"] };

// «SUMAR N AL INVENTARIO» from a line read by «Crear con AI» (owner's decision of
// 2026-12-13, «Avisar y sumar»). The addition itself is `add_stock_entry()` (migration 268):
// one update statement, so a sale landing at the same moment cannot be undone by it.
//
// THE OWNERSHIP CHECK IS EXPLICIT (CLAUDE.md, «Explicit ownership checks in server
// actions»): the product id comes from the browser, so it is looked up with
// `.eq("owner_id", user.id)` before anything is written, and the function filters by
// `auth.uid()` again. RLS is the third layer, not the only one.
// PL-52 phase 2 (employees): this action maps to permission `catalog.stock` («Editar cantidad
// disponible»), and to `catalog.costs` because the entry stores the invoice cost. Keys from the
// PL-52 session, 2026-12-17. Do not call member_can yet: until phase 2 only the owner writes,
// which migration 268's policies already enforce with is_business_owner().
//
// THE COST AND THE PRICE MOVE WITH IT (owner, 2026-12-27; migration 299): worked out here again with
// the product as it is now, never taken from the browser, and written in the same transaction as the
// stock. The rule is `costChange`, the same one the card showed him before the tap.
export async function addStockFromReading(input: AddStockInput): Promise<{ error: string } | { stock: number; change: CostChange | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (!(await puedeEscribir(supabase, user.id))) return { error: MENSAJE_CUENTA_PAUSADA };

  // The quantity the owner confirmed on screen. A read line with no legible quantity never
  // gets here: the screen does not offer «Sumar» without one.
  if (!Number.isFinite(input.quantity) || input.quantity <= 0 || input.quantity >= 1e11) {
    return { error: "La cantidad para sumar no es válida." };
  }

  const { data: product } = await supabase
    .from("products")
    .select("id")
    .eq("id", input.productId)
    .eq("owner_id", user.id)
    .is("trashed_at", null)
    .maybeSingle();
  if (!product) return { error: "Ese producto ya no está en tu catálogo." };

  let change: CostChange | null = null;
  if (input.keptCost != null) {
    try {
      const [country, usdEur, rates, products] = await Promise.all([
        readOwnerCountry(supabase, user.id),
        ownerUsdEurDecimals(supabase, user.id),
        ratesForCosts(supabase, user.id),
        loadPricedProducts(supabase, user.id, [input.productId]),
      ]);
      const allowed = COST_CURRENCIES[country === "CO" ? "CO" : "VE"];
      if (!Number.isFinite(input.keptCost) || input.keptCost <= 0 || input.keptCost >= 1e10 || !input.keptCurrency || !allowed.includes(input.keptCurrency)) {
        return { error: "El costo de esta factura no es válido." };
      }
      const priced = products[input.productId];
      if (!priced) return { error: "Ese producto ya no está en tu catálogo." };
      const day = purchaseDay(input.documentDate, new Date().toISOString());
      change = costChange(priced, { amount: input.keptCost, currency: input.keptCurrency }, day, rates, usdEur);
    } catch (e) {
      // Nothing is added yet: adding the stock without its cost would be half of what he asked for.
      console.error("[addStockFromReading] cost:", e instanceof Error ? e.message : e);
      return { error: "No pudimos sumar al inventario. Inténtalo otra vez." };
    }
  }
  const raised = (tier: "retail" | "wholesale") => {
    const p = change?.prices.find((x) => x.tier === tier);
    return p && p.after > p.before ? p.after : null;
  };

  const { data, error } = await supabase.rpc("add_stock_entry", {
    p_product_id: input.productId,
    p_quantity: input.quantity,
    p_source: input.source,
    p_receipt_key: input.receiptKey,
    p_supplier_name: input.supplierName,
    p_document_number: input.documentNumber,
    p_document_date: input.documentDate,
    p_currency: input.currency,
    p_unit_cost: input.unitCost,
    p_raw_text: input.rawText,
    p_kept_cost: change?.after.amount ?? null,
    p_kept_currency: change?.after.currency ?? null,
    p_update_cost: change != null && change.kind !== "older",
    p_price_retail: raised("retail"),
    p_price_wholesale: raised("wholesale"),
    p_invoice_id: input.invoiceId && UUID.test(input.invoiceId) ? input.invoiceId : null,
  });
  if (error) {
    console.error("[addStockFromReading]", error);
    return { error: "No pudimos sumar al inventario. Inténtalo otra vez." };
  }

  revalidatePath("/productos");
  // The other half of «Product Photo Read» (its question is in `app/api/extract-productos`): the
  // lines read that ended up added to a product he already had.
  const fieldsChanged = [
    "stock_opening",
    ...(change && change.kind !== "older" && change.kind !== "same" ? ["cost"] : []),
    ...(raised("retail") != null ? ["price_retail"] : []),
    ...(raised("wholesale") != null ? ["price_wholesale"] : []),
  ];
  trackServer("Product Updated", user.id, { source: "photo", product_id: input.productId, fields_changed: fieldsChanged }, user.email);
  return { stock: Number(data), change };
}

// THE FIRST PURCHASE of a product created from an invoice, so its history starts where it starts
// (migration 299). It adds no stock: the product was saved with it. The quantity and the cost are the
// ones he saved, read from his product, not from the browser. A failure costs this one line of the
// history and never the product, which is already in his catalogue.
export async function recordFirstPurchase(input: {
  productId: string;
  quantity: number | null;
  invoiceId: string | null;
  supplierName: string | null;
  documentNumber: string | null;
  documentDate: string | null;
  currency: ReadCurrency | null;
  unitCost: number | null;
  rawText: string | null;
}): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !UUID.test(input.productId) || !(await puedeEscribir(supabase, user.id))) return;
  const { data: product } = await supabase
    .from("products")
    .select("cost, cost_currency, stock_opening")
    .eq("id", input.productId)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!product || product.cost == null || product.cost_currency === "OTHER") return;
  const quantity = Number(product.stock_opening) > 0 ? Number(product.stock_opening) : input.quantity;
  if (quantity == null || !(quantity > 0) || quantity >= 1e11) return;
  // His own invoice, or none.
  const { data: invoice } = input.invoiceId && UUID.test(input.invoiceId)
    ? await supabase.from("supplier_records").select("id").eq("id", input.invoiceId).eq("owner_id", user.id).maybeSingle()
    : { data: null };
  const { error } = await supabase.from("stock_entries").insert({
    owner_id: user.id,
    product_id: input.productId,
    source: "invoice",
    quantity,
    unit_cost: input.unitCost,
    currency: input.currency,
    raw_text: input.rawText,
    kept_cost: Number(product.cost),
    kept_currency: product.cost_currency,
    invoice_id: invoice?.id ?? null,
    supplier_name: input.supplierName,
    document_number: input.documentNumber,
    document_date: input.documentDate,
  });
  if (error) console.error("[recordFirstPurchase]", error.message);
}

// WHAT THE CARD NEEDS TO SAY WHAT WILL CHANGE before he taps «Sumar»: only the products matched.
// Null when it could not be read; the save works it out again and tells him the result.
export async function pricingForReadings(ids: string[]): Promise<{ products: Record<string, PricedProduct>; rates: BolivarRates | null } | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  try {
    const [products, rates] = await Promise.all([
      loadPricedProducts(supabase, user.id, ids.filter((id) => UUID.test(id)).slice(0, 500)),
      ratesForCosts(supabase, user.id),
    ]);
    return { products, rates };
  } catch (error) {
    console.error("[pricingForReadings]", error instanceof Error ? error.message : error);
    return null;
  }
}

// TODAY'S CATALOGUE for the list of what was read: it knows the product just created and its stock
// (`currentMatch`). Null when it could not be read: the list stays as it was read.
export async function catalogueForReadings(): Promise<CatalogProduct[] | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  try {
    const products = await readAllPages<CatalogProduct>((from, to) =>
      supabase
        .from("products")
        .select("id, name, stock_opening", { count: "exact" })
        .eq("owner_id", user.id)
        .is("trashed_at", null)
        .order("id")
        .range(from, to),
    );
    return products.map((p) => ({ id: p.id, name: p.name, stock_opening: p.stock_opening == null ? null : Number(p.stock_opening) }));
  } catch (error) {
    console.error("[catalogueForReadings]", error instanceof Error ? error.message : error);
    return null;
  }
}
