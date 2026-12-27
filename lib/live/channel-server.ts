import type { SupabaseClient } from "@supabase/supabase-js";

export type ChangeChannel = { token: string | null; marker: number | null };

// The business's secret change channel and the newest change this render includes (migration 294).
// Never throws: without it the app works exactly as before, only without the live refresh. That is
// also what happens in an environment where 294 has not been run yet.
export async function getChangeChannel(supabase: SupabaseClient): Promise<ChangeChannel> {
  const { data, error } = await supabase.rpc("my_change_channel");
  if (error) {
    console.error("[live] my_change_channel:", error.message);
    return { token: null, marker: null };
  }
  const row = (Array.isArray(data) ? data[0] : data) as { token?: string | null; marker?: number | string | null } | undefined;
  const marker = row?.marker === null || row?.marker === undefined ? null : Number(row.marker);
  return { token: row?.token ?? null, marker: Number.isFinite(marker) ? marker : null };
}
