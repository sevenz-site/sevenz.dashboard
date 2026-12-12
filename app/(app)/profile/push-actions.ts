"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { trackServer } from "@/lib/mixpanel-server";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { PUSH_GROUP_COLUMN, PUSH_GROUPS, isPushGroup, type PushGroup } from "@/lib/push/groups";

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
  groups: Record<PushGroup, boolean>;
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

  const [{ data: owner, error }, escribe] = await Promise.all([
    supabase.from("owners").select("push_summaries, push_orders, push_stock").eq("id", user.id).maybeSingle(),
    puedeEscribir(supabase, user.id),
  ]);
  // Before 264 runs the columns do not exist: no section at all, rather than three switches
  // that cannot save.
  if (error || !owner) {
    if (error) console.error("[readPushSettings]", error.message);
    return null;
  }

  let deviceOn: boolean | null = null;
  if (endpoint) {
    const { data: device } = await createServiceClient()
      .from("push_subscriptions")
      .select("id")
      .eq("endpoint", endpoint)
      .eq("owner_id", user.id)
      .is("disabled_at", null)
      .maybeSingle();
    deviceOn = Boolean(device);
  }

  return {
    groups: {
      summaries: owner.push_summaries !== false,
      orders: owner.push_orders !== false,
      stock: owner.push_stock !== false,
    },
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

  const { error } = await createServiceClient()
    .from("push_subscriptions")
    .update({ disabled_at: new Date().toISOString() })
    .eq("endpoint", endpoint)
    .eq("owner_id", user.id);
  if (error) {
    console.error("[unsubscribePush]", error.message);
    return { error: "No pudimos apagar los avisos. Intenta de nuevo." };
  }
  trackServer("Push Disabled", user.id, { entry_point: "settings" }, user.email);
  revalidatePath("/profile");
  return { error: null };
}

export async function setPushGroup(group: PushGroup, on: boolean): Promise<{ error: string | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (!isPushGroup(group) || !PUSH_GROUPS.includes(group)) return { error: "Opción no válida." };
  if (on && !(await puedeEscribir(supabase, user.id))) return { error: MENSAJE_CUENTA_PAUSADA };

  const { error } = await supabase
    .from("owners")
    .update({ [PUSH_GROUP_COLUMN[group]]: on })
    // Explicit, as CLAUDE.md asks, though RLS already limits it to his own row.
    .eq("id", user.id);
  if (error) {
    console.error("[setPushGroup]", error.message);
    return { error: "No pudimos guardar tu preferencia. Intenta de nuevo." };
  }
  trackServer("Push Group Changed", user.id, { push_group: group, enabled: on }, user.email);
  revalidatePath("/profile");
  return { error: null };
}
