"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { storageFileExists } from "@/lib/storage-file-exists";
import { mensajeDeError } from "@/lib/errores-legibles";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { readAllByIds } from "@/lib/supabase/read-all";
import {
  businessToday,
  checkPromotion,
  crosses,
  dayLabel,
  lastDay,
  promotionStatus,
  type PromotionInput,
} from "@/lib/promotions/rules";

// SAVES A PROMOTION (CT-184, migration 228), and ends one early.
//
// EVERYTHING IS DECIDED AGAIN HERE, never taken from the browser as it comes:
//   - the rules of `lib/promotions/rules.ts` (dates, %, one product per group, the code);
//   - EVERY product id must be the owner's own, read with `.eq("owner_id", user.id)` --
//     CLAUDE.md's explicit ownership check; the database's trigger is the second line;
//   - the banner must be a file in the owner's own folder of `logos`, like the cover;
//   - it must not cross another promotion (owner's decision: one at a time). Checked here to
//     say WHICH one and when; the database trigger refuses it anyway, under a lock.
//
// THE WRITE IS ONE CALL, `save_promotion`, which runs as the owner (RLS applies) and writes
// the header, its groups and their products in one transaction.
//
// A PAUSED ACCOUNT IS ASKED FIRST, in both actions. The policy of 228 is the lock, but each
// write met it in a different way and none of them said why: a create came back as 42501
// («Ese dato solo lo puede cambiar Sevenz»), an edit found no row it was allowed to update
// («Esa promoción ya no existe») and «Finalizar» updated zero rows without an error («Esa
// promoción ya había terminado», next to a badge reading «Activa»). Measured in dev,
// 2026-12-03, as a paused owner.

export type SavePromotionResult = { ok: true; id: string } | { ok: false; error: string; field?: string };

// The same rule as `isOwnPath` in personalizar/actions.ts.
function isOwnPath(ownerId: string, path: string): boolean {
  const prefix = `${ownerId}/`;
  if (!path.startsWith(prefix)) return false;
  const file = path.slice(prefix.length);
  return /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(file) && !file.includes("..");
}

const DB_ERRORS: Record<string, string> = {
  promocion_cruzada: "Se cruza con otra promoción. Solo puede haber una a la vez: elige otras fechas.",
  producto_ajeno: "Uno de los productos ya no está en tu catálogo. Revisa los grupos.",
  exclusion_sin_todos: "Solo se excluyen productos de «Todos los productos».",
  promocion_ajena: "Esa promoción ya no existe.",
  sin_grupos: "Agrega al menos un porcentaje.",
  sin_canales: "Marca al menos uno: dónde aplica el descuento.",
};

