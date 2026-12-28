import { redirect } from "next/navigation";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { MemberForm } from "@/components/dashboard/team/member-form";
import { requirePageContext } from "@/lib/auth/session-context";
import { getRequestClient } from "@/lib/supabase/current-user";
import { OWNER_COUNTRY_DIAL_CODE } from "@/lib/countries";
import { listJobTitles, listTeam, teamCap } from "@/lib/team/server";

// «Agregar persona» (frame 4 of PL-52, node 2630:36045).
export default async function NewMemberPage() {
  const ctx = await requirePageContext();
  const supabase = await getRequestClient();
  const [{ data: owner }, titles, team, cap] = await Promise.all([
    supabase.from("owners").select("country").eq("id", ctx.ownerId).single(),
    listJobTitles(ctx.ownerId),
    listTeam(ctx.ownerId),
    teamCap(ctx.ownerId),
  ]);
  // A full team has nowhere to add: the list says why and what to do.
  const live = team.filter((m) => m.status === "invited" || m.status === "active").length;
  if (live >= cap) redirect("/profile/equipo");

  const dialCode = OWNER_COUNTRY_DIAL_CODE[(owner?.country ?? "VE") as keyof typeof OWNER_COUNTRY_DIAL_CODE] ?? "58";

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false} href="/profile/equipo" label="Volver a Equipo y permisos" />
      <div className="flex flex-col gap-1">
        <ScreenTitle>Agregar persona</ScreenTitle>
        <p className="text-sm text-muted-foreground">Le llegará un correo para crear su contraseña.</p>
      </div>
      <MemberForm titles={titles} dialCode={dialCode} />
    </div>
  );
}
