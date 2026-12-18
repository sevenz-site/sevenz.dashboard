import { redirect } from "next/navigation";
import { ResetRequired } from "@/components/reset-required";
import { needsNewPassword } from "@/lib/security/reset-gate";
import { getCurrentUser } from "@/lib/supabase/current-user";

export const metadata = { title: "Elige una contraseña nueva — Sevenz" };

// After «No fui yo», the only screen until the password changes. See lib/security/reset-gate.ts
// for why it is an address of its own and not something the layouts draw over the app.
export default async function NewPasswordRequiredPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!(await needsNewPassword())) redirect("/dashboard");
  return <ResetRequired email={user.email ?? null} />;
}
