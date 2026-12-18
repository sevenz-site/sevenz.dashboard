import type { UsdEurDecimals } from "@/lib/money/decimals";
import type { SupabaseClient } from "@supabase/supabase-js";
import { applyPromotion, type PromoCurrency } from "@/lib/promotions/pricing";
import { channelsFromDb, holds, reaches, type ChannelLine, type ChannelOrigin, type PromotionChannels } from "@/lib/promotions/channels";

// THE OWNER'S ACTIVE PROMOTION, as his own screens use it (CT-184, migrations 231 and 232):
// «Nueva venta», the registration of a catalogue order, and his catalogue grid. Read from
// `owner_promotion_percents`, which answers only for the signed-in owner.
//
// The screens only SHOW with it. What is charged is decided again by `registrarVenta` at the
// moment of saving, from the same function and with the same rounding, so a cart left open
// while the promotion ends is charged without it (owner's decision of 2026-11-28).

export type OwnerPromotion = {
  id: string;
  name: string;
  retail: Record<string, number>;
  wholesale: Record<string, number>;
  channels: PromotionChannels;
};

export function ownerPromotionFromRpc(raw: unknown): OwnerPromotion | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { id?: string; name?: string; retail?: Record<string, number>; wholesale?: Record<string, number>; channels?: unknown };
  if (!r.id) return null;
  return { id: r.id, name: r.name ?? "", retail: r.retail ?? {}, wholesale: r.wholesale ?? {}, channels: channelsFromDb(r.channels) };
}

/** Fails soft: without 231, or on an error, the screens show list prices. */
export async function loadOwnerPromotion(supabase: SupabaseClient): Promise<OwnerPromotion | null> {
  const { data, error } = await supabase.rpc("owner_promotion_percents");
  if (error) {
    console.error("[promociones] owner promotion:", error.message);
    return null;
  }
  return ownerPromotionFromRpc(data);
}

/** A product's % in a tier, or null. Any origin: the owner's catalogue shows it either way. */
export function ownerPercent(promo: OwnerPromotion | null, productId: string, tier: "retail" | "wholesale"): number | null {
  if (!promo) return null;
  const pct = promo[tier][productId];
  return typeof pct === "number" && pct > 0 ? pct : null;
}

/**
 * A line priced today through a channel: the discounted price, its list price and %, and where
 * the discount holds. The same rule as `conPromoDeHoy` in `registrarVenta`.
 */
export function priceToday(
  promo: OwnerPromotion | null,
  origin: ChannelOrigin,
  productId: string,
  tier: "retail" | "wholesale",
  listPrice: number,
  currency: PromoCurrency, usdEur: UsdEurDecimals,
): { unitPrice: number; listPrice: number | null; percent: number | null; cash: boolean; credit: boolean; layaway: boolean } {
  const pct = promo && reaches(promo.channels, origin) ? ownerPercent(promo, productId, tier) : null;
  if (!pct || !promo) return { unitPrice: listPrice, listPrice: null, percent: null, cash: true, credit: true, layaway: true };
  return {
    unitPrice: applyPromotion(listPrice, pct, currency, usdEur),
    listPrice,
    percent: pct,
    cash: holds(promo.channels, origin, "cash"),
    credit: holds(promo.channels, origin, "credit"),
    layaway: holds(promo.channels, origin, "layaway"),
  };
}

export type { ChannelLine };