export async function savePromotion(raw: PromotionInput): Promise<SavePromotionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Tu sesión expiró. Vuelve a entrar." };
  if (!(await puedeEscribir(supabase, user.id))) return { ok: false, error: MENSAJE_CUENTA_PAUSADA };

  const input: PromotionInput = {
    ...raw,
    name: (raw.name ?? "").trim(),
    groups: (raw.groups ?? []).map((g) => ({
      percent: Number(g.percent),
      wholesalePercent: g.wholesalePercent == null ? null : Number(g.wholesalePercent),
      allProducts: Boolean(g.allProducts),
      productIds: [...new Set(g.productIds ?? [])],
    })),
    channels: {
      catalogCash: raw.channels?.catalogCash === true,
      catalogCredit: raw.channels?.catalogCredit === true,
      catalogLayaway: raw.channels?.catalogLayaway === true,
      saleCash: raw.channels?.saleCash === true,
      saleCredit: raw.channels?.saleCredit === true,
      saleLayaway: raw.channels?.saleLayaway === true,
    },
  };
  const check = checkPromotion(input);
  if (!check.ok) return { ok: false, error: check.error, field: check.field };

  // Every product id, the owner's own.
  const ids = [...new Set(input.groups.flatMap((g) => g.productIds))];
  if (ids.length > 0) {
    // In batches and to the last row (lib/supabase/read-all.ts): a single `.in()` with hundreds
    // of ids is a URL the gateway can refuse, and past 1,000 rows the answer comes back cut,
    // which read here as «one of the products is not yours» on a campaign that was fine.
    let own: { id: string }[];
    try {
      own = await readAllByIds<{ id: string }>(ids, (batch, from, to) =>
        supabase.from("products").select("id", { count: "exact" }).eq("owner_id", user.id).in("id", batch).order("id").range(from, to),
      );
    } catch (e) {
      return { ok: false, error: mensajeDeError("guardar la promoción", e, "promociones") };
    }
    if (own.length !== ids.length) {
      return { ok: false, error: DB_ERRORS.producto_ajeno, field: "groups" };
    }
  }

  // The banner, and the one it replaces.
  let previousBanner: string | null = null;
  if (input.id) {
    const { data: before, error } = await supabase
      .from("promotions")
      .select("banner_path")
      .eq("id", input.id)
      .eq("owner_id", user.id)
      .maybeSingle();
    if (error) return { ok: false, error: mensajeDeError("guardar la promoción", error, "promociones") };
    if (!before) return { ok: false, error: DB_ERRORS.promocion_ajena };
    previousBanner = (before.banner_path as string | null) ?? null;
  }
  if (input.bannerPath) {
    if (!isOwnPath(user.id, input.bannerPath)) return { ok: false, error: "El banner no es válido. Vuelve a subirlo.", field: "banner" };
    if (input.bannerPath !== previousBanner && !(await storageFileExists("logos", input.bannerPath))) {
      return { ok: false, error: "El banner que subiste ya no está disponible. Vuelve a subirlo.", field: "banner" };
    }
  }

  // One at a time: name the one it crosses.
  const { data: owner } = await supabase.from("owners").select("country").eq("id", user.id).single();
  const country = (owner?.country as string | null) ?? null;
  const { data: others, error: othersError } = await supabase
    .from("promotions")
    .select("id, name, starts_on, ends_on, extended_until, ended_at")
    .eq("owner_id", user.id);
  if (othersError) return { ok: false, error: mensajeDeError("guardar la promoción", othersError, "promociones") };
  const mine = { startsOn: input.startsOn, last: input.extendedUntil ?? input.endsOn };
  for (const o of others ?? []) {
    if (o.id === input.id) continue;
    // The business's day it was ended on, not the UTC one.
    const endedOn = o.ended_at ? businessToday(country, new Date(o.ended_at)) : null;
    const last = lastDay({ endsOn: o.ends_on, extendedUntil: o.extended_until, endedOn });
    if (crosses(mine, { startsOn: o.starts_on, last })) {
      return {
        ok: false,
        field: "dates",
        error: `Se cruza con «${o.name}», del ${dayLabel(o.starts_on)} al ${dayLabel(last)}. Solo puede haber una promoción a la vez: elige otras fechas.`,
      };
    }
  }

  const { data: id, error } = await supabase.rpc("save_promotion", {
    p_id: input.id ?? null,
    p_name: input.name,
    p_banner_path: input.bannerPath,
    p_starts_on: input.startsOn,
    p_ends_on: input.endsOn,
    p_extended_until: input.extendedUntil,
    // Ignored since migration 230 (the wholesale price is always discounted); still sent because
    // it is in the function's signature.
    p_includes_wholesale: true,
    // The discount code left this release on 2026-11-28 (owner's decision; see the note in
    // lib/promotions/rules.ts). The parameters stay in the function's signature, so they go null.
    p_code: null,
    p_code_percent: null,
    p_code_max_uses: null,
    p_groups: input.groups.map((g) => ({
      percent: g.percent,
      wholesale_percent: g.wholesalePercent,
      all_products: g.allProducts,
      include: g.allProducts ? [] : g.productIds,
      exclude: g.allProducts ? g.productIds : [],
    })),
    // Migration 232: where the discount applies.
    p_channels: {
      catalog_cash: input.channels.catalogCash,
      catalog_credit: input.channels.catalogCredit,
      sale_cash: input.channels.saleCash,
      sale_credit: input.channels.saleCredit,
      // Migration 238 (CT-186): the layaway channels.
      catalog_layaway: input.channels.catalogLayaway,
      sale_layaway: input.channels.saleLayaway,
    },
  });
  if (error) {
    const known = Object.keys(DB_ERRORS).find((k) => error.message.includes(k));
    if (known) return { ok: false, error: DB_ERRORS[known] };
    return { ok: false, error: mensajeDeError("guardar la promoción", error, "promociones") };
  }

  // The replaced banner's file, only after the new value is saved. Not the owner's problem
  // if it fails: the nightly cleanup takes it a week later.
  if (previousBanner && previousBanner !== input.bannerPath && isOwnPath(user.id, previousBanner)) {
    const { error: removeError } = await supabase.storage.from("logos").remove([previousBanner]);
    if (removeError) console.error("savePromotion: remove old banner", removeError);
  }

  // "layout": the list AND every page under it (detail, edit). The bare path refreshed only
  // the list, and the detail kept saying «Activa» after «Terminar ahora», now «Finalizar promoción» (QA of 2026-11-28).
  revalidatePath("/productos/promociones", "layout");
  return { ok: true, id: id as string };
}

