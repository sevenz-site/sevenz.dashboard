import "server-only";
import { notFound } from "next/navigation";
import { getOwnerShellRow, getRequestClient } from "@/lib/supabase/current-user";
import { requirePageContext } from "@/lib/auth/session-context";
import { createServiceClient } from "@/lib/supabase/service";
import { loadInvoice } from "@/lib/suppliers/load";

// WHAT THE INVOICE AND ITS CORRECTION BOTH NEED. The row is read with the owner's session; only
// then are its photos signed, for an hour, and only the ones in his own folder.
export async function invoiceForPage(id: string) {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const [invoice, { data: owner }] = await Promise.all([loadInvoice(supabase, ctx.ownerId, id), getOwnerShellRow(supabase, ctx.ownerId)]);
  if (!invoice) notFound();
  const paths = invoice.photo_paths.filter((p) => p.startsWith(`${ctx.ownerId}/facturas/`));
  let photos: string[] = [];
  if (paths.length > 0) {
    const { data, error } = await createServiceClient().storage.from("attachments").createSignedUrls(paths, 60 * 60);
    if (error) console.error("[proveedores] no se pudieron abrir las fotos:", error.message);
    photos = (data ?? []).flatMap((d) => (d.signedUrl ? [d.signedUrl] : []));
  }
  return { invoice, photos, country: (owner?.country as string | undefined) ?? null };
}
