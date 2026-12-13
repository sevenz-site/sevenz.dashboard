import { after } from "next/server";
import { fetchAndStoreBcvRate } from "@/lib/exchange-rate/fetch-and-store";
import { latestPublishedRate } from "@/lib/exchange-rate/latest-published";

// How old the stored rate may be before a page load refreshes it. The BCV
// publishes once per business day, so this isn't about tracking volatility —
// it's about how long after that publication an owner keeps seeing yesterday's
// number. The Vercel cron can only fire once a day on the Hobby plan, which is
// why the dashboard could sit up to 24h behind while sevenz.site, fetching from
// the visitor's own browser, was current.
const MAX_AGE_MS = 20 * 60 * 1000;

// Whether a stored rate is recent enough to count as confirmed, by the same
// window the refresh below uses. For the public balance page (2026-11-19),
// which shows the rate but never refreshes it: a page anyone can open does not
// get to trigger writes.
export function isFreshFetch(fetchedAt: string | null): boolean {
  return fetchedAt !== null && Date.now() - new Date(fetchedAt).getTime() < MAX_AGE_MS;
}

// Both providers allow themselves 8s, and the fallback runs after the primary
// gives up — up to 16s. That budget is right for the cron, where nobody is
// waiting, and completely wrong here, where an owner is staring at a blank
// dashboard. Past this deadline we render with the stored rate and let the
// fetch finish in the background, so the next load gets the fresh one.
const DEADLINE_MS = 2_500;

// Dedupes within a single serverless instance: without it, every concurrent
// render past the staleness window fires its own fetch. Other instances can
// still overlap — harmless, since each fetch just appends a row and the
// anomaly guard in fetchAndStoreBcvRate decides what counts as official.
let inFlight: Promise<Awaited<ReturnType<typeof fetchAndStoreBcvRate>>> | null = null;

function startFetch() {
  if (inFlight) return inFlight;
  const work = fetchAndStoreBcvRate().finally(() => {
    inFlight = null;
  });
  inFlight = work;
  return work;
}

// Three outcomes, not two. The old signature returned null both for "the
// stored rate is recent enough" and for "we tried and could not reach the
// provider", which are opposite facts: the first means our copy is confirmed
// current, the second means we have no idea. The calculator needs to tell them
// apart before it can say whether a rate older than today is the BCV taking
// the weekend off or our own fetch failing.
//
// Never throws: a rate provider having a bad day must not take the dashboard
// down with it.
export type RateRefresh =
  | { status: "fresh" }
  | { status: "refreshed"; usd: number; eur: number; rateDate: string | null }
  | { status: "unconfirmed" };

// HOW LONG THE CALLER IS WILLING TO WAIT, added 2026-11-15.
//
//   "deadline"    the original behaviour, still the default: wait up to
//                 DEADLINE_MS for the provider. Kept for every path that
//                 STAMPS a rate on money (resolveMovementRateSnapshot, the
//                 sale actions, the flows that end in one), where the rate on
//                 screen and the one recorded should be the same fetch.
//   "background"  for screens that only SHOW the rate: answer at once with the
//                 stored row and let the same fetch run behind the response.
//                 On a phone on a weak connection, up to 2,5 s of a blank
//                 screen on every load past the 20-minute mark was the cost.
//                 The next load gets the fresh rate. Reported as "unconfirmed",
//                 because nothing has confirmed it yet: on a weekend that first
//                 stale load shows «Última actualización» instead of the
//                 «El BCV no publica…» note, and the next one shows the note.
//                 Claiming confirmation here would be the failure rate-status.ts
//                 warns about: hiding a broken fetch behind the weekend note.
export type RefreshWait = "deadline" | "background";

export async function refreshBcvRateIfStale(
  fetchedAt: string | null,
  wait: RefreshWait = "deadline",
): Promise<RateRefresh> {
  if (fetchedAt && Date.now() - new Date(fetchedAt).getTime() < MAX_AGE_MS) {
    return { status: "fresh" };
  }

  let work: ReturnType<typeof startFetch>;
  try {
    work = startFetch();
  } catch {
    return { status: "unconfirmed" };
  }

  if (wait === "background") {
    // The fetch is already running (started above, so it overlaps with the
    // rest of the render); after() only keeps the function alive until it
    // ends. Same fetch, same dedupe, same anomaly guard as the deadline path.
    const logged = work.catch((error) => {
      console.error(
        "[bcv] no pudimos refrescar la tasa:",
        error instanceof Error ? error.message : error,
      );
      return null;
    });
    try {
      after(async () => {
        await logged;
      });
    } catch {
      // after() outside a request scope: nothing to keep alive.
    }
    return { status: "unconfirmed" };
  }

  // Keeps the fetch alive past the response — on Vercel the function can be
  // frozen the moment it returns, which would drop an in-flight request and
  // leave the rate stale forever under the deadline.
  try {
    after(async () => {
      try {
        await work;
      } catch {
        // Already reported below; swallowed so it can't surface as an
        // unhandled rejection after the response is sent.
      }
    });
  } catch {
    // after() outside a request scope — nothing to keep alive, carry on.
  }

  const settled = await Promise.race([
    work.catch((error) => {
      console.error(
        "[bcv] no pudimos refrescar la tasa:",
        error instanceof Error ? error.message : error,
      );
      return null;
    }),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), DEADLINE_MS)),
  ]);

  // needs_review means the fetch jumped more than the anomaly threshold from
  // the last accepted rate. It's recorded for the audit trail but must never
  // become the number a fiado is stamped with, so fall back to what's stored —
  // and report it as unconfirmed, because the provider did publish something
  // we are deliberately not using.
  if (!settled || settled.needs_review) return { status: "unconfirmed" };

  // The latest PUBLISHED rate, not only the one in force (owner's decision of 2026-12-11, see
  // `latest-published.ts`): this fetch never goes through `get_current_bcv_rate()`, which is
  // where everything else gets that rule, so it is applied here with the same function.
  const latest = latestPublishedRate(
    { usd: settled.usd, eur: settled.eur, rateDate: settled.rateDate },
    settled.prevista,
  );
  return { status: "refreshed", usd: latest.usd, eur: latest.eur, rateDate: latest.rateDate };
}
