import type { ReactNode } from "react";

// EVERYTHING THE CHAT OPENS, OPENS OVER IT (owner's rule of 2026-12-30: «todo se abre dentro del
// chat en sheet, nada saca al usuario del chat»). `hoja` is a parallel slot: a link the assistant
// follows to one of the screens intercepted in `@hoja/` draws that screen in a sheet over the chat,
// which stays mounted underneath with what was being typed. A link inside the sheet to another of
// them stays in the sheet («Sigue en la hoja», his decision that day). Opened by its address (a
// reload, a link from outside) the same screen is the full page, as always: Next only intercepts a
// navigation made from here.
export default function AsistenteLayout({ children, hoja }: { children: ReactNode; hoja: ReactNode }) {
  return (
    <>
      {children}
      {hoja}
    </>
  );
}
