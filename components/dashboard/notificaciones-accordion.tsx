"use client";

import { useEffect, useState, useTransition } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { guardarAvisosWhatsapp, guardarConsejosSevenz } from "@/app/(app)/profile/actions";
import { TEXTO_AVISOS_WHATSAPP_V2, aceptaAvisosWhatsapp } from "@/lib/whatsapp-opt-in";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { useGuardiaDeCuentaPausada } from "@/components/dashboard/cuenta-pausada";
import type { Owner } from "@/lib/types";
import { LayawayNoticesUpsell } from "@/components/dashboard/layaway-notices-upsell";
import { cambiarAvisosDeApartado, leerAvisosDeApartado } from "@/app/(app)/apartados/actions";
import { layawayNoticesEffectiveOn, type LayawayNoticesSetting } from "@/lib/layaways/notices-setting";
import { layawayWords } from "@/lib/layaways/naming";
import { PushSettingsSection } from "@/components/dashboard/push-settings";

// "Notificaciones", plegado por defecto.
//
// Va plegado y al final de Mi negocio a propósito: es un ajuste que se toca
// una vez y no se vuelve a mirar, y arriba compite con los datos que el dueño
// sí viene a cambiar. La cabecera dice el estado —activados / desactivados—
// para que plegarlo no esconda la única información que importa de un vistazo.
//
// EL INTERRUPTOR GUARDA SOLO, no espera al botón "Guardar cambios" del
// formulario de arriba. Son dos cosas distintas: aquel guarda datos del
// negocio, éste registra un consentimiento con su fecha. Si viajaran juntos,
// cada vez que el dueño corrigiera su dirección se reescribiría la fecha en
// que aceptó recibir mensajes, y esa fecha es evidencia ante Meta.

