import { NextResponse } from "next/server";

// ONE SAME-SITE RELOAD FOR A PAGE OPENED FROM ANOTHER SITE. The cost of SameSite=Strict.
//
// Owner's decision of 2026-12-08: «Strict en las dos cookies», taken after this case was
// put to him by name. Wilmer, on his computer, taps «Ver mis reportes» in an email in Gmail.
// Gmail is another site, so the browser sends that first request WITHOUT his Strict session
// cookie, and the proxy would answer «not signed in» and show him the sign-in screen while
// his session is perfectly alive. If he does not remember the password, he is locked out of
// an account that was open.
//
// THE FIX: when a page visit says `Sec-Fetch-Site: cross-site` and carries no session cookie,
// answer with a tiny page that reloads the same URL. The reload is started by our own page,
// so it is same-origin, and the browser now sends the Strict cookies. If there is a session,
// he lands where the link pointed; if there is none, the second request goes through the
// normal redirect to /login.
//
// AT MOST ONE RELOAD, WHATEVER THE BROWSER DOES. Owner's decision of 2026-12-08 («Sí,
// añádelo»), from the v0.16.1 checklist. The reload is same-origin in Chrome, measured. It
// could not be measured in Safari on an iPhone, and a browser that reported the reload as
// `cross-site` too would be answered with another reload, and another: a blank page blinking
// for ever, with or without a session, found only in production. So the reload page leaves a
// mark, `sz_reloaded`, for 10 seconds, and a request that carries it is never answered with a
// second reload: it goes on to the normal check, and the worst a strange browser gets is the
// sign-in screen.
//
// THE MARK IS SameSite=Lax, AND IT HAS TO BE. The owner asked for no Lax on the cookies the
// session depends on, and was told about this one by name before deciding. A Strict mark
// would not travel on exactly the request it exists for, the one a browser calls
// `cross-site`. It holds "1": no token, no id, nothing that opens anything. `sz_return`
// (lib/auth/return-after-login.ts) is Lax for the same reason.
//
// WHO CLEARS IT: the proxy, on the reload that arrives as it should (not `cross-site`), so a
// second link opened a moment later still gets its own reload. When the guard trips it is
// left alone on purpose: the redirect to /login that follows is still `cross-site` to the
// browser, and without the mark that request would be reloaded again.
//
// WHAT IT COSTS: two links opened from another site in the same instant (a double click in
// Gmail) can leave the second tab on the sign-in screen with the session alive. Signing in
// there works; so does opening the link again.
//
// WHAT IT DOES NOT COVER: a browser that sends no `Sec-Fetch-Site` (Safari before 16.4) gets
// today's behaviour, the sign-in screen. And it is only for page visits: a cross-site POST
// is exactly what Strict exists to refuse.
//
// A meta refresh, not a script: it needs no CSP exception and works with JavaScript off.

// What makes it a page visit is `Sec-Fetch-Mode: navigate`, and on purpose not
// `isPageVisit` (lib/security/session-device.ts), which also wants `Sec-Fetch-Dest: document`.
// Measured on 2026-12-08: the browser pane of the Claude desktop app sends `dest=empty` with
// `mode=navigate` on a top-level navigation, so a check on `dest` never bounced it and the
// owner landed on /login with his session alive. `navigate` is the browser saying «this
// replaces a page», which is the only thing the bounce needs to know; a background `fetch()`
// is `cors` or `no-cors` and never reaches it.
export const RELOADED_COOKIE = "sz_reloaded";
export const RELOADED_COOKIE_SECONDS = 10;

export function arrivedCrossSite(request: { headers: { get(name: string): string | null } }): boolean {
  return request.headers.get("sec-fetch-site") === "cross-site";
}

export function needsSameSiteReload(
  request: { method: string; headers: { get(name: string): string | null } },
  hasSessionCookie: boolean,
  alreadyReloaded: boolean,
): boolean {
  return (
    !hasSessionCookie &&
    !alreadyReloaded &&
    request.method === "GET" &&
    request.headers.get("sec-fetch-mode") === "navigate" &&
    arrivedCrossSite(request)
  );
}

export function sameSiteReloadResponse(secure: boolean): NextResponse {
  const response = new NextResponse(
    '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="robots" content="noindex">' +
      '<meta http-equiv="refresh" content="0"><title>Sevenz</title></head><body></body></html>',
    {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
  response.cookies.set(RELOADED_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: RELOADED_COOKIE_SECONDS,
  });
  return response;
}
