import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { RETURN_COOKIE, safeReturnPath } from "@/lib/auth/return-after-login";

// «Is this browser actually signed in?», asked by the sign-in screen itself (SessionResume,
// components/session-resume.tsx). Why it exists: on Android, opening the installed app from
// its icon loads the first page WITHOUT the SameSite=Strict session cookie, so the proxy shows
// the sign-in screen to someone whose session is alive. Requests made FROM that screen do carry
// the cookie (measured on the owner's phone on 2026-12-11: the password he typed there arrived
// with his live session, and the proxy redirected it). So the screen asks here, and if the
// answer is yes it moves on by itself.
//
// NOT a public route on purpose: the proxy runs first, refreshes an expired access token and
// writes the new cookies onto this response (the 15-minute token has always expired on a cold
// start). With no session the proxy answers 307 to /login and this handler never runs; the
// caller treats anything but a 200 JSON as «no».
//
// What it returns is only a yes/no and a path from our own whitelist (safeReturnPath), never
// who the user is. Anyone can call it; with no session they get the redirect, and with one
// they learn what they already know.
export const dynamic = "force-dynamic";

export async function GET() {
  const noStore = { "cache-control": "no-store" };
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ signedIn: false }, { headers: noStore });
    const jar = await cookies();
    const destination = safeReturnPath(jar.get(RETURN_COOKIE)?.value) ?? "/dashboard";
    jar.delete(RETURN_COOKIE);
    return NextResponse.json({ signedIn: true, destination }, { headers: noStore });
  } catch (error) {
    console.error("[session-status]", error);
    return NextResponse.json({ signedIn: false }, { headers: noStore });
  }
}
