// THE SESSION COOKIES' ATTRIBUTES, ONE PLACE FOR EVERY CLIENT THAT WRITES THEM.
//
// Owner's decisions of 2026-12-08, from a DevTools capture of app.sevenz.site where the
// `sb-<ref>-auth-token` cookies read «expires 2028», no HttpOnly, no Secure, SameSite=Lax:
//   - «activar el httpOnly para evitar lectura de las cookies mediante javascript»;
//   - the session closes after 72 HOURS WITHOUT USE («B) 72 horas», chosen over 144 h and
//     over a fixed weekly cap);
//   - «Strict en las dos cookies» (this one and `sz_device`), chosen knowing its cost: a
//     link to the app followed from another site arrives without the cookie. The proxy
//     answers that case with one same-site reload (`lib/auth/cross-site-bounce.ts`).
//
// WHAT USED TO DECIDE THIS: nothing of ours. `@supabase/ssr` 0.12 defaults to
// `httpOnly: false`, `sameSite: "lax"`, no `secure`, and `maxAge` 400 days (Chrome's cap),
// which is the «2028» in the capture. The JWT inside lived one hour, but the refresh token
// next to it never expires on its own, so a script that read the cookie could keep the
// account open from anywhere until a password change or «cerrar sesión en todos».
//
// WHY 72 HOURS HERE AND ALSO IN SUPABASE. `@supabase/ssr` rewrites this cookie on every
// token refresh, so `maxAge` slides with use: idle for 72 h, the browser drops it. That is
// the browser half. The server half is Supabase Auth's «Inactivity timeout» (72 h, set in
// the dashboard, Pro plan), which kills the refresh token itself, so a copy taken before
// HttpOnly existed dies too. Either alone leaves a gap; the two together are the decision.
//
// THE PRICE OF HttpOnly: the browser can no longer read the session, so nothing in the
// browser talks to Supabase as the owner. Uploads go through a signed URL the server makes
// (`lib/storage/signed-upload.ts`) and the password-recovery link is turned into a session
// by the server (`app/reset-password/actions.ts`). `lib/supabase/client.ts` no longer exports
// a session client at all, so a new browser-side call cannot quietly come back.
//
// `secure` follows the build, not the request: every Vercel deployment (preview included)
// is a production build on https, and `npm run dev` on http://localhost needs it off, or
// Safari refuses to store the cookie. Chrome would accept it on localhost either way.

export const SESSION_IDLE_HOURS = 72;

export const AUTH_COOKIE_OPTIONS = {
  path: "/",
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  maxAge: SESSION_IDLE_HOURS * 3600,
};

/**
 * The options to write a session cookie with, from the ones `@supabase/ssr` hands to setAll.
 *
 * `cookieOptions.maxAge` IS NOT ENOUGH, and that is not obvious: `@supabase/ssr` 0.12.4
 * spreads our options and then forces `maxAge: DEFAULT_COOKIE_OPTIONS.maxAge` (400 days) on
 * every write (`dist/main/cookies.js`, `setCookieOptions`). The other attributes survive the
 * spread; the lifetime does not. So the lifetime is put back here, on the way out. A write
 * with `maxAge: 0` is the library DELETING a chunk, and must stay 0.
 */
export function sessionCookieWriteOptions<T extends { maxAge?: number }>(options: T): T {
  return { ...options, ...AUTH_COOKIE_OPTIONS, maxAge: options.maxAge === 0 ? 0 : AUTH_COOKIE_OPTIONS.maxAge };
}
