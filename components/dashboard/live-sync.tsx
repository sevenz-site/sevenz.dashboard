"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { createSessionlessBrowserClient } from "@/lib/supabase/client";
import { FLOW_ROUTES } from "@/lib/navigation/finished-flows";
import { ORIGIN_COOKIE, cleanOrigin } from "@/lib/live/origin";
import { SALE_ROUTE } from "@/lib/live/tabs";
import { noteExpectedDrop, runAlone, watchScreenReads } from "@/lib/live/one-at-a-time";
import { forgetKeptScreens } from "@/app/(app)/live/actions";

// ═══════════════════════════════════════════════════════════════════════════════════════════
// WHAT ANOTHER DEVICE SAVES SHOWS HERE WITHIN A SECOND OR TWO (migration 294).
//
// Owner's request of 2026-12-27: «las cifras que cambian desde otro aparato deberían verse de
// inmediato sin sacrificar velocidad del sistema». Pedro's abono, registered on the tablet, appears
// on the phone that has the app open without anybody touching it.
//
// HOW. The database broadcasts «changed» on the business's secret channel after every save
// (`mark_change()`); this component listens, confirms with `change_marker()` that the change is real
// and newer than what it has, and refreshes in the background. Nothing the screen shows is thrown
// away first: the old figures stay until the new ones arrive, with no skeleton.
//
// THE FIVE WORST CASES THE OWNER ASKED ABOUT, AND WHERE EACH IS HANDLED:
//   1. iOS kills the socket in the background, or the signal drops: `check()` runs on return to the
//      app, on reconnect, on `online`, and every minute while the app is on screen. A lost broadcast
//      costs at most a minute.
//   2. The mark fails: the trigger never breaks a save (see the migration), and the session's copy
//      of each screen expires after 30 minutes anyway (next.config.ts, staleTimes).
//   3. A refresh in the middle of a sale: inside a flow (FLOW_ROUTES) the open screen is never
//      refreshed by a change. The sale's own products are refreshed by SaleCatalogPrefetch, which
//      warns of a changed price as before.
//   4. Many refreshes: the trigger marks once per transaction, the broadcasts of one save arrive
//      together and are folded into one check (`SETTLE_MS`). Only the screen in front is rendered;
//      the others are only marked, and refresh when they are opened.
//   5. The writer's own echo: the broadcast carries the browser's tag (`sz_origin`); the visible tab
//      of the browser that saved does not render again for it.
//
// TWO MORE, FOUND BY RELEASE ON 2026-12-27, AND NEITHER MAY DEPEND ON THE CHANNEL:
//   6. A save on THIS device. Many actions only `router.refresh()` the screen in front, and the
//      echo can come after the owner has already opened another tab. So the device does not wait for
//      the echo: after any server action that did not revalidate and is not a known read
//      (lib/live/read-actions.ts), it calls `forgetKeptScreens`, which empties the kept copies. The
//      next visit to each tab fetches it again, as before this change.
//   7. A blind device: no token (294 not run, or the layout's read failed), or `change_marker`
//      failing (no access to supabase.co). It cannot know what changed, so every arrival at a screen
//      brings it up to date, until a check succeeds again.
//
// WHY A SECRET CHANNEL AND NOT A SIGNED-IN ONE: the browser has no Supabase session since the owner's
// decision of 2026-12-08 (lib/supabase/cookie-options.ts). The token comes from the server, only to
// this business's pages, and a forged «changed» costs one cheap check and no render.
// ═══════════════════════════════════════════════════════════════════════════════════════════

// A sale is saved in several requests (the sale, its lines, its payments, its fiado), each its own
// transaction and so its own broadcast, a few hundred ms apart. One second of quiet folds them
// into one check and one render.
const SETTLE_MS = 1000;
// Several actions in a row (a sale's, an abono and its receipt) forget the kept screens once.
const FORGET_SETTLE_MS = 300;
const CHECK_EVERY_MS = 60_000;
// A desktop tab left in the background holds a Realtime connection, and the plan counts connections
// (Pro: 500 at once). After this long hidden it lets go, and listens again on return.
const RELEASE_HIDDEN_MS = 2 * 60_000;

const inFlow = (path: string) => Object.values(FLOW_ROUTES).some((re) => re.test(path));
// Screens loaded in the background before their first visit. Only the sale since 2026-12-28
// (lib/live/tabs.ts); a kept tab is visited first, and that visit records what it saw.
const PREFETCHED = new Set<string>([SALE_ROUTE]);

