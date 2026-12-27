import type { SupabaseClient } from "@supabase/supabase-js";

// The id of the business's «Mostrador», or null when it has none yet (it is created by the
// first walk-in sale). `client_summary` does not carry `is_walk_in`, so a list that needs to
// tell the Mostrador apart reads it here: one row at most, guarded by the unique index
// `clients_one_walk_in_per_owner`.
//
// A failed read answers null, and the list then offers the Mostrador the menu of any client:
// the same it did before 2026-12-27, never a broken screen.
export async function readWalkInClientId(
  supabase: SupabaseClient,
  ownerId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("clients")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("is_walk_in", true)
    .maybeSingle();
  if (error) {
    console.error("[walk-in] read:", error.message);
    return null;
  }
  return (data?.id as string | undefined) ?? null;
}

// Whether `clientId` is the owner's «Mostrador». The actions that edit, flag or trash a client
// refuse it with this: the Mostrador has no «Más» menu since the owner's request of 2026-12-27
// («Cliente Mostrador no debe poder marcarse como mala paga, mostrar puntaje de crédito, editar o
// mover a papelera»), and a hidden button is not a lock, since the action can be called from the
// console. Filtered by owner, so another owner's id answers false and the action's own ownership
// check then refuses it as before. A failed read answers null: the caller refuses, because the
// write that would follow reads the same table and would not do better.
export async function isWalkInClient(
  supabase: SupabaseClient,
  ownerId: string,
  clientId: string,
): Promise<boolean | null> {
  const { data, error } = await supabase
    .from("clients")
    .select("is_walk_in")
    .eq("id", clientId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error) {
    console.error("[walk-in] check:", error.message);
    return null;
  }
  return data?.is_walk_in === true;
}

// What the owner reads when one of those actions refuses the Mostrador.
export const MOSTRADOR_LOCKED_MESSAGE = "El cliente Mostrador no se puede editar, marcar ni mover a la papelera.";
