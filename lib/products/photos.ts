// HOW MANY PHOTOS A PRODUCT CAN HAVE, and how a list of them is split for storage.
//
// IT DEPENDS ON THE PLAN SINCE 2026-12-03 (migration 235). Owner's decision of 2026-12-02:
// «plan max también permitirá subir hasta 5 fotos por producto en el catálogo, mientras que
// el plan pro solo permitira subir 1 foto por producto»; the free trial and the Free plan
// take 1 too. Before: 2 for everyone from 2026-11-15 (CT-176, migration 208), 5 from v0.6.0
// (CT-171).
//
// The number itself is decided in ONE place, the database's `product_photo_cap`, which the
// `product_photos` trigger enforces and `lib/products/photo-cap.ts` reads for the server
// action and the form. The constants below are what the code needs to know without asking.
//
// The cover goes to `products.photo_path`, which every older screen reads; photos 2 to 5 go
// to `product_photos` at positions 1 to 4 (migration 204).

// The cap of every plan but Max, and the one the code falls back to when it cannot ask the
// database. 1 is safe on both sides of the deploy: migration 208 allows it too, so the new
// code can go out before migration 235 (see that file's header).
export const BASE_PRODUCT_PHOTOS = 1;

// Max's cap. Also the copy of the upgrade notice, «Hasta 5 fotos con el plan Max»: if this
// changes, that sentence changes with it.
export const MAX_PLAN_PRODUCT_PHOTOS = 5;

// WHAT A PRODUCT MAY STILL HOLD, whatever its plan today. Lowering a cap deletes nobody's
// photos: a product saved with three, four or five keeps them (from the cap of five before
// 2026-11-15, or from Max before going down to Pro) and can be edited without losing them.
// It just cannot get a new one until it is under its cap, and since 2026-12-09 the ones over
// the cap are hidden from the customer and blurred for the owner (`isPhotoHiddenFromCustomer`).
// Removing them is the owner's decision, and he has decided against it twice («dejárselas»,
// 2026-11-15; «las conservan», 2026-12-02).
//
// So READING uses this number and ADDING uses the plan's cap. Cutting a read to the cap would
// open the editor of a five-photo product with one, and its next save -- even a price change
// -- would drop the other four without a word.
export const LEGACY_MAX_PRODUCT_PHOTOS = 5;

// The photos of a product in display order: cover first, then the extras. Duplicates and
// empty paths are dropped, and the list never exceeds what the table could ever hold -- a
// defensive read of data that the save already keeps clean.
export function photosInOrder(cover: string | null | undefined, extras: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const p of [cover, ...extras]) {
    const path = (p ?? "").trim();
    if (path && !out.includes(path)) out.push(path);
  }
  return out.slice(0, LEGACY_MAX_PRODUCT_PHOTOS);
}

// WHICH ROWS OF `product_photos` A SAVE OVER THE CAP DELETES: the ones the shopkeeper
// removed, and only those. The rows he kept are never rewritten, because migration 235 would
// refuse to take them back above his cap. A pure function so `qa:fotos` can check it.
export function photoRowsToRemove(rows: { path: string; position: number }[], keptExtras: string[]): number[] {
  return rows.filter((r) => !keptExtras.includes(r.path)).map((r) => r.position);
}

// MAY THIS LIST OF PHOTOS BE SAVED, under a cap of `cap`? The one rule, shared by the server
// action and by `qa:fotos`, so the screen, the server and the suite cannot disagree about it.
//
//   - Up to `cap`: always.
//   - More than that: only when the list is what the product ALREADY had, in the same
//     order, with some photos possibly removed. That is a product over today's cap keeping
//     what it has, or dropping some. One new photo in a list over the cap is refused, and
//     so is a reshuffle: the screen cannot reorder, and the save relies on every kept extra
//     already having its row (see `writeSatellites`).
//
// `saved` is what the product holds in the database right now, cover first and then the
// extras by position; empty for a product being created, which therefore can never go
// over the cap.
export function photosWithinCap(next: string[], saved: (string | null | undefined)[], cap: number): boolean {
  if (next.length <= cap) return true;
  if (next.length > LEGACY_MAX_PRODUCT_PHOTOS) return false;
  let matched = 0;
  for (const path of saved) {
    if (path && path === next[matched]) matched += 1;
  }
  return matched === next.length;
}

// DOES THE CUSTOMER SEE THIS PHOTO? `index` is its place in `photosInOrder` (the cover is 0).
// Owner's decision of 2026-12-09: «si subió más de una foto por producto, el resto de fotos
// se ven blurred y el cliente solo puede ver 1 foto», for every product, including those that
// kept two photos from before the plans («También borrosa»). So: without Max only the cover,
// with Max all five.
//
// THE SAME RULE AS THE DATABASE'S, which is the one that counts: `get_shared_product_photos`
// (migration 245) returns the extras whose order number is below `product_photo_cap`, and
// this is what the owner's form blurs. Both count by order, not by the stored position, so a
// removed cover's gap cannot make them disagree. `qa:fotos` checks that they match.
export function isPhotoHiddenFromCustomer(index: number, cap: number): boolean {
  return index >= cap;
}

// What `product_photo_cap` answered, made safe to use: a whole number from 1 to 5. Anything
// else -- null, a string, a failed call -- is the base cap.
export function sanePhotoCap(value: unknown): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isInteger(n)) return BASE_PRODUCT_PHOTOS;
  return Math.min(LEGACY_MAX_PRODUCT_PHOTOS, Math.max(BASE_PRODUCT_PHOTOS, n));
}
