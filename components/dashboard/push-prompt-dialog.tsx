"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { track } from "@/lib/mixpanel";
import { readPushSettings, subscribePush } from "@/app/(app)/profile/push-actions";
import {
  currentEndpoint,
  pushCapability,
  pushOffHere,
  pushSource,
  setPushOffHere,
  subscribeThisDevice,
} from "@/lib/push/client";
import { installSource } from "@/lib/install-source";
import { useCuentaPausada } from "@/components/dashboard/cuenta-pausada";

// THE PUSH PERMISSION MODAL on Inicio (MS-5).
//
// OWNER'S CHANGE OF 2026-12-12, over the card approved that same morning: «si el usuario
// rechaza el permiso, la app debe preguntarle nuevamente cada vez que acceda al app hasta que lo
// acepte, preguntarlo tanto nativo como en la modal del app». Then, asked how: a modal on top of
// the screen, once each time the app is opened, until he accepts. It displaces the «una sola
// vez» card of frame 1.
//
// TWO VERSIONS, because of what the browser allows:
//   · never answered (`default`): «Activar» opens the phone's own question. «Ahora no» closes it
//     for this visit only.
//   · refused (`denied`): the browser will not show its question again, to this or any page --
//     a block of Chrome and Safari themselves, which no code lifts. So the modal says where to
//     lift it in the settings. Told to the owner before building, 2026-12-12.
//
// «EACH TIME HE OPENS THE APP» is one per browser session (`sessionStorage`): closing the app
// and opening it again asks again; moving between screens or coming back to Inicio does not.
//
// NOT SHOWN, and why:
//   · granted and subscribed: there is nothing to ask. Granted but not subscribed (the Play app,
//     or lost site data) subscribes silently, as he already said yes -- UNLESS he switched push
//     off here himself in Mi negocio (`pushOffHere`). Then it asks again with this window, each
//     opening, until he says yes: owner's decision of 2026-12-12, «si usuario las apaga, Sevenz
//     empieza a mostrar modal de permiso nuevamente cada vez que accede». It displaces the rule
//     of earlier that day, which took switching off as a final answer and never asked again.
//     «Activar» then subscribes straight away, with no question from the phone: the permission
//     was never taken back, only the subscription;
//   · an iPhone without Sevenz on the home screen: no answer there can make push arrive; the
//     install banner is what helps;
//   · a paused account, which cannot switch anything on (rule of 2026-12-03);
//   · when another dialog opens on this same visit (the WhatsApp opt-in, the summary notice)
//     or during the first-run tour: two modals at once is a broken screen. It asks on the next
//     opening instead.
// Exported: the welcome carousel asks on its first screen, and that counts as this opening's ask.
export const ASKED_KEY = "sevenz:push-asked-this-session";

type Mode = "ask" | "blocked";

