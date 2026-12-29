import type { SupabaseClient } from "@supabase/supabase-js";

// READING A WHOLE RESULT, NOT THE FIRST THOUSAND ROWS (PL-34, PL-35).
//
// The Data API returns at most «Max rows» per request, 1,000 here, and says nothing when it
// cuts: no error, no flag, a plausible short list. On 2026-11-05 that made `qa:saldos` report
// 263 wrong balances that were right, and on 2026-11-06 a production count found a business
// with 1,228 movements whose list scores were computed from a part of them.
//
// THE CALLER ORDERS BY A UNIQUE COLUMN. Paging without a stable order repeats and skips rows,
// which is the same false number by another road.
//
// THE CALLER ASKS FOR `{ count: "exact" }`, and it is what saves a trip: with the total known
// the loop stops at the last row instead of asking for an empty page. Without it the loop
// goes until a page comes back empty. It NEVER stops on a short page: if «Max rows» is ever
// lowered, every page is short and that test would cut again in silence.
//
// IT THROWS, IT DOES NOT RETURN WHAT IT HAS. Half a result is the failure this file exists to
// prevent. What to do with the error is the caller's decision.

export const PAGE_ROWS = 1000;

// A `.in()` travels in the URL: 100 uuids are ~3.7 KB. Hundreds in one request risk a URL the
// gateway refuses, and that failure takes the whole read with it.
export const IDS_PER_BATCH = 100;

type Page<T> = PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
  count?: number | null;
}> & {
  // A Supabase query builder has it; see readAllPagesWithRetry.
  abortSignal?: (signal: AbortSignal) => unknown;
};

// `total`: the number of rows, known some cheaper way, for a read that does not ask for
// `{ count: "exact" }` (see readAllPagesWithRetry). A promise is awaited only after the first page.
export async function readAllPages<T>(
  page: (from: number, to: number) => Page<T>,
  opts: { signal?: AbortSignal; total?: number | Promise<number | null> } = {},
): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const query = page(rows.length, rows.length + PAGE_ROWS - 1);
    if (opts.signal) query.abortSignal?.(opts.signal);
    const { data, error, count } = await query;
    if (error) throw new Error(`lectura por páginas: ${error.message}`);
    const got = data ?? [];
    rows.push(...got);
    if (got.length === 0) return rows;
    const known = typeof count === "number" ? count : await opts.total;
    if (typeof known === "number" && rows.length >= known) return rows;
  }
}

/** The same, for a filter on many ids: batches in parallel, each one read to its end. */
export async function readAllByIds<T>(
  ids: string[],
  page: (batch: string[], from: number, to: number) => Page<T>,
): Promise<T[]> {
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_BATCH) batches.push(ids.slice(i, i + IDS_PER_BATCH));
  const results = await Promise.all(batches.map((batch) => readAllPages<T>((from, to) => page(batch, from, to))));
  return results.flat();
}

// THE SAME, WITH ONE MORE TRY, for the reads a screen cannot draw without (incident of 2026-12-28).
// That day `client_summary` was cut by the database's 8-second limit and Inicio, Clientes and the
// sale drew «Por cobrar $0,00» and no clients, true-looking and false. The owner's answer: those
// three screens must show the clients. So a failed read waits a second and tries once more, and if
// that fails too it THROWS: the screen shows «No pudimos cargar esta pantalla · Reintentar»
// (app/(app)/error.tsx), never an empty list. One retry and not more: every retry is another read
// on a database that may be failing because it is busy.
export async function readAllPagesWithRetry<T>(
  page: (from: number, to: number) => Page<T>,
  opts: { total?: number | Promise<number | null>; waitMs?: number } = {},
): Promise<T[]> {
  try {
    return await readAllPages(page, { total: opts.total });
  } catch {
    const waitMs = opts.waitMs ?? 1000;
    await new Promise((r) => setTimeout(r, waitMs));
    // ITS OWN SIGNAL, OR THE RETRY NEVER LEAVES THE SERVER. Next memoizes a GET `fetch` with the
    // same URL and options for the whole render pass and hands back the first answer, the failed
    // one: measured on 2026-12-28 with the read made to fail, the retry reached no database at
    // all. A signal opts out of that (node_modules/next/dist/docs/…/04-functions/fetch.md,
    // «Memoization»). It never aborts anything.
    return readAllPages(page, { signal: new AbortController().signal, total: opts.total });
  }
}

// HOW MANY ROWS `client_summary` HAS FOR AN OWNER, without asking the view (2026-12-28, v0.23.1).
// `{ count: "exact" }` on the view makes the database compute every client's balance a SECOND
// time just to count them: measured in DEV that day, as the owner of 300 clients, 3.4 s with the
// count and 2.1 s without. The view is one row per client that is neither trashed nor deleted
// (migration 154, `where trashed_at is null and deleted_at is null` over `client_summary_all`,
// itself one row per `clients` row), under the same `clients` policy, so this count is the same
// number: 0.14 s. If it fails, the read still ends, one empty page later.
//
// `flagged`: only the clients marked «mala paga», for the screen that lists them. The view's
// `is_flagged` is `clients.is_flagged` as it stands (migration 154), so the filter is the same.
export async function countSummaryRows(
  supabase: SupabaseClient,
  ownerId: string,
  opts: { flagged?: boolean } = {},
): Promise<number | null> {
  let query = supabase
    .from("clients")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .is("trashed_at", null)
    .is("deleted_at", null);
  if (opts.flagged) query = query.eq("is_flagged", true);
  const { count, error } = await query;
  if (error) {
    console.error("[client_summary] conteo:", error.message);
    return null;
  }
  return count;
}
