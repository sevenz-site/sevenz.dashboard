import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { CarteraBackButton } from "@/components/dashboard/cartera-back-button";
import { BusinessDataForm } from "@/components/dashboard/business-data-form";
import { getRequestClient } from "@/lib/supabase/current-user";
import { getPublicLogoUrl } from "@/lib/supabase/storage";
import { requirePageContext } from "@/lib/auth/session-context";
import { MI_NEGOCIO_ROUTE } from "@/lib/mi-negocio/routes";
import type { Owner } from "@/lib/types";

// Mi negocio › «Datos del negocio» (frame MP-02, 2026-12-28). The arrow goes through the
// unsaved-changes guard, like the arrow of the old long page did.
export default async function BusinessDataPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const { data: owner } = await supabase.from("owners").select("*").eq("id", ctx.ownerId).single();
  if (!owner) return null;
  const logoUrl = owner.logo_path ? getPublicLogoUrl(owner.logo_path) : null;

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false}>
        <CarteraBackButton href={MI_NEGOCIO_ROUTE} label="Volver a Mi negocio" push />
      </ScreenBackRow>
      <ScreenTitle>Datos del negocio</ScreenTitle>
      <BusinessDataForm owner={owner as Owner} logoUrl={logoUrl} />
    </div>
  );
}
