import type { OwnerPlan } from "@/lib/types";

// THE PLANS, BY NAME. Every screen that names a plan goes through here. Until 2026-12-03
// five places wrote `plan_code === "pro" ? "Pro" : "Free"` by hand, so the day Max
// arrived (migration 234) each of them would have called a Max account «Free» -- in the
// /admin chip, the table filter, the history and the charts -- and nothing would have
// failed.
export const PLAN_CODES: readonly OwnerPlan[] = ["free", "pro", "max"];

export function planLabel(code: string | null | undefined): string {
  if (code === "max") return "Max";
  if (code === "pro") return "Pro";
  if (code === "free") return "Free";
  return code ?? "—";
}

// A plan someone pays for: Pro and Max. Free is a gift (migration 057).
export function isPaidPlan(code: string | null | undefined): boolean {
  return code === "pro" || code === "max";
}

// Narrows whatever `owners.plan` holds to a known plan; anything unknown reads as Free,
// which is what the old two-plan code did with anything that was not "pro".
export function toOwnerPlan(code: string | null | undefined): OwnerPlan {
  return code === "pro" || code === "max" ? code : "free";
}
