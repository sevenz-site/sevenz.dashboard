"use server";

import { headers } from "next/headers";
import { sendRecoveryEmail } from "@/lib/auth/recovery-email";

export type ForgotPasswordState = { error: string | null; success: boolean };

export async function requestPasswordReset(
  _prevState: ForgotPasswordState,
  formData: FormData,
): Promise<ForgotPasswordState> {
  const email = String(formData.get("email") ?? "").trim();
  if (!email) {
    return { error: "Ingresa tu correo.", success: false };
  }

  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;

  // Implicit flow, not the SSR client's PKCE: see lib/auth/recovery-email.ts.
  const { error } = await sendRecoveryEmail(email, origin);
  if (error) console.error("[forgot-password] reset email:", error.message);

  // Always report success, whether or not the email exists — otherwise this
  // form becomes a way to check which emails have a Sevenz account.
  return { error: null, success: true };
}
