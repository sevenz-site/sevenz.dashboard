import { NextResponse } from "next/server";
import { sendOpenOrdersReminders } from "@/lib/push/open-orders";

export const runtime = "nodejs";

// «PEDIDOS POR ATENDER» AT 3 P.M., called by the Supabase clock (pg_cron + pg_net) every 20
// minutes from 19:00 to 20:40 UTC; `sendOpenOrdersReminders` sends at the business's own 3 p.m.
// and never twice in one day. Same reasons as /api/cron/push-morning for the clock and the
// secret, and the SAME secret. Both read `push_cron_secret` from Vault.
//
// ITS OWN SECRET, PUSH_CRON_SECRET, not CRON_SECRET. pg_net keeps the request, header included,
// in its queue while it waits (plan §2, «trampas conocidas»), so this secret is readable by
// anyone who can read that table. With its own secret, what leaks can only trigger these
// notices, which themselves send nothing twice: never the exchange rate, the WhatsApp or the
// storage clean-up that CRON_SECRET opens.
//
// Authenticated, so the error text is allowed out (CLAUDE.md, «Mask raw errors on
// unauthenticated endpoints»); the result carries counts only, never owners or phones.
export async function GET(request: Request) {
  const secret = process.env.PUSH_CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    // Server log only, never the response: tells «the variable never reached this deployment»
    // apart from «the clock sends another value», which look identical from outside (both 401).
    // Lengths only, never a character of either value. Added 2026-12-17, when the dev clock got
    // 401 with a secret the owner had checked by hand against Vault.
    console.warn("cron push-orders 401:", {
      secret_configured: Boolean(secret),
      expected_length: secret?.length ?? 0,
      received_length: auth?.length ?? 0,
      received_bearer: auth?.startsWith("Bearer ") ?? false,
    });
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return NextResponse.json(await sendOpenOrdersReminders());
  } catch (error) {
    console.error("cron push-orders:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Error desconocido." }, { status: 502 });
  }
}
