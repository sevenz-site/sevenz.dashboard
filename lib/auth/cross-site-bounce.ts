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
// normal redirect to /login. It cannot loop: the reload is never `cross-site`.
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
export function needsSameSiteReload(
  request: { method: string; headers: { get(name: string): string | null } },
  hasSessionCookie: boolean,
): boolean {
  return (
    !hasSessionCookie &&
    request.method === "GET" &&
    request.headers.get("sec-fetch-mode") === "navigate" &&
    request.headers.get("sec-fetch-site") === "cross-site"
  );
}

export function sameSiteReloadResponse(): NextResponse {
  return new NextResponse(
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
}
