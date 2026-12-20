import { redirect } from "next/navigation";
import { ResetRequired } from "@/components/reset-required";
import { mustResetPassword } from "@/lib/security/reset-lock";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";

export const metadata = { title: "Elige una contraseña nueva — Sevenz" };

// After «No fui yo», the only screen until the password changes. See lib/security/reset-lock.ts for
// why it is an address of its own and not something the app layout draws over the page.
export default async function NewPasswordRequiredPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!(await mustResetPassword(await getRequestClient()))) redirect("/dashboard");
  return <ResetRequired email={user.email ?? null} />;
}
