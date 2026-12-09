import "server-only";

import { createClient } from "@supabase/supabase-js";

// THE PASSWORD-RECOVERY EMAIL, ONE DOOR FOR THE FOUR PLACES THAT SEND IT: «¿Olvidaste tu
// contraseña?», the sign-in that finds a mark to reset, «No fui yo», and /admin's resend.
//
// IMPLICIT FLOW, ON PURPOSE (2026-12-08). The link lands on /reset-password with the tokens
// in the URL's `#fragment`, and the page hands them to the server, which writes the HttpOnly
// session cookie (`beginRecoverySession`). Until that day three of the four doors used the
// SSR client, whose default is PKCE: a `?code=` link that only the browser holding the
// matching verifier cookie can redeem. Two things broke that:
//   - HttpOnly + Strict: the verifier is written with the session's attributes, so the
//     browser can no longer read it, and the link arrives from supabase.co, another site,
//     so the first request does not carry it either.
//   - It never worked across devices: the shopkeeper who asks on the computer and opens the
//     email on his phone had a link that could not work. /admin and «No fui yo» send the
//     email on someone else's behalf, so for them PKCE could never have worked at all.
// A `#fragment` never reaches a server log or a Referer; the page removes it from the
// address bar the moment it has read it.
//
// The caller logs and decides what to say; this only sends.
export async function sendRecoveryEmail(email: string, origin: string): Promise<{ error: { message: string } | null }> {
  const bare = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
  });
  const { error } = await bare.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/reset-password` });
  return { error: error ? { message: error.message } : null };
}
