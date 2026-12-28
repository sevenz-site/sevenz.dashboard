import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/service";
import { receiptKeyOf, supplierRecordOf, type AiReading } from "@/lib/products/ai-reading";
import { isSameInvoice, mergeInvoice } from "@/lib/suppliers/invoice";

// KEEPS AN INVOICE JUST READ, WITH ITS PHOTO (CT-197, migration 285).
//
// THE SERVICE CLIENT, on purpose. An employee allowed to create products reads invoices, and their
// data belong to the business, but he may not be allowed to SEE what the goods cost: his own
// session could not find the row to join a second page to it. So the caller proves the permission
// (`actionContext`) and that the account is not paused, `ownerId` comes from the session and never
// from the browser, and every query here filters by it.
//
// NEVER THROWS: the owner waited for his reading, not for this. The caller tells him when the
// invoice was not kept.

const BUCKET = "attachments";
const COLUMNS =
  "id, supplier_key, supplier_name, tax_id, phone, email, address, city, state_region, country, website, social_media, salesperson, bank_details, payment_terms, other_details, raw_text, document_number, document_key, document_date, document_currency, document_total, cashier, payment_method, buyer_name, buyer_tax_id, is_fiscal, tax_treatment, tax_amount, document_subtotal, discounts, discount_amount, warranty, return_deadline, policies, lines, photo_paths, corrected_fields, created_at";

export async function saveInvoice(input: {
  ownerId: string;
  userId: string;
  reading: AiReading;
  image: string;
}): Promise<{ id: string; numberKey: string | null } | { error: true } | null> {
  const record = supplierRecordOf(input.reading);
  if (!record) return null;
  const db = createServiceClient();
  // The number of the invoice AS KEPT, which another of its photos may have shown (`stockReceiptKeys`).
  const numberKeyOf = (row: { supplier_name?: unknown; document_number?: unknown }) =>
    receiptKeyOf({
      tipo: "factura",
      proveedor: { ...input.reading.proveedor, nombre: (row.supplier_name as string | null) ?? null },
      comprobante: { ...input.reading.comprobante, numero: (row.document_number as string | null) ?? null },
    });
  try {
    const [, mime, base64] = /^data:(image\/(?:jpeg|jpg|png));base64,(.+)$/.exec(input.image) ?? [];
    let path: string | null = null;
    if (base64) {
      const bytes = Buffer.from(base64, "base64");
      // NAMED AFTER ITS CONTENT: the same photo sent twice is one file, and it is also how an
      // invoice with no number is recognised when it comes back.
      const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 40);
      path = `${input.ownerId}/facturas/${hash}.${mime === "image/png" ? "png" : "jpg"}`;
      const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: true });
      if (error) {
        console.error("[facturas] no se pudo guardar la foto:", error.message);
        path = null;
      }
    }

    // Twice at most: a second round only when another photo of the same invoice got in first.
    for (let round = 0; round < 2; round++) {
      const mine = () => db.from("supplier_records").select(COLUMNS).eq("owner_id", input.ownerId);
      let stored = null;
      if (path) {
        const { data, error } = await mine().contains("photo_paths", [path]).limit(1).maybeSingle();
        if (error) throw error;
        stored = data;
      }
      if (!stored && record.supplier_key && record.document_key) {
        const { data, error } = await mine().eq("supplier_key", record.supplier_key).eq("document_key", record.document_key).maybeSingle();
        if (error) throw error;
        stored = data;
      }
      let samePage = false;
      if (!stored && record.lines.length > 0) {
        const now = Date.now();
        const recent = `created_at.gte.${new Date(now - 864e5).toISOString()}`;
        const { data, error } = await mine()
          .or(record.document_date ? `document_date.eq.${record.document_date},${recent}` : recent)
          .order("created_at", { ascending: false })
          .limit(200);
        if (error) throw error;
        stored = (data ?? []).find((s) => isSameInvoice(s as unknown as Parameters<typeof isSameInvoice>[0], record, now)) ?? null;
        samePage = stored != null;
      }
      if (stored) {
        const change = mergeInvoice(stored as unknown as Parameters<typeof mergeInvoice>[0], record, path, samePage);
        // The number or the supplier this photo did show: with their keys, the next one is found by them.
        if ("document_number" in change) change.document_key = record.document_key;
        if ("supplier_name" in change) change.supplier_key = record.supplier_key;
        if (Object.keys(change).length > 0) {
          const update = (values: Record<string, unknown>) =>
            db.from("supplier_records").update({ ...values, updated_at: new Date().toISOString() }).eq("id", stored.id).eq("owner_id", input.ownerId);
          let { error } = await update(change);
          // Completing it would give it the number of another one already kept: it keeps the rest.
          if (error?.code === "23505") {
            for (const k of ["document_number", "document_key", "supplier_name", "supplier_key"]) delete change[k];
            ({ error } = await update(change));
          }
          if (error) throw error;
        }
        // The photo did not get in: the rest is kept, and he is told so he can send it again.
        return path ? { id: stored.id, numberKey: numberKeyOf({ ...(stored as object), ...change }) } : { error: true };
      }
      const id = randomUUID();
      const { error } = await db.from("supplier_records").insert({ ...record, id, owner_id: input.ownerId, created_by: input.userId, photo_paths: path ? [path] : [] });
      if (!error) return path ? { id, numberKey: numberKeyOf(record) } : { error: true };
      if (error.code !== "23505") throw error;
    }
    return { error: true };
  } catch (error) {
    console.error("[facturas] no se pudo guardar la factura:", error);
    return { error: true };
  }
}
