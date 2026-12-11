import { notFound, redirect } from "next/navigation";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { loadPromoProducts, loadPromotions } from "@/lib/promotions/load";
import { PromotionWizard } from "@/components/dashboard/promotion-wizard";
import { requirePageContext } from "@/lib/auth/session-context";

// «Editar promoción» (CT-184, frame 9's «Editar»): the same wizard, filled. While it is active,
// the changes apply to new orders; orders already received keep their prices (they are stored
// on each order line by migration 228).
export default async function EditarPromocionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();
  const supabase = await getRequestClient();
  const [data, catalog] = await Promise.all([loadPromotions(supabase, ctx.ownerId), loadPromoProducts(supabase, ctx.ownerId)]);
  const promo = data?.rows.find((r) => r.id === id);
  if (!data || !promo) notFound();
  return (
    <PromotionWizard ownerId={ctx.ownerId} today={data.today} country={data.country} initial={promo} products={catalog.products} categories={catalog.categories} />
  );
}
