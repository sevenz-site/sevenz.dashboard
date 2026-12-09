"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { useInPlayStoreApp } from "@/hooks/use-in-play-store-app";
import { SUPPORT_WHATSAPP } from "@/lib/config";
import type { LayawayWords } from "@/lib/layaways/naming";

// FRAME 1f / 1fw: what a business without the Max plan sees when it reaches for the layaway
// notices -- the box in the payment, or the switch in Mi negocio. The ONLY place this code opens
// that notice from, so both doors say the same.
//
// INTERIM, AND IT SAYS SO. The Max plan's notice is one component, `MaxPlanNotice`
// (`components/dashboard/max-plan-notice.tsx`), which already names 1f as one of its uses -- but
// it lives in the branch `claude/max-fotos-por-plan-a8391f`, which its own session merges (owner's
// decision of 2026-12-08, «que lo haga esa sesión»). Until it lands, this draws 1f's copy with the
// same two rules that component keeps: no WhatsApp button inside the Play Store app (PL-48), and
// the account's email inside the message. WHEN THAT BRANCH IS MERGED, this body becomes
// `<MaxPlanNotice title=… description=… feature="layaway_notices" />` and nothing else changes.
const PRICE = "US$29,50";
const BOTON = "h-10 w-full text-base!";

export function LayawayNoticesUpsell({
  open,
  onOpenChange,
  words,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  words: LayawayWords;
}) {
  const { correo } = useCuentaPausada();
  const inPlayStoreApp = useInPlayStoreApp(true);
  const texto = correo
    ? `Hola, mi cuenta ${correo} de Sevenz quiere activar el plan Max.`
    : "Hola, mi cuenta de Sevenz quiere activar el plan Max.";
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="gap-4">
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>Notificaciones de {words.lower} por WhatsApp</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-4 text-sm text-foreground/80">
              <p>Están incluidas en el plan Max, de {PRICE} al mes.</p>
              <p>
                Tu cliente recibe el resumen al {words.verb.toLowerCase()}, el aviso
                antes de cada cuota y el aviso cuando termina de pagar.
              </p>
              {inPlayStoreApp ? <p>Para activarlo, escríbenos desde Soporte en sevenz.site.</p> : null}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-2">
          {inPlayStoreApp ? null : (
            <Button asChild className={BOTON}>
              <a
                href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(texto)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onOpenChange(false)}
              >
                Escríbenos para activarlo
              </a>
            </Button>
          )}
          <AlertDialogCancel className={BOTON}>Ahora no</AlertDialogCancel>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
