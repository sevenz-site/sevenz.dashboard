import "server-only";
import { productHref } from "@/lib/product-origin";
import { createServiceClient } from "@/lib/supabase/service";
import { sendPushToOwner } from "@/lib/push/send";
import { formatCantidad } from "@/lib/products/cantidad";

// THE STOCK PUSHES (MS-5, NOTIFICACIONES-PUSH-PLAN.md §12). Owner's decisions of 2026-12-22:
// one push per product «al momento cada vez», its own switch per phone, and a tap opens the
// product. Since 2026-12-27 it goes out on EVERY decrease while the product is at or below the
// owner's number («al quedar 5, 4, 3, 2, 1 y 0 con cada descuento del inventario», migration 295),
// which displaces «solo la primera vez» of 2026-12-22. Asked as «¿Qué decisión cambia?»
// the answer is the owner's own: he wants to know the moment something runs out, with the
// customer in front of him, not the next morning.
//
// WHAT RINGS is decided in SQL (migration 291), by the bell's own rule (`stock_notice_kind`, the
// case of `sync_stock_alert` in 183), so the push and the bell never disagree about a product.
// This file only reads the queue and words the notice.
//
// THE STATE IS READ AGAIN BEFORE SENDING. The queue row says what happened; `current_kind` says
// what is true now. A product that ran low and was restocked inside the same minute is dropped,
// and one that went low and then out in that minute only announces «out».

export type StockEvent = {
  id: string;
  owner_id: string;
  product_id: string;
  kind: "low" | "out";
  quantity: number;
  // What is left now (migration 295). Absent when the database only has the 291.
  current_quantity?: number | null;
  product_name: string | null;
  current_kind: "low" | "out" | null;
  business_name: string | null;
  country: string | null;
  paused: boolean;
};

export type StockBatchResult = { reclamados: number; enviados: number; descartados: number; sin_dispositivos: number };

export type StockNotice = { title: string; body: string; url: string; tag: string } | null;

/** The words of one notice, or null when it is no longer true. Pure, for `qa:push-inventario`. */
export function stockNotice(e: StockEvent): StockNotice {
  if (e.paused || e.current_kind !== e.kind) return null;
  const business = e.business_name?.trim() || "Tu negocio";
  const product = e.product_name?.trim() || "Un producto";
  // The same tag for both kinds of the same product: «agotado» replaces «por agotarse» on the
  // phone instead of piling up two notices about one shelf.
  const tag = `stock-${e.product_id}`;
  // THE ARROW GOES BACK TO NOTIFICACIONES, not to the catalogue: owner's decision of 2026-12-27,
  // «vuelve a notificaciones cuando entra desde la notificación push». A push opens the phone on a
  // screen with nothing behind it, so there is no history to walk back through and no screen this
  // came from; he chose the place where the rest of his notices are over the catalogue.
  //
  // This URL is stored in the row that was sent, so notices already delivered keep the old one and
  // fall back to the catalogue -- which is what they have always done.
  const url = productHref(e.product_id, { kind: "pantalla", key: "notificaciones" });
  if (e.kind === "out") {
    return { title: `${business} · Producto agotado`, body: `Se agotó ${product}.`, url, tag };
  }
  return {
    title: `${business} · Producto por agotarse`,
    body: `Quedan ${formatCantidad(Number(e.current_quantity ?? e.quantity))} de ${product}.`,
    url,
    tag,
  };
}

/**
 * One notice per product per run: the newest event of each, the rest dropped. Pure, for
 * `qa:push-avisos-nuevos`. A product sold out, restocked and sold out again inside one minute
 * leaves two «out» events; sent as they come, the phone would show «Se agotó» twice (the tag only
 * replaces it, the sound still rings twice). `events` comes ordered by creation, oldest first.
 */
export function latestPerProduct<T extends { product_id: string }>(events: T[]): { keep: T[]; drop: T[] } {
  const last = new Map<string, T>();
  for (const e of events) last.set(e.product_id, e);
  const kept = new Set(last.values());
  return { keep: [...kept], drop: events.filter((e) => !kept.has(e)) };
}

export async function sendStockNotices(): Promise<StockBatchResult> {
  const service = createServiceClient();
  const { data, error } = await service.rpc("push_stock_claim", { p_limit: 200 });
  if (error) {
    console.error("[push inventario] push_stock_claim:", error.message);
    throw new Error("No se pudo leer la cola de avisos de inventario.");
  }
  const events = (data ?? []) as StockEvent[];
  const result: StockBatchResult = { reclamados: events.length, enviados: 0, descartados: 0, sin_dispositivos: 0 };
  const done: string[] = [];
  const { keep, drop } = latestPerProduct(events);
  for (const e of drop) {
    result.descartados += 1;
    done.push(e.id);
  }

  // In series: each send already fans out to its devices in parallel.
  for (const e of keep) {
    const notice = stockNotice(e);
    if (!notice) {
      result.descartados += 1;
      done.push(e.id);
      continue;
    }
    const r = await sendPushToOwner(e.owner_id, {
      kind: e.kind === "out" ? "stock_out" : "stock_low",
      group: "stock",
      title: notice.title,
      body: notice.body,
      url: notice.url,
      tag: notice.tag,
      renotify: true,
    });
    if (r.sent > 0) result.enviados += 1;
    else result.sin_dispositivos += 1;
    // Done either way: a phone with the stock switch off, or none at all, must not make the
    // next minute try again.
    done.push(e.id);
  }

  if (done.length) {
    const { error: doneError } = await service.rpc("push_stock_done", { p_ids: done });
    if (doneError) console.error("[push inventario] push_stock_done:", doneError.message);
  }
  return result;
}
