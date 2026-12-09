"use client";

import { MAX_PLAN_PRICE, MaxPlanNotice } from "@/components/dashboard/max-plan-notice";
import type { LayawayWords } from "@/lib/layaways/naming";

// FRAME 1f / 1fw: what a business without the Max plan sees when it reaches for the layaway
// notices -- the box in the payment, or the switch in Mi negocio. The ONLY place this code opens
// that notice from, so both doors say the same.
//
// It is the Max plan's own notice (`MaxPlanNotice`) since the Max branch was merged into dev on
// 2026-12-09 (owner: «Agrega max a dev»). Until then this file drew an interim copy of it; now
// only the words are the layaway's, and the price, the Play Store rule (PL-48), the email in the
// WhatsApp message and the «Max Upsell Viewed» event come from that one component.
export function LayawayNoticesUpsell({
  open,
  onOpenChange,
  words,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  words: LayawayWords;
}) {
  return (
    <MaxPlanNotice
      open={open}
      onOpenChange={onOpenChange}
      feature="layaway"
      title={`Notificaciones de ${words.lower} por WhatsApp`}
      description={
        <>
          <p>Están incluidas en el plan Max, de {MAX_PLAN_PRICE} al mes.</p>
          <p>
            Tu cliente recibe el resumen al {words.verb.toLowerCase()}, el aviso antes de cada
            cuota y el aviso cuando termina de pagar.
          </p>
        </>
      }
    />
  );
}
