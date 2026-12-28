"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";

// THE ASSISTANT'S FLOATING BUTTON (MS-58, D54 and D57), only on Inicio. The owner's frame
// «Floating Action Button» `2841:39597`, inside his «Inicio» `2841:39474`: a 48px circle, a
// top-to-bottom gradient from #A908B1 to #0024A8, the sparkles glyph in #DADADA, right-aligned
// with «Registrar» and 16px above it. Read through the desktop bridge on 2026-12-28.
//
// WHERE IT SITS, and why it is two positions:
// - PHONE: in the spot the floating scan button had on Inicio. That button moved to the header
//   next to Notificaciones, on Inicio only (D56, owner: «el scaner sube a la cabecera en solo
//   en las pantallas de inicio, en el resto de las pantallas queda igual flotante donde
//   está»). Without that, with «Trabajar con códigos de barras» on, the two would stack.
// - COMPUTER: bottom right (D57, «Abajo a la derecha igual que teléfono»). There is no floating
//   «Registrar» or scanner there, so nothing to stack against.
//
// WHAT IT COVERS, measured on 2026-12-28 and accepted by the owner. Phone: the corner of the
// «Pedidos» card, a single link, the same spot the 56px scanner already covered. Computer, at
// 1280x800 with the page at rest: «Compartir saldo» and «Recordar por WhatsApp» of the client
// row that lands at the window's bottom edge; scrolling clears them. Offered a 72px gutter on
// the right of Inicio's table so nothing sits under it, he chose «Déjalo así». Ask him before
// reopening it.
//
// IT IS RENDERED BY `MobileNavBar`, not by the Inicio page, so every reason that bar steps
// aside (a dialog open, the keyboard up, a search with focus) hides this button too.
//
// `?volver=inicio`: the assistant's back arrow returns to Inicio (`lib/assistant-origin.ts`).
export function AssistantFab({ className }: { className?: string }) {
  return (
    <Link
      href="/asistente?volver=inicio"
      aria-label="Abrir el asistente"
      className={cn(
        "fixed z-40 flex size-12 items-center justify-center rounded-full bg-gradient-to-b from-[#A908B1] to-[#0024A8] shadow-lg",
        "outline-none focus-visible:ring-3 focus-visible:ring-ring",
        className,
      )}
    >
      <AssistantGlyph />
    </Link>
  );
}

// The frame's own glyph, exported from Figma as SVG and kept as drawn (not lucide's Sparkles,
// which is a different shape). Its 20px box sits at (12, 14) of the 48px button, so the viewBox
// is that box and the circle centres it.
function AssistantGlyph() {
  return (
    <svg width="24" height="24" viewBox="12 12 24 24" fill="none" aria-hidden="true">
      <circle cx="16.1615" cy="31.6126" r="1.388" stroke="#DADADA" strokeWidth="2" />
      <path
        d="M24.9258 14C24.9258 18.5581 28.6214 22.2527 33.1797 22.2529V24.2529C28.6215 24.2531 24.926 27.948 24.9258 32.5059H22.9258L22.915 32.0811C22.6939 27.7204 19.0877 24.2531 14.6719 24.2529V22.2529C19.2302 22.2528 22.9258 18.5581 22.9258 14H24.9258ZM23.9258 18.4189C22.9155 20.5306 21.2043 22.2424 19.0928 23.2529C21.204 24.2634 22.9154 25.9746 23.9258 28.0859C24.936 25.9749 26.6469 24.2635 28.7578 23.2529C26.6466 22.2423 24.9359 20.5303 23.9258 18.4189Z"
        fill="#DADADA"
      />
      <path
        d="M32.9824 14C32.9824 14.6841 33.5375 15.2383 34.2217 15.2383V17.2393C33.5377 17.2393 32.9828 17.7938 32.9824 18.4775H30.9814C30.9811 17.7938 30.4262 17.2393 29.7422 17.2393V15.2383C30.4264 15.2383 30.9814 14.6841 30.9814 14H32.9824Z"
        fill="#DADADA"
      />
    </svg>
  );
}
