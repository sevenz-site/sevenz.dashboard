import { redirect } from "next/navigation";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { ChooseWhoStays } from "@/components/dashboard/team/choose-who-stays";
import { requirePageContext } from "@/lib/auth/session-context";
import { listTeam } from "@/lib/team/server";
import { teamPlan } from "@/lib/team/plan";

// «Elige quién sigue» (frame 9 of PL-52). Only reachable with people waiting
// and room for some; otherwise back to the list.
export default async function ChoosePage() {
  const ctx = await requirePageContext();
  const [team, plan] = await Promise.all([listTeam(ctx.ownerId), teamPlan(ctx.ownerId)]);
  const waiting = team.filter((m) => m.status === "suspended");
  if (plan.cap <= 0 || waiting.length === 0) redirect("/profile/equipo");
  // Everyone still in the team, the ones in already ticked.
  const people = team.filter((m) => m.status !== "removed");

  const who = plan.cap === 1 ? "1 persona" : `${plan.cap} personas`;
  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false} href="/profile/equipo" label="Volver a Equipo y permisos" />
      <div className="flex flex-col gap-1">
        <ScreenTitle>Elige quién sigue</ScreenTitle>
        <p className="text-sm text-muted-foreground">
          Tu plan {plan.kind === "trial" ? "de prueba" : plan.name} permite {who} además de ti. Las demás siguen en
          la lista sin acceso, y puedes cambiarlas cuando quieras.
        </p>
      </div>
      <ChooseWhoStays
        people={people.map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}`, jobTitle: m.jobTitle }))}
        cap={plan.cap}
        initiallyChosen={people.filter((m) => m.status !== "suspended").map((m) => m.id)}
      />
    </div>
  );
}