function ensureOrigin(): string {
  const found = cleanOrigin(
    document.cookie
      .split("; ")
      .find((c) => c.startsWith(`${ORIGIN_COOKIE}=`))
      ?.slice(ORIGIN_COOKIE.length + 1),
  );
  if (found) return found;
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ORIGIN_COOKIE}=${fresh}; Path=/; Max-Age=31536000; SameSite=Strict${secure}`;
  return fresh;
}

// The id of the action a request runs, from the header Next sends (`next-action`), whatever shape
// the headers come in.
function actionIdOf(headers: HeadersInit | undefined): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get("next-action");
  if (Array.isArray(headers)) return headers.find(([k]) => k.toLowerCase() === "next-action")?.[1] ?? null;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === "next-action");
  return key ? (headers as Record<string, string>)[key] : null;
}

export function LiveSync({
  token,
  marker,
  readActions,
}: {
  token: string | null;
  marker: number | null;
  readActions: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();

  // Bumped once per confirmed change. A screen whose `seen` is lower shows older data.
  const version = useRef(0);
  const seen = useRef(new Map<string, number>());
  const lastId = useRef<number | null>(null);
  const pathRef = useRef(pathname);
  // Case 7: true while this device cannot tell what changed.
  const blind = useRef(!token);
  // Case 6 inside a flow: forgetting there would refresh the open sale (case 3), so it waits for the
  // owner to leave the flow.
  const forgetLater = useRef(false);

  // Count screen reads from the first one, so background work can step aside (one-at-a-time.ts).
  useEffect(() => watchScreenReads(), []);

  // The server render carries the newest change it already includes. The first one sets where the
  // device starts. A LATER, NEWER one is itself news: the screen it came with is up to date, but the
  // other kept screens are not. Taking it silently, as this did until 2026-12-27, swallowed the
  // change before the check could see it, and a kept Clientes stayed with the old balance.
  useEffect(() => {
    if (marker === null) return;
    if (lastId.current === null) {
      lastId.current = marker;
      return;
    }
    if (marker > lastId.current) {
      lastId.current = marker;
      version.current += 1;
      seen.current.set(pathRef.current, version.current);
      window.dispatchEvent(new Event("sevenz:data-changed"));
    }
  }, [marker]);

  // ARRIVING AT A SCREEN that changed since it was last shown: show the kept copy at once, and
  // bring it up to date behind it.
  useEffect(() => {
    pathRef.current = pathname;
    if (forgetLater.current && !inFlow(pathname)) {
      forgetLater.current = false;
      forgetKeptScreens().catch(() => {
        blind.current = true;
      });
    }
    const known = seen.current.get(pathname) ?? (PREFETCHED.has(pathname) ? 0 : version.current);
    // A flow is never refreshed by this component (case 3); the sale reloads its own products.
    // Behind any screen read already running (lib/live/one-at-a-time.ts, 2026-12-28): the kept copy is
    // on screen meanwhile, so waiting costs the shopkeeper nothing.
    if (known < version.current || (blind.current && !inFlow(pathname))) {
      const path = pathname;
      void runAlone(path, () => {
        if (pathRef.current !== path) return false;
        noteExpectedDrop();
        router.refresh();
      });
    }
    seen.current.set(pathname, version.current);
  }, [pathname, router]);

  useEffect(() => {
    blind.current = !token;
  }, [token]);

  // Held in a ref: the layout hands a new array on every render, and an effect keyed on it would
  // tear the watcher down, and its pending «forget», on each router.refresh().
  const reads = useRef(new Set(readActions));
  useEffect(() => {
    reads.current = new Set(readActions);
  }, [readActions]);

  // CASE 6: watch this device's own server actions. Next sends them through the global `fetch`
  // (next/dist/client/components/segment-cache/fetch.js calls it at call time), so a wrapper sees
  // each one with its id and the response that says whether it revalidated.
  useEffect(() => {
    const original = window.fetch;
    let timer: number | undefined;
    const wrapped: typeof window.fetch = async (input, init) => {
      const res = await original(input, init);
      try {
        const id = actionIdOf(init?.headers);
        if (id && !reads.current.has(id)) {
          // 0 = the action revalidated nothing; then Next keeps every cached screen as it was.
          const revalidated = Number(JSON.parse(res.headers.get("x-action-revalidated") ?? "0")) > 0;
          if (!revalidated) {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
              if (inFlow(pathRef.current)) {
                forgetLater.current = true;
                return;
              }
              forgetKeptScreens().catch(() => {
                // No network now: the arrival rule (case 7) and the 30-minute ceiling remain.
                blind.current = true;
              });
            }, FORGET_SETTLE_MS);
          }
        }
      } catch {
        // Never let this observer break the action it watches.
      }
      return res;
    };
    window.fetch = wrapped;
    return () => {
      window.clearTimeout(timer);
      if (window.fetch === wrapped) window.fetch = original;
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    const myOrigin = ensureOrigin();
    let disposed = false;
    let client: SupabaseClient | null = null;
    let channel: RealtimeChannel | null = null;
    let settle: number | undefined;
    let releaseTimer: number | undefined;
    let checking = false;
    let again = false;

    // A change from another device never refreshes alongside another screen read (owner, 2026-12-28,
    // «Mientras "Ventas" carga, más nada carga en paralelo»): it waits its turn.
    const refreshFront = () => {
      const path = pathRef.current;
      if (document.visibilityState !== "visible") return;
      if (inFlow(path)) return;
      seen.current.set(path, version.current);
      void runAlone(path, () => {
        if (pathRef.current !== path || document.visibilityState !== "visible") {
          // Left before its turn: it refreshes when opened again.
          seen.current.set(path, -1);
          return false;
        }
        noteExpectedDrop();
        router.refresh();
      });
    };

    const applyChange = () => {
      version.current += 1;
      refreshFront();
      // The sale's products: SaleCatalogPrefetch decides whether they are needed now.
      window.dispatchEvent(new Event("sevenz:data-changed"));
    };

    const check = async () => {
      if (disposed) return;
      if (checking) {
        again = true;
        return;
      }
      checking = true;
      try {
        client ??= createSessionlessBrowserClient();
        const { data, error } = await client.rpc("change_marker", { p_token: token });
        if (disposed) return;
        if (error) {
          blind.current = true;
          return;
        }
        blind.current = false;
        if (data === null) {
          // The token names no business any more (rotated when an employee left). The layout
          // hands out the current one.
          router.refresh();
          return;
        }
        const newest = Number(data);
        if (lastId.current === null) lastId.current = newest;
        else if (newest > lastId.current) {
          lastId.current = newest;
          applyChange();
        }
      } finally {
        checking = false;
        if (again && !disposed) {
          again = false;
          void check();
        }
      }
    };

    const scheduleCheck = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => void check(), SETTLE_MS);
    };

    const listen = () => {
      if (channel || disposed) return;
      client ??= createSessionlessBrowserClient();
      channel = client
        .channel(`sz:${token}`)
        .on("broadcast", { event: "changed" }, ({ payload }) => {
          const id = Number((payload as { id?: unknown })?.id);
          const own = (payload as { o?: unknown })?.o === myOrigin;
          if (own && document.visibilityState === "visible" && Number.isFinite(id)) {
            // This tab saved it: the save itself refreshed the screen in front, and case 6 already
            // made the device forget its other kept screens. Nothing to render. The echo must not mark
            // the screen in front as seen: by the time it arrives the owner may be on another tab.
            if (lastId.current === null || id > lastId.current) lastId.current = id;
            return;
          }
          scheduleCheck();
        })
        .subscribe((status) => {
          if (status === "SUBSCRIBED") void check();
        });
    };

    const release = () => {
      if (channel && client) void client.removeChannel(channel);
      channel = null;
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        window.clearTimeout(releaseTimer);
        listen();
        void check();
        // Changes heard while hidden were only counted: bring the screen in front up to date.
        const path = pathRef.current;
        if ((seen.current.get(path) ?? 0) < version.current) refreshFront();
      } else {
        window.clearTimeout(releaseTimer);
        releaseTimer = window.setTimeout(release, RELEASE_HIDDEN_MS);
      }
    };
    const onOnline = () => void check();

    listen();
    // One check at once, without waiting for the socket: a device whose socket never connects and
    // whose `change_marker` fails learns it is blind (case 7) now, not a minute later.
    void check();
    const every = window.setInterval(() => {
      if (document.visibilityState === "visible") void check();
    }, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    return () => {
      disposed = true;
      window.clearTimeout(settle);
      window.clearTimeout(releaseTimer);
      window.clearInterval(every);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      release();
    };
  }, [token, router]);

  return null;
}
