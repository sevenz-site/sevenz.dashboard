import "server-only";
import { sendNotification, setVapidDetails, WebPushError } from "web-push";
import { createServiceClient } from "@/lib/supabase/service";
import { trackServer } from "@/lib/mixpanel-server";
import { PUSH_GROUP_COLUMN, type PushGroup } from "@/lib/push/groups";

// SENDING A PUSH TO EVERY PHONE OF ONE BUSINESS (MS-5, migration 264).
//
// The only door: every push of the app goes through `sendPushToOwner`, so the group switch,
// the log and the clean-up of dead devices cannot be skipped by a new caller.
//
// NEVER THROWS AND NEVER BLOCKS THE CALLER'S WRITE. A push is a courtesy on top of something
// already saved (an order, a send log row): if the push service is down, the order is still
// there and the bell still shows it. Callers `void` it after their own write.
//
// WHAT IS SENT IS THE TEXT, ON PURPOSE. The payload carries title, body and url; the service
// worker shows them as they come. The alternative -- an empty push and the worker fetching
// what to show -- fails on iPhone, which kills a worker that shows nothing quickly enough.

export type PushMessage = {
  // 'catalog_order', 'client_notice_failed', ... stored in push_sends.kind, in English.
  kind: string;
  group: PushGroup;
  title: string;
  body: string;
  // A path inside the app, opened when the owner taps the notification.
  url: string;
  // Same tag on the device = the new one replaces the old one instead of piling up.
  tag?: string;
};

export type PushResult = { sent: number; failed: number; gone: number; skipped?: "group_off" | "no_devices" | "no_keys" };

let configured: boolean | null = null;

function configure(): boolean {
  if (configured !== null) return configured;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) {
    console.error("[push] faltan NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY o VAPID_SUBJECT");
    configured = false;
    return false;
  }
  setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  return true;
}

export async function sendPushToOwner(ownerId: string, message: PushMessage): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, gone: 0 };
  try {
    if (!configure()) return { ...result, skipped: "no_keys" };
    const supabase = createServiceClient();

    const column = PUSH_GROUP_COLUMN[message.group];
    const { data: owner, error: ownerError } = await supabase
      .from("owners")
      .select(column)
      .eq("id", ownerId)
      .maybeSingle();
    if (ownerError) {
      console.error("[push] owners:", ownerError.message);
      return result;
    }
    // A missing column (264 not run) reads as undefined: treated as off, so nothing is sent
    // from code that ran ahead of its migration.
    if ((owner as Record<string, unknown> | null)?.[column] !== true) return { ...result, skipped: "group_off" };

    const { data: devices, error } = await supabase
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("owner_id", ownerId)
      .is("disabled_at", null);
    if (error) {
      console.error("[push] push_subscriptions:", error.message);
      return result;
    }
    if (!devices?.length) return { ...result, skipped: "no_devices" };

    await Promise.all(
      devices.map(async (d) => {
        const { data: row, error: logError } = await supabase
          .from("push_sends")
          .insert({
            owner_id: ownerId,
            subscription_id: d.id,
            kind: message.kind,
            push_group: message.group,
            title: message.title,
            body: message.body,
            url: message.url,
            status: "sent",
          })
          .select("id")
          .single();
        if (logError) console.error("[push] push_sends:", logError.message);

        const payload = JSON.stringify({
          title: message.title,
          body: message.body,
          url: message.url,
          tag: message.tag ?? message.kind,
          // The open app rings the till on a new order (see components/push-cash-sound.tsx).
          kind: message.kind,
          // So the worker can report the tap against this exact row.
          sendId: row?.id ?? null,
        });

        try {
          // TTL one day: a summary that arrives two days late, when the phone comes back
          // online, says something that is no longer true. `high` for what asks to act now.
          await sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, {
            TTL: 60 * 60 * 24,
            urgency: message.group === "orders" ? "high" : "normal",
          });
          result.sent++;
          await supabase
            .from("push_subscriptions")
            .update({ last_sent_at: new Date().toISOString(), failure_count: 0 })
            .eq("id", d.id);
        } catch (e) {
          const status = e instanceof WebPushError ? e.statusCode : 0;
          // 404/410: the device unsubscribed or its browser data was wiped. It will never
          // come back; the row is switched off so the next push does not try it again.
          const gone = status === 404 || status === 410;
          if (gone) result.gone++;
          else result.failed++;
          const detail = e instanceof Error ? e.message : String(e);
          console.error(`[push] ${gone ? "dispositivo dado de baja" : "falló"} (${status}):`, detail);
          if (row?.id) {
            await supabase
              .from("push_sends")
              .update({ status: gone ? "gone" : "failed", error: `${status} ${detail}`.slice(0, 500) })
              .eq("id", row.id);
          }
          if (gone) {
            await supabase.from("push_subscriptions").update({ disabled_at: new Date().toISOString() }).eq("id", d.id);
          } else {
            const { data: current } = await supabase
              .from("push_subscriptions")
              .select("failure_count")
              .eq("id", d.id)
              .maybeSingle();
            await supabase
              .from("push_subscriptions")
              .update({ failure_count: Number(current?.failure_count ?? 0) + 1 })
              .eq("id", d.id);
          }
        }
      }),
    );

    // «¿Cuántos avisos al teléfono salen, y de qué tipo?» -- with `Push Opened`, the share of
    // pushes the owner taps, per kind. The owner's own test (plan §8): if more than 1 in 10
    // switches push off in the first month, we send too much, and this count is the
    // denominator of that ratio. Server-side, after the send: an exact count, not a floor.
    // Filed under the business. One event per push, not per device.
    trackServer("Push Sent", ownerId, {
      kind: message.kind,
      push_group: message.group,
      devices: devices.length,
      delivered: result.sent,
      failed: result.failed,
      gone: result.gone,
    });
    return result;
  } catch (e) {
    console.error("[push] threw:", e instanceof Error ? e.message : e);
    return result;
  }
}
