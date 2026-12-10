"use client";

import { useEffect } from "react";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/dashboard/empty-state";
import { isFixedByReload, reloadOnce } from "@/lib/stale-deployment";

// THE ONE ERROR SCREEN OF THE APP (2026-12-09), mounted by the three boundaries:
// app/(app)/error.tsx inside the owner's screens, app/error.tsx for the pages outside them
// (sign-in, sign-up, the customer's /s/ and /c/ links), and app/global-error.tsx when the root
// layout itself fails. One component so the three can never say different things.
//
// TWO CASES:
//
// - «Un momento»: the page on screen and the server disagree, because a new version went out or
//   because the sign-in screen was showing with the session already open (lib/stale-deployment.ts).
//   It reloads by itself, once; the button is there for when the guard has already spent that
//   reload. «Reintentar» would not help here: retry re-renders with the same old page code.
//   The copy names neither cause: the owner's own case was the second one, where nothing was
//   updated, so «Sevenz se actualizó» would have been false.
// - Anything else keeps the screen app/(app)/error.tsx has shown since 2026-11-15:
//   «No pudimos cargar esta pantalla», «Revisa tu conexión», «Reintentar».
//
// The message never shows `error.message`: in production a server error arrives as a generic
// text plus a digest, which is for the logs, not for a shopkeeper.
//
// NO FIGMA FRAME YET: the look reuses EmptyState (frame 1499:9618) as the old screen did. This
// screen needs its frame and Drive document before it goes to production.
export function AppErrorScreen({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const fixedByReload = isFixedByReload(error);

  useEffect(() => {
    console.error(error);
    if (fixedByReload) reloadOnce();
  }, [error, fixedByReload]);

  if (fixedByReload) {
    return (
      <EmptyState title="Un momento" subtitle="Estamos cargando Sevenz de nuevo.">
        <Button
          type="button"
          className="h-10 w-full text-base font-semibold"
          onClick={() => window.location.reload()}
        >
          <RotateCw className="size-5" /> Cargar de nuevo
        </Button>
      </EmptyState>
    );
  }

  return (
    <EmptyState title="No pudimos cargar esta pantalla" subtitle="Revisa tu conexión.">
      <Button type="button" className="h-10 w-full text-base font-semibold" onClick={() => retry()}>
        <RotateCw className="size-5" /> Reintentar
      </Button>
    </EmptyState>
  );
}
