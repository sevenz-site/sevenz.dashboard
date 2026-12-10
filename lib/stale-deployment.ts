// WHEN THE PAGE ON SCREEN NO LONGER MATCHES THE SERVER, AND A RELOAD FIXES IT (2026-12-09).
//
// Owner's request that day: «Construye la pantalla en español para toda la app que se recarga
// sola cuando la app se actualice». He had met Next's default «This page couldn't load» in
// the store app, in English, with no hint of what happened; «Reload» took him to Inicio with
// his session open.
//
// THREE ERRORS MEAN «THIS PAGE AND THE SERVER DISAGREE», AND RELOADING FIXES ALL THREE:
//
// - «An unexpected response was received from the server» (Next's E394): a form's action got
//   back something that is not an action response. THIS IS THE OWNER'S CASE, reproduced on a
//   production build on 2026-12-09: the sign-in screen was showing while his session was
//   alive (the Strict cookie had not travelled on the app's launch), so the proxy answered the
//   form's POST to /login with a redirect to /dashboard, and the action got a page back. A
//   reload asks for /login again, the proxy sees the session, and he lands on Inicio.
// - `UnrecognizedActionError` (E715): the server does not know the action id the page sent.
//   Vercel Hobby has no Skew Protection, so a page loaded before a deploy sends the old id
//   after it. Reproduced on dev.sevenz.site the same day with a made-up id.
// - A chunk that fails to load: the old page asks for a JavaScript file that the new
//   deployment no longer serves.
//
// Any other error is not this, and keeps the «Revisa tu conexión» screen with «Reintentar».
//
// MATCHED BY NAME, CODE AND TEXT, NOT `instanceof`. Next exports
// `unstable_isUnrecognizedActionError`, but it is marked unstable, and E394 has no class of
// its own. A production build keeps a client-side error's message, which is what makes the
// text checks work there (server errors are the ones Next replaces with a digest).
export function isFixedByReload(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, message, __NEXT_ERROR_CODE: code } = error as {
    name?: unknown;
    message?: unknown;
    __NEXT_ERROR_CODE?: unknown;
  };
  const n = typeof name === "string" ? name : "";
  const m = typeof message === "string" ? message : "";
  if (n === "UnrecognizedActionError" || n === "ChunkLoadError") return true;
  if (code === "E394" || code === "E715") return true;
  return (
    /An unexpected response was received from the server/.test(m) ||
    /Server Action .* was not found on the server/.test(m) ||
    /Failed to find Server Action/.test(m) ||
    /Loading (CSS )?chunk .* failed/i.test(m) ||
    /Failed to load chunk/i.test(m)
  );
}

// AT MOST ONE AUTOMATIC RELOAD PER MINUTE, PER TAB. A reload that lands on the same error
// (a server that keeps refusing, a broken deploy) must not turn into a page blinking forever,
// which is the same guard `sz_reloaded` puts on the cross-site bounce
// (lib/auth/cross-site-bounce.ts). The second time, the screen stays and waits for a tap.
const RELOADED_AT_KEY = "sz_stale_reload_at";
const RELOAD_WINDOW_MS = 60_000;

// Returns true when it started a reload. When storage is blocked it does NOT reload: with no
// way to remember the first reload there is no way to stop the second.
export function reloadOnce(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOADED_AT_KEY) ?? 0);
    if (last && Date.now() - last < RELOAD_WINDOW_MS) return false;
    window.sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
