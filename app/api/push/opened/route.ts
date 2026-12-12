import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { trackServer } from "@/lib/mixpanel-server";

// THE OWNER TAPPED A PUSH (MS-5). Called by the service worker (public/sw.js) on
// `notificationclick`, with the owner's own session cookie: same origin, so the browser sends
// it. Behind the session on purpose -- not exempted in lib/supabase/middleware.ts -- because
// only the owner who received a push can open it. Without a session it answers 307 and the
// tap is simply not counted; the notification still opens the page.
//
// Records the first tap only, filtered by the session's owner id (explicit ownership check).
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new NextResponse(null, { status: 204 });

  let sendId: unknown = null;
  try {
    sendId = ((await request.json()) as { sendId?: unknown })?.sendId;
  } catch {
    return new NextResponse(null, { status: 204 });
  }
  if (typeof sendId !== "string" || !/^[0-9a-f-]{36}$/i.test(sendId)) return new NextResponse(null, { status: 204 });

  const { data } = await createServiceClient()
    .from("push_sends")
    .update({ opened_at: new Date().toISOString() })
    .eq("id", sendId)
    .eq("owner_id", user.id)
    .is("opened_at", null)
    .select("kind, push_group")
    .maybeSingle();

  // «¿Qué avisos se abren y cuáles se ignoran?» (plan §8): a kind nobody opens is a kind to
  // send less of, or not at all. Server-side after the write, so a tap counts once.
  if (data) trackServer("Push Opened", user.id, { kind: data.kind, push_group: data.push_group }, user.email);
  return new NextResponse(null, { status: 204 });
}
