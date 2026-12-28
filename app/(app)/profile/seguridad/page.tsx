import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { ChangePasswordDialog } from "@/components/dashboard/change-password-dialog";
import { ChangeWhatsappDialog } from "@/components/dashboard/change-whatsapp-dialog";
import { SecondFactorCard } from "@/components/dashboard/security-card";
import { DeleteAccountCard } from "@/components/dashboard/delete-account-card";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { requirePageContext } from "@/lib/auth/session-context";
import { mySecondFactor } from "@/lib/security/second-factor";
import { maskEmail, maskPhone } from "@/lib/security/code-text";
import { deletionDateText } from "@/lib/account-deletion-read";
import { OWNER_COUNTRY_DIAL_CODE } from "@/lib/countries";
import { MI_NEGOCIO_ROUTE } from "@/lib/mi-negocio/routes";
import type { Owner } from "@/lib/types";

// Mi negocio › «Seguridad de la cuenta» (frame MP-07, 2026-12-28): the four cards that closed the
// long Mi negocio page, unchanged. Since that day the WhatsApp number shows only here (owner's
// decision, «Quitarlo de Datos»), where «Cambiar» can change it.
export default async function AccountSecurityPage() {
  const supabase = await getRequestClient();
  const user = await getCurrentUser();
  const ctx = await requirePageContext();
  const [{ data: owner }, secondFactor, deletionAt] = await Promise.all([
    supabase.from("owners").select("*").eq("id", ctx.ownerId).single(),
    // C1 of PL-22: the session may ask one thing about its own factor, through my_second_factor.
    mySecondFactor(supabase),
    // PL-48 step 1.3: the raw date of an open deletion request.
    supabase.rpc("my_account_deletion"),
  ]);
  if (!owner) return null;
  const o = owner as Owner;
  const shownNumber = o.whatsapp ? `+${o.whatsapp.replace(/^\+/, "")}` : "Sin número";

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false} href={MI_NEGOCIO_ROUTE} label="Volver a Mi negocio" />
      <ScreenTitle>Seguridad de la cuenta</ScreenTitle>
      <div className="flex w-full max-w-lg flex-col gap-4">
        {/* The second line is NOT in frame 1928:24764. Owner's decision on 2026-11-02 (phase 3,
            B1): an owner who fears somebody got into the account has to learn here that changing
            the password is the way out, because it signs the other devices out. */}
        <section className="flex flex-col gap-2 rounded-[10px] border p-4">
          <div className="flex items-start gap-2">
            <p className="flex-1 text-sm">Contraseña</p>
            <ChangePasswordDialog secondFactor={secondFactor} />
          </div>
          <p className="text-xs text-muted-foreground">
            Si crees que alguien entró a tu cuenta, cámbiala: se cerrará la sesión en tus otros
            dispositivos.{secondFactor ? " Te pediremos un código antes." : ""}
          </p>
        </section>

        <section className="flex flex-col gap-2 rounded-[10px] border p-4">
          <div className="flex items-start gap-2">
            <div className="flex flex-1 flex-col">
              <p className="text-sm">WhatsApp de la cuenta</p>
              <p className="text-xs text-muted-foreground">{shownNumber}</p>
            </div>
            <ChangeWhatsappDialog current={o.whatsapp} preferredDialCode={OWNER_COUNTRY_DIAL_CODE[o.country]} />
          </div>
          <p className="text-xs text-muted-foreground">
            Aquí llegan los códigos y los avisos de tu cuenta. Cambiarlo pide tu contraseña y un código al número nuevo.
          </p>
        </section>

        <SecondFactorCard enabled={secondFactor} maskedWhatsapp={o.whatsapp ? maskPhone(o.whatsapp) : null} />

        {/* PL-48 step 1.3, frame «Eliminar · 1»: the last card. */}
        <DeleteAccountCard
          maskedEmail={user?.email ? maskEmail(user.email) : null}
          pendingUntil={deletionDateText(deletionAt, o.country)}
        />
      </div>
    </div>
  );
}
