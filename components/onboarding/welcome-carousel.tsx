"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import Image from "next/image";
import { BellRing, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StepProgress } from "@/components/dashboard/step-progress";
import { InstallAppDialog } from "@/components/install-app";
import { ASKED_KEY } from "@/components/dashboard/push-prompt-dialog";
import { completeWelcome } from "@/app/(app)/actions";
import { subscribePush } from "@/app/(app)/profile/push-actions";
import { track } from "@/lib/mixpanel";
import { pushCapability, pushSource, setPushOffHere, subscribeThisDevice, type PushCapability } from "@/lib/push/client";
import { suscribirseANada } from "@/lib/install-prompt";
import { WELCOME_TOTAL, welcomeScreens } from "@/lib/onboarding/welcome-screens";
import { useStepHistory } from "@/hooks/use-step-history";
import { cn } from "@/lib/utils";

// THE WELCOME CAROUSEL: the first thing a new owner sees after confirming the e-mail and signing in
// (owner's request of 2026-12-20). What it says and why: lib/onboarding/welcome-screens.ts.
//
// INSTEAD OF THE APP, NOT ON TOP OF IT. While it is pending the shell is not mounted, so nothing of
// Inicio (the balloons, the notices window, a trial notice) can appear over it, and there is
// nothing underneath for a screen reader or the Tab key to reach.
//
// SHOWN UNTIL IT IS FINISHED. Closing the app halfway shows it again at the next sign-in. There is
// no «Saltar»: the owner asked for «Continuar» and «Regresar», and five taps end it.
//
// IF SAVING FAILS (no connection), the owner enters the app all the same: being locked out of their
// business by a welcome screen would be worse than seeing it twice.
export function WelcomeGate({
  pending,
  country,
  children,
}: {
  pending: boolean;
  country: string | null;
  children: ReactNode;
}) {
  const [done, setDone] = useState(false);
  if (!pending || done) return <>{children}</>;
  return <WelcomeCarousel country={country} onDone={() => setDone(true)} />;
}

type Notices = "granted" | "denied" | "not_answered" | "unavailable";

