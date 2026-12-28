import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { readAllPages } from "@/lib/supabase/read-all";
import { readWalkInClientId } from "@/lib/clients/walk-in";
import { buildOwnerRateContext, getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import type { ClientSummary } from "@/lib/types";
import type { BusinessRows } from "@/lib/sales-chat/business";

// THE ROWS `business.ts` ANSWERS FROM, READ TWO WAYS AND NEVER MIXED (MS-58, D78).
//
// · Inside Sevenz, with the SESSION'S client: the exact queries of Inicio and Clientes, so RLS is
//   the second lock and the figure is the screen's.
// · Over WhatsApp, where there is no session, through `sales_chat_business_rows` (migration 306)
//   for the one owner the server resolved from the sender's phone. Production gives the service
//   role no SELECT on these tables, so a direct `.from()` here would pass in dev and fail there.
//
// Either throws when it cannot read: a failed read is «No pude leer…», never an empty business
// that answers «nadie te debe nada».

export async function businessRowsInApp(supabase: SupabaseClient, ownerId: string, country: string | null): Promise<BusinessRows> {
  const [clients, walkInId, rate] = await Promise.all([
    readAllPages<ClientSummary>((from, to) =>
      supabase
        .from("client_summary")
        .select("*", { count: "exact" })
        .eq("owner_id", ownerId)
        .order("client_id")
        .range(from, to),
    ),
    readWalkInClientId(supabase, ownerId),
    getOwnerRateContext(supabase, ownerId, { refresh: "background" }),
  ]);
  return { country, clients, walkInId, rate };
}

type Rows306 = {
  country: string | null;
  walk_in: string | null;
  clients: ClientSummary[] | null;
  settings: Record<string, unknown> | null;
};

export async function businessRowsForChat(ownerId: string): Promise<BusinessRows> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("sales_chat_business_rows", { p_owner: ownerId });
  if (error || !data) throw new Error(`sales_chat_business_rows: ${error?.message ?? "sin datos"}`);
  const r = data as Rows306;
  let rate = null;
  if (r.country === "VE") {
    // `get_current_bcv_rate` is granted to the service role (migration 256).
    const { data: current } = await service.rpc("get_current_bcv_rate").maybeSingle();
    rate = await buildOwnerRateContext(r.settings as Parameters<typeof buildOwnerRateContext>[0], current, { refresh: "background" });
  }
  return { country: r.country, clients: r.clients ?? [], walkInId: r.walk_in, rate };
}
