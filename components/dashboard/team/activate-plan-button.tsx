"use client";

import { Button } from "@/components/ui/button";
import { useCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import { useInPlayStoreApp } from "@/hooks/use-in-play-store-app";
import { SUPPORT_WHATSAPP } from "@/lib/config";

// «Escríbenos para activarlo» on a plan with no team (frames 1b and 9d): the
// same WhatsApp door as the Max notice, with a message about a team instead of
// about Max, since Pro is enough for 2 people. In the Play Store app, the same
// sentence the Max notice shows there.
export function ActivatePlanButton({ className }: { className?: string }) {
  const { correo } = useCuentaPausada();
  const inPlayStoreApp = useInPlayStoreApp(true);
  if (inPlayStoreApp) {
    return (
      <p className="text-sm font-medium text-foreground">Para activarlo, escríbenos desde Soporte en sevenz.site.</p>
    );
  }
  const text = correo
    ? `Hola, mi cuenta ${correo} de Sevenz quiere activar un plan con equipo.`
    : "Hola, mi cuenta de Sevenz quiere activar un plan con equipo.";
  return (
    <Button asChild className={className}>
      <a href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
        Escríbenos para activarlo
      </a>
    </Button>
  );
}
