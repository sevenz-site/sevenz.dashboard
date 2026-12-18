import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { asUsdEurDecimals, DEFAULT_USD_EUR_DECIMALS, type UsdEurDecimals } from "@/lib/money/decimals";

// THE BUSINESS'S OWN CHOICE, read on the server (Mi negocio › «Decimales en dólares y euros»,
// `owners.usd_eur_decimals`, migration 278).
//
// Its own read and not a column of the shell's `owners` select, for the reason written in
// lib/barcodes/setting-server.ts: a missing column must cost this answer, never the whole screen.
// A failed read is 2, what every business starts with.
export const ownerUsdEurDecimals = cache(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async (supabase: SupabaseClient<any, any, any>, ownerId: string): Promise<UsdEurDecimals> => {
    try {
      const { data, error } = await supabase
        .from("owners")
        .select("usd_eur_decimals")
        .eq("id", ownerId)
        .maybeSingle();
      if (error || !data) return DEFAULT_USD_EUR_DECIMALS;
      return asUsdEurDecimals((data as { usd_eur_decimals?: number }).usd_eur_decimals);
    } catch {
      return DEFAULT_USD_EUR_DECIMALS;
    }
  },
);

// The same answer for a page a customer opens, from the link's token. The token is the only thing
// that page holds; `link_usd_eur_decimals` (migration 278) returns the number and nothing else.
export const linkUsdEurDecimals = cache(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async (supabase: SupabaseClient<any, any, any>, token: string): Promise<UsdEurDecimals> => {
    try {
      const { data, error } = await supabase.rpc("link_usd_eur_decimals", { p_token: token });
      if (error) return DEFAULT_USD_EUR_DECIMALS;
      return asUsdEurDecimals(data);
    } catch {
      return DEFAULT_USD_EUR_DECIMALS;
    }
  },
);

// For the daily batches (WhatsApp, push, /admin), which write to many businesses in one run: each
// message goes out with its own business's decimals. One read for the whole batch, with the service
// role, through a function because production gives that role no SELECT on `owners`
// (`usd_eur_decimals_by_owner`, migration 278). A failed read leaves everyone at 2: a message with
// «$13,12» instead of «$13,120» is better than no message.
export async function usdEurDecimalsByOwner(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  service: SupabaseClient<any, any, any>,
): Promise<(ownerId: string) => UsdEurDecimals> {
  const { data, error } = await service.rpc("usd_eur_decimals_by_owner");
  if (error) console.error("[decimales] usd_eur_decimals_by_owner:", error.message);
  // Only the businesses at 3 come back: 2 is the default, so absence is an answer.
  const three = new Set(((data ?? []) as { owner_id: string }[]).map((r) => r.owner_id));
  return (ownerId) => (three.has(ownerId) ? 3 : DEFAULT_USD_EUR_DECIMALS);
}
