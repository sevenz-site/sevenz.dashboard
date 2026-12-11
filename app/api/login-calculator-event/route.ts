import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { trackServer } from "@/lib/mixpanel-server";
import { DEVICE_COOKIE } from "@/lib/security/device-text";
import {
  LOGIN_CALC_COOKIE,
  loginCalcDistinctId,
  newLoginCalcId,
  readLoginCalcId,
  setLoginCalcCookie,
} from "@/lib/analytics/login-calculator";

export const runtime = "nodejs";

// `Login Calculator Used`, from the login screen's calculator, where nobody has a session
// and `/api/track` would answer 204 and drop the event. What the event is for, and how it
// is joined to the signup: `lib/analytics/login-calculator.ts`.
//
// Business question (owner, 2026-12-09): «¿cuántos usan la calculadora sin cuenta, y
// cuántos se registran después?». If many use it and few sign up, the calculator is a
// tool people keep for itself and the screen is not selling the app; if the ones who use
// it sign up more than the rest, it earns a more visible place (the store listing, the
// first screen). Filed under `anonymous-calc-<id>`, never under a shop. A FLOOR, twice
// over: the browser may never send it, and the id may be lost before signup.
//
// `known_device` says whether this browser has signed in to Sevenz before (it carries the
// `sz_device` cookie that every sign-in leaves). Without it, owners whose session closed
// after 72 h and who used the calculator before signing back in would be counted as
// prospects, and on a phone that is most uses of this screen.
//
// ANYONE CAN CALL THIS, so:
//   · The event name is fixed here and `action` comes from a closed list. No text from
//     the caller reaches Mixpanel.
//   · Same-origin only, a tiny body, and at most EVENTS_PER_IP_PER_HOUR per address on
//     each server instance. Best-effort, in memory: a limiter that wrote to the database
//     on every call would cost more than the events it protects. Many Venezuelan phones
//     share one carrier address, so the cap is generous and only loses ANALYTICS when it
//     trips, never the calculator.
//   · Always 204, even on failure (CLAUDE.md, «Mask raw errors on unauthenticated
//     endpoints»).
// The numbers can still be inflated by a script. They guide product decisions; money is
// counted in Supabase.
//
// Exempted from the login redirect in `lib/supabase/middleware.ts`.

const ACTIONS = new Set(["opened", "shared"] as const);
type Action = "opened" | "shared";

const MAX_BODY_BYTES = 200;
const EVENTS_PER_IP_PER_HOUR = 120;
const HOUR_MS = 3_600_000;
const perIp = new Map<string, { count: number; since: number }>();

function allowed(ip: string): boolean {
  const now = Date.now();
  // Keep the map from growing without bound on a long-lived instance.
  if (perIp.size > 5_000) {
    for (const [k, v] of perIp) if (now - v.since > HOUR_MS) perIp.delete(k);
  }
  const entry = perIp.get(ip);
  if (!entry || now - entry.since > HOUR_MS) {
    perIp.set(ip, { count: 1, since: now });
    return true;
  }
  entry.count += 1;
  return entry.count <= EVENTS_PER_IP_PER_HOUR;
}

const nothing = () => new NextResponse(null, { status: 204 });

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (!origin || new URL(origin).host !== new URL(request.url).host) return nothing();

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return nothing();
    let action: unknown;
    try {
      action = (JSON.parse(raw) as { action?: unknown }).action;
    } catch {
      return nothing();
    }
    if (typeof action !== "string" || !ACTIONS.has(action as Action)) return nothing();

    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    if (!allowed(ip)) return nothing();

    const jar = await cookies();
    const existing = readLoginCalcId(jar.get(LOGIN_CALC_COOKIE)?.value);
    const id = existing ?? newLoginCalcId();

    trackServer("Login Calculator Used", loginCalcDistinctId(id), {
      action: action as Action,
      known_device: Boolean(jar.get(DEVICE_COOKIE)?.value),
    });

    const res = nothing();
    // Re-set on every use, not only the first: the 180 days count from the last use.
    setLoginCalcCookie(res, id);
    return res;
  } catch (e) {
    console.error("[login-calculator-event] threw:", e instanceof Error ? e.message : e);
    return nothing();
  }
}