// «Finalizar promoción», formerly «Terminar ahora» (frame 9): the promotion stops at this moment. Orders already received
// keep their prices; new ones are at list price.
export async function endPromotion(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Tu sesión expiró. Vuelve a entrar." };
  if (!(await puedeEscribir(supabase, user.id))) return { ok: false, error: MENSAJE_CUENTA_PAUSADA };
  const { data, error } = await supabase
    .from("promotions")
    .update({ ended_at: new Date().toISOString() })
    .eq("id", id)
    .eq("owner_id", user.id)
    .is("ended_at", null)
    .select("id");
  if (error) return { ok: false, error: mensajeDeError("terminar la promoción", error, "promociones") };
  if (!data || data.length === 0) return { ok: false, error: "Esa promoción ya había terminado." };
  // "layout": the list AND every page under it (detail, edit). The bare path refreshed only
  // the list, and the detail kept saying «Activa» after «Terminar ahora», now «Finalizar promoción» (QA of 2026-11-28).
  revalidatePath("/productos/promociones", "layout");
  return { ok: true };
}

// ── «ELIMINAR PROMOCIÓN» (2026-12-11) ────────────────────────────────────
//
// Owner's request that day: the ⋮ of each promotion offers «editar, finalizar promoción, y
// eliminar promoción». Asked what deleting does to one that was already used, he chose «Solo si
// nadie la usó»: with orders, the app answers «Esta promoción ya tiene pedidos: finalízala en vez
// de eliminarla»; a scheduled or unused one is deleted after a confirmation.
//
// «USED» MEANS ANY OF THREE, and the last two needed saying:
//   1. An order that carries it (`catalog_orders.promotion_id` / `catalog_order_items`).
//   2. A sale line sold at its discount (`sale_lines.promo_percent`).
//   3. A layaway line set aside at its discount (`layaway_lines.promo_percent`).
// Sale and layaway lines store the percent, not the promotion, so they are matched by date:
// `promotions_no_overlap` allows one promotion at a time, so a discounted line inside this one's
// window is this one's. The window is WIDENED by the timezone (dates are the business's day,
// rows are UTC): a sale a few hours outside it may count as «used» and keep it, never the other
// way round.
//
// WHY REFUSE AT ALL, when deleting would not change those rows (each line keeps its list price
// and percent, and `promotion_id` is `on delete set null`): the promotion's name and dates would
// vanish from the owner's list while his history still shows discounts from it, and nothing
// would say where they came from. Finishing it keeps that trace.
//
// A SCHEDULED promotion cannot have been used — it never discounted anything — so it skips the
// date checks; it still checks orders, which cost nothing to ask.
export async function deletePromotion(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Tu sesión expiró. Vuelve a entrar." };
  if (!(await puedeEscribir(supabase, user.id))) return { ok: false, error: MENSAJE_CUENTA_PAUSADA };

  const { data: promo, error: readError } = await supabase
    .from("promotions")
    .select("id, starts_on, ends_on, extended_until, ended_at, banner_path")
    .eq("id", id)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (readError) return { ok: false, error: mensajeDeError("eliminar la promoción", readError, "promociones") };
  if (!promo) return { ok: false, error: "No encontramos esa promoción." };

  // An ENDED one cannot be «finalized instead», so it says where it stays. Found on 2026-12-11
  // testing the refusal on an ended promotion, which was told to «finalízala».
  // The list's own rule (`promotionStatus` with the business's today), so the message and the
  // chip on the card cannot disagree.
  const { data: owner } = await supabase.from("owners").select("country").eq("id", user.id).maybeSingle();
  const country = (owner?.country as string | null) ?? null;
  const ended =
    promotionStatus(
      {
        startsOn: promo.starts_on as string,
        endsOn: promo.ends_on as string,
        extendedUntil: (promo.extended_until as string | null) ?? null,
        endedOn: promo.ended_at ? businessToday(country, new Date(promo.ended_at as string)) : null,
      },
      businessToday(country),
    ) === "ended";
  const refuse = (what: "pedidos" | "ventas") =>
    ended
      ? `Esta promoción ya tiene ${what}, así que se queda en tu lista como terminada.`
      : `Esta promoción ya tiene ${what}: finalízala en vez de eliminarla.`;
  // EVERY LINE COUNTS, THE REMOVED ONES TOO, and that is on purpose: a line the shopkeeper took
  // off an order can be restored, and it would come back without its promotion (the foreign key
  // is `on delete set null`, migration 228). The two halves are read apart so each one says
  // which lines it means: `qa:lineas-borradas` refuses a read of this table that does not, and
  // one unfiltered count was how this action failed that suite in the v0.19.0 checklist.
  const [orders, liveItems, removedItems] = await Promise.all([
    supabase.from("catalog_orders").select("id", { count: "exact", head: true }).eq("owner_id", user.id).eq("promotion_id", id),
    supabase.from("catalog_order_items").select("id", { count: "exact", head: true }).eq("promotion_id", id).is("deleted_at", null),
    supabase.from("catalog_order_items").select("id", { count: "exact", head: true }).eq("promotion_id", id).not("deleted_at", "is", null),
  ]);
  const orderItemsError = liveItems.error ?? removedItems.error;
  if (orders.error || orderItemsError) {
    return { ok: false, error: mensajeDeError("eliminar la promoción", (orders.error ?? orderItemsError)!, "promociones") };
  }
  if ((orders.count ?? 0) > 0 || (liveItems.count ?? 0) > 0 || (removedItems.count ?? 0) > 0) {
    return { ok: false, error: refuse("pedidos") };
  }

  // Started? Compared on the UTC date with a day of margin: a promotion starting today in
  // Caracas may still be «tomorrow» in UTC, and treating it as started only costs the checks.
  const startedFrom = new Date(`${promo.starts_on}T00:00:00Z`);
  if (startedFrom.getTime() <= Date.now() + 24 * 3600 * 1000) {
    const lastDate = (promo.extended_until ?? promo.ends_on) as string;
    // The day after the last one, at 06:00 UTC: past midnight in Venezuela (−4) and Colombia (−5).
    const until = promo.ended_at
      ? new Date(promo.ended_at as string)
      : new Date(new Date(`${lastDate}T06:00:00Z`).getTime() + 24 * 3600 * 1000);
    const from = startedFrom.toISOString();
    const to = until.toISOString();
    const [saleLines, layawayLines] = await Promise.all([
      supabase
        .from("sale_lines")
        .select("id, sales!inner(owner_id)", { count: "exact", head: true })
        .eq("sales.owner_id", user.id)
        .not("promo_percent", "is", null)
        .gte("created_at", from)
        .lt("created_at", to),
      supabase
        .from("layaway_lines")
        .select("id, layaways!inner(owner_id, created_at)", { count: "exact", head: true })
        .eq("layaways.owner_id", user.id)
        .not("promo_percent", "is", null)
        .gte("layaways.created_at", from)
        .lt("layaways.created_at", to),
    ]);
    if (saleLines.error || layawayLines.error) {
      return {
        ok: false,
        error: mensajeDeError("eliminar la promoción", (saleLines.error ?? layawayLines.error)!, "promociones"),
      };
    }
    if ((saleLines.count ?? 0) > 0 || (layawayLines.count ?? 0) > 0) {
      return { ok: false, error: refuse("ventas") };
    }
  }

  // Groups and items go with it (`on delete cascade`, migration 228).
  const { data: deleted, error } = await supabase
    .from("promotions")
    .delete()
    .eq("id", id)
    .eq("owner_id", user.id)
    .select("id");
  if (error) return { ok: false, error: mensajeDeError("eliminar la promoción", error, "promociones") };
  if (!deleted || deleted.length === 0) return { ok: false, error: "No encontramos esa promoción." };

  // The banner's file, after the row is gone. Not the owner's problem if it fails: the nightly
  // cleanup knows banners and takes it a week later.
  const banner = (promo.banner_path as string | null) ?? null;
  if (banner && isOwnPath(user.id, banner)) {
    const { error: removeError } = await supabase.storage.from("logos").remove([banner]);
    if (removeError) console.error("deletePromotion: remove banner", removeError);
  }

  revalidatePath("/productos/promociones", "layout");
  return { ok: true };
}
