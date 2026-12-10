"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { LayawayNoticesUpsell } from "@/components/dashboard/layaway-notices-upsell";
import { cambiarAvisosDeApartado, leerAvisosDeApartado } from "@/app/(app)/apartados/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { layawayNoticesBox, type LayawayNoticesSetting } from "@/lib/layaways/notices-setting";
import type { LayawayWords } from "@/lib/layaways/naming";

// THE LAYAWAY NOTICES IN THE PAYMENT, under «Si el cliente cancela» (frames 1d, 1e, 1f, 1g).
// Which of the four it draws is `layawayNoticesBox`'s call, not this file's.
//
// IT READS ITS OWN STATE ON MOUNT instead of taking it as a prop: the payment is drawn by two
// screens (the sale's step 4 and the catalogue order's pay step), and both would have to fetch
// the same three rows to pass them down. Until the answer arrives it draws nothing -- the frame's
// screen minus one notice, not a wrong one.
//
// The box writes the same switch as Mi negocio, at once (frame 1g: «Es el mismo interruptor que
// el de Mi negocio»), not when the layaway is saved: it is the business's setting, not this
// layaway's.
const AVISO = "flex flex-col gap-1 rounded-lg bg-emerald-50 p-3 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400";
const QUE_LLEGA = (words: LayawayWords) =>
  `Tu cliente recibe el resumen al ${words.verb.toLowerCase()}, el aviso antes de cada cuota y el aviso cuando termina de pagar.`;

export function LayawayNoticesBox({ words }: { words: LayawayWords }) {
  const [setting, setSetting] = useState<LayawayNoticesSetting | null>(null);
  const [upsell, setUpsell] = useState(false);
  const [saving, startSaving] = useTransition();

  useEffect(() => {
    let vivo = true;
    leerAvisosDeApartado()
      .then((s) => {
        if (vivo) setSetting(s);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);

  const box = layawayNoticesBox(setting);
  if (!box || !setting) return null;

  if (box === "active" || box === "trial") {
    return (
      <div className={AVISO}>
        <p className="text-sm font-medium">
          {box === "active"
            ? `Ya tienes activas las notificaciones de ${words.lower} vía WhatsApp.`
            : `Tienes activas las notificaciones de ${words.lower} vía WhatsApp durante tu prueba gratis.`}
        </p>
        <p className="text-xs">
          {box === "active"
            ? QUE_LLEGA(words)
            : setting.trialEndsLabel
              ? `Hasta el ${setting.trialEndsLabel}. Después siguen activas solo con el plan Max.`
              : "Después de la prueba siguen activas solo con el plan Max."}
        </p>
      </div>
    );
  }

  function marcar() {
    if (box === "upsell") {
      // 1f: the box does not tick; the notice says why.
      setUpsell(true);
      return;
    }
    startSaving(async () => {
      const r = await cambiarAvisosDeApartado(true, "payment_box");
      if (r.error) {
        if (avisarCuentaPausada(r.error)) return;
        toast.error(r.error);
        return;
      }
      // Ticked: the box becomes 1d / 1e, as if they had never been off.
      setSetting((s) => (s ? { ...s, switchedOn: true } : s));
    });
  }

  return (
    <>
      <label
        htmlFor="apartado-avisos"
        className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3"
      >
        <Checkbox
          id="apartado-avisos"
          checked={false}
          disabled={saving}
          onCheckedChange={(v) => {
            if (v === true) marcar();
          }}
          className="mt-0.5"
        />
        <span className="flex flex-col gap-1">
          <span className="text-sm font-medium">
            Activar notificaciones de sistema de {words.lower} vía WhatsApp
          </span>
          <span className="text-xs text-muted-foreground">
            {box === "upsell"
              ? QUE_LLEGA(words)
              : setting.plan === "max"
                ? "Las apagaste en Mi negocio. Márcala para volver a encenderlas: con tu plan Max no hace falta nada más."
                : "Las apagaste en Mi negocio. Márcala para volver a encenderlas."}
          </span>
        </span>
      </label>
      <LayawayNoticesUpsell open={upsell} onOpenChange={setUpsell} words={words} />
    </>
  );
}
