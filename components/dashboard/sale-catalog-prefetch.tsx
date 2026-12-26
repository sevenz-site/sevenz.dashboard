"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { loadSaleCatalog } from "@/lib/products/sale-catalog";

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
// KEPT UNTIL THE APP CLOSES: a full prefetch lives `staleTimes.static` (5 minutes by default) and
// a save that calls `revalidatePath` drops it sooner. `onInvalidate` covers the second case but NOT
// the first: measured 2026-12-22, five and a half minutes idle and the sale showed the loading screen
// again. So it is also asked for every 30 seconds while the app is on screen. While the copy is fresh
// that call is answered from Next's own cache with no request; once it is stale, it renders the
// sale again. Net cost: about one render of the sale on the server every 5 minutes while the app is
// open and visible. A phone in a pocket asks nothing, and the next return to the app asks first.
//
// AND AGAIN ON EVERY CHANGE OF SCREEN. Entering the sale swaps the prefetched copy for the visit's
// own, which Next keeps 0 seconds (`staleTimes.dynamic`), so the second sale showed the loading
// screen again: measured 2026-12-22, leaving the sale and coming back. Asking on each change of
// screen costs nothing while the copy is fresh (Next answers from its cache) and renders it again
// only when it is not.
//
// ONLY THE PLAIN «/ventas/nueva»: the «Venta» of «Registrar». The doors that carry a client
// (`?cliente=…`) are other URLs and keep their loading screen; each would be a render per client.
//
// AFTER IDLE, NOT AT ONCE: the catalogue of a big shop is one large read, and fired with the
// first paint it would compete with the screen the shopkeeper actually opened.
//
// Mounted in the app layout, so it runs on whichever screen the app opens on. Skipped when the
// session cannot see the catalogue (an employee without `catalog.view`, PL-52).
const SALE = "/ventas/nueva";

export function SaleCatalogPrefetch({ ownerId, enabled }: { ownerId: string; enabled: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const prefetchRef = useRef<(() => void) | null>(null);
  // Every change of screen outside the sale asks for it again (see the header).
  useEffect(() => {
    if (pathname !== SALE) prefetchRef.current?.();
  }, [pathname]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // Only the latest request's `onInvalidate` renews: every change of screen registers one, and
    // without this each of them would ask again when the copy goes stale.
    let generation = 0;
    const prefetchSale = () => {
      if (cancelled) return;
      if (document.visibilityState !== "visible") return;
      const mine = ++generation;
      router.prefetch(SALE, {
        kind: "full" as PrefetchKind,
        onInvalidate: () => {
          if (mine === generation) prefetchSale();
        },
      });
    };
    const keepAlive = window.setInterval(prefetchSale, 30_000);
    const run = () => {
      prefetchRef.current = prefetchSale;
      prefetchSale();
      void loadSaleCatalog(ownerId, { force: false });
    };
    // Safari has no requestIdleCallback: a short timer stands in for it.
    const hasIdle = typeof window.requestIdleCallback === "function";
    const handle = hasIdle ? window.requestIdleCallback(run, { timeout: 3000 }) : window.setTimeout(run, 1500);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Hidden for a while, the copy may have gone stale without a call to notice it.
      prefetchSale();
      void loadSaleCatalog(ownerId, { force: false });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      prefetchRef.current = null;
      window.clearInterval(keepAlive);
      document.removeEventListener("visibilitychange", onVisible);
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [ownerId, enabled, router]);
  return null;
}