function WelcomeCarousel({ country, onDone }: { country: string | null; onDone: () => void }) {
  const screens = welcomeScreens(country);
  const [index, setIndex] = useState(0);
  const screen = screens[index];
  const last = index === screens.length - 1;
  // The phone's «<» goes back one screen, like «Regresar».
  useStepHistory(index, setIndex);

  // THE FIRST SCREEN ASKS, AND ITS FILLED BUTTON IS THE ASKING ONE (owner's decision of 2026-12-20:
  // «el botón Filled "Continuar" debe ser el de "Activar avisos" y el de activar avisos cambiar por
  // "Dejar para luego"»). Nobody meets the phone's question without tapping a button that names it:
  // a phone asks once, and a «No permitir» by surprise is for good. The answer lives here and not
  // on the screen, so coming back to it does not ask again.
  const notices = useNotices(() => setIndex(1));
  const asking = screen.id === "notices" ? notices.ask : null;

  // Once per screen, however many times the owner comes back to it.
  const seen = useRef(new Set<string>());
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    if (!seen.current.has(screen.id)) {
      seen.current.add(screen.id);
      track("Welcome Screen Viewed", { screen: screen.id, step: index + 1 });
    }
    // So a screen reader reads the new screen instead of staying on a button that did not move.
    headingRef.current?.focus({ preventScroll: true });
  }, [screen.id, index]);

  function finish() {
    const capability = pushCapability();
    const notices: Notices =
      capability === "granted" ? "granted"
      : capability === "denied" ? "denied"
      : capability === "default" ? "not_answered"
      : "unavailable";
    void completeWelcome({ screensTotal: WELCOME_TOTAL, notices }).catch(() => {
      // Offline: it comes back at the next sign-in. See the note on top.
    });
    // The entries this carousel left, so «<» on Inicio does not walk through them.
    if (index > 0) window.history.go(-index);
    onDone();
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-background md:flex-row">
      {/* THE ILLUSTRATION TAKES WHAT THE TEXT LEAVES: the three lines and the buttons must fit on a
          small phone without scrolling, and the picture is the one that can shrink. */}
      <div className="relative min-h-0 flex-1 bg-muted md:flex-[1.1]">
        {screens.map((s, i) => (
          <Image
            key={s.id}
            // Colombia has its own set: pesos and «Plan separe». Real screens of the app with an
            // invented business.
            src={`/bienvenida/${s.id}${country === "CO" ? "-co" : ""}.webp`}
            alt=""
            fill
            sizes="(min-width: 768px) 55vw, 100vw"
            // All five from the start: on a slow connection the next one would arrive after its text.
            priority={i < 2}
            loading={i < 2 ? undefined : "eager"}
            className={cn(
              "object-contain object-bottom px-4 pt-[max(1.5rem,env(safe-area-inset-top))]",
              i !== index && "invisible",
            )}
          />
        ))}
      </div>

      <div className="flex shrink-0 flex-col px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:flex-1 md:justify-center md:px-8 lg:px-12">
        <div className="mx-auto flex w-full max-w-[440px] flex-col gap-4">
          <div>
            <StepProgress step={index + 1} total={screens.length} label={screen.label} />
            <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none lg:text-3xl">
              {screen.title}
            </h1>
          </div>
          <ol className="flex flex-col gap-3">
            {screen.steps.map((line, i) => (
              <li key={line} className="flex items-center gap-3 text-base">
                <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium tabular-nums">
                  {i + 1}
                </span>
                <span data-linea>{line}</span>
              </li>
            ))}
          </ol>

          {/* Two rows on every screen, so the filled button does not move under the thumb. */}
          {asking ? (
            <div className="flex flex-col gap-3">
              <Button type="button" variant="outline" className="h-10 w-full text-base" onClick={() => setIndex(1)}>
                Dejar para luego
              </Button>
              <Button type="button" className="h-10 w-full text-base" onClick={asking.run} disabled={notices.busy}>
                <BellRing className="size-4" aria-hidden="true" /> {notices.busy ? "Activando..." : asking.label}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex min-h-10 flex-col justify-center">
                {screen.id === "notices" ? notices.status : null}
              </div>
              <div className="flex gap-3">
                {index > 0 ? (
                  <Button type="button" variant="outline" className="h-10 flex-1 text-base" onClick={() => setIndex(index - 1)}>
                    Regresar
                  </Button>
                ) : null}
                <Button
                  type="button"
                  className="h-10 flex-1 text-base"
                  onClick={() => (last ? finish() : setIndex(index + 1))}
                >
                  {last ? "Empezar" : "Continuar"}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      <InstallAppDialog open={notices.installOpen} onOpenChange={notices.setInstallOpen} entryPoint="welcome" />
    </main>
  );
}

// The permission of the first screen: what to ask on this phone, if anything, and what to say when
// there is nothing left to ask.
function useNotices(onActivated: () => void) {
  const atLoad = useSyncExternalStore<PushCapability | null>(suscribirseANada, pushCapability, () => null);
  const [answer, setAnswer] = useState<"on" | "denied" | null>(null);
  const [installOpen, setInstallOpen] = useState(false);
  const [busy, start] = useTransition();

  function activate() {
    start(async () => {
      try {
        window.sessionStorage.setItem(ASKED_KEY, "1");
      } catch {}
      const r = await subscribeThisDevice();
      track("Push Prompt Answered", {
        answer: "activate",
        permission: r.ok ? "granted" : r.reason === "denied" ? "denied" : "default",
      });
      if (!r.ok) {
        if (r.reason === "denied") setAnswer("denied");
        else if (r.reason !== "dismissed") toast.error("No se pudieron activar los avisos. Intenta de nuevo.");
        return;
      }
      try {
        const saved = await subscribePush(r.device, pushSource(), "welcome");
        if (saved.error) {
          toast.error(saved.error);
          return;
        }
      } catch {
        toast.error("No se guardó: revisa tu conexión e intenta de nuevo.");
        return;
      }
      setPushOffHere(false);
      setAnswer("on");
      // The filled button is the one that moves forward on every other screen: it does here too.
      toast.success("Avisos activados");
      onActivated();
    });
  }

  const denied = answer === "denied" || atLoad === "denied";
  // An iPhone only receives notices with Sevenz on its home screen: asking for the permission
  // there would do nothing.
  const ask =
    answer === "on" || denied ? null
    : atLoad === "iphone_not_installed" ? { label: "Instalar para recibir avisos", run: () => setInstallOpen(true) }
    : atLoad === "default" || atLoad === "granted" ? { label: "Activar avisos", run: activate }
    : null;
  const status =
    answer === "on" ? (
      <p role="status" className="flex items-center justify-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
        <Check className="size-4" aria-hidden="true" /> Avisos activados
      </p>
    ) : denied ? (
      <p role="status" className="text-center text-sm text-muted-foreground">
        Avisos bloqueados. Actívalos luego en Mi negocio.
      </p>
    ) : null;

  return { ask, status, busy, installOpen, setInstallOpen };
}
