import { after, NextResponse } from "next/server";
import { validSignature, parseInbound } from "@/lib/sales-chat/webhook";
import { handleInbound } from "@/lib/sales-chat/handle";
import { trackServer } from "@/lib/mixpanel-server";

// THE SALES CHAT'S WEBHOOK (MS-58, 2026-12-28): Kapso posts here every WhatsApp message written
// to the number this webhook is registered on. Owner's go-ahead that day: «Sí, empieza».
//
// WHO CAN CALL THIS WITHOUT LOGGING IN: anyone (CLAUDE.md, «Mask raw errors on unauthenticated
// endpoints»). So:
//   · nothing is done without a valid signature (lib/sales-chat/webhook.ts says why);
//   · every response is a fixed body, never an error's text;
//   · the answer to the owner goes to WhatsApp, never back in this response.
//
// 200 FIRST, WORK AFTER. Kapso wants its 200 within 10 s and retries otherwise (twice, ~50 s).
// The model and the reply can take several seconds, so they run in `after()`, once the 200 is
// out. A retry that still comes is a duplicate: `record_sales_chat_message` (migration 300)
// writes each `wamid` once, before the model is called.
//
// NO SECRET, NO CHAT. Without `KAPSO_CHAT_WEBHOOK_SECRET` every post is refused: a webhook
// that answered unsigned posts would let anyone spend an owner's questions.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(request: Request) {
  const secret = process.env.KAPSO_CHAT_WEBHOOK_SECRET?.trim() ?? "";
  const raw = await request.text();
  if (!secret || !validSignature(raw, request.headers.get("x-webhook-signature"), secret)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  // Only incoming messages; the delivery and read events of our own replies are acknowledged
  // and ignored, so subscribing to them by mistake costs nothing.
  const event = request.headers.get("x-webhook-event") ?? "";
  if (event && event !== "whatsapp.message.received") return NextResponse.json({ ok: true });

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const messages = parseInbound(body);

  after(async () => {
    for (const m of messages) {
      try {
        const outcome = await handleInbound(m);
        // «¿El chat de ventas por WhatsApp se usa, y para qué: preguntar o registrar?» If almost
        // everything is `question`, the button to register is not being found; if `limit_reached`
        // shows up, 7 a day is too few for someone. Filed under the business; a number that is no
        // owner's goes under one fixed id, never under the phone number. Exact, not a floor: it
        // is sent from the server for every message that passed the signature.
        trackServer("Sales Chat Message Handled", outcome.ownerId ?? "sales-chat-unknown", { kind: outcome.kind, replied: outcome.replied });
      } catch (e) {
        console.error("[chat] mensaje:", e instanceof Error ? e.message : e);
      }
    }
  });

  return NextResponse.json({ ok: true });
}
