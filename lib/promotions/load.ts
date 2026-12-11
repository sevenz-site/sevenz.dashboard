import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { businessToday, lastDay, promotionStatus, type PromotionStatus } from "@/lib/promotions/rules";
import type { PriceCurrency } from "@/lib/products/price";
import { channelsFromRow, type PromotionChannels } from "@/lib/promotions/channels";
import { readAllPages } from "@/lib/supabase/read-all";

// THE OWNER'S PROMOTIONS, READ WITH HIS SESSION (CT-184, migration 228). RLS decides the rows;
// every query also says `.eq("owner_id", ownerId)` -- the explicit check CLAUDE.md asks for.

export type PromotionGroupRow = {
  percent: number;
  allProducts: boolean;
  productIds: string[]; // included (chosen group) or excluded (all-products group)
  wholesalePercent: number | null; // null = same as `percent` (migration 230)
};

export type PromotionRow = {
  id: string;
  name: string;
  bannerPath: string | null;
  startsOn: string;
  endsOn: string;
  extendedUntil: string | null;
  endedOn: string | null;
  groups: PromotionGroupRow[];
  status: PromotionStatus;
  lastDay: string;
  orders: number;
  // Where it applies (migration 232). Before 232 runs the columns are absent: everywhere.
  channels: PromotionChannels;
};

export type PromoProduct = {
  id: string;
  name: string;
  photoPath: string | null;
  categoryId: string | null;
  price: number | null; // retail if it has one, else wholesale
  // Not in the catalogue: the lists say so, since the customer never sees its discount.
  published: boolean;
  currency: PriceCurrency | null;
  // Each tier on its own, null without a price: the wizard warns when the discounted
  // wholesale ends up dearer than the discounted retail (owner's «Solo avisa», 2026-11-28).
  retailPrice: number | null;
  retailCurrency: PriceCurrency | null;
  wholesalePrice: number | null;
  wholesaleCurrency: PriceCurrency | null;
  cost: number | null;
  costCurrency: string | null;
};

export async function loadPromotions(supabase: SupabaseClient, ownerId: string): Promise<{ rows: PromotionRow[]; today: string; country: string | null } | null> {
  const [{ data: owner }, { data: promos, error }] = await Promise.all([
    supabase.from("owners").select("country").eq("id", ownerId).single(),
    supabase
      .from("promotions")
      .select("*, promotion_groups(percent, wholesale_percent, all_products, position, promotion_group_items(product_id, kind))")
      .eq("owner_id", ownerId)
      .order("starts_on", { ascending: false }),
  ]);
  if (error) {
    console.error("[promociones] list:", error.message);
    return null;
  }
  const country = (owner?.country as string | null) ?? null;
  const today = businessToday(country);
  const ids = (promos ?? []).map((p) => p.id as string);
  const counts = new Map<string, number>();
  if (ids.length > 0) {
    const { data: orders } = await supabase
      .from("catalog_orders")
      .select("promotion_id")
      .eq("owner_id", ownerId)
      .in("promotion_id", ids);
    for (const o of orders ?? []) counts.set(o.promotion_id as string, (counts.get(o.promotion_id as string) ?? 0) + 1);
  }
  const rows = (promos ?? []).map((p) => {
    const endedOn = p.ended_at ? businessToday(country, new Date(p.ended_at as string)) : null;
    const base = { startsOn: p.starts_on as string, endsOn: p.ends_on as string, extendedUntil: (p.extended_until as string | null) ?? null, endedOn };
    const groups = ((p.promotion_groups ?? []) as { percent: number; wholesale_percent: number | null; all_products: boolean; position: number; promotion_group_items: { product_id: string; kind: string }[] }[])
      .sort((a, b) => a.position - b.position)
      .map((g) => ({
        percent: Number(g.percent),
        wholesalePercent: g.wholesale_percent == null ? null : Number(g.wholesale_percent),
        allProducts: g.all_products,
        productIds: (g.promotion_group_items ?? [])
          .filter((i) => i.kind === (g.all_products ? "exclude" : "include"))
          .map((i) => i.product_id),
      }));
    return {
      id: p.id as string,
      name: p.name as string,
      bannerPath: (p.banner_path as string | null) ?? null,
      ...base,
      groups,
      status: promotionStatus(base, today),
      lastDay: lastDay(base),
      orders: counts.get(p.id as string) ?? 0,
      // `select("*")` so the page still loads where 232 has not run (no channel columns yet).
      channels: channelsFromRow(p),
    };
  });
  return { rows, today, country };
}

