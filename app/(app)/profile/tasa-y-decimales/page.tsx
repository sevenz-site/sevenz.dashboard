import { redirect } from "next/navigation";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { CarteraBackButton } from "@/components/dashboard/cartera-back-button";
import { CurrencySettingsForm } from "@/components/dashboard/currency-settings-form";
import { getRequestClient } from "@/lib/supabase/current-user";
import { requirePageContext } from "@/lib/auth/session-context";
import { asUsdEurDecimals } from "@/lib/money/decimals";
import { MI_NEGOCIO_ROUTE } from "@/lib/mi-negocio/routes";

// Mi negocio › «Tasa y decimales» (frame MP-04, 2026-12-28). Venezuela only: the menu has no row
// for it in Colombia, and a Colombian owner who types the address lands back on the menu.
export default async function CurrencySettingsPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const { data: owner } = await supabase.from("owners").select("country, usd_eur_decimals").eq("id", ctx.ownerId).single();
  if (!owner) return null;
  if (owner.country !== "VE") redirect(MI_NEGOCIO_ROUTE);

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false}>
        <CarteraBackButton href={MI_NEGOCIO_ROUTE} label="Volver a Mi negocio" push />
      </ScreenBackRow>
      <ScreenTitle>Tasa y decimales</ScreenTitle>
      <CurrencySettingsForm initialDecimals={asUsdEurDecimals(owner.usd_eur_decimals)} />
    </div>
  );
}
