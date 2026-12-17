import { requireMembership } from "@/lib/team/membership";
import { SignOutButton } from "../sign-out-button";

// Frame 9c: the business changed plan and the owner has to pick who stays.
export default async function NoAccessPage() {
  const m = await requireMembership("no_plan");
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Tu acceso está en pausa</h1>
        <p className="text-sm text-muted-foreground">
          {m.businessName} cambió de plan y {m.ownerName} tiene que elegir quién sigue en el equipo. Cuando te elija,
          entra de nuevo con tu correo y tu contraseña.
        </p>
      </div>
      <SignOutButton />
    </div>
  );
}
