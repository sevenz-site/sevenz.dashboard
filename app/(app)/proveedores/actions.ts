"use server";

import { revalidatePath } from "next/cache";
import { actionContext, trackAs } from "@/lib/auth/action-context";
import type { EventProps } from "@/lib/analytics/events";
import { moneyProps } from "@/lib/analytics/amounts";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { mensajeDeError } from "@/lib/errores-legibles";
import { parseMoneyInput } from "@/lib/products/price";
import { documentKeyOf, readCorrection, supplierKeyOrNull } from "@/lib/suppliers/invoice";
import { loadInvoice } from "@/lib/suppliers/load";
import { readOwnerCountry } from "@/lib/owner-country";
import { createServiceClient } from "@/lib/supabase/service";

// CORRECTING AND DELETING A SUPPLIER'S INVOICE (CT-197). Only the owner, as 285's policies say:
// there is no checkbox for it. The id comes from the browser, so `loadInvoice` looks it up inside
// this business before anything is written.

// BUSINESS QUESTION, proposed and not yet confirmed by the owner: can he trust what the AI read?
// `fields` of «Supplier Invoice Corrected» says which data it gets wrong, and those are the ones to
// work on in the instructions. Many deletions mean we are keeping photos he does not want. Counted
// against «Product Photo Read» with `invoice: saved`. Filed under the owner, sent by the server, so
// they are counts and not floors. Names of fields only: never a value, a supplier or a buyer.
const GONE = "Esa factura ya no existe.";

export async function correctInvoice(id: string, input: Record<string, string>): Promise<{ error: string } | { ok: true }> {
  const a = await actionContext(null);
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;
  const no = (reason: EventProps["Supplier Invoice Rejected"]["reason"], error: string) => {
    trackAs(a, "Supplier Invoice Rejected", { action: "correct", reason });
    return { error };
  };
  if (!(await puedeEscribir(supabase, ctx.ownerId))) return no("account_paused", MENSAJE_CUENTA_PAUSADA);
  try {
    const current = await loadInvoice(supabase, ctx.ownerId, String(id));
    if (!current) return no("not_found", GONE);
    const r = readCorrection(input ?? {}, current, parseMoneyInput, await readOwnerCountry(supabase, ctx.ownerId));
    if (!r.ok) return no("invalid_value", r.error);
    const fields = Object.keys(r.changed);
    if (fields.length === 0) return { ok: true };

    const change: Record<string, unknown> = {
      ...r.changed,
      corrected_fields: [...new Set([...current.corrected_fields, ...fields])],
      updated_at: new Date().toISOString(),
    };
    // The keys follow what they come from, or the invoice would stay under the supplier misread.
    if ("supplier_name" in r.changed) change.supplier_key = supplierKeyOrNull(r.changed.supplier_name as string | null);
    if ("document_number" in r.changed) change.document_key = documentKeyOf(r.changed.document_number as string | null);

    const { data, error } = await supabase.from("supplier_records").update(change).eq("id", current.id).eq("owner_id", ctx.ownerId).select("id").maybeSingle();
    if (error?.code === "23505") return no("duplicate_number", "Ya tienes otra factura de este proveedor con ese número.");
    if (error) throw error;
    if (!data) return no("not_found", GONE);
    trackAs(a, "Supplier Invoice Corrected", { fields });
  } catch (error) {
    return no("system_error", mensajeDeError("guardar la factura", error, "proveedores"));
  }
  revalidatePath("/proveedores", "layout");
  revalidatePath("/reportes");
  return { ok: true };
}

