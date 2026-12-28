import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { TeamList, type TeamListMember } from "@/components/dashboard/team/team-list";
import { requirePageContext } from "@/lib/auth/session-context";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { zonaDelNegocio } from "@/lib/format";
import { listTeam } from "@/lib/team/server";
import { teamPlan, teamPlanLine } from "@/lib/team/plan";
import { teamDayTime, teamLastSeen } from "@/lib/team/dates";

// Mi negocio › «Equipo y permisos» (PL-52 phase 1; frames 2, 3, 6, 9a, 9d).
// Owner only in phase 1 (requirePageContext lets no employee through).
// /profile/* already hides the app header on a phone (app-header.tsx,
// hasOwnBar), so this screen's own back row is the only bar there.
// Read once per request, outside the component body (react-hooks/purity).
const currentTime = () => Date.now();

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ invitada?: string; sin_correo?: string }>;
}) {
  const ctx = await requirePageContext();
  const sp = await searchParams;
  const supabase = await getRequestClient();
  const user = await getCurrentUser();
  const [{ data: owner }, team, plan] = await Promise.all([
    supabase.from("owners").select("first_name, last_name, country").eq("id", ctx.ownerId).single(),
    listTeam(ctx.ownerId),
    teamPlan(ctx.ownerId),
  ]);
  const zona = zonaDelNegocio(owner?.country);
  const now = currentTime();

  const members: TeamListMember[] = team.map((m) => {
    const expired = m.status === "invited" && (!m.inviteExpiresAt || new Date(m.inviteExpiresAt).getTime() <= now);
    const view: TeamListMember["view"] =
      m.status === "suspended" || plan.cap <= 0
        ? "no_access"
        : m.status === "invited"
          ? expired
            ? "expired"
            : "invited"
          : "active";
    return {
      id: m.id,
      name: `${m.firstName} ${m.lastName}`,
      firstName: m.firstName,
      email: m.email,
      jobTitle: m.jobTitle,
      view,
      permissionCount: m.permissions.length,
      lastSeen: m.lastSignInAt ? teamLastSeen(m.lastSignInAt, zona) : null,
      expiresText: m.inviteExpiresAt ? teamDayTime(m.inviteExpiresAt, zona) : null,
    };
  });
  const live = team.filter((m) => m.status === "invited" || m.status === "active").length;
  const waiting = team.filter((m) => m.status === "suspended").length;
  const invited = sp.invitada ? team.find((m) => m.id === sp.invitada) : undefined;

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false} href="/profile" label="Volver a Mi negocio" />
      <div className="flex flex-col gap-1">
        <ScreenTitle>Equipo y permisos</ScreenTitle>
        <p className="text-sm text-muted-foreground">{teamPlanLine(plan)}</p>
      </div>
      <TeamList
        owner={{
          name: [owner?.first_name, owner?.last_name].filter(Boolean).join(" ") || "Tú",
          email: user?.email ?? "",
        }}
        members={members}
        planLine={teamPlanLine(plan)}
        planKind={plan.kind}
        planName={plan.name}
        cap={plan.cap}
        live={live}
        waiting={plan.cap > 0 ? waiting : 0}
        justInvited={
          invited
            ? { name: invited.firstName, email: invited.email, emailSent: sp.sin_correo !== "1" }
            : null
        }
      />
    </div>
  );
}
