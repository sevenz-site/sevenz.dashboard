import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAllPages } from "@/lib/supabase/read-all";
import { supplierKey } from "@/lib/products/ai-reading";
import { ALL_FIELDS, type SupplierInvoice } from "@/lib/suppliers/invoice";
import { loadPayables } from "@/lib/suppliers/payables";
import type { DeudaConProveedor } from "@/lib/suppliers/debt";

// READS OF «PROVEEDORES» (CT-197). With the owner's session: RLS is the second filter, the
// explicit `owner_id` the first.

/** What a row of a list of invoices shows. */
export type InvoiceRow = Pick<
  SupplierInvoice,
  "id" | "supplier_key" | "supplier_name" | "document_kind" | "document_number" | "document_date" | "document_currency" | "document_total" | "created_at"
>;

const ROW = "id, supplier_key, supplier_name, document_kind, document_number, document_date, document_currency, document_total, created_at";
const FULL = ["id, supplier_key, document_kind, raw_text, lines, photo_paths, corrected_fields, created_at", ...ALL_FIELDS.map((f) => f.key)].join(", ");

// The day on the paper; the day it was uploaded when the paper shows none.
const dayOf = (i: InvoiceRow) => i.document_date ?? i.created_at.slice(0, 10);
const newestFirst = (a: InvoiceRow, b: InvoiceRow) => dayOf(b).localeCompare(dayOf(a)) || b.created_at.localeCompare(a.created_at);

export async function loadInvoiceRows(supabase: SupabaseClient, ownerId: string): Promise<InvoiceRow[]> {
  const rows = await readAllPages<InvoiceRow>((from, to) =>
    supabase.from("supplier_records").select(ROW).eq("owner_id", ownerId).order("id").range(from, to),
  );
  return rows.map((r) => ({ ...r, document_total: r.document_total == null ? null : Number(r.document_total) })).sort(newestFirst);
}

export type SupplierRow = { key: string | null; name: string; products: number; invoices: InvoiceRow[]; debts: DeudaConProveedor[] };

/**
 * EVERY SUPPLIER HE HAS, from both places: the products he typed one on and the invoices read. One
 * with invoices and no product is the case Reportes cannot show. Joined by `supplierKey`, so
 * «Distribuidora Andina, C.A.» on paper is his «Distribuidora Andina».
 *
 * The name HE typed wins over the printed one.
 */
export async function loadSuppliers(
  supabase: SupabaseClient,
  ownerId: string,
  // V9 (migration 311): what he owes each one. A debt is a cost, so only who may see costs reads it.
  opts: { debts?: boolean } = {},
): Promise<SupplierRow[]> {
  const [products, invoices, debts] = await Promise.all([
    readAllPages<{ supplier: string | null }>((from, to) =>
      supabase.from("products").select("id, supplier").eq("owner_id", ownerId).is("trashed_at", null).not("supplier", "is", null).order("id").range(from, to),
    ),
    loadInvoiceRows(supabase, ownerId),
    opts.debts ? loadPayables(supabase, ownerId) : Promise.resolve([] as DeudaConProveedor[]),
  ]);
  const byKey = new Map<string | null, SupplierRow>();
  const row = (key: string | null, name: string) => {
    const there = byKey.get(key) ?? { key, name, products: 0, invoices: [], debts: [] };
    byKey.set(key, there);
    return there;
  };
  for (const p of products) {
    const name = p.supplier?.trim();
    // A name with no letters or digits has no key: it is not one supplier.
    const key = name ? supplierKey(name) : "";
    if (key) row(key, name!).products++;
  }
  for (const i of invoices) row(i.supplier_key, i.supplier_key ? (i.supplier_name ?? "") : "Sin proveedor").invoices.push(i);
  // A colleague who only exists through a debt (he lent a product once) is listed too.
  for (const d of debts) row(d.supplierKey, d.supplierName).debts.push(d);
  return [...byKey.values()].sort((a, b) => Number(a.key === null) - Number(b.key === null) || a.name.localeCompare(b.name, "es"));
}

export async function loadInvoice(supabase: SupabaseClient, ownerId: string, id: string): Promise<SupplierInvoice | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data, error } = await supabase.from("supplier_records").select(FULL).eq("owner_id", ownerId).eq("id", id).maybeSingle();
  if (error) throw new Error(`supplier_records: ${error.message}`);
  if (!data) return null;
  const r = data as unknown as Record<string, unknown>;
  for (const f of ALL_FIELDS) if (f.kind === "amount" && r[f.key] != null) r[f.key] = Number(r[f.key]);
  return r as unknown as SupplierInvoice;
}
