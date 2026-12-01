import { Loader2 } from "lucide-react";

// A FULL-SCREEN «Abriendo…» SHOWN THE INSTANT THE PHONE STARTS A NAVIGATION THAT TAKES A WHILE
// (owner's report of 2026-11-28): after «Guardar y vender» on a product created from a scan, the
// sheet closed and Inicio stayed on screen while the sale loaded, «da la sensación de que la app
// no sirve». Measured in dev that day: 6.6 s of Inicio alone between the sheet closing and the
// sale's skeleton.
//
// WHY A ROUTE'S loading.tsx WAS NOT ENOUGH ON ITS OWN: it appears once the server's first answer
// arrives, which on slow data is seconds after the tap. This one is drawn by the phone itself, in
// the same render that closes the sheet, so there is never a moment with nothing new on screen.
// The caller takes it away once the destination route has the screen (its loading.tsx or page).
//
// Above everything of the app, the bottom bar and the floating buttons included (z-40), and the
// Dialogs and Sheets (z-50), so nothing under it can be tapped while it shows.
//
// FULLY OPAQUE, owner's decision of 2026-11-29 («sí, hazlo opaco»). It was 95 % on 2026-11-28 and
// Inicio showed through faintly behind the spinner, which still read as «you are on Inicio».
export function OpeningScreen({ text }: { text: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 bg-background"
    >
      <Loader2 className="size-8 animate-spin text-muted-foreground" aria-hidden="true" />
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  );
}
