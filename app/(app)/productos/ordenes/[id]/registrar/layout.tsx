import { OrderFlowTracker } from "@/components/dashboard/order-flow-tracker";
import type { ReactNode } from "react";
import { PantallaCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { sesionPausada } from "@/lib/cuenta-pausada-server";
import { OrderPromoProvider } from "@/components/dashboard/order-promo-context";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { loadOwnerPromotion } from "@/lib/promotions/owner";
import { ALL_CHANNELS, type PromotionChannels } from "@/lib/promotions/channels";
import type { PromoDelPedido } from "@/lib/orders/promo-del-pedido";

// A blocked account meets the paused-account screen at the door of this flow
// instead of being refused at its last step (plan of 2026-10-31, phase B).
// The database refuses the write anyway (migrations 061 and 170): this only
// spares the owner a flow they cannot finish.
export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  if (await sesionPausada()) return <PantallaCuentaPausada />;
  const { id } = await params;
  const promo = await promoDelPedido(id);
  return (
    <OrderPromoProvider value={promo}>
      <OrderFlowTracker orderId={id} />
      {children}
    </OrderPromoProvider>
  );
}

// THE ORDER'S PROMOTIONS, read once for every screen of the flow (CT-184; see
// lib/orders/promo-del-pedido.ts): the lines that carried one, the channels of the promotion
// the order was placed in, and today's promotion. Owner-checked explicitly (CLAUDE.md); fails
// soft to list prices -- `registrarVenta` decides the money either way.
async function promoDelPedido(orderId: string): Promise<PromoDelPedido | null> {
  try {
    const user = await getCurrentUser();
    if (!user) return null;
    const supabase = await getRequestClient();
    const [{ data: pedido }, { data: items }, hoy] = await Promise.all([
      supabase.from("catalog_orders").select("id, promotion_id").eq("id", orderId).eq("owner_id", user.id).maybeSingle(),
      supabase.from("catalog_order_items").select("*").eq("order_id", orderId).is("deleted_at", null),
      loadOwnerPromotion(supabase),
    ]);
    if (!pedido) return null;
    let canales: PromotionChannels = ALL_CHANNELS;
    if (pedido.promotion_id) {
      // `select("*")` so this still loads where migration 232 has not run.
      const { data: pr } = await supabase
        .from("promotions")
        .select("*")
        .eq("id", pedido.promotion_id)
        .eq("owner_id", user.id)
        .maybeSingle();
      if (pr && "channel_catalog_cash" in pr) {
        canales = {
          catalogCash: pr.channel_catalog_cash !== false,
          catalogCredit: pr.channel_catalog_credit !== false,
          saleCash: pr.channel_sale_cash !== false,
          saleCredit: pr.channel_sale_credit !== false,
        };
      }
    }
    const selladas: PromoDelPedido["selladas"] = {};
    for (const i of (items ?? []) as { id: string; list_price?: number | null; promo_percent?: number | null }[]) {
      if (i.list_price != null && i.promo_percent != null) {
        selladas[i.id] = { listPrice: Number(i.list_price), percent: Number(i.promo_percent) };
      }
    }
    return { hoy, canales, selladas };
  } catch (e) {
    console.error("[registrar pedido] promotion:", e);
    return null;
  }
}
