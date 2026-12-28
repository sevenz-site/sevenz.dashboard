"use client";

// ONE SCREEN READ AT A TIME, FOR WHAT THE APP DOES BY ITSELF (2026-12-28, v0.23.1).
//
// Owner's rule that day, after «Mj» (277 clients) saw «Por cobrar $0,00» in production: «Mientras
// "Ventas" carga, más nada carga en paralelo». Every screen of the app reads every client's balance
// on the server, and in v0.23.0 four of them were asked for in the background within a second of
// each other; the database cut them at its 8-second limit.
//
// WHAT COUNTS AS A SCREEN READ: every request the Next router makes for a page's server render
// (navigations, prefetches, `router.refresh()`). They all carry the `_rsc` search param, and they
// all go through `window.fetch` at call time (node_modules/next/dist/client/components/
// segment-cache/fetch.js), so wrapping it here sees every one of them, whoever asked. Server actions
// (POST, no `_rsc`) are not counted.
//
// WHAT WAITS: only the background work, through `runAlone`: the sale's preload, keeping a tab that
// was just left, and LiveSync's refreshes. A tap by the shopkeeper never waits; it is the
// background that steps aside: a job starts only once no screen read is in flight.
//
// ROUTER.PREFETCH SAYS NOTHING WHEN IT IS DONE (it returns void), and a copy that is still fresh is
// answered from Next's cache with no request at all. So after asking, a job watches for a request to
// its path: if one starts within `START_WINDOW_MS` it holds the turn until that request ends; if
// none starts, the turn is released at once.

const START_WINDOW_MS = 400;
// Longest a job may hold the turn: two 8-second database cuts plus the page's one-second retry
// (lib/supabase/read-all.ts), with margin. A request that hangs longer does not freeze the queue.
const MAX_HOLD_MS = 25_000;

let installed = false;
let inFlight = 0;
const quietWaiters = new Set<() => void>();
// Requests started per path, and their ends: what a job watches after asking.
const startListeners = new Set<(path: string, done: Promise<void>) => void>();

function pathOf(input: RequestInfo | URL): URL | null {
  try {
    if (typeof input === "string") return new URL(input, window.location.href);
    if (input instanceof URL) return input;
    return new URL(input.url, window.location.href);
  } catch {
    return null;
  }
}

// WHEN A KEPT COPY IS DROPPED ON PURPOSE. A save (any server action) and a refresh drop the kept
// screens; a prefetcher must not read that as a failed render. Measured 2026-12-28: creating a product
// inside the sale and leaving it dropped the sale's fresh copy a second later, the drop was taken for a
// failure, and the next sale opened with its loading screen.
let lastExpectedDrop = 0;
const EXPECTED_DROP_WINDOW_MS = 15_000;

function isServerAction(init?: RequestInit): boolean {
  const h = init?.headers;
  if (!h) return false;
  if (h instanceof Headers) return h.has("next-action");
  if (Array.isArray(h)) return h.some(([k]) => k.toLowerCase() === "next-action");
  return Object.keys(h).some((k) => k.toLowerCase() === "next-action");
}

// Called before a deliberate refresh (components/dashboard/live-sync.tsx).
export function noteExpectedDrop(): void {
  lastExpectedDrop = Date.now();
}

// Whether a copy dropped now was dropped by a save or a refresh, not by a failed render.
export function dropWasExpected(): boolean {
  return Date.now() - lastExpectedDrop < EXPECTED_DROP_WINDOW_MS;
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = pathOf(input);
    if (isServerAction(init)) lastExpectedDrop = Date.now();
    const isScreenRead = !!url && url.origin === window.location.origin && url.searchParams.has("_rsc");
    const response = original(input, init);
    if (!isScreenRead) return response;
    inFlight += 1;
    let end!: () => void;
    const done = new Promise<void>((resolve) => (end = resolve));
    const settle = () => {
      inFlight = Math.max(0, inFlight - 1);
      end();
      if (inFlight === 0) {
        const waiting = [...quietWaiters];
        quietWaiters.clear();
        waiting.forEach((fn) => fn());
      }
    };
    // The body is what takes the server's time: a read cut at 8 s arrives as a slow body, not a slow
    // status line. So the turn ends when the body has been read, on a clone, never on the original.
    response.then(
      (res) => res.clone().arrayBuffer().then(settle, settle),
      settle,
    );
    startListeners.forEach((fn) => fn(url!.pathname, done));
    return response;
  };
}

// THE PAGE'S OWN FIRST LOAD COUNTS TOO. It is the HTML document, not a fetch, and it streams: the
// app is already interactive (and its idle callback fires) while the screen's balances are still
// being read and streamed in. Measured 2026-12-28 with every read slowed to 3 s: the sale's preload
// started 3 s into Inicio's own read. The document is `complete` only when that stream has ended.
function whenLoaded(): Promise<void> {
  if (document.readyState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(done, MAX_HOLD_MS);
    function done() {
      window.clearTimeout(timer);
      window.removeEventListener("load", done);
      resolve();
    }
    window.addEventListener("load", done);
  });
}

async function whenQuiet(): Promise<void> {
  await whenLoaded();
  if (inFlight === 0) return;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      quietWaiters.delete(go);
      resolve();
    }, MAX_HOLD_MS);
    const go = () => {
      window.clearTimeout(timer);
      resolve();
    };
    quietWaiters.add(go);
  });
}

let queue: Promise<void> = Promise.resolve();

// Runs `ask` when no screen read is in flight and no earlier job is running, then holds the turn
// while the request it caused for `path` runs. `ask` may decide not to ask (the screen changed while
// it waited): it returns false and the turn is released.
export function runAlone(path: string, ask: () => boolean | void): Promise<void> {
  install();
  const job = queue.then(async () => {
    await whenQuiet();
    const seen: { done: Promise<void> | null } = { done: null };
    const listen = (p: string, done: Promise<void>) => {
      if (p === path && !seen.done) seen.done = done;
    };
    startListeners.add(listen);
    try {
      if (ask() === false) return;
      await new Promise((r) => window.setTimeout(r, START_WINDOW_MS));
      if (seen.done) {
        await Promise.race([seen.done, new Promise((r) => window.setTimeout(r, MAX_HOLD_MS))]);
      }
    } finally {
      startListeners.delete(listen);
    }
  });
  queue = job.catch(() => {});
  return queue;
}

// For tests and the header comment's claim: whether a screen read is running right now.
export function screenReadsInFlight(): number {
  return inFlight;
}

// Installed as early as the app shell mounts, so the first navigation is already counted.
export function watchScreenReads(): void {
  install();
}
