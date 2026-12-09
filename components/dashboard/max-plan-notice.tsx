"use client";

import { useEffect, useRef, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { useInPlayStoreApp } from "@/hooks/use-in-play-store-app";
import { track } from "@/lib/mixpanel";
import { SUPPORT_WHATSAPP } from "@/lib/config";
import type { MaxUpsellFeature } from "@/lib/analytics/events";

// THE MAX PLAN NOTICE: what a business below Max sees when it reaches for something only
// Max includes. One component for every such limit, so the price and the way to ask for
// the plan cannot drift between them -- the photos today (owner's decisions of 2026-12-03),
// the layaway notices (frames 1f / 1fw) when that flow is built.
//
// THE LAYOUT IS 1f / 1fw's (section «Apartado / Plan separe · CT-186»): a centred card,
// the title, and the two buttons stacked at full width, the filled one first -- on the
// phone and on the web alike, as both frames draw it.
//
// THE PRICE IS WRITTEN, NOT READ from `plans.precio_usd`: the owner's rule is that the
// sentence changes when the price changes (../docs/PLANES-Y-CUENTAS-PLAN.md), and the
// catalogue price will rise to 39 for new customers while founders keep 29.50 -- reading it
// would quote a founder the wrong price. Dollars in Colombia too (owner, 2026-12-02).
export const MAX_PLAN_PRICE = "US$29,50";

// INSIDE THE PLAY STORE APP THERE IS NO WHATSAPP BUTTON. Google's payments policy forbids
// any button or link there that leads to paying outside Google Play (PL-48), and «Escríbenos
// para activarlo» is exactly that. The same answer as the paused account
// (`cuenta-pausada.tsx`, approved 2026-11-20): a sentence with no link, and one button.
// Owner's decision of 2026-12-03, «Como la cuenta pausada».
const EN_LA_TIENDA = "Para activarlo, escríbenos desde Soporte en sevenz.site.";

// The account's email goes inside the message, as in the paused account: the business is
// looked up by email in /admin, and without it the first reply is always «¿con qué correo
// entras?».
// 1f's buttons: 40 tall, full width, 16px medium. The size is marked important because
// AlertDialogCancel hands its classes to Radix through a Slot, which joins them to the
// button's own instead of replacing them, and the button's smaller size won.
const BOTON = "h-10 w-full text-base!";

function enlaceDeWhatsapp(correo: string | null): string {
  const texto = correo
    ? `Hola, mi cuenta ${correo} de Sevenz quiere activar el plan Max.`
    : "Hola, mi cuenta de Sevenz quiere activar el plan Max.";
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(texto)}`;
}

export function MaxPlanNotice({
  open,
  onOpenChange,
  title,
  description,
  feature,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  // Optional: the photos notice has none (owner, 2026-12-03: «Tu frase como título»). The
  // layaway one (1f) has two paragraphs, so it may be nodes; a plain string keeps the single
  // paragraph it always rendered.
  description?: ReactNode;
  feature: MaxUpsellFeature;
}) {
  const { correo } = useCuentaPausada();
  // `true` on the server: the store app must never render the WhatsApp button, not even
  // for the instant before hydration.
  const inPlayStoreApp = useInPlayStoreApp(true);

  // ONCE PER OPENING, not per render: the ref is cleared when it closes, so opening it
  // again counts again -- that is a second attempt, and the question counts attempts.
  // `store_app` says whether it was seen inside the Play Store app, where the notice has no
  // WhatsApp button: without it, those views would read as people who chose not to write.
  // Added unasked and approved by the owner on 2026-12-03.
  const contado = useRef(false);
  useEffect(() => {
    if (!open) {
      contado.current = false;
      return;
    }
    if (contado.current) return;
    contado.current = true;
    track("Max Upsell Viewed", { feature, store_app: inPlayStoreApp });
  }, [open, feature, inPlayStoreApp]);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {/* 1f / 1fw measured: 343 wide on a 375 phone (16 each side), 440 on the web. The
          widths carry the same data-size condition as the base component's own widths;
          without it the base ones win, and it rendered 384 wide until 2026-12-03. */}
      <AlertDialogContent className="gap-4 p-6 data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-[440px]">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle className="text-lg font-semibold">{title}</AlertDialogTitle>
          {typeof description === "string" ? (
            <AlertDialogDescription>{description}</AlertDialogDescription>
          ) : description ? (
            // 1f draws both paragraphs across the card's full width, in the body's dark grey.
            // The base description balances its lines (`text-balance`), which on the phone
            // broke «Están incluidas en el plan / Max…» halfway across; measured 2026-12-09.
            // The colour is marked important for the same reason as BOTON: through `asChild`
            // the base's muted colour is joined to this one instead of replaced, and won.
            <AlertDialogDescription asChild>
              <div className="flex w-full flex-col gap-4 text-pretty text-foreground/80!">
                {description}
              </div>
            </AlertDialogDescription>
          ) : null}
          {inPlayStoreApp ? (
            <p className="text-sm font-medium text-foreground">{EN_LA_TIENDA}</p>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter className="m-0 flex-col gap-2 rounded-none border-0 bg-transparent p-0 sm:flex-col">
          {inPlayStoreApp ? (
            <AlertDialogCancel variant="default" className={BOTON}>
              Entendido
            </AlertDialogCancel>
          ) : (
            <>
              <Button asChild className={BOTON}>
                <a
                  href={enlaceDeWhatsapp(correo)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    track("Max Upsell Contact Tapped", { feature });
                    onOpenChange(false);
                  }}
                >
                  Escríbenos para activarlo
                </a>
              </Button>
              <AlertDialogCancel className={BOTON}>Ahora no</AlertDialogCancel>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
