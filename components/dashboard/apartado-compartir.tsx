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
// cannot send two different messages.
//
// WHERE THE LINK GOES: to this layaway's own page on the client's link, `/s/<token>/a/<id>`, not
// to the top of the link. It is the precedent of every other «Compartir» since 2026-10-30
// (`compartirTransaccion`): whoever opens it lands on what they were told about, not on a page
// where they have to look for it. The message names it the same way the page does: «aquí está el
// detalle de tu apartado APXK482».
export function CompartirApartado({
  layawayId,
  code,
  clientId,
  clientName,
  country,
}: {
  layawayId: string;
  code: string | null;
  clientId: string;
  clientName: string;
  country: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const words = layawayWords(country);

  async function share() {
    setBusy(true);
    try {
      await compartirTransaccion(
        { clientName, transactionCode: code, enlace: { de: "dueño", clientId }, noun: words.lower },
        `a/${layawayId}`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="outline" className="h-10 w-full text-base" disabled={busy} onClick={() => void share()}>
      <Share2 className="size-4" aria-hidden />
      Compartir
    </Button>
  );
}
