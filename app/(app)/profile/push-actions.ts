"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { trackServer } from "@/lib/mixpanel-server";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";

// THE OWNER'S PUSH SETTINGS (MS-5, migration 264).
//
// `push_subscriptions` has no grant for the owner (264 explains why), so every read and write
// of it happens here with the service key, AFTER `auth.getUser()` and always filtered by that
// user's id: the explicit ownership check CLAUDE.md asks of every server action.

export type PushDeviceInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export type PushSettings = {
  // Whether THIS device (the endpoint the browser holds) is subscribed and live for this
  // owner. null when the browser has no subscription to ask about.
  deviceOn: boolean | null;
  paused: boolean;
};

// Push service URLs are https and short; anything else is not a subscription.
function validDevice(d: PushDeviceInput | null | undefined): d is PushDeviceInput {
  return Boolean(
    d &&
      typeof d.endpoint === "string" &&
      d.endpoint.startsWith("https://") &&
      d.endpoint.length < 2000 &&
      typeof d.keys?.p256dh === "string" &&
      typeof d.keys?.auth === "string" &&
      d.keys.p256dh.length < 200 &&
      d.keys.auth.length < 100,
  );
}

export async function readPushSettings(endpoint: string | null): Promise<PushSettings | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const service = createServiceClient();
  const [{ error }, escribe] = await Promise.all([
    // Before 264 runs the table does not exist: no section at all, rather than a switch that
    // cannot save.
    service.from("push_subscriptions").select("id", { head: true, count: "exact" }).limit(0),
    puedeEscribir(supabase, user.id),
  ]);
  if (error) {
    console.error("[readPushSettings]", error.message);
    return null;
  }

  let deviceOn: boolean | null = null;
  if (endpoint) {
    const { data: device } = await service
      .from("push_subscriptions")
      .select("id")
      .eq("endpoint", endpoint)
      .eq("owner_id", user.id)
      .is("disabled_at", null)
      .maybeSingle();
    deviceOn = Boolean(device);
  }

  return {
    deviceOn,
    paused: !escribe,
  };
}

export async function subscribePush(
  device: PushDeviceInput,
  source: "web" | "play",
  entryPoint: "prompt_modal" | "settings" | "auto",
): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (!validDevice(device)) return { error: "Este teléfono no pudo activar los avisos." };
  // PAUSED: off yes, on no -- the rule of every switch in Notificaciones (owner, 2026-12-03).
  if (!(await puedeEscribir(supabase, user.id))) return { error: MENSAJE_CUENTA_PAUSADA };

  // ONE DEVICE, ONE OWNER. The endpoint is unique: if another account turned push on in this
  // same browser before, the row moves to this one. Otherwise the shop that used the phone
  // first would keep getting the new owner's orders.
  const { error } = await createServiceClient()
    .from("push_subscriptions")
    .upsert(
      {
        owner_id: user.id,
        endpoint: device.endpoint,
        p256dh: device.keys.p256dh,
        auth: device.keys.auth,
        source: source === "play" ? "play" : "web",
        disabled_at: null,
        failure_count: 0,
      },
      { onConflict: "endpoint" },
    );
  if (error) {
    console.error("[subscribePush]", error.message);
    return { error: "No pudimos activar los avisos. Intenta de nuevo." };
  }
  trackServer("Push Enabled", user.id, { source: source === "play" ? "play" : "web", entry_point: entryPoint }, user.email);
  revalidatePath("/profile");
  return { error: null };
}

export async function unsubscribePush(endpoint: string): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (typeof endpoint !== "string" || !endpoint) return { error: null };

  const { data: off, error } = await createServiceClient()
    .from("push_subscriptions")
    .update({ disabled_at: new Date().toISOString() })
    .eq("endpoint", endpoint)
    .eq("owner_id", user.id)
    .is("disabled_at", null)
    .select("id");
  if (error) {
    console.error("[unsubscribePush]", error.message);
    return { error: "No pudimos apagar los avisos. Intenta de nuevo." };
  }
  // Counted only when a device of HIS actually went off. Until 2026-12-12 it was counted on every
  // call, so another owner's endpoint, or a device already off, inflated the «se envía
  // demasiado» numerator of the push plan.
  if (off?.length) trackServer("Push Disabled", user.id, { entry_point: "settings" }, user.email);
  revalidatePath("/profile");
  return { error: null };
}
