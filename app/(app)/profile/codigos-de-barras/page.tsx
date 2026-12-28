import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { CodigosDeBarrasCard } from "@/components/dashboard/codigos-de-barras-card";
import { getRequestClient } from "@/lib/supabase/current-user";
import { requirePageContext } from "@/lib/auth/session-context";
import { MI_NEGOCIO_ROUTE } from "@/lib/mi-negocio/routes";

// Mi negocio › «Códigos de barras» (frame MP-06, 2026-12-28). The switch saves on its own.
export default async function BarcodeSettingsPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const { data: owner } = await supabase.from("owners").select("barcodes_enabled").eq("id", ctx.ownerId).single();

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false} href={MI_NEGOCIO_ROUTE} label="Volver a Mi negocio" />
      <ScreenTitle>Códigos de barras</ScreenTitle>
      <div className="w-full max-w-lg">
        <CodigosDeBarrasCard initial={owner?.barcodes_enabled === true} />
      </div>
    </div>
  );
}
