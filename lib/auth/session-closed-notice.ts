// «POR SEGURIDAD, TU SESIÓN SE CERRÓ», AND HOW THE APP KNOWS TO SAY IT.
//
// Owner's decision of 2026-12-08 («sí lleva el aviso»): when the session closes on its own
// (72 h without use, lib/supabase/cookie-options.ts), the sign-in screen says why. Without
// it, Wilmer opens the app on Tuesday after a long weekend, finds the sign-in screen, and
// reads it as the app having lost his account.
//
// THE PROBLEM: by the time it matters, the session cookie is gone, and a missing cookie
// looks the same as a person who never signed in. So a second cookie, `sz_signed_in`, says
// only «this browser had a session». It holds the value "1": no token, no id, nothing that
// opens anything, which is why it may outlive the session. The proxy sets it on the first
// request that carries a live session (any request, not only a page: signing in lands on
// Inicio through the router, without a document request), and on the redirect to /login it
// turns into `?sesion=cerrada` and is deleted, so the notice shows once.
//
// WHEN IT DOES NOT SHOW, on purpose:
//   - «Cerrar sesión» deletes the marker (`app/(app)/actions.ts`): he closed it himself.
//   - A browser that never had a session, or one away for longer than the marker's 30 days.
// When it DOES show, and that is fine: the session ended because the password changed on
// another device or «cerrar sesión en todos» ran there. «Por seguridad» is true of both.

export const SIGNED_IN_COOKIE = "sz_signed_in";
export const SIGNED_IN_COOKIE_DAYS = 30;
export const SESSION_CLOSED_PARAM = "sesion";
export const SESSION_CLOSED_VALUE = "cerrada";

export function signedInCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure,
    path: "/",
    maxAge: SIGNED_IN_COOKIE_DAYS * 24 * 3600,
  };
}
