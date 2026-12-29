import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { desdeDelChat } from "@/lib/sales-chat/assistant";

// THE CHAT'S NIGHTLY HOUSEKEEPING (MS-58, D88, migration 309). Found on 2026-12-29: nothing ever
// deleted the chat's photos, and no cron called `sales_chat_purge_turns`, so an owner who wrote
// once kept his words and his captures for good. Runs inside the storage-cleanup cron.
//
//   1. The turns older than 30 days (D88: the chat is kept 30 days, for its search).
//   2. The photos of `<owner>/chat/` that nothing points to any more: no sale (`sales.photos`), no
//      turn still kept, no open draft. One day old at least, so a photo uploaded a minute ago and
//      not yet sent is never taken. A photo of a saved sale stays with the sale.
//
// FAILS APART from the bucket's own cleanup: the cron reports it under `chat` and goes on.

const POR_NOCHE = 1000;

export type ChatCleanupResult = { turnos: number; fotos: number };

export async function runChatCleanup(now = new Date()): Promise<ChatCleanupResult> {
  const service = createServiceClient();
  const { data: turnos, error: e1 } = await service.rpc("sales_chat_purge_turns", { p_before: desdeDelChat(now) });
  if (e1) throw new Error(`turnos: ${e1.message}`);

  const unDia = new Date(now.getTime() - 86_400_000).toISOString();
  const { data: sueltas, error: e2 } = await service.rpc("sales_chat_stale_chat_photos", { p_before: unDia });
  if (e2) throw new Error(`fotos: ${e2.message}`);
  const nombres = ((sueltas ?? []) as { name: string }[])
    .map((f) => f.name)
    // Only the chat folder, whatever the function returned.
    .filter((n) => /^[0-9a-f-]{36}\/chat\/[^/]+$/i.test(n))
    .slice(0, POR_NOCHE);
  let fotos = 0;
  for (let i = 0; i < nombres.length; i += 100) {
    const lote = nombres.slice(i, i + 100);
    const { data, error } = await service.storage.from("attachments").remove(lote);
    if (error) throw new Error(`borrar fotos: ${error.message}`);
    fotos += data?.length ?? 0;
  }
  return { turnos: typeof turnos === "number" ? turnos : 0, fotos };
}
