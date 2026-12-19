import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { teamCap } from "@/lib/team/server";

// Which plan the team screens speak of, and how many fit (migration 275's
// team_cap is the number; this is only the words around it).
//
//   free         «Plan gratis: sin equipo.» (frames 1b and 9d)
//   trial_ended  the trial is over: no team, same words as free (frame 9d)
//   trial        the 3-month trial, 2 people (D9)
//   pro, max     2 and 10 people (D1)

export type TeamPlanKind = "free" | "trial_ended" | "trial" | "pro" | "max";

export type TeamPlan = { kind: TeamPlanKind; cap: number; name: string };

const NAMES: Record<TeamPlanKind, string> = {
  free: "gratis",
  trial_ended: "gratis",
  trial: "de prueba",
  pro: "Pro",
  max: "Max",
};

export async function teamPlan(ownerId: string): Promise<TeamPlan> {
  const service = createServiceClient();
  const [{ data: sub }, cap, { data: motivo }] = await Promise.all([
    service.rpc("team_business_facts", { p_owner: ownerId }).maybeSingle<{ plan_code: string | null; plan_status: string | null }>(),
    teamCap(ownerId),
    service.rpc("motivo_de_bloqueo_de", { p_owner: ownerId }),
  ]);
  let kind: TeamPlanKind;
  if (motivo === "prueba_vencida") kind = "trial_ended";
  else if (sub?.plan_status === "demo") kind = "trial";
  else if (sub?.plan_code === "max") kind = "max";
  else if (sub?.plan_code === "pro") kind = "pro";
  else kind = "free";
  return { kind, cap, name: NAMES[kind] };
}

// «Plan Pro: hasta 2 personas además de ti.» (frames 2 and 3).
export function teamPlanLine(plan: TeamPlan): string {
  if (plan.cap <= 0) return "Plan gratis: sin equipo.";
  const who = plan.cap === 1 ? "1 persona" : `hasta ${plan.cap} personas`;
  return plan.kind === "trial"
    ? `Prueba gratis: ${who} además de ti.`
    : `Plan ${plan.name}: ${who} además de ti.`;
}
