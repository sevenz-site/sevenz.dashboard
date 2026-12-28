import { NextResponse } from "next/server";
import { sendSalesGreetings } from "@/lib/sales-chat/greeting";

export const runtime = "nodejs";

// THE 8:00 SALES GREETING (MS-58), called by the Supabase clock (pg_cron + pg_net, migration
// 305's clock files), not by Vercel, for the same reason as the morning push: 8:00 has to be
// 8:00. The clock calls every 20 minutes between 8:00 and 9:40 Venezuela time; `sendSalesGreetings`
// decides who is due and never sends the same number two greetings in one day.
//
// THE SAME SECRET AS THE PUSH CRONS, PUSH_CRON_SECRET (push-morning, push-closes, push-orders,
// push-stock), not CRON_SECRET. pg_net keeps the header readable in its queue for a while, so
// what leaks must open as little as possible: these routes only send what is due once a day and
// never twice. Reusing it means no new secret for the owner to set in Vercel and in Vault.
//
// Authenticated, so the error text is allowed out (CLAUDE.md, «Mask raw errors on
// unauthenticated endpoints»); the result carries counts only, never owners or phones.
export async function GET(request: Request) {
  const secret = process.env.PUSH_CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return NextResponse.json(await sendSalesGreetings());
  } catch (error) {
    console.error("cron sales-greeting:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Error desconocido." }, { status: 502 });
  }
}
