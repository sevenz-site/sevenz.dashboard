import { NextResponse } from "next/server";
import { sendMorningSummaries } from "@/lib/push/morning-summary";

export const runtime = "nodejs";

// THE MORNING SUMMARY PUSH, called by the Supabase clock (pg_cron + pg_net), not by Vercel:
// Hobby runs a cron once a day «at any time within the hour», and 7:00 has to be 7:00
// (NOTIFICACIONES-PUSH-PLAN.md §2). The clock calls several times between 7:00 and 9:00 at the
// business; `sendMorningSummaries` decides who is due and never sends twice the same day.
//
// ITS OWN SECRET, PUSH_CRON_SECRET, not CRON_SECRET. pg_net keeps the request, header included,
// in its queue while it waits (plan §2, «trampas conocidas»), so this secret is readable by
// anyone who can read that table. With its own secret, what leaks can only trigger this
// summary, which itself sends nothing twice: never the exchange rate, the WhatsApp or the
// storage clean-up that CRON_SECRET opens.
//
// Authenticated, so the error text is allowed out (CLAUDE.md, «Mask raw errors on
// unauthenticated endpoints»); the result carries counts only, never owners or phones.
export async function GET(request: Request) {
  const secret = process.env.PUSH_CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return NextResponse.json(await sendMorningSummaries());
  } catch (error) {
    console.error("cron push-morning:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Error desconocido." }, { status: 502 });
  }
}
