import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { getRequestClient } from "@/lib/supabase/current-user";
import { mustResetPassword } from "@/lib/security/new-device";

// THE DOOR AFTER «NO FUI YO» (C2 of PL-22), AS A REDIRECT.
//
// Until 2026-12-18 the app layout drew <ResetRequired/> INSTEAD of its children, and that hid
// the page without stopping it: Next renders the page segment anyway and sends its data in the
// same HTML. Measured that day in DEV with an owner's account closed by «No fui yo»: /clients,
// a client's page and /dashboard showed the block screen and carried the client's name and
// debt underneath. Moving between screens was worse: the layout does not run again.
//
// So the question is asked where each PAGE gets its data (requirePageContext,
// requireMembership) and in the layouts, and the answer is another address. /login could not
// be it: it bounces a signed-in visitor to /dashboard and would loop.
export const NEW_PASSWORD_PATH = "/cuenta/clave-nueva";

// One read per request, shared by the layout and the page.
export const needsNewPassword = cache(async (): Promise<boolean> => mustResetPassword(await getRequestClient()));

export async function closeIfResetPending(): Promise<void> {
  if (await needsNewPassword()) redirect(NEW_PASSWORD_PATH);
}
