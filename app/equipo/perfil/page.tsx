import { ChangePasswordDialog } from "@/components/dashboard/change-password-dialog";
import { ChangeWhatsappDialog } from "@/components/dashboard/change-whatsapp-dialog";
import { SecondFactorCard } from "@/components/dashboard/security-card";
import { OWNER_COUNTRY_DIAL_CODE } from "@/lib/countries";
import { maskPhone } from "@/lib/security/code-text";
import { securityFacts } from "@/lib/security/second-factor";
import { getCurrentUser } from "@/lib/supabase/current-user";
import { requireMembership } from "@/lib/team/membership";
import { ProfileForm } from "./profile-form";
import { WelcomeDialog } from "./welcome-dialog";
import { SignOutButton } from "../sign-out-button";

// «Mi perfil» of an employee (frame 12 of PL-52). Nothing of the business but
// its name, the person's title and who the owner is (D8).
//
// The security cards are the owner's own, working on the employee's account
// since migration 276 (D8): his number, his second factor, his devices.
//
// NOT BUILT YET, and said here so nobody reads the frame as done: «Avisos en
// este teléfono» (push, phase 3).
export default async function MemberProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ bienvenida?: string }>;
}) {
  const m = await requireMembership("active");
  const user = await getCurrentUser();
  const { bienvenida } = await searchParams;
  const ownerFirst = m.ownerName.split(" ")[0];
  // Read for the person signed in, never for an id from the browser.
  const facts = user ? await securityFacts(user.id) : null;
  const whatsapp = facts?.whatsapp ?? null;
  const country = facts?.ownerCountry === "CO" ? "CO" : "VE";

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Mi perfil</h1>

      <section className="flex flex-col gap-2 rounded-xl border p-4">
        <p className="text-[15px] font-medium leading-[22px]">
          {m.businessName}
        </p>
        <p className="text-[13px] leading-[19px] text-muted-foreground">
          {[m.jobTitle, `Dueño(a): ${m.ownerName}`].filter(Boolean).join(" · ")}
        </p>
        <p className="text-[13px] leading-[19px] text-muted-foreground">
          Tus permisos los decide {ownerFirst}. Si necesitas otro, pídeselo a{" "}
          {ownerFirst}.
        </p>
      </section>

      <ProfileForm
        firstName={m.firstName}
        lastName={m.lastName}
        email={user?.email ?? ""}
        ownerFirstName={ownerFirst}
      >
        <section id="seguridad" className="flex flex-col gap-4">
          <h2 className="text-base font-semibold">Seguridad de la cuenta</h2>
          <section className="flex flex-col gap-2 rounded-[10px] border p-4">
            <div className="flex items-start gap-2">
              <p className="flex-1 text-sm">Contraseña</p>
              <ChangePasswordDialog secondFactor={facts?.secondFactor ?? false} />
            </div>
            <p className="text-xs text-muted-foreground">
              Si crees que alguien entró a tu cuenta, cámbiala: se cerrará la
              sesión en tus otros aparatos.
            </p>
          </section>
          <section className="flex flex-col gap-2 rounded-[10px] border p-4">
            <div className="flex items-start gap-2">
              <div className="flex flex-1 flex-col">
                <p className="text-sm">WhatsApp de la cuenta</p>
                <p className="text-xs text-muted-foreground">
                  {whatsapp ? `+${whatsapp}` : "Sin número"}
                </p>
              </div>
              <ChangeWhatsappDialog
                current={whatsapp}
                preferredDialCode={OWNER_COUNTRY_DIAL_CODE[country]}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Aquí te llegan los códigos y los avisos de tu cuenta.
            </p>
          </section>
          <SecondFactorCard
            enabled={facts?.secondFactor ?? false}
            maskedWhatsapp={whatsapp ? maskPhone(whatsapp) : null}
          />
        </section>

        {/* Not in frame 12: in phase 1 this is the employee's only screen, with no menu,
          so without it there would be no way out. Phase 2 brings the app's own menu. */}
        <SignOutButton variant="outline" />
      </ProfileForm>

      {bienvenida === "1" ? (
        <WelcomeDialog businessName={m.businessName} ownerName={m.ownerName} />
      ) : null}
    </div>
  );
}
