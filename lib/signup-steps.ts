// THE THREE STEPS OF «Crea tu cuenta» (owner's request of 2026-12-20: «El formulario de registro
// debe estar segmentado en pasos con el progress bar que ya usamos»).
//
// One place for which field lives on which step, read by the form (what to show and validate) and
// by the action (which step an error belongs to). Nothing was added or removed: the same nine
// fields the single screen had.
//
// WHY THIS ORDER. The business first: it is the easy part, and what the owner came to talk about.
// E-mail and password go together and last, on the same step, so the phone's password manager sees
// both when it offers to save them. The WhatsApp consent sentence stays right above «Crear
// cuenta», because what it records is «this is what was in front of them when they created it».
export type SignupStep = 1 | 2 | 3;

export const SIGNUP_STEPS: Record<SignupStep, { label: string; fields: readonly string[] }> = {
  1: { label: "Tu negocio", fields: ["business_name", "whatsapp"] },
  2: { label: "Tus datos", fields: ["first_name", "last_name", "referral_source"] },
  3: { label: "Tu acceso", fields: ["email", "password", "confirm_password"] },
};

export const SIGNUP_TOTAL = 3;

// Same shape `newFlowId` writes. It comes from a form anyone can post, so nothing else is let
// through to Mixpanel.
export function readSignupFlowId(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9-]{8,60}$/i.test(value) ? value : null;
}