// EVERY PRODUCT, PUBLISHED OR NOT. Owner's decision of 2026-11-28: «Los productos no publicados
// también heredan el descuento si lo aplican a todos los productos, si elige seleccionar
// productos deben aparecer en la lista para excluirlos». Until then only published ones were
// listed, because a promotion only discounted catalogue orders; since 231 the direct sale applies
// it too, and the owner sells unpublished products there.
//
// THE PRICES are each tier's own, published or not: the direct sale charges them either way, so
// the below-cost and dearer-wholesale warnings have to look at them.
export async function loadPromoProducts(
  supabase: SupabaseClient,
  ownerId: string,
): Promise<{ products: PromoProduct[]; categories: { id: string; name: string }[] }> {
  // EVERY product, not the first thousand: the Data API cuts at 1,000 rows without a word
  // (lib/supabase/read-all.ts), and a product past the cut could not be chosen or excluded.
  // Found by `qa:lecturas-sin-tope` in the v0.15.0 checklist. `id` breaks ties between two
  // products with the same name, so paging neither repeats nor skips one.
  const [products, { data: categories }] = await Promise.all([
    readAllPages<Record<string, unknown>>((from, to) =>
      supabase
        .from("products")
        .select("id, name, photo_path, category_id, published_retail, published_wholesale, price_retail, price_wholesale, base_currency_retail, base_currency_wholesale, cost, cost_currency", { count: "exact" })
        .eq("owner_id", ownerId)
        .is("trashed_at", null)
        .order("name")
        .order("id")
        .range(from, to),
    ).catch((e: unknown) => {
      console.error("[promociones] products:", e instanceof Error ? e.message : e);
      return [] as Record<string, unknown>[];
    }),
    supabase.from("product_categories").select("id, name").eq("owner_id", ownerId).order("name"),
  ]);
  return {
    products: products.map((p) => {
      const retail = p.price_retail != null;
      const wholesale = p.price_wholesale != null;
      return {
        id: p.id as string,
        name: p.name as string,
        photoPath: (p.photo_path as string | null) ?? null,
        categoryId: (p.category_id as string | null) ?? null,
        price: retail ? Number(p.price_retail) : wholesale ? Number(p.price_wholesale) : null,
        published: Boolean(p.published_retail || p.published_wholesale),
        currency: ((retail ? p.base_currency_retail : p.base_currency_wholesale) as PriceCurrency | null) ?? null,
        retailPrice: retail ? Number(p.price_retail) : null,
        retailCurrency: retail ? ((p.base_currency_retail as PriceCurrency | null) ?? null) : null,
        wholesalePrice: wholesale ? Number(p.price_wholesale) : null,
        wholesaleCurrency: wholesale ? ((p.base_currency_wholesale as PriceCurrency | null) ?? null) : null,
        cost: p.cost == null ? null : Number(p.cost),
        costCurrency: (p.cost_currency as string | null) ?? null,
      };
    }),
    categories: (categories ?? []) as { id: string; name: string }[],
  };
}

// HOW MANY PROMOTIONS ARE RUNNING TODAY, for the «Promociones» card in Catálogo (2026-12-11).
// «Running» is `active` or `extended`: both discount today. The status comes from the same
// `promotionStatus` the list uses, with the business's own today, so the card and the list cannot
// disagree. A read that fails counts zero and is logged: the card is a way in, not a figure
// anything is decided on.
export async function countRunningPromotions(supabase: SupabaseClient, ownerId: string): Promise<number> {
  const [{ data: owner }, { data: promos, error }] = await Promise.all([
    supabase.from("owners").select("country").eq("id", ownerId).single(),
    supabase.from("promotions").select("starts_on, ends_on, extended_until, ended_at").eq("owner_id", ownerId),
  ]);
  if (error) {
    console.error("[promociones] count:", error.message);
    return 0;
  }
  const country = (owner?.country as string | null) ?? null;
  const today = businessToday(country);
  return (promos ?? []).filter((p) => {
    const status = promotionStatus(
      {
        startsOn: p.starts_on as string,
        endsOn: p.ends_on as string,
        extendedUntil: (p.extended_until as string | null) ?? null,
        endedOn: p.ended_at ? businessToday(country, new Date(p.ended_at as string)) : null,
      },
      today,
    );
    return status === "active" || status === "extended";
  }).length;
}
