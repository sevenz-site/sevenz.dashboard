import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { AUTH_COOKIE_OPTIONS, sessionCookieWriteOptions } from "@/lib/supabase/cookie-options";
import { cleanOrigin, ORIGIN_COOKIE, ORIGIN_HEADER } from "@/lib/live/origin";

export async function createClient() {
  const cookieStore = await cookies();
  // Which browser is writing, so the «changed» broadcast can tell that tab it was its own save
  // (lib/live/origin.ts, migration 294). No cookie, no header: the change refreshes everyone.
  const origin = cleanOrigin(cookieStore.get(ORIGIN_COOKIE)?.value);

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      ...(origin ? { global: { headers: { [ORIGIN_HEADER]: origin } } } : {}),
      // HttpOnly, Secure, SameSite=Strict, 72 h without use: see lib/supabase/cookie-options.ts.
      cookieOptions: AUTH_COOKIE_OPTIONS,
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, sessionCookieWriteOptions(options));
            }
          } catch {
            // called from a Server Component; middleware refreshes the session instead
          }
        },
      },
    },
  );
}
