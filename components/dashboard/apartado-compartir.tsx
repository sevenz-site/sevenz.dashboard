"use client";

import { useState } from "react";
import { Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { compartirTransaccion } from "@/components/dashboard/detalle-acciones";
import { layawayWords } from "@/lib/layaways/naming";

// «COMPARTIR» A LAYAWAY (CT-186) -- frames 2, 3, 4 and 18 to 21 draw it, an outlined button with
// the share icon, last in the actions. It waited for stage 6 (the client's link) on the owner's
// decision of 2026-12-04, «a button that leads nowhere is worse than none» (CT-92); stage 6 landed
// on 2026-12-08 and the owner asked for it that day.
//
// ONE COMPONENT FOR THE TWO SCREENS that draw it -- the success screen and the detail -- so they
// cannot send two different messages. Since 2026-12-11 the detail shares from its ⋮ menu instead
// of a button (see `shareLayaway`), and this button is the success screen's only.
//
// WHERE THE LINK GOES: to this layaway's own page on the client's link, `/s/<token>/a/<id>`, not
// to the top of the link. It is the precedent of every other «Compartir» since 2026-10-30
// (`compartirTransaccion`): whoever opens it lands on what they were told about, not on a page
// where they have to look for it. The message names it the same way the page does: «aquí está el
// detalle de tu apartado APXK482».
export type LayawayToShare = {
  layawayId: string;
  code: string | null;
  clientId: string;
  clientName: string;
  country: string | null;
};

// THE SHARING ITSELF, apart from the button, since 2026-12-11: the detail now shares from its ⋮
// menu (owner's request of that day) and the success screen from this button. One function, so
// the two cannot send two different messages.
export async function shareLayaway({ layawayId, code, clientId, clientName, country }: LayawayToShare) {
  await compartirTransaccion(
    { clientName, transactionCode: code, enlace: { de: "dueño", clientId }, noun: layawayWords(country).lower },
    `a/${layawayId}`,
  );
}

export function CompartirApartado({
  // The success screen draws it like the transaction's «Compartir» (owner, 2026-12-11).
  className = "h-10 w-full text-base",
  iconClassName = "size-4",
  ...layaway
}: LayawayToShare & { className?: string; iconClassName?: string }) {
  const [busy, setBusy] = useState(false);

  async function share() {
    setBusy(true);
    try {
      await shareLayaway(layaway);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="outline" className={className} disabled={busy} onClick={() => void share()}>
      <Share2 className={iconClassName} aria-hidden />
      Compartir
    </Button>
  );
}
