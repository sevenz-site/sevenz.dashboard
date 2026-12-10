import "server-only";

import { randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";

// WHO USED THE LOGIN SCREEN'S CALCULATOR, AND DID THEY SIGN UP AFTERWARDS.
//
// Owner's question, 2026-12-09, when the calculator went on the login screen with no
// account needed: «¿cuántos usan la calculadora sin cuenta, y cuántos se registran
// después?». Offered two ways to answer it, he chose to follow the person to signup
// («Seguir hasta registro») over a plain shared counter, knowing the iPhone caveat below.
//
// HOW. The first time a browser uses the calculator, the server gives it a random id in
// a cookie. Every use is filed in Mixpanel under `anonymous-calc-<id>`. When that same
// browser creates an account, `signup` reads the cookie and writes the id onto
// `Signup Completed`, then deletes the cookie. So:
//   · people who used it    = distinct `anonymous-calc-*` profiles on `Login Calculator Used`
//   · of them, who signed up = `Signup Completed` with `used_login_calculator = true`
//   · and `login_calculator_id` joins the two, use by use, in an export.
// No Mixpanel identity merge is involved on purpose: it depends on a project setting we
// have never needed, and a property works whatever that setting is.
//
// THE COOKIE IS SET BY THE SERVER, httpOnly. Safari caps cookies that JAVASCRIPT writes to
// seven days; a server-set one on our own domain is not capped that way. It can still be
// lost (the person clears the browser, uses another one, or Safari's tracking protection
// decides otherwise), and then a signup that DID follow a calculator use counts as one that
// did not. So the conversion is a FLOOR, never an exact figure, and nothing warns when it
// happens. The owner chose this knowing it.
//
// WHAT IT HOLDS: a random code and nothing else. No name, no email, no IP. Described to
// users in the Política de privacidad, section 6 (Web/app/politica-de-privacidad).

export const LOGIN_CALC_COOKIE = "sz_calc_anon";

// 180 days: long enough for «I'll try it, and sign up at the end of the month».
const MAX_AGE_SECONDS = 180 * 24 * 3600;

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The id in the cookie, or null when there is none or it is not one of ours. */
export function readLoginCalcId(raw: string | undefined | null): string | null {
  return raw && ID_PATTERN.test(raw) ? raw : null;
}

export function newLoginCalcId(): string {
  return randomUUID();
}

/** The Mixpanel profile a use is filed under. `sendEvent` adds no `owner_id` to an
 *  `anonymous-` id, so these never pollute a shop's numbers. */
export function loginCalcDistinctId(id: string): string {
  return `anonymous-calc-${id}`;
}

export function setLoginCalcCookie(res: NextResponse, id: string) {
  res.cookies.set(LOGIN_CALC_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}
