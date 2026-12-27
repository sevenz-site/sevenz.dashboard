"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// A SAVE ON THIS DEVICE FORGETS THE SCREENS IT KEPT. Called by LiveSync after a server action that
// did not revalidate anything itself: many saves only `router.refresh()` the screen in front, which
// leaves Inicio and Clientes kept with the figures from before the save. Release found the case on
// 2026-12-27: the shopkeeper registers Pedro's abono, opens Clientes, sees him owing the same and
// registers it again.
//
// It does not depend on the Realtime channel (migration 294) on purpose: with no token, no socket
// or no access to supabase.co, the device still forgets its own stale copies. A revalidation in an
// action empties the whole client cache (Next), so the next visit fetches each tab again, as before
// 2026-12-27; SaleCatalogPrefetch fills them back after 20 s of quiet.
export async function forgetKeptScreens(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  revalidatePath("/", "layout");
}