export function PushPromptDialog({ otherDialogOpen }: { otherDialogOpen: boolean }) {
  const { pausada } = useCuentaPausada();
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    if (pausada || otherDialogOpen) return;
    let asked = false;
    try {
      asked = window.sessionStorage.getItem(ASKED_KEY) === "1";
    } catch {}
    const capability = pushCapability();

    if (capability === "granted" && !pushOffHere()) {
      void (async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        if (await reg?.pushManager.getSubscription()) return;
        const r = await subscribeThisDevice();
        if (r.ok) await subscribePush(r.device, pushSource(), "auto");
      })();
      return;
    }
    if (asked) return;
    if (capability !== "default" && capability !== "denied" && capability !== "granted") return;
    try {
      window.sessionStorage.setItem(ASKED_KEY, "1");
    } catch {}

    // Not cancelled when the effect cleans up, on purpose: the mark above is already set, so a
    // second run (React runs effects twice in development, and `otherDialogOpen` can change)
    // returns early, and cancelling this one would leave the opening without the window at all.
    // Tried on 2026-12-13: with a cancel flag the window never showed in development.
    void (async () => {
      // THE OFF-HERE MARK IS A HINT, THE SERVER IS THE ANSWER. Reported by the owner in production
      // on 2026-12-13, the day v0.19.0 shipped: «la modal ... sigue apareciendo cuando el usuario
      // regresa al app sin cerrar sesión habiendo seleccionado la opción "Activar"». The mark
      // set when push is switched off in Mi negocio was only cleared at the very end of
      // «Activar», after the server saved the device. Anything that cut that short (the app sent
      // to the background or closed while the save was on its way) could leave the device
      // switched on and the mark still set, so every opening asked again for something already
      // done: reproduced in dev that day with the v0.19.0 code, a device on and the mark set. So
      // before asking, a phone that holds a subscription asks the server whether it is on; if it
      // is, the mark is stale: it is cleared and nothing is shown.
      if (capability === "granted") {
        const endpoint = await currentEndpoint();
        const settings = endpoint ? await readPushSettings(endpoint) : null;
        if (settings?.deviceOn) {
          setPushOffHere(false);
          return;
        }
      }
      setMode(capability === "denied" ? "blocked" : "ask");
    })();
  }, [pausada, otherDialogOpen]);

  function activate() {
    start(async () => {
      const r = await subscribeThisDevice();
      track("Push Prompt Answered", {
        answer: "activate",
        permission: r.ok ? "granted" : r.reason === "denied" ? "denied" : "default",
      });
      if (!r.ok) {
        // «No permitir» in the phone's own question: from now on the browser will not ask
        // again, so the next opening shows the blocked version.
        setMode(null);
        // A failure that is not an answer from the owner (the phone could not create the
        // subscription) used to close the window in silence, so «Activar» looked done and the
        // window came back at the next opening. Same words as the switch in Mi negocio.
        if (r.reason === "error" || r.reason === "unsupported") {
          toast.error("Este teléfono no pudo activar los avisos. Intenta de nuevo.");
        }
        return;
      }
      setMode(null);
      const saved = await subscribePush(r.device, pushSource(), "prompt_modal");
      if (saved.error) toast.error(saved.error);
      else {
        // Back on: from now on a lost subscription comes back silently again.
        setPushOffHere(false);
        toast.success("Listo, te llegarán avisos en este teléfono.");
      }
    });
  }

  function close(answer: "not_now" | "understood") {
    track("Push Prompt Answered", {
      answer,
      permission: answer === "understood" ? "denied" : "not_asked",
    });
    setMode(null);
  }

  // Inside an installed app there is no padlock and no address bar: the setting lives in
  // Android's own app settings.
  const installed = typeof window !== "undefined" && installSource() !== "browser";

  return (
    <AlertDialog open={mode !== null} onOpenChange={(open) => !open && setMode(null)}>
      <AlertDialogContent className="gap-4 p-6 data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-[440px]">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle className="text-lg font-semibold">
            {mode === "blocked" ? "Los avisos están bloqueados" : "Recibe avisos en este teléfono"}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            {mode === "blocked"
              ? installed
                ? "Así no te enteras de un pedido nuevo ni de lo que tienes por cobrar. Para activarlos, mantén presionado el ícono de Sevenz › Información de la app › Notificaciones › Permitir."
                : "Así no te enteras de un pedido nuevo ni de lo que tienes por cobrar. Para activarlos, toca el candado junto a la dirección › Permisos › Notificaciones › Permitir."
              : "Te avisamos al momento de un pedido nuevo, y cada mañana de lo que tienes por cobrar."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="m-0 flex-col gap-2 rounded-none border-0 bg-transparent p-0 sm:flex-col">
          {mode === "blocked" ? (
            <Button className="h-10 w-full text-base!" onClick={() => close("understood")}>
              Entendido
            </Button>
          ) : (
            <>
              <Button className="h-10 w-full text-base!" onClick={activate} disabled={busy}>
                Activar
              </Button>
              <Button variant="outline" className="h-10 w-full text-base!" onClick={() => close("not_now")} disabled={busy}>
                Ahora no
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