export function NotificacionesAccordion({ owner }: { owner: Owner }) {
  const activoInicial = aceptaAvisosWhatsapp(owner);
  const [activo, setActivo] = useState(activoInicial);
  const [abierto, setAbierto] = useState(false);
  const [confirmandoBaja, setConfirmandoBaja] = useState(false);
  const [guardando, startTransition] = useTransition();
  const guardia = useGuardiaDeCuentaPausada();
  // «Consejos de Sevenz» (2026-11-17): its own switch and its own transition, so saving one
  // never greys out the other.
  const [consejos, setConsejos] = useState(!owner.product_tips_opt_out_at);
  const [guardandoConsejos, startConsejos] = useTransition();
  // «NOTIFICACIONES DE APARTADO» (CT-186, frames 28, 28b, 28c), owner's decision of 2026-12-08:
  // «deben ser un checkbox independiente a las notificaciones ya existentes». Its own switch, read
  // on mount; until the answer arrives the block is not drawn. `null` also when 244 is not run.
  const palabras = layawayWords(owner.country);
  const [apartado, setApartado] = useState<LayawayNoticesSetting | null>(null);
  const [upsellApartado, setUpsellApartado] = useState(false);
  const [guardandoApartado, startApartado] = useTransition();
  useEffect(() => {
    let vivo = true;
    leerAvisosDeApartado()
      .then((x) => {
        if (vivo) setApartado(x);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, []);
  const apartadoEncendido = apartado ? layawayNoticesEffectiveOn(apartado) : false;
  // MS-5: whether push is on in THIS device, reported by the section once it has read the
  // browser. Only feeds the header line (frame 3).
  const [telefono, setTelefono] = useState(false);

  function cambiarApartado(siguiente: boolean) {
    if (!apartado) return;
    // Without the plan the switch never moves: turning it on opens the Max notice (frame 28's
    // note: «Al encenderlo, si no tienes el plan, sale el aviso para mejorarlo»).
    if (siguiente && apartado.plan === "none") {
      setUpsellApartado(true);
      return;
    }
    // No confirmation to switch off, like the tips: nothing about his own business is lost, and
    // no frame draws one. Paused: on refused before the switch moves, off stays open.
    if (siguiente && guardia()) return;
    const antes = apartado;
    setApartado({ ...apartado, switchedOn: siguiente });
    startApartado(async () => {
      const r = await cambiarAvisosDeApartado(siguiente, "settings");
      if (r.error) {
        setApartado(antes);
        if (avisarCuentaPausada(r.error)) return;
        toast.error(r.error);
        return;
      }
      toast.success(
        siguiente
          ? `Notificaciones de ${palabras.lower} activadas.`
          : `Notificaciones de ${palabras.lower} desactivadas.`,
      );
    });
  }

  // The note under the switch, by plan and state. Max: frames 28b (on) and 28c (off); no plan:
  // frame 28. The trial is not drawn: its two sentences are ours, built from 1e.
  const notaApartado = !apartado
    ? null
    : apartado.plan === "none"
      ? { verde: false, texto: "Incluidas en el plan Max. Al encenderlo, si no tienes el plan, sale el aviso para mejorarlo." }
      : apartado.plan === "trial"
        ? {
            verde: apartadoEncendido,
            texto: apartado.trialEndsLabel
              ? `Incluidas en tu prueba gratis, hasta el ${apartado.trialEndsLabel}. Después, solo con el plan Max.`
              : "Incluidas en tu prueba gratis. Después, solo con el plan Max.",
          }
        : apartadoEncendido
          ? { verde: true, texto: "Incluidas en tu plan Max. Puedes apagarlas cuando quieras: lo demás no cambia." }
          : { verde: false, texto: "Incluidas en tu plan Max. Apagadas: tus clientes no reciben estos tres mensajes." };

  function cambiarConsejos(siguiente: boolean) {
    // No confirmation, unlike the WhatsApp notices: switching off tips loses nothing about his
    // own business, and a question in the way of leaving is what turns tips into spam.
    //
    // Paused: turning ON is refused before the switch moves, same rule as the notices (owner's
    // decision of 2026-12-03, «Sí, igual»). Off stays open.
    if (siguiente && guardia()) return;
    setConsejos(siguiente);
    startConsejos(async () => {
      const r = await guardarConsejosSevenz(siguiente);
      if (r.error) {
        setConsejos(!siguiente);
        if (avisarCuentaPausada(r.error)) return;
        toast.error(r.error);
        return;
      }
      toast.success(siguiente ? "Consejos de Sevenz activados." : "Consejos de Sevenz desactivados.");
    });
  }

  function guardar(siguiente: boolean) {
    // Optimista: el interruptor se mueve al instante y vuelve si el servidor
    // dice que no. Un switch que tarda medio segundo en responder se toca dos
    // veces, y dos toques aquí son un alta y una baja seguidas.
    setActivo(siguiente);
    startTransition(async () => {
      const r = await guardarAvisosWhatsapp(siguiente, TEXTO_AVISOS_WHATSAPP_V2);
      if (r.error) {
        setActivo(!siguiente);
        // Paused (only when turning on: off is always allowed, owner's decision of 2026-12-03).
        // The app's paused-account dialog says why, instead of a toast that does not.
        if (avisarCuentaPausada(r.error)) return;
        toast.error(r.error);
        return;
      }
      toast.success(siguiente ? "Avisos por WhatsApp activados." : "Avisos por WhatsApp desactivados.");
    });
  }

  function cambiar(siguiente: boolean) {
    // Encender es inmediato. Apagar pregunta primero, porque quien lo apaga
    // casi nunca sabe qué se está quitando: el resumen llega los lunes y la
    // decisión se toma un miércoles cualquiera, lejos del momento en que el
    // mensaje sirve.
    //
    // El interruptor NO se mueve hasta confirmar. Moverlo y volverlo atrás si
    // cancela deja al dueño sin saber en qué estado quedó.
    if (!siguiente) {
      setConfirmandoBaja(true);
      return;
    }
    // Paused: turning ON is refused before the switch moves (owner's decision of 2026-12-03,
    // «puede apagarlos pero no activarlos»). Turning off above stays open.
    if (guardia()) return;
    guardar(true);
  }

  return (
    <section className="flex flex-col gap-4">
      <Collapsible open={abierto} onOpenChange={setAbierto}>
        {/* Padding, radius and weight from frame `1927:24445` (2026-11-02),
            so it reads as a sibling of the "Métodos de pago" and
            "Contraseña" cards around it: 74px tall, like them. */}
        <CollapsibleTrigger className="flex w-full items-start justify-between gap-2 rounded-[10px] border p-4 text-left transition-colors hover:bg-muted">
          <div className="flex flex-col gap-1">
            <span className="text-sm">Notificaciones</span>
            <span className="text-xs text-muted-foreground">
              {/* Frame 28b: «Avisos por WhatsApp y de apartado activados» when both are on. */}
              {/* Frame 3 of 2636:42150 (MS-5): «Avisos en este teléfono, por WhatsApp y de
                  apartado activados» when the three are on. */}
              {telefono
                ? activo && apartadoEncendido
                  ? `Avisos en este teléfono, por WhatsApp y de ${palabras.lower} activados`
                  : activo
                    ? "Avisos en este teléfono y por WhatsApp activados"
                    : apartadoEncendido
                      ? `Avisos en este teléfono y de ${palabras.lower} activados`
                      : "Avisos en este teléfono activados"
                : activo && apartadoEncendido
                  ? `Avisos por WhatsApp y de ${palabras.lower} activados`
                  : activo
                    ? "Avisos por WhatsApp activados"
                    : apartadoEncendido
                      ? `Avisos de ${palabras.lower} activados`
                      : "Avisos por WhatsApp desactivados"}
            </span>
          </div>
          <ChevronDown
            className={`size-4 shrink-0 text-muted-foreground transition-transform ${abierto ? "rotate-180" : ""}`}
          />
        </CollapsibleTrigger>

        {/* forceMount (MS-5): the push section reads this device on mount and reports it to the
            header line, which must be right while folded too. With forceMount Radix does NOT hide
            the closed content (seen on screen 2026-12-12: folded, and the switches showing), so
            the class does. */}
        <CollapsibleContent forceMount className="data-[state=closed]:hidden">
          <div className="flex flex-col gap-3 rounded-lg border border-t-0 px-4 pt-4 pb-4">
            {/* MS-5, frame 3: push to this device, above the WhatsApp notices. */}
            <PushSettingsSection onStateChange={setTelefono} />
            <div className="flex items-start justify-between gap-4">
              <Label htmlFor="avisos-whatsapp" className="text-sm font-normal">
                Avisos por WhatsApp
              </Label>
              <div className="flex shrink-0 items-center gap-2">
                {guardando ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
                <Switch
                  id="avisos-whatsapp"
                  checked={activo}
                  onCheckedChange={cambiar}
                  disabled={guardando}
                />
              </div>
            </div>

            {/* El mismo string que se guarda en la ficha al aceptar. No es una
                paráfrasis del consentimiento: es el consentimiento. */}
            <p className="text-xs leading-relaxed text-muted-foreground">{TEXTO_AVISOS_WHATSAPP_V2}</p>

            {/* The Monday and Thursday WhatsApp gives way to the push for an owner with any device
                on (migration 291, owner, 2026-12-22), so the line above alone would send him to look
                for a message that never comes. Asked of the owner on 2026-12-27: «Corrígelo». A line
                of its own, NOT inside the constant: that text is stored as the consent he gave. */}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Si tienes encendidos los avisos en tu teléfono, el resumen te llega ahí y no por WhatsApp.
            </p>

            <p className="text-xs text-muted-foreground">
              {owner.whatsapp?.trim()
                ? `Los recibirás en el ${owner.whatsapp}.`
                : "Escribe tu WhatsApp arriba y guarda antes de activarlos."}
            </p>

            {/* «CONSEJOS DE SEVENZ», the inactivity nudges (MS-53). Owner's decision of
                2026-11-17, «Switch nuevo»: apart from the notices above, so turning tips off
                keeps the Monday summary. It covers WhatsApp and email at once. */}
            <div className="flex items-start justify-between gap-4 border-t pt-3">
              <Label htmlFor="consejos-sevenz" className="text-sm font-normal">
                Consejos de Sevenz
              </Label>
              <div className="flex shrink-0 items-center gap-2">
                {guardandoConsejos ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
                <Switch
                  id="consejos-sevenz"
                  checked={consejos}
                  onCheckedChange={cambiarConsejos}
                  disabled={guardandoConsejos}
                />
              </div>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Si llevas días sin registrar ventas durante tu prueba, cada 3 semanas te enviamos por
              WhatsApp y por correo ideas para sacarle provecho a Sevenz.
            </p>

            {/* Drawn when paused too: switching OFF stays open (owner, 2026-12-03). */}
            {apartado ? (
              <div className="flex flex-col gap-2 border-t pt-3">
                <div className="flex items-start justify-between gap-4">
                  <Label htmlFor="avisos-apartado" className="text-sm font-normal">
                    Notificaciones de {palabras.lower}
                  </Label>
                  <div className="flex shrink-0 items-center gap-2">
                    {guardandoApartado ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
                    <Switch
                      id="avisos-apartado"
                      checked={apartadoEncendido}
                      onCheckedChange={cambiarApartado}
                      disabled={guardandoApartado}
                    />
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Les llegan a tus clientes, por WhatsApp, solo a los que aceptaron recibir avisos:
                </p>
                <ul className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
                  <li>• Al {palabras.verb.toLowerCase()}: el resumen del {palabras.lower}, con lo que pasa si cancela.</li>
                  <li>• Antes de cada cuota: cuánto toca pagar y cuánto falta para retirar.</li>
                  <li>• Al completar el pago: que ya puede pasar a retirar sus productos.</li>
                </ul>
                {notaApartado ? (
                  <p
                    className={`rounded-md px-2.5 py-2 text-xs ${
                      notaApartado.verde
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
                        : "bg-muted text-foreground/85"
                    }`}
                  >
                    {notaApartado.texto}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>

      {/* NO ES UN DIÁLOGO DE RETENCIÓN. Dice qué deja de llegar y en qué día,
          y punto: sin "¿estás seguro?", sin insistir, y con los dos botones
          al mismo peso. Darse de baja tiene que ser tan fácil como darse de
          alta — Meta lo espera, y un cliente que no encuentra cómo salirse
          hace lo único que sabe, que es bloquear y reportar. Eso hunde el
          rating del número para los 24 negocios a la vez.

          Cerrar con Escape o tocando fuera cancela, que es el resultado que
          no cambia nada. */}
      <AlertDialog open={confirmandoBaja} onOpenChange={setConfirmandoBaja}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Desactivar los avisos?</AlertDialogTitle>
            <AlertDialogDescription>
              Dejarás de recibir cada lunes cuánto tienes por cobrar y cuántos clientes se
              pasaron del plazo. Puedes volver a activarlos aquí cuando quieras.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={guardando}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={guardando} onClick={() => guardar(false)}>
              Desactivar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <LayawayNoticesUpsell open={upsellApartado} onOpenChange={setUpsellApartado} words={palabras} />
    </section>
  );
}
