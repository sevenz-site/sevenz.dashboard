import { notFound } from "next/navigation";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { MemberForm } from "@/components/dashboard/team/member-form";
import { requirePageContext } from "@/lib/auth/session-context";
import { getRequestClient } from "@/lib/supabase/current-user";
import { OWNER_COUNTRY_DIAL_CODE } from "@/lib/countries";
import { zonaDelNegocio } from "@/lib/format";
import { getMember, listJobTitles } from "@/lib/team/server";
import { teamDay } from "@/lib/team/dates";

// «Editar persona» (frame 5 of PL-52, node 2630:36385).
export default async function EditMemberPage({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await params;
  const ctx = await requirePageContext();
  if (!/^[0-9a-f-]{36}$/i.test(memberId)) notFound();
  const supabase = await getRequestClient();
  const [{ data: owner }, member, titles] = await Promise.all([
    supabase.from("owners").select("country").eq("id", ctx.ownerId).single(),
    getMember(ctx.ownerId, memberId),
    listJobTitles(ctx.ownerId),
  ]);
  if (!member) notFound();
  const country = (owner?.country ?? "VE") as keyof typeof OWNER_COUNTRY_DIAL_CODE;
  const zona = zonaDelNegocio(country);
  const subtitle = [member.jobTitle, `En tu equipo desde el ${teamDay(member.invitedAt, zona)}`]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false} href="/profile/equipo" label="Volver a Equipo y permisos" />
      <div className="flex flex-col gap-1">
        <ScreenTitle>
          {member.firstName} {member.lastName}
        </ScreenTitle>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>
      <MemberForm
        titles={titles}
        dialCode={OWNER_COUNTRY_DIAL_CODE[country] ?? "58"}
        initial={{
          id: member.id,
          firstName: member.firstName,
          lastName: member.lastName,
          email: member.email,
          whatsapp: member.whatsapp,
          jobTitle: member.jobTitle,
          permissions: member.permissions,
          invited: member.status === "invited",
        }}
      />
    </div>
  );
}
