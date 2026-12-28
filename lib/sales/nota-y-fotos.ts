import "server-only";
import { firmarRutas } from "@/lib/sales-chat/assistant";

// THE NOTE AND THE PHOTOS OF A SALE, for the OWNER'S transaction detail only (MS-58).
//
// Owner's decisions of 2026-12-28: the form keeps both «en el detalle de la transacción» (D22),
// and the client never sees them (D36, P21: a payment capture can carry bank details, and the
// note is the business's). So this is read only by the owner's two pages -- the sale's and the
// fiado's -- and never by `/s/[token]`, which builds its own JSON field by field.
//
// Today only the assistant's form writes them (`registrarVenta` with `canal`), so every other
// sale draws nothing here.

export type FotoDeLaVenta = { url: string; kind: "pago" | "producto" };
export type NotaYFotos = { nota: string | null; fotos: FotoDeLaVenta[] };

/**
 * From the `note` and `photos` columns of a `sales` row the caller already read with the owner's
 * client and `owner_id` check. The photos are signed for an hour, and only those under the
 * owner's own `chat/` folder (`firmarRutas`), so a path written by anyone else signs nothing.
 */
export async function notaYFotosDeLaVenta(
  ownerId: string,
  row: { note?: unknown; photos?: unknown } | null | undefined,
): Promise<NotaYFotos> {
  const nota = typeof row?.note === "string" && row.note.trim() ? row.note.trim() : null;
  const crudas = Array.isArray(row?.photos) ? (row.photos as { path?: unknown; kind?: unknown }[]) : [];
  const fotos = crudas
    .filter((f): f is { path: string; kind?: unknown } => typeof f?.path === "string")
    .map((f) => ({ path: f.path, kind: f.kind === "pago" ? ("pago" as const) : ("producto" as const) }));
  if (fotos.length === 0) return { nota, fotos: [] };
  const urls = await firmarRutas(ownerId, fotos.map((f) => f.path));
  // A photo that could not be signed (deleted from storage) is left out, not drawn broken.
  return { nota, fotos: fotos.flatMap((f) => (urls[f.path] ? [{ url: urls[f.path], kind: f.kind }] : [])) };
}
