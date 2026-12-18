import { requireMembership } from "@/lib/team/membership";
import { teamPlan } from "@/lib/team/plan";
import { SignOutButton } from "../sign-out-button";

// Frame 9c: the business changed plan and the owner has to pick who stays.
//
// The two other reasons are NOT in the frame. With the trial over or on the free
// plan there is nobody to pick: what brings the person back is a plan, and telling
// them «tiene que elegir quién sigue» sends them to ask for something that does
// not exist. Recommended to the owner on 2026-12-18, who said to go on.
export default async function NoAccessPage() {
  const m = await requireMembership("no_plan");
  const { kind } = await teamPlan(m.ownerId);
  const reason =
    kind === "trial_ended"
      ? `La prueba gratis de ${m.businessName} terminó. Cuando ${m.ownerName} active un plan, entra de nuevo con tu correo y tu contraseña.`
      : kind === "free"
        ? `${m.businessName} está en el plan gratis, que no incluye equipo. Cuando ${m.ownerName} active un plan, entra de nuevo con tu correo y tu contraseña.`
        : `${m.businessName} cambió de plan y ${m.ownerName} tiene que elegir quién sigue en el equipo. Cuando te elija, entra de nuevo con tu correo y tu contraseña.`;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Tu acceso está en pausa</h1>
        <p className="text-sm text-muted-foreground">
          {reason}
        </p>
      </div>
      <SignOutButton />
    </div>
  );
}
