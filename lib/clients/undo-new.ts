import "server-only";
import type { ActionContext } from "@/lib/auth/action-context";
import { createServiceClient } from "@/lib/supabase/service";

// A CLIENT THAT WAS ONLY HALF CREATED: the ficha went in and what it was for (an old debt, the
// sale of an order) did not. It leaves with it, or the retry would run into its own cédula.
//
// The owner deletes it with his own session, as always: policy «owners delete own clients».
// An employee may create a client and never delete one (277), so his goes through
// `undo_new_client` (282), which only takes a client he created minutes ago and that nothing
// hangs from. NOT the server's key on the table: production refuses it the reads a filtered
// delete needs, so that version works in dev and fails there.
export async function undoNewClient(a: ActionContext, clientId: string): Promise<{ error: string | null }> {
  if (a.ctx.isOwner) {
    const { data, error } = await a.supabase
      .from("clients")
      .delete()
      .eq("id", clientId)
      .eq("owner_id", a.ctx.ownerId)
      .select("id");
    return { error: error?.message ?? (data?.length ? null : "0 filas borradas") };
  }
  const { data, error } = await createServiceClient().rpc("undo_new_client", {
    p_owner: a.ctx.ownerId,
    p_client: clientId,
  });
  return { error: error?.message ?? (data === true ? null : "0 filas borradas") };
}
