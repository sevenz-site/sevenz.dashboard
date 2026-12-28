"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { loadSaleCatalog } from "@/lib/products/sale-catalog";
import { REFILL_TABS, SALE_ROUTE, SESSION_TABS } from "@/lib/live/tabs";

// THE SALE, READY BEFORE IT IS OPENED — owner's rule of 2026-12-22: «Al cargar el app por primera
// vez se debe cargar el flujo de ventas en segundo plano incluso si el usuario no lo abre», and the
// same day, after the first version still showed the loading screen: «debes cargar el flujo
// completo al abrir la aplicación y mantenerlo hasta cerrarla».
//
// Two things, once the screen the shopkeeper opened has painted and the phone is idle:
//   · the WHOLE sale page, server data included (`kind: "full"`): the business, the rate, the
//     promotion and the clients with their balances. A plain `router.prefetch` stopped at the
//     loading boundary (`app/(app)/ventas/loading.tsx`), so «Venta» still showed the skeleton while
//     the server read all of that. Measured on 2026-12-22 against DEV, see `qa/sale-catalog-cache.mjs`.
//   · the whole catalogue into `lib/products/sale-catalog.ts`, so step 1 searches with no round trip.
//
// KEPT UNTIL THE APP CLOSES: a full prefetch lives `staleTimes.static` (30 minutes since 2026-12-27,
// next.config.ts) and a save that calls `revalidatePath` drops it sooner. `onInvalidate` covers the
// second case but NOT the first: measured 2026-12-22, with the old 5-minute life, five and a half
// minutes idle and the sale showed the loading screen again. So it is also asked for every 30 seconds
// while the app is on screen. While the copy is fresh that call is answered from Next's own cache
// with no request; once it is stale, it renders the sale again. A phone in a pocket asks nothing, and
// the next return to the app asks first.
//
// AND AGAIN ON EVERY CHANGE OF SCREEN. Entering the sale swaps the prefetched copy for the visit's
// own, so the second sale showed the loading screen again: measured 2026-12-22, leaving the sale and
// coming back. Asking on each change of screen costs nothing while the copy is fresh (Next answers
// from its cache) and renders it again only when it is not.
//
// ONLY THE PLAIN «/ventas/nueva»: the «Venta» of «Registrar». The doors that carry a client
// (`?cliente=…`) are other URLs and keep their loading screen; each would be a render per client.
//
// THE OTHER TABS TOO, SINCE 2026-12-27 (lib/live/tabs.ts): Inicio, Clientes and Catálogo, asked one
// after another. Reportes was the fourth until 2026-12-28; see below.
// They differ from the sale in one thing, ON PURPOSE:
// after a save drops them they are asked for again only once the device has been QUIET for
// `TABS_REFILL_AFTER_MS`, not at once. Each ask is one render on the server, and a busy counter saves
// every minute: refilling four tabs after every sale would be four renders per sale, Reportes the
// heaviest of all (4 to 10 s on the server, measured that day). Folded, a run of ten sales costs one
// refill. The price: a tab opened in the seconds right after a save loads as it did before, with its
// loading screen. Only the owner's own screens: an employee (PL-52) cannot open them yet.
//
// AFTER IDLE, NOT AT ONCE: the catalogue of a big shop is one large read, and fired with the
// first paint it would compete with the screen the shopkeeper actually opened.
//
// Mounted in the app layout, so it runs on whichever screen the app opens on. Skipped when the
// session cannot see the catalogue (an employee without `catalog.view`, PL-52).
//
// ONE AT A TIME, AND A FAILURE IS NOT ASKED FOR AGAIN AT ONCE, since 2026-12-28 (v0.23.1). That
// day «Mj» (277 clients) saw «Por cobrar $0,00» in production. Inicio, Clientes, the sale and
// Reportes each read every client's balance, they were asked for 400 ms apart, and again after
// every save: the database cut them at its 8-second limit. Now:
//   · the tabs are asked 3 s apart (`TABS_GAP_MS`), so their reads do not land together;
//   · after a save only Inicio and Clientes come back by themselves (`REFILL_TABS`, the owner's
//     choice that day); Catálogo comes back when the app returns to the screen or is visited;
//   · a copy dropped less than a minute after it was asked for is read as a failed render, and
//     waits 30 s, then 60 s, doubling up to 10 minutes, before it is asked for again
//     (`backoffFor`). One that lives its minute resets the wait.
const TABS = SESSION_TABS.filter((t) => t !== SALE_ROUTE);
const REFILL = new Set<string>(REFILL_TABS);
const TABS_GAP_MS = 3000;
const TABS_REFILL_AFTER_MS = 20_000;
const FAILED_IF_DROPPED_WITHIN_MS = 60_000;
const BACKOFF_FIRST_MS = 30_000;
const BACKOFF_MAX_MS = 10 * 60_000;
// The screens whose products come from the copy on the phone, where a change made on another device
// must reach them now (migration 294, components/dashboard/live-sync.tsx).
const USES_CATALOG = [/^\/ventas\/nueva$/, /^\/productos\/ordenes\/[^/]+\/registrar(\/|$)/];

