import { redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { loadPromoProducts } from "@/lib/promotions/load";
import { businessToday } from "@/lib/promotions/rules";
import { PromotionWizard } from "@/components/dashboard/promotion-wizard";
import { requirePageContext } from "@/lib/auth/session-context";

// «Crear promoción» (CT-184). The wizard and its reasons are in
// `components/dashboard/promotion-wizard.tsx`.
export default async function NuevaPromocionPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();
  const supabase = await getRequestClient();
  const [{ data: owner }, catalog] = await Promise.all([
    supabase.from("owners").select("country").eq("id", ctx.ownerId).single(),
    loadPromoProducts(supabase, ctx.ownerId),
  ]);
  return (
    <PromotionWizard
      ownerId={ctx.ownerId}
      today={businessToday((owner?.country as string | null) ?? null)}
      country={(owner?.country as string | null) ?? null}
      initial={null}
      products={catalog.products}
      categories={catalog.categories}
    />
  );
}
