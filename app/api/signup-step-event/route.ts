import { NextResponse } from "next/server";
import { trackServer } from "@/lib/mixpanel-server";
import { readSignupFlowId, type SignupStep } from "@/lib/signup-steps";

export const runtime = "nodejs";

// `Signup Step Completed`, from «Crea tu cuenta», where nobody has a session and `/api/track`
// would answer 204 and drop the event.
//
// Business question, for the owner's request of 2026-12-20 («mejorar el proceso de registro en
// Sevenz»): «¿en cuál paso del registro se va la gente?». If many finish step 1 and few step 3, the
// password and the e-mail are what stops them, and that is the step to simplify; if few finish
// step 1, the problem is before the form. Filed under the fixed id `anonymous-signup`, like
// `Signup Rejected`: it counts attempts, not people, and `flow_id` ties one attempt together with
// the `Signup Completed` that closes it. A FLOOR: the browser may never send it.
//
// ANYONE CAN CALL THIS, so it follows `/api/login-calculator-event`: fixed event name, a step from
// a closed list, an id checked by shape, same origin only, a tiny body, a cap per address kept in
// memory, and always 204 (CLAUDE.md, «Mask raw errors on unauthenticated endpoints»). A script can
// still inflate the count; it guides the form, never money.
//
// Exempted from the login redirect in `lib/supabase/middleware.ts`.

const MAX_BODY_BYTES = 200;
const EVENTS_PER_IP_PER_HOUR = 120;
const HOUR_MS = 3_600_000;
const perIp = new Map<string, { count: number; since: number }>();

function allowed(ip: string): boolean {
  const now = Date.now();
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
    let body: { step?: unknown; flow_id?: unknown };
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      return nothing();
    }
    const step = body?.step;
    if (step !== 1 && step !== 2 && step !== 3) return nothing();
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    if (!allowed(ip)) return nothing();
    const flowId = readSignupFlowId(body.flow_id);
    trackServer("Signup Step Completed", "anonymous-signup", {
      step: step as SignupStep,
      ...(flowId ? { flow_id: flowId } : {}),
    });
    return nothing();
  } catch (e) {
    console.error("[signup-step-event] threw:", e instanceof Error ? e.message : e);
    return nothing();
  }
}
