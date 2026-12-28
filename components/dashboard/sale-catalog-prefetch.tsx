"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { loadSaleCatalog } from "@/lib/products/sale-catalog";
import { KEPT_AFTER_VISIT, SALE_ROUTE } from "@/lib/live/tabs";
import { dropWasExpected, runAlone } from "@/lib/live/one-at-a-time";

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
// minutes idle and the sale showed the loading screen again. So every 30 seconds while the app is on
// screen it checks the copy's age, and asks for it again a minute before it would expire. Until
// 2026-12-28 it asked every 30 seconds and let Next answer from its cache while fresh; since every ask
// now waits its turn (see below), an ask that is known to be a no-op is not made. A phone in a pocket
// asks nothing, and the next return to the app asks first.
//
// AND AGAIN ON LEAVING THE SALE. Entering the sale swaps the prefetched copy for the visit's own, so
// the second sale showed the loading screen again: measured 2026-12-22, leaving the sale and coming
// back. Other changes of screen ask only if the copy is old or missing.
//
// ONLY THE PLAIN «/ventas/nueva»: the «Venta» of «Registrar». The doors that carry a client
// (`?cliente=…`) are other URLs and keep their loading screen; each would be a render per client.
//
// THE OTHER TABS: KEPT AFTER THEIR FIRST VISIT, NEVER LOADED BY THEMSELVES (2026-12-28, v0.23.1).
// From 2026-12-27 Inicio, Clientes, Catálogo and Reportes were asked for here at open, one after
// another, and again after every save. That day «Mj» (277 clients) saw «Por cobrar $0,00» in
// production: each of those renders read every client's balance, and the database cut them at its
// 8-second limit. The owner's decision (lib/live/tabs.ts): only the sale loads at open; a tab loads
// when it is opened, and is kept from then on. To keep it, it is asked for once in the background
// when the shopkeeper LEAVES it: the copy a visit leaves lives 0 s (staleTimes.dynamic,
// next.config.ts), and the prefetched one 30 minutes. A save that drops it does not bring it back:
// the next visit loads it.
//
// ONE SCREEN READ AT A TIME (lib/live/one-at-a-time.ts): every ask made here waits until no screen
// read is running, and holds the turn while its own runs. Owner, the same day: «Mientras "Ventas"
// carga, más nada carga en paralelo». The catalogue's read waits for the sale's.
//
// A FAILURE IS NEVER ASKED FOR AGAIN BY ITSELF (owner's condition, same day). A sale copy dropped
// less than a minute after it was asked for, with no save or refresh just before
// (`dropWasExpected`), is read as a failed render: it is not asked for again
// until the shopkeeper does something (leaves the sale, comes back to the app). A failed render
// that was kept is never shown as data: the page throws and `app/(app)/error.tsx` asks again.
const KEPT = new Set<string>(KEPT_AFTER_VISIT);
const FAILED_IF_DROPPED_WITHIN_MS = 60_000;
// A kept copy lives `staleTimes.static` (1800 s, next.config.ts). Asked again a minute before it
// ends, so the sale is never found expired; asking while it is fresh would only queue a no-op.
const RENEW_AFTER_MS = 29 * 60_000;
const KEEP_ALIVE_MS = 30_000;
// The screens whose products come from the copy on the phone, where a change made on another device
// must reach them now (migration 294, components/dashboard/live-sync.tsx).
const USES_CATALOG = [/^\/ventas\/nueva$/, /^\/productos\/ordenes\/[^/]+\/registrar(\/|$)/];

export function SaleCatalogPrefetch({ ownerId, enabled, tabs = false }: { ownerId: string; enabled: boolean; tabs?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const onLeaveRef = useRef<((left: string | null) => void) | null>(null);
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
  useEffect(() => {
    onLeaveRef.current?.(previousPath.current);
    previousPath.current = pathname;
  }, [pathname]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // Only the latest request's `onInvalidate` counts: an older one firing must not renew.
    const generation = new Map<string, number>();
    let saleAskedAt = 0;
    // The sale's copy is believed present and fresh until this time.
    let saleFreshUntil = 0;
    // A failed sale render: nothing asks for it again until the shopkeeper does something.
    let salePaused = false;
    let saleQueued = false;

    const prefetch = (href: string, onDropped?: () => void) =>
      runAlone(href, () => {
        if (cancelled || document.visibilityState !== "visible") return false;
        // On screen now: its own render is the copy, a prefetch would only duplicate it.
        if (href === pathnameRef.current) return false;
        const mine = (generation.get(href) ?? 0) + 1;
        generation.set(href, mine);
        router.prefetch(href, {
          kind: "full" as PrefetchKind,
          onInvalidate: () => {
            if (mine === generation.get(href)) onDropped?.();
          },
        });
      });

    const askSale = (force = false) => {
      if (cancelled || saleQueued || salePaused) return;
      if (!force && Date.now() < saleFreshUntil) return;
      saleQueued = true;
      void prefetch(SALE_ROUTE, () => {
        saleFreshUntil = 0;
        // Dropped by a save or a refresh, however soon: asked again. Only an unexplained early drop is
        // read as a failure.
        if (!dropWasExpected() && Date.now() - saleAskedAt < FAILED_IF_DROPPED_WITHIN_MS) {
          salePaused = true;
          return;
        }
        // A save dropped it: the sale is kept, so it is asked for again (behind any running read).
        askSale(true);
      }).then(() => {
        saleQueued = false;
        saleAskedAt = Date.now();
        saleFreshUntil = saleAskedAt + RENEW_AFTER_MS;
      });
    };
    // The catalogue's read runs after the sale's, never alongside it.
    const loadCatalog = (force: boolean) =>
      void runAlone("", () => {
        void loadSaleCatalog(ownerId, { force });
        return false;
      });

    const keepAlive = window.setInterval(() => askSale(), KEEP_ALIVE_MS);
    const run = () => {
      onLeaveRef.current = (left) => {
        if (!left) return;
        // A change of screen is the shopkeeper doing something: a failed sale may be asked again,
        // once per tap, never on a timer.
        salePaused = false;
        // Entering the sale swapped its kept copy for the visit's own (0 s): leaving it, ask again.
        if (left === SALE_ROUTE) {
          saleFreshUntil = 0;
          askSale(true);
          return;
        }
        // THE TAB JUST LEFT, kept for its next visit (see the header). Only the owner's own screens:
        // an employee (PL-52) cannot open them yet.
        if (tabs && KEPT.has(left)) void prefetch(left);
        askSale();
      };
      askSale(true);
      loadCatalog(false);
    };
    // Safari has no requestIdleCallback: a short timer stands in for it.
    const hasIdle = typeof window.requestIdleCallback === "function";
    const handle = hasIdle ? window.requestIdleCallback(run, { timeout: 3000 }) : window.setTimeout(run, 1500);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Coming back to the app is the shopkeeper doing something: a failed sale may be asked again.
      salePaused = false;
      askSale();
      loadCatalog(false);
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
      onLeaveRef.current = null;
      window.clearInterval(keepAlive);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("sevenz:data-changed", onDataChanged);
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [ownerId, enabled, tabs, router]);
  return null;
}
