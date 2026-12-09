import { createClient } from "@supabase/supabase-js";

// THE BROWSER HAS NO SUPABASE SESSION, ON PURPOSE (owner's decision of 2026-12-08).
//
// Until that day this file exported `createClient()` from `@supabase/ssr`, which reads and
// writes the session through `document.cookie`. The session cookie is HttpOnly now
// (lib/supabase/cookie-options.ts), so that client would simply see nobody, and every call
// it made would run as anonymous and be refused by RLS, with an error that does not say why.
// The export is gone so that such a call fails to COMPILE instead.
//
// What the browser may still do is send a file to a signed upload URL the server made for the
// owner (`lib/storage/upload.ts`): that needs the project's public key and no identity. This
// client keeps nothing, refreshes nothing and never touches a cookie.
//
// Anything else that needs the owner goes through a server action.
export function createSessionlessBrowserClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
