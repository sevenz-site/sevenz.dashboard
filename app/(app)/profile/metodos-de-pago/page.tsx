import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { PaymentMethodsCard } from "@/components/dashboard/payment-methods-card";
import { getRequestClient } from "@/lib/supabase/current-user";
import { requirePageContext } from "@/lib/auth/session-context";
import { MI_NEGOCIO_ROUTE } from "@/lib/mi-negocio/routes";

// Mi negocio › «Métodos de pago» (frame MP-03, 2026-12-28). The card is the one that sat on the
// long Mi negocio page, unchanged: each method saves the moment its dialog closes.
export default async function PaymentMethodsPage() {
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  // Migration 179. Oldest first, so a new method lands at the bottom of the list where the
  // owner just tapped "Agregar".
  const { data: methods } = await supabase
    .from("owner_payment_methods")
    .select("id, body")
    .eq("owner_id", ctx.ownerId)
    .order("created_at", { ascending: true });

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ScreenBackRow soloEnTelefono={false} href={MI_NEGOCIO_ROUTE} label="Volver a Mi negocio" />
      <ScreenTitle>Métodos de pago</ScreenTitle>
      <div className="w-full max-w-lg">
        <PaymentMethodsCard initialMethods={methods ?? []} />
      </div>
    </div>
  );
}
