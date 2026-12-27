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
