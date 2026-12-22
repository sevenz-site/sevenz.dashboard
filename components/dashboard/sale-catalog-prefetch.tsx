"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { loadSaleCatalog } from "@/lib/products/sale-catalog";

// THE SALE, READY BEFORE IT IS OPENED — owner's rule of 2026-12-22: «Al cargar el app por primera
// vez se debe cargar el flujo de ventas en segundo plano incluso si el usuario no lo abre».
//
// Two things, once the screen the shopkeeper opened has painted and the phone is idle:
//   · the sale's code and its loading shell (`router.prefetch`), so «Registrar» does not wait to
//     download the wizard;
//   · the whole catalogue into `lib/products/sale-catalog.ts`, so step 1 draws its products and
//     searches them with no round trip.
//
// AFTER IDLE, NOT AT ONCE: the catalogue of a big shop is one large read, and fired with the
// first paint it would compete with the screen the shopkeeper actually opened. Returning to the
// app later asks again (at most once a minute), so a price changed on another device arrives.
//
// Mounted in the app layout, so it runs on whichever screen the app opens on. Skipped when the
// session cannot see the catalogue (an employee without `catalog.view`, PL-52).
export function SaleCatalogPrefetch({ ownerId, enabled }: { ownerId: string; enabled: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    const run = () => {
      router.prefetch("/ventas/nueva");
      void loadSaleCatalog(ownerId, { force: false });
    };
    // Safari has no requestIdleCallback: a short timer stands in for it.
    const hasIdle = typeof window.requestIdleCallback === "function";
    const handle = hasIdle ? window.requestIdleCallback(run, { timeout: 3000 }) : window.setTimeout(run, 1500);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadSaleCatalog(ownerId, { force: false });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [ownerId, enabled, router]);
  return null;
}
