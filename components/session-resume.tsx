"use client";

import { useEffect } from "react";

// Moves a signed-in owner past the sign-in screen when the browser showed it by mistake.
//
// The case, found by the owner on 2026-12-09 and 2026-12-11: on Android, opening Sevenz from
// its icon sends the first page request without the SameSite=Strict session cookie, so the
// proxy answers with /login while the session is alive. The same-site reload in the proxy
// (lib/auth/cross-site-bounce.ts) was widened to `Sec-Fetch-Site: none` first, and on his phone
// it still landed here: whatever that launch sends, it is not something the proxy can read.
// What IS known, from his own report, is that requests made from this screen carry the cookie,
// so asking the server from here works whatever the launch looked like. Owner's choice of
// 2026-12-11: keep the cookie Strict («Dile que vaya con la opción 1»), not turn it back to Lax.
//
// AT MOST ONCE PER 30 SECONDS PER TAB. If the server says «signed in» but the page we go to
// sends us back here (it should not: that navigation starts on our own page and carries the
// cookie), a second check within 30 seconds is skipped, so the worst case is the sign-in screen,
// never a page that keeps jumping.
//
// The sign-in form shows meanwhile and stays usable: on a slow connection the owner may start
// typing, and nothing he does is blocked by the check.
const GUARD_KEY = "sz_resume_at";
const GUARD_MS = 30_000;

export function SessionResume() {
  useEffect(() => {
    let cancelled = false;
    try {
      const last = Number(sessionStorage.getItem(GUARD_KEY) ?? 0);
      if (Date.now() - last < GUARD_MS) return;
    } catch {
      // sessionStorage can be unavailable (private modes); the check still runs once per load.
    }
    fetch("/api/session-status", { cache: "no-store", credentials: "same-origin", redirect: "manual" })
      .then(async (res) => {
        if (cancelled || res.status !== 200) return;
        const data = (await res.json()) as { signedIn?: boolean; destination?: string };
        if (!data.signedIn || typeof data.destination !== "string" || !data.destination.startsWith("/")) return;
        try {
          sessionStorage.setItem(GUARD_KEY, String(Date.now()));
        } catch {
          // See above.
        }
        window.location.replace(data.destination);
      })
      .catch(() => {
        // No answer means no change: the sign-in screen stays, exactly as before this existed.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
