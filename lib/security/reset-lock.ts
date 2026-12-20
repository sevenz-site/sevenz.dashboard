import { NextResponse, type NextRequest } from "next/server";

// THE LOCK AFTER «NO FUI YO» (C2 of PL-22), AT THE PROXY (v0.21.0, owner's «Que entre igual»).
//
// Until then the app layout drew <ResetRequired/> INSTEAD of its children, and that hid the page
// without stopping it: Next renders the page segment anyway and sends its data in the same HTML.
// Actions and downloads never asked.
//
// HERE AND NOT IN EACH PAGE: the proxy is in front of every screen, every navigation, every action
// and every /api route, so a new one is closed without anyone remembering to. It costs one read of
// a boolean per request, asked at the same time as the session check, so it does not queue behind it.
//
// HOW SMALL THE HOLE WAS, measured on 2026-12-19: «No fui yo» deletes every session, so the one that
// was open already lands on /login, and signing in with the old password is refused. What reached the
// data was a session made outside the app, by someone who has the password.
//
// WHAT IT DOES NOT CLOSE: that same session can ask Supabase's data API without passing through this
// app. Closing that is the database's job, not the proxy's.
export const NEW_PASSWORD_PATH = "/cuenta/clave-nueva";

/** Whether this account must set a new password before using the app (after «No fui yo»). */
export async function mustResetPassword(supabase: { rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }> }): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("my_security_state");
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

// The answer to a locked request. Three shapes because three callers read it:
//   · a screen or a navigation: go to the new-password screen;
//   · a server action: Next's own header for it. A plain redirect would hand the action an HTML page
//     and the shopkeeper the error screen («An unexpected response was received»);
//   · an /api route: JSON, which is what its callers read.
export function lockedResponse(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Por seguridad, elige una contraseña nueva." }, { status: 403 });
  }
  if (request.headers.has("next-action")) {
    return new NextResponse(null, { status: 303, headers: { "x-action-redirect": `${NEW_PASSWORD_PATH};replace` } });
  }
  const url = request.nextUrl.clone();
  url.pathname = NEW_PASSWORD_PATH;
  url.search = "";
  return NextResponse.redirect(url, request.method === "GET" ? 307 : 303);
}