export function SaleCatalogPrefetch({ ownerId, enabled, tabs = false }: { ownerId: string; enabled: boolean; tabs?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const prefetchRef = useRef<((left: string | null) => void) | null>(null);
  const previousPath = useRef<string | null>(null);
  const pathnameRef = useRef(pathname);
  // Products changed on another device while no screen that sells was open.
  const catalogStale = useRef(false);
  useEffect(() => {
    pathnameRef.current = pathname;
    if (enabled && catalogStale.current && USES_CATALOG.some((re) => re.test(pathname))) {
      catalogStale.current = false;
      void loadSaleCatalog(ownerId, { force: true });
    }
  }, [pathname, enabled, ownerId]);
  // Every change of screen outside the sale asks for it again (see the header).
  useEffect(() => {
    prefetchRef.current?.(previousPath.current);
    previousPath.current = pathname;
  }, [pathname]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // Only the latest request's `onInvalidate` renews: every change of screen registers one, and
    // without this each of them would ask again when the copy goes stale.
    const generation = new Map<string, number>();
    // When each route was last asked for, how many of its copies in a row died young, and the
    // timer of one that is waiting out its backoff (see the header).
    const askedAt = new Map<string, number>();
    const failures = new Map<string, number>();
    const waiting = new Map<string, number>();
    const prefetchOne = (href: string, onDropped: () => void) => {
      if (cancelled) return;
      if (document.visibilityState !== "visible") return;
      if (href === pathnameRef.current) return;
      // Waiting out a failure: the 30-second keep-alive and the changes of screen must not cut it short.
      if (waiting.has(href)) return;
      const mine = (generation.get(href) ?? 0) + 1;
      generation.set(href, mine);
      askedAt.set(href, Date.now());
      router.prefetch(href, {
        kind: "full" as PrefetchKind,
        onInvalidate: () => {
          if (mine === generation.get(href)) onDropped();
        },
      });
    };
    // 0 for a copy that lived its minute (a normal save dropped it); otherwise the next step of the
    // backoff, counted per route.
    const backoffFor = (href: string) => {
      const lived = Date.now() - (askedAt.get(href) ?? 0);
      if (lived >= FAILED_IF_DROPPED_WITHIN_MS) {
        failures.set(href, 0);
        return 0;
      }
      const n = (failures.get(href) ?? 0) + 1;
      failures.set(href, n);
      return Math.min(BACKOFF_FIRST_MS * 2 ** (n - 1), BACKOFF_MAX_MS);
    };
    const askLater = (href: string, wait: number, ask: () => void) => {
      window.clearTimeout(waiting.get(href));
      waiting.set(
        href,
        window.setTimeout(() => {
          waiting.delete(href);
          ask();
        }, wait),
      );
    };
    const prefetchSale = () =>
      prefetchOne(SALE_ROUTE, () => {
        const wait = backoffFor(SALE_ROUTE);
        if (wait === 0) prefetchSale();
        else askLater(SALE_ROUTE, wait, prefetchSale);
      });

    // The tabs: asked in order, apart; Inicio and Clientes refilled after a quiet spell.
    const dropped = new Set<string>();
    const timers = new Set<number>();
    let refill: number | undefined;
    let refillWait = TABS_REFILL_AFTER_MS;
    const askTabs = (list: readonly string[]) => {
      if (!tabs) return;
      list.forEach((href, i) => {
        const t = window.setTimeout(() => {
          timers.delete(t);
          dropped.delete(href);
          prefetchOne(href, () => onTabDropped(href));
        }, i * TABS_GAP_MS);
        timers.add(t);
      });
    };
    const onTabDropped = (href: string) => {
      dropped.add(href);
      const failed = backoffFor(href);
      // Catálogo is not refilled after a save (owner, 2026-12-28): it waits for the app to come
      // back to the screen, or for a visit.
      if (!REFILL.has(href)) return;
      refillWait = Math.max(refillWait, TABS_REFILL_AFTER_MS + failed);
      window.clearTimeout(refill);
      refill = window.setTimeout(() => {
        refillWait = TABS_REFILL_AFTER_MS;
        const due = TABS.filter((t) => REFILL.has(t) && dropped.has(t));
        if (due.length) askTabs(due);
      }, refillWait);
    };

    const keepAlive = window.setInterval(() => {
      prefetchSale();
      // The 30-minute life of a kept tab ends with no `onInvalidate`; asking again is free while
      // fresh. Dropped tabs are left to their quiet spell, or to the app's return.
      askTabs(TABS.filter((t) => !dropped.has(t)));
    }, 30_000);
    const run = () => {
      prefetchRef.current = (left) => {
        prefetchSale();
        // THE TAB JUST LEFT, and only that one. A tab is never asked for while it is on screen, and
        // the copy a visit leaves lives 0 s (staleTimes.dynamic, next.config.ts): without this the
        // screen the app opens on (Inicio) is never kept, and a visited tab is fetched with its
        // loading screen on return. Asking every tab on each change instead re-sent requests still
        // in flight, and a quick tap landed on one half-loaded (measured 2026-12-27).
        if (left && (TABS as readonly string[]).includes(left) && !dropped.has(left)) prefetchOne(left, () => onTabDropped(left));
      };
      prefetchSale();
      askTabs(TABS);
      void loadSaleCatalog(ownerId, { force: false });
    };
    // Safari has no requestIdleCallback: a short timer stands in for it.
    const hasIdle = typeof window.requestIdleCallback === "function";
    const handle = hasIdle ? window.requestIdleCallback(run, { timeout: 3000 }) : window.setTimeout(run, 1500);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Hidden for a while, the copy may have gone stale without a call to notice it. Coming back is
      // also when a dropped Catálogo is asked for again.
      prefetchSale();
      dropped.clear();
      askTabs(TABS);
      void loadSaleCatalog(ownerId, { force: false });
    };
    // A change saved on another device (components/dashboard/live-sync.tsx): the products are read
    // again now if a screen that sells is open, or when one is opened.
    const onDataChanged = () => {
      if (USES_CATALOG.some((re) => re.test(pathnameRef.current))) void loadSaleCatalog(ownerId, { force: true });
      else catalogStale.current = true;
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("sevenz:data-changed", onDataChanged);
    return () => {
      cancelled = true;
      prefetchRef.current = null;
      window.clearInterval(keepAlive);
      window.clearTimeout(refill);
      waiting.forEach((t) => window.clearTimeout(t));
      timers.forEach((t) => window.clearTimeout(t));
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("sevenz:data-changed", onDataChanged);
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [ownerId, enabled, tabs, router]);
  return null;
}
