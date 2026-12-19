"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { trackServer } from "@/lib/mixpanel-server";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { readAllPages } from "@/lib/supabase/read-all";
import type { CatalogProduct, ReadCurrency } from "@/lib/products/ai-reading";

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
};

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
export async function addStockFromReading(input: AddStockInput): Promise<{ error: string } | { stock: number }> {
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
  });
  if (error) {
    console.error("[addStockFromReading]", error);
    return { error: "No pudimos sumar al inventario. Inténtalo otra vez." };
  }

  revalidatePath("/productos");
  // The other half of «Product Photo Read» (its question is in `app/api/extract-productos`): the
  // lines read that ended up added to a product he already had.
  trackServer("Product Updated", user.id, { source: "photo", product_id: input.productId, fields_changed: ["stock_opening"] }, user.email);
  return { stock: Number(data) };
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
