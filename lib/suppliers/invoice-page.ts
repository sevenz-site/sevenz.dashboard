import "server-only";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser, getOwnerShellRow, getRequestClient } from "@/lib/supabase/current-user";
import { createServiceClient } from "@/lib/supabase/service";
import { loadInvoice } from "@/lib/suppliers/load";

// WHAT THE INVOICE AND ITS CORRECTION BOTH NEED. The row is read with the owner's session; only
// then are its photos signed, for an hour, and only the ones in his own folder.
export async function invoiceForPage(id: string) {
  const supabase = await getRequestClient();
  // v0.22.0 has no team yet (PL-52 stays in dev): the session's user is the owner.
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = { ownerId: user.id };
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
