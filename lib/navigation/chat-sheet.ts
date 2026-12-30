"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

// WHETHER A SCREEN IS OPEN IN THE ASSISTANT'S SHEET (owner's rule of 2026-12-30, see
// `app/(app)/asistente/layout.tsx`). With a sheet up, the address is that screen's (`/productos/x`)
// while what is on display is still the chat. The app's frame (header, bottom bar, floating
// «Registrar», the main area's padding) reads the address to know what to draw, and would draw the
// catalogue's frame around the chat. It reads `useScreenPathname` instead, which answers
// `/asistente` while a sheet is up.

// Counted, not a flag: the sheet of `loading.tsx` and the screen's own unmount and mount in the same
// commit, and a flag set false by the first could land after the second set it true.
let abiertas = 0;
let abierta = false;
const oyentes = new Set<() => void>();

/** One sheet up (`+1`) or gone (`-1`). Called from a layout effect, so the frame changes before paint. */
export function countChatSheet(delta: 1 | -1) {
  abiertas = Math.max(0, abiertas + delta);
  const ahora = abiertas > 0;
  if (ahora === abierta) return;
  abierta = ahora;
  oyentes.forEach((f) => f());
}

export function useChatSheetOpen(): boolean {
  return useSyncExternalStore(
    (f) => {
      oyentes.add(f);
      return () => oyentes.delete(f);
    },
    () => abierta,
    () => false,
  );
}

/** The screen on display: `/asistente` while one of its sheets is up, else the address. */
export function useScreenPathname(): string {
  const pathname = usePathname();
  return useChatSheetOpen() ? "/asistente" : pathname;
}

/**
 * Whether a navigation from here would be intercepted into the chat's sheet: the address is the
 * chat's, or a screen in its sheet. Next decides interception by where the app IS, not by who taps.
 */
export function onChatScreen(): boolean {
  return abierta || window.location.pathname === "/asistente";
}

/**
 * Leaving the chat on purpose (its own back arrow, the side menu at desktop width). Inside the chat a
 * soft navigation to Inicio, Clientes or Reportes would open them in the sheet, which is right for
 * the assistant's buttons and wrong here: the shopkeeper chose to go. A full load is the one way
 * past the interception; it costs the app's first load again (about a second, measured 2026-12-30).
 */
export function leaveChat(href: string, replace = false) {
  if (replace) window.location.replace(href);
  else window.location.assign(href);
}
