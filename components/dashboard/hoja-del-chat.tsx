"use client";

import { useCallback, useEffect, useLayoutEffect, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { XIcon } from "lucide-react";
import { countChatSheet } from "@/lib/navigation/chat-sheet";

// THE SHEET A SCREEN OPENS IN FROM THE ASSISTANT (owner's rule of 2026-12-30: «todo se abre dentro
// del chat en sheet, nada saca al usuario del chat»; `app/(app)/asistente/layout.tsx`).
//
// Each screen inside it is its own history entry, so the phone's back goes back one screen and,
// from the first, to the chat. × closes all of them at once: every entry of the sheet carries its
// step number in `history.state`, and × goes back that many plus one. If the mark is lost (Next
// rewrites the entry's state on some updates), × goes to the chat by address instead.
//
// THE SCREEN'S OWN FIXED PARTS STAY IN THE SHEET. `transform` makes the sheet the containing block
// of anything `position: fixed` inside it: the product form's bottom bar sits at the sheet's foot,
// at both widths, instead of across the whole window.
//
// z-[45]: over the chat and the app's frame (z-40 and below), under the dialogs a screen opens
// from inside the sheet (z-50, portalled to the body), which would otherwise draw behind it.

const PASO = "sevenzHojaPaso";
let mayor = -1;

function pasoActual(): number | null {
  const v = (window.history.state as Record<string, unknown> | null)?.[PASO];
  return typeof v === "number" ? v : null;
}

export function HojaDelChat({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const busqueda = useSearchParams().toString();

  useLayoutEffect(() => {
    countChatSheet(1);
    return () => {
      countChatSheet(-1);
      // Whether another sheet took its place in the same commit is known a tick later.
      window.setTimeout(() => {
        if (!document.querySelector("[data-hoja-del-chat]")) mayor = -1;
      }, 0);
    };
  }, []);

  // Each new screen in the sheet takes the next step number; one revisited (back) keeps its own.
  useEffect(() => {
    let n = pasoActual();
    if (n == null) {
      n = mayor + 1;
      window.history.replaceState({ ...(window.history.state as object | null), [PASO]: n }, "");
    }
    mayor = Math.max(mayor, n);
  }, [pathname, busqueda]);

  const cerrar = useCallback(() => {
    const n = pasoActual();
    if (n != null) window.history.go(-(n + 1));
    else router.push("/asistente");
  }, [router]);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[role=dialog][data-state=open], [role=alertdialog][data-state=open]")) cerrar();
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [cerrar]);

  return (
    <div
      className="fixed inset-0 z-[45] flex flex-col justify-end bg-black/40"
      data-hoja-del-chat
      onClick={(e) => e.target === e.currentTarget && cerrar()}
      // A screen's own «<» back to the assistant (`?volver=asistente`) closes the sheet the way × does.
      // Followed as a link it would push the chat again on top of the sheet's entries, and the phone's
      // back from the chat would reopen the sheet.
      onClickCapture={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        const href = a?.getAttribute("href");
        if (!href || !/^\/asistente(\?|$)/.test(href) || e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
        cerrar();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Pantalla abierta desde el asistente"
        className="relative flex h-[92svh] w-full flex-col overflow-hidden rounded-t-xl bg-background shadow-xl md:mx-auto md:max-w-2xl"
        style={{ transform: "translateZ(0)" }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
          <span aria-hidden className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/30" />
          <button
            type="button"
            onClick={cerrar}
            aria-label="Cerrar y volver al chat"
            className="absolute right-2 top-1 inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
          >
            <XIcon className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-4">{children}</div>
      </div>
    </div>
  );
}
