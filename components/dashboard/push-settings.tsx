"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { readPushSettings, setStockAlerts, subscribePush, unsubscribePush, type PushSettings } from "@/app/(app)/profile/push-actions";
import {
  currentEndpoint,
  pushCapability,
  pushSource,
  setPushOffHere,
  subscribeThisDevice,
  unsubscribeThisDevice,
  type PushCapability,
} from "@/lib/push/client";
import { useGuardiaDeCuentaPausada } from "@/components/dashboard/cuenta-pausada";

// «AVISOS EN ESTE TELÉFONO», the group at the top of Mi negocio › Notificaciones (MS-5,
// frames 3 and 4 of Figma 2636:42150, approved by the owner on 2026-12-12).
//
// ONE SWITCH, for THIS DEVICE: on subscribes this phone or computer, off unsubscribes it; the
// owner's other devices are not touched. Owner's decision of 2026-12-12, «un switch para todos
// los avisos por teléfono»: it displaces the three per-kind switches (summaries, orders, stock)
// approved the day before, and every kind of push now goes wherever this is on.
//
// TURNING IT OFF IS NOT FINAL. Same decision: «si usuario las apaga, Sevenz empieza a mostrar
// modal de permiso nuevamente cada vez que accede». The flag set below makes the next openings
// show the «Recibe avisos» window (push-prompt-dialog.tsx) instead of re-subscribing silently.
//
// NOT DRAWN when the browser has no push at all and is not an iPhone that could get it by
// installing: there is nothing to switch, and the frames draw no state for it. Also not
// drawn before migration 264 (the read answers null).
export function PushSettingsSection({ onStateChange }: { onStateChange?: (on: boolean) => void }) {
  const [capability, setCapability] = useState<PushCapability | null>(null);
  const [settings, setSettings] = useState<PushSettings | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const guardia = useGuardiaDeCuentaPausada();

  useEffect(() => {
    let alive = true;
    (async () => {
      const c = pushCapability();
      const e = await currentEndpoint();
      const s = await readPushSettings(e).catch(() => null);
      if (!alive) return;
      setCapability(c);
      setEndpoint(e);
      setSettings(s);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const deviceOn = capability === "granted" && settings?.deviceOn === true;
  useEffect(() => {
    onStateChange?.(deviceOn);
  }, [deviceOn, onStateChange]);

  if (!settings || capability === null || capability === "unsupported") return null;

  const blocked = capability === "denied";
  const iphone = capability === "iphone_not_installed";

  function toggleDevice(next: boolean) {
    if (next && guardia()) return;
    start(async () => {
      if (next) {
        const r = await subscribeThisDevice();
        if (!r.ok) {
          // «No permitir» in the phone's own dialog: the switch stays off and the note of
          // frame 4 takes over, read again from the browser.
          setCapability(pushCapability());
          if (r.reason === "error") toast.error("Este teléfono no pudo activar los avisos. Intenta de nuevo.");
          return;
        }
        const saved = await subscribePush(r.device, pushSource(), "settings");
        if (saved.error) {
          toast.error(saved.error);
          return;
        }
        setPushOffHere(false);
        setCapability("granted");
        setEndpoint(r.device.endpoint);
        // A device that subscribes starts with the stock notices on (migration 291's default).
        setSettings((s) => (s ? { ...s, deviceOn: true, stockOn: true } : s));
        toast.success("Listo, te llegarán avisos en este teléfono.");
      } else {
        const gone = (await unsubscribeThisDevice()) ?? endpoint;
        if (gone) {
          const saved = await unsubscribePush(gone);
          if (saved.error) {
            toast.error(saved.error);
            return;
          }
        }
        // Remembered here: without it the next opening would re-subscribe silently (the
        // permission is still granted), and with it, it asks again with the window instead.
        setPushOffHere(true);
        setEndpoint(null);
        setSettings((s) => (s ? { ...s, deviceOn: false } : s));
        toast.success("Avisos en este teléfono desactivados.");
      }
    });
  }

  // THE STOCK SWITCH, under the device switch and only while it is on: with the device off nothing
  // reaches this phone, stock included, so a second switch there would promise something false.
  function toggleStock(next: boolean) {
    if (!endpoint) return;
    start(async () => {
      const saved = await setStockAlerts(endpoint, next);
      if (saved.error) {
        toast.error(saved.error);
        return;
      }
      setSettings((s) => (s ? { ...s, stockOn: next } : s));
      toast.success(next ? "Te avisaremos de tu inventario en este teléfono." : "Avisos de inventario desactivados en este teléfono.");
    });
  }

  // Its own bottom rule: the WhatsApp group under it has none of its own, being the first.
  return (
    <div className="flex flex-col gap-2 border-b pb-3">
      <div className="flex items-start justify-between gap-4">
        <Label htmlFor="avisos-telefono" className="text-sm font-normal">
          Avisos en este teléfono
        </Label>
        <div className="flex shrink-0 items-center gap-2">
          {busy ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
          <Switch
            id="avisos-telefono"
            checked={deviceOn}
            onCheckedChange={toggleDevice}
            // Frame 4: blocked or not installed, the page cannot ask, so the switch cannot move.
            disabled={busy || blocked || iphone}
          />
        </div>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Te llegan a este teléfono aunque no tengas Sevenz abierto. Cada teléfono o computadora se
        activa por separado.
      </p>

      {deviceOn && endpoint ? (
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex items-start justify-between gap-4">
            <Label htmlFor="avisos-inventario" className="text-sm font-normal">
              Avisos de inventario
            </Label>
            <Switch
              id="avisos-inventario"
              checked={settings.stockOn !== false}
              onCheckedChange={toggleStock}
              disabled={busy}
            />
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Te avisa en el momento en que un producto se agota o queda por agotarse, según el número
            que pusiste en Reportes.
          </p>
        </div>
      ) : null}

      {blocked ? (
        <p className="rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-400">
          Bloqueaste los avisos de Sevenz en este navegador. Para activarlos, toca el candado junto a
          la dirección › Permisos › Notificaciones › Permitir.
        </p>
      ) : iphone ? (
        <p className="rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-400">
          En iPhone, los avisos solo llegan si agregas Sevenz a tu pantalla de inicio. Abre Compartir
          › Agregar a inicio.
        </p>
      ) : null}
    </div>
  );
}
