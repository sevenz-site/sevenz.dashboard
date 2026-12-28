import { RETURN_COOKIE, RETURN_MAX_AGE, safeReturnPath } from "@/lib/auth/return-after-login";
import {
  DEVICE_COOKIE,
  DEVICE_COOKIE_PATTERN,
  deviceCookieOptions,
  isPageVisit,
  rememberSessionDevice,
} from "@/lib/security/session-device";
import {
  STOCK_ALERTS_DAY_COOKIE,
  stockAlertsDayCookieOptions,
  stockAlertsDayValue,
} from "@/lib/stock-alerts-day";
import {
  RELOADED_COOKIE,
  arrivedFromOutside,
  needsSameSiteReload,
  sameSiteReloadResponse,
} from "@/lib/auth/cross-site-bounce";
import {
  SESSION_CLOSED_PARAM,
  SESSION_CLOSED_VALUE,
  SIGNED_IN_COOKIE,
  signedInCookieOptions,
} from "@/lib/auth/session-closed-notice";
import { NEW_PASSWORD_PATH, lockedResponse, mustResetPassword } from "@/lib/security/reset-lock";
import { AUTH_COOKIE_OPTIONS, sessionCookieWriteOptions } from "@/lib/supabase/cookie-options";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/** The session cookie, whole or in chunks; never its PKCE `-code-verifier` sibling. */
function hasSessionCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some(({ name }) => /^sb-[a-z0-9]+-auth-token(\.\d+)?$/.test(name));
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return supabaseResponse;
  }

  const isAuthRoute =
    request.nextUrl.pathname.startsWith("/login") ||
    request.nextUrl.pathname.startsWith("/signup") ||
    request.nextUrl.pathname.startsWith("/forgot-password");
  const isPublicRoute =
    request.nextUrl.pathname.startsWith("/s/") ||
    // /c/ — the shareable catalogue, since 2026-10-09. Same reasoning as /s/:
    // the visitor is a customer with no account, so bouncing them to /login
    // makes the link they were sent do nothing. Found by reading this file
    // before testing, which is the only reason it did not ship broken: a
    // missing entry here fails as a redirect, not as an error, so the page
    // itself would have looked blameless.
    request.nextUrl.pathname.startsWith("/c/") ||
    // The recovery link itself signs the visitor in, so this route must
    // never bounce them to /dashboard the way other auth routes do —
    // otherwise they'd never reach the "set a new password" form.
    request.nextUrl.pathname.startsWith("/reset-password") ||
    // PL-52: the employee's invitation link. They have no session yet, and
    // the token in the link is what lets them in (app/equipo/entrar).
    request.nextUrl.pathname === "/equipo/entrar" ||
    request.nextUrl.pathname === "/" ||
    // Cron/service routes authenticate via their own Authorization: Bearer
    // $CRON_SECRET header, not a login session — Vercel Cron (and a manual
    // curl for testing) calls these with no session cookie at all, so they
    // must be exempt from the redirect-to-login check below. Each route
    // still enforces its own secret check and returns 401 on its own.
    request.nextUrl.pathname.startsWith("/api/cron/") ||
    // El aviso de "Contactar vía WhatsApp" de /s/[token], que lo manda el
    // CLIENTE y por tanto nunca trae sesión. Sin esta línea el proxy lo
    // redirige a /login con un 307 y el evento no llega nunca — el mismo
    // tropiezo que /c/ documenta justo arriba, y que falla igual de callado:
    // la petición "sale" del navegador y nadie la cuenta.
    //
    // La ruta no se fía de que esto la proteja: solo admite un token y emite
    // un nombre de evento fijo. Ver app/api/share-contact/route.ts.
    request.nextUrl.pathname === "/api/share-contact" ||
    // The same event family, sent by the same anonymous client. It was missing
    // from this list from the day the route was added, 2026-10-17, so every
    // client's tap answered 307 and `Catalog Opened From Share Link` only ever
    // counted people who happened to be signed in. The route guards itself the
    // same way: a token in, a fixed event name out.
    request.nextUrl.pathname === "/api/share-catalog" ||
    // Every other event from `/s` and `/c`. Same reason, and the route guards itself:
    // a code from a closed list in, nothing readable out.
    request.nextUrl.pathname === "/api/public-event" ||
    // The USDT price for the client's calculator on `/s/[token]` (2026-11-19). Without
    // this line it answers 307 and the USDT tab never appears, silently. The route
    // guards itself: a balance-link token in, a price or null out, behind a limiter.
    request.nextUrl.pathname === "/api/share-usdt" ||
    // The USDT price for the login screen's calculator (2026-12-09), asked with no session
    // and no link by definition. Without this line it answers 307 and the tab never
    // appears. Nothing in, the same public price out for everyone, cached at the edge.
    request.nextUrl.pathname === "/api/public-usdt" ||
    // That calculator's analytics (2026-12-09). Without this line the event answers 307
    // and is lost, silently. Guards itself: a code from a closed list in, 204 out.
    request.nextUrl.pathname === "/api/login-calculator-event" ||
    // The steps of «Crea tu cuenta» (2026-12-20), with no session by definition. Same guard.
    request.nextUrl.pathname === "/api/signup-step-event" ||
    // «No fui yo» (C2 of PL-22): the owner taps it on a phone with no session, and when the
    // thief is the one signed in, that is the session it ends. The page guards itself: a
    // one-use token in, three fixed sentences out, and nothing closes on a GET.
    request.nextUrl.pathname.startsWith("/cuenta/no-fui-yo/") ||
    // The nudge email's unsubscribe (2026-11-17): the page behind the link in the body, and
    // the RFC 8058 one-click POST from the mail client. Both read with no session, and both
    // guard themselves: a signed token in, nothing but «off» out, and nothing changes on a GET.
    request.nextUrl.pathname.startsWith("/consejos/baja/") ||
    request.nextUrl.pathname === "/api/consejos/baja" ||
    // «Eliminar tu cuenta» without the app (PL-48 step 1.3, 2026-11-28): Google requires a
    // web page for it, and whoever uses it has no session by definition. The page guards
    // itself: an email in, a code to that inbox, the same answer whether the account exists
    // or not, and nothing is recorded until the code is typed.
    request.nextUrl.pathname === "/eliminar-cuenta" ||
    // The sales chat's webhook (MS-58, 2026-12-28): Kapso posts every WhatsApp message here,
    // with no session by definition. Without this line it answers 307 and no message is ever
    // read, silently. The route guards itself: a valid HMAC signature in, a fixed `{ ok }` out.
    request.nextUrl.pathname === "/api/whatsapp/chat";

  // A public route's decision doesn't depend on who is asking, so skip the
  // session lookup entirely rather than paying for an answer nothing reads.
  // getUser() is a network round trip to Supabase Auth on every single
  // request, and /s/ — the balance link an owner sends to every client at
  // once — is both the burstiest path in the app and the one where the
  // visitor is guaranteed not to have a session to validate. /c/ is the same
  // shape: one link shared to many people, none of them with an account.
  //
  // /reset-password is deliberately still public-but-checked below: it needs
  // no redirect either way, and the branch that follows leaves it alone.
  if (isPublicRoute && !isAuthRoute) {
    return supabaseResponse;
  }

  // A page opened from another site, or the installed app opened from its icon, arrives
  // without the Strict session cookie: reload it
  // once from our own origin before deciding anything. Why, and its limits, in
  // lib/auth/cross-site-bounce.ts. Before getUser on purpose: without the cookie, that
  // round trip to Supabase could only ever answer «nobody».
  // At most once: a request that carries the reload's own mark is never reloaded again.
  const alreadyReloaded = request.cookies.has(RELOADED_COOKIE);
  if (needsSameSiteReload(request, hasSessionCookie(request), alreadyReloaded)) {
    return sameSiteReloadResponse(request.nextUrl.protocol === "https:");
  }
  // The mark did its job when the reload arrives from our own origin: clear it, so the next
  // link opened from another site gets its own reload. Left alone when the guard tripped
  // (still arriving from outside): the redirect to /login that follows must not be reloaded either.
  const clearReloadMark = alreadyReloaded && !arrivedFromOutside(request);
  const done = (response: NextResponse) => {
    if (clearReloadMark) response.cookies.delete(RELOADED_COOKIE);
    return response;
  };

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // HttpOnly, Secure, SameSite=Strict, 72 h without use: see lib/supabase/cookie-options.ts.
      cookieOptions: AUTH_COOKIE_OPTIONS,
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          supabaseResponse = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            supabaseResponse.cookies.set(name, value, sessionCookieWriteOptions(options));
          }
        },
      },
    },
  );

  // The second question is the lock after «No fui yo»: see lib/security/reset-lock.ts. Not asked on
  // the sign-in screens, nor on the screen the lock itself sends to.
  const [
    {
      data: { user },
    },
    locked,
  ] = await Promise.all([
    supabase.auth.getUser(),
    !isAuthRoute && request.nextUrl.pathname !== NEW_PASSWORD_PATH && hasSessionCookie(request)
      ? mustResetPassword(supabase)
      : false,
  ]);

  if (!user && !isAuthRoute && !isPublicRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    // This browser had a session and now has none, and nobody pressed «Cerrar sesión»: the
    // sign-in screen says why, once. See lib/auth/session-closed-notice.ts.
    const sessionClosed = request.cookies.get(SIGNED_IN_COOKIE)?.value === "1";
    if (sessionClosed) url.searchParams.set(SESSION_CLOSED_PARAM, SESSION_CLOSED_VALUE);
    const response = NextResponse.redirect(url);
    if (sessionClosed) response.cookies.delete(SIGNED_IN_COOKIE);
    // A button in a WhatsApp template opens Reportes: see lib/auth/return-after-login.ts.
    const destino = safeReturnPath(`${request.nextUrl.pathname}${request.nextUrl.search}`);
    if (destino && request.method === "GET") {
      response.cookies.set(RETURN_COOKIE, destino, {
        httpOnly: true,
        sameSite: "lax",
        secure: request.nextUrl.protocol === "https:",
        maxAge: RETURN_MAX_AGE,
        path: "/",
      });
    }
    return done(response);
  }

  if (user && locked) return done(lockedResponse(request));

  // THE SIGN-IN FORM'S OWN SUBMISSION IS NEVER REDIRECTED (2026-12-09, owner's «Sí, arréglala»).
  // With Strict cookies the sign-in screen can show while the session is alive: the app's launch
  // arrived without the cookie (see lib/auth/cross-site-bounce.ts). The form's POST then carries
  // it, and redirecting that POST to /dashboard handed the action a page instead of its answer.
  // Next threw «An unexpected response was received from the server» and the owner met its
  // English error page in the store app; reproduced on a production build that day with two tabs.
  // Letting it through, the action signs in with what was typed and lands on Inicio itself.
  //
  // Only /login, and only the action (a POST with `Next-Action`). Opening /login with a session
  // still goes to /dashboard. /signup and /forgot-password keep the redirect on purpose: their
  // actions would create a second account or send a reset email for someone already inside, and
  // the error screen's reload (components/app-error-screen.tsx) lands them in their account.
  const isSignInSubmit =
    request.method === "POST" &&
    request.headers.has("next-action") &&
    request.nextUrl.pathname === "/login";

  if (user && isAuthRoute && !isSignInSubmit) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return done(NextResponse.redirect(url));
  }

  // Today's inventory notices, once per Venezuelan day instead of on every layout render.
  // The reasons, and why it is here and not in the layout, are in lib/stock-alerts-day.ts.
  // Before the device branch on purpose: this call uses `supabase`, whose setAll would
  // replace supabaseResponse, and a cookie set on the old response would be lost. Never
  // throws, and on failure leaves no cookie, so the layout runs the RPC itself.
  if (
    user &&
    isPageVisit(request) &&
    !request.nextUrl.pathname.startsWith("/admin") &&
    request.cookies.get(STOCK_ALERTS_DAY_COOKIE)?.value !== stockAlertsDayValue(user.id)
  ) {
    try {
      const { error } = await supabase.rpc("refresh_stock_alerts");
      if (error) {
        console.error("proxy: refresh_stock_alerts failed", error);
      } else {
        supabaseResponse.cookies.set(
          STOCK_ALERTS_DAY_COOKIE,
          stockAlertsDayValue(user.id),
          stockAlertsDayCookieOptions(request.nextUrl.protocol === "https:"),
        );
      }
    } catch (error) {
      console.error("proxy: refresh_stock_alerts threw", error);
    }
  }

  // A session that was already open when the device list shipped never went through the
  // sign-in that records its device (PL-40, owner's decision of 2026-11-09). The reasons, and
  // what this deliberately does not do, are in lib/security/session-device.ts. It costs one
  // or two database calls ONCE per browser: the cookie it leaves is what skips this branch.
  const deviceCookie = request.cookies.get(DEVICE_COOKIE)?.value ?? "";
  if (user && isPageVisit(request) && !DEVICE_COOKIE_PATTERN.test(deviceCookie)) {
    const device = await rememberSessionDevice(user.id, request.headers);
    if (device) {
      supabaseResponse.cookies.set(DEVICE_COOKIE, device, deviceCookieOptions(request.nextUrl.protocol === "https:"));
    }
  } else if (user && isPageVisit(request)) {
    // `sz_device` lives 72 h WITHOUT USE, like the session (owner's decision of 2026-12-08):
    // the same value, written again on every page, so it only expires on a phone left alone.
    // See `deviceCookieOptions`.
    supabaseResponse.cookies.set(DEVICE_COOKIE, deviceCookie, deviceCookieOptions(request.nextUrl.protocol === "https:"));
  }

  // The marker behind «Por seguridad, tu sesión se cerró» (lib/auth/session-closed-notice.ts).
  // Written only when missing: it says «had a session», not when.
  //
  // ON ANY REQUEST WITH A SESSION, NOT ONLY A PAGE VISIT. It was `isPageVisit` until the
  // v0.16.1 checklist (2026-12-08), and that missed the commonest case: signing in lands on
  // Inicio through the router, with no document request, so a shopkeeper who signed in and
  // did not reopen the app before the 72 h ran out met the sign-in screen with no notice.
  // And since showing the notice deletes the marker, it would have shown every other time.
  // Measured in the browser: sign in, end the session from another device, next page ->
  // /login with nothing said. The router's own requests carry the session, so they set it.
  if (user && request.cookies.get(SIGNED_IN_COOKIE)?.value !== "1") {
    supabaseResponse.cookies.set(SIGNED_IN_COOKIE, "1", signedInCookieOptions(request.nextUrl.protocol === "https:"));
  }

  return done(supabaseResponse);
}