export async function deleteInvoice(id: string): Promise<{ error: string } | { ok: true }> {
  const a = await actionContext(null);
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;
  const no = (reason: EventProps["Supplier Invoice Rejected"]["reason"], error: string) => {
    trackAs(a, "Supplier Invoice Rejected", { action: "delete", reason });
    return { error };
  };
  if (!(await puedeEscribir(supabase, ctx.ownerId))) return no("account_paused", MENSAJE_CUENTA_PAUSADA);
  try {
    const current = await loadInvoice(supabase, ctx.ownerId, String(id));
    if (!current) return no("not_found", GONE);
    const { error } = await supabase.from("supplier_records").delete().eq("id", current.id).eq("owner_id", ctx.ownerId);
    if (error) throw error;
    trackAs(a, "Supplier Invoice Deleted", { had_photo: current.photo_paths.length > 0 });

    // THE PHOTO GOES TOO, after the row: a photo left behind costs a few KB, a row whose photo is
    // gone is an invoice with no proof. Only files of this business, and only those no other
    // invoice of his uses.
    for (const path of current.photo_paths.filter((p) => p.startsWith(`${ctx.ownerId}/facturas/`))) {
      const { count, error: readError } = await supabase.from("supplier_records").select("id", { count: "exact", head: true }).eq("owner_id", ctx.ownerId).contains("photo_paths", [path]);
      if (readError || count) continue;
      const { error: fileError } = await createServiceClient().storage.from("attachments").remove([path]);
      if (fileError) console.error("[proveedores] la foto no se pudo borrar:", fileError.message);
    }
  } catch (error) {
    return no("system_error", mensajeDeError("eliminar la factura", error, "proveedores"));
  }
  revalidatePath("/proveedores", "layout");
  revalidatePath("/reportes");
  return { ok: true };
}

// «MARCAR PAGADO» (MS-58, V9, migration 311): a debt he said he owed a colleague, now paid. The
// owner, or an employee with «Marcar pagado lo que le debes a un proveedor» (owner's decision of
// 2026-12-30), as 312's update policy says too. The id comes from the browser: the update is limited to
// this business and to a debt still unpaid, so another business's id, or a second tap, changes
// nothing. Paid stays paid: nothing here undoes it, and the sheet asks before.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function marcarDeudaPagada(id: string): Promise<{ error: string } | { ok: true }> {
  const a = await actionContext("catalog.supplier_debts");
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;
  // A box left unticked is not counted (`actionContext` answers before this): the question is which
  // rule of the app stops it, as in «Supplier Invoice Rejected».
  const no = (reason: EventProps["Supplier Debt Payment Rejected"]["reason"], error: string) => {
    trackAs(a, "Supplier Debt Payment Rejected", { reason });
    return { error };
  };
  if (typeof id !== "string" || !UUID.test(id)) return no("not_pending", "Esa deuda ya no está pendiente.");
  if (!(await puedeEscribir(supabase, ctx.ownerId))) return no("account_paused", MENSAJE_CUENTA_PAUSADA);
  const { data, error } = await supabase
    .from("supplier_payables")
    .update({ paid_at: new Date().toISOString(), paid_by: ctx.userId })
    .eq("id", id)
    .eq("owner_id", ctx.ownerId)
    .is("paid_at", null)
    .select("currency, amount, created_at")
    .maybeSingle();
  if (error) return no("system_error", mensajeDeError("marcar la deuda pagada", error, "proveedores"));
  if (!data) return no("not_pending", "Esa deuda ya no está pendiente.");
  revalidatePath("/proveedores", "layout");
  // «MARCAR PAGADO» (MS-58, V16; owner's request of 2026-12-30). The question: are the debts with
  // colleagues cleared, and how long do they stay open? Set against `Supplier Debt Recorded`: few
  // paid against many recorded means the list goes stale and needs a reminder; `days_open` says
  // whether a weekly one would land in time. Marked by an employee, `trackAs` says so. Filed under
  // the owner; no supplier name travels.
  trackAs(a, "Supplier Debt Paid", {
    days_open: Math.max(0, Math.floor((Date.now() - new Date(data.created_at as string).getTime()) / 86_400_000)),
    ...moneyProps("amount", [[data.currency as string, Number(data.amount)]]),
  });
  return { ok: true };
}
