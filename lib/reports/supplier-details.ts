import type { SupabaseClient } from "@supabase/supabase-js";
import { supplierKey } from "@/lib/products/ai-reading";

// THE «DATOS DEL PROVEEDOR» BLOCK of a supplier's sheet in Reportes > Proveedores (owner's choice
// of 2026-12-17: «Arriba, en la misma hoja»). It shows the NEWEST invoice read with «Crear con AI»
// for that supplier name (migration 272); a supplier with none shows no block.
//
// MATCHED BY `supplierKey`, not by the report's own `clave`: the report keeps punctuation and the
// company suffix («distribuidora andina, c.a.»), the table drops both («distribuidora andina»),
// so the report's written name goes through the same function the table's key came from.

export type SupplierDetails = {
  name: string | null;
  taxId: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  stateRegion: string | null;
  country: string | null;
  website: string | null;
  socialMedia: string | null;
  salesperson: string | null;
  bankDetails: string | null;
  paymentTerms: string | null;
  otherDetails: string | null;
  rawText: string | null;
  documentKind: string | null;
  documentNumber: string | null;
  documentDate: string | null;
};

// Bounded: newest first, and the first row per key wins. 500 invoices is years of a corner
// shop's purchases; past that, the oldest suppliers simply show no block, which is the honest
// fallback (no data shown) rather than a wrong one.
const LIMIT = 500;

export function supplierKeyOf(name: string): string {
  return supplierKey(name);
}

export async function loadSupplierDetails(
  supabase: SupabaseClient,
  ownerId: string,
): Promise<Record<string, SupplierDetails>> {
  const { data, error } = await supabase
    .from("supplier_records")
    .select(
      "supplier_key, supplier_name, tax_id, phone, email, address, city, state_region, country, website, social_media, salesperson, bank_details, payment_terms, other_details, raw_text, document_kind, document_number, document_date",
    )
    .eq("owner_id", ownerId)
    .not("supplier_key", "is", null)
    .order("created_at", { ascending: false })
    .limit(LIMIT);
  // Before migration 272 runs, or on any failure, the sheets simply have no block: the report
  // itself must not fail for it.
  if (error) {
    console.error("[reportes] no se pudieron leer los datos de los proveedores:", error);
    return {};
  }
  const out: Record<string, SupplierDetails> = {};
  for (const r of data ?? []) {
    const key = r.supplier_key as string;
    if (out[key]) continue;
    out[key] = {
      name: r.supplier_name,
      taxId: r.tax_id,
      phone: r.phone,
      email: r.email,
      address: r.address,
      city: r.city,
      stateRegion: r.state_region,
      country: r.country,
      website: r.website,
      socialMedia: r.social_media,
      salesperson: r.salesperson,
      bankDetails: r.bank_details,
      paymentTerms: r.payment_terms,
      otherDetails: r.other_details,
      rawText: r.raw_text,
      documentKind: r.document_kind,
      documentNumber: r.document_number,
      documentDate: r.document_date,
    };
  }
  return out;
}
