"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { AppErrorScreen } from "@/components/app-error-screen";

// WHAT THE OWNER SEES WHEN A SCREEN FAILS TO LOAD (2026-11-15).
//
// Until this file there was no error.tsx anywhere, so a page whose server render
// threw — most often a request that died on weak mobile data — fell through to
// Next's bare default error page, with no way back into the app but closing it.
// This boundary sits under the app layout, so the sidebar and the bottom bar
// stay usable and only the broken screen is replaced.
//
// WHAT IT DOES NOT CATCH: an error in app/(app)/layout.tsx itself. Per Next's
// docs an error.tsx does not wrap the layout of its own segment. Since 2026-12-09
// app/error.tsx and app/global-error.tsx catch that.
//
// SINCE 2026-12-09 THE SCREEN ITSELF LIVES IN components/app-error-screen.tsx, shared
// with those two, and it adds a case that reloads on its own (lib/stale-deployment.ts).
//
// `retry`, not `reset`: in this Next version (16.3) `retry` re-fetches and
// re-renders the segment, which is what a dropped connection needs; `reset`
// only re-renders what the client already has and would fail the same way.
//
// NO FIGMA FRAME YET: the look reuses EmptyState (frame 1499:9618) as-is, but
// this screen needs its own frame and Drive document before it goes to
// production. The message never shows `error.message`: in production Next
// replaces server errors with a generic text plus a digest, and the digest is
// for our logs, not for a shopkeeper.
//
// IT TRIES ONCE BY ITSELF FIRST, since 2026-12-28 (v0.23.1). The tabs are loaded in the background
// and kept (components/dashboard/sale-catalog-prefetch.tsx), and a background load that failed is
// kept too: measured that day with the balances read made to fail, Clientes kept showing this
// screen after the database had recovered. So the first time it appears on a screen it asks for
// that screen again, as «Reintentar» does. At most once a minute per screen: during a real outage
// each try is one more read on a database that may be failing because it is busy.
const AUTO_RETRY_EVERY_MS = 60_000;

export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const pathname = usePathname();
  useEffect(() => {
    const key = `sz:auto-retry:${pathname}`;
    try {
      const last = Number(sessionStorage.getItem(key) ?? 0);
      if (Date.now() - last < AUTO_RETRY_EVERY_MS) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // No sessionStorage (private mode): no automatic try, «Reintentar» is still there.
      return;
    }
    retry();
  }, [pathname, retry]);
  return (
    <div className="flex flex-1 flex-col justify-center py-8">
      <AppErrorScreen error={error} retry={retry} />
    </div>
  );
}
