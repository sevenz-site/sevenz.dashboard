"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangleIcon, CircleCheckIcon, SendIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { MaxPlanNotice } from "@/components/dashboard/max-plan-notice";
import { copyInviteLink, resendInvite } from "@/app/(app)/profile/equipo/actions";
import { ActivatePlanButton } from "./activate-plan-button";
import { cn } from "@/lib/utils";

// «Equipo y permisos» (frames 2, 3, 3b, 6, 9a and 9d of PL-52).

export type TeamListMember = {
  id: string;
  name: string;
  firstName: string;
  email: string;
  jobTitle: string | null;
  // active | invited | expired | no_access
  view: "active" | "invited" | "expired" | "no_access";
  permissionCount: number;
  lastSeen: string | null; // «hoy, 9:42»
  expiresText: string | null; // «13 de dic, 10:15»
};

export type TeamListProps = {
  owner: { name: string; email: string };
  members: TeamListMember[];
  planLine: string;
  planKind: "free" | "trial_ended" | "trial" | "pro" | "max";
  planName: string;
  cap: number;
  live: number;
  waiting: number; // suspended by a plan change, cap > 0 (frame 9a)
  justInvited: { name: string; email: string; emailSent: boolean } | null;
};

function Chip({ tone, children }: { tone: "neutral" | "amber"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium leading-4",
        tone === "amber"
          ? "border-amber-200 bg-amber-50 text-amber-800"
          : "border-border bg-background text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-foreground">
      <div className="flex items-start gap-2">
        <AlertTriangleIcon className="mt-[3px] size-4 shrink-0 text-amber-800" aria-hidden />
        <p className="text-[15px] font-medium leading-[22px]">{title}</p>
      </div>
      {children}
    </div>
  );
}

export function TeamList(props: TeamListProps) {
  const { owner, members, planLine, planKind, planName, cap, live, waiting, justInvited } = props;
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [maxOpen, setMaxOpen] = useState(false);
  const [topOpen, setTopOpen] = useState(false);
  const full = cap > 0 && live >= cap;

  // After «Enviar invitación» (frame 4) the form lands here. Once.
  const told = useRef(false);
  useEffect(() => {
    if (!justInvited || told.current) return;
    told.current = true;
    if (justInvited.emailSent) {
      toast.success(`Le enviamos la invitación a ${justInvited.email}`);
    } else {
      toast(`No pudimos enviarle el correo a ${justInvited.name}`, {
        description: "Toca «Copiar enlace» y mándaselo por WhatsApp.",
      });
    }
    router.replace("/profile/equipo");
  }, [justInvited, router]);

  // THE LINK IS ASKED FOR AND COPIED IN THE SAME TAP. Safari on iPhone only lets
  // a page write to the clipboard during the tap itself, and the server's answer
  // comes after it: `writeText(url)` after the `await` is refused there. A
  // ClipboardItem built from the pending answer is accepted, because the write
  // starts inside the tap. Browsers without ClipboardItem fall back to writeText.
  async function copy(m: TeamListMember) {
    setBusy(m.id);
    const pending = copyInviteLink(m.id);
    // Settles to true/false right away, so a refused write is never an
    // «unhandled rejection» while the server's answer is still on its way.
    let written: Promise<boolean> | null = null;
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const blob = pending.then((r) => {
        if (!r.ok) throw new Error("no-link");
        return new Blob([r.url], { type: "text/plain" });
      });
      written = navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]).then(
        () => true,
        () => false,
      );
    }
    const result = await pending;
    if (!result.ok) {
      setBusy(null);
      toast.error(result.error);
      router.refresh();
      return;
    }
    if (!(written && (await written))) {
      try {
        await navigator.clipboard.writeText(result.url);
      } catch {
        setBusy(null);
        toast.error("No pudimos copiar el enlace. Inténtalo de nuevo.");
        return;
      }
    }
    setBusy(null);
    toast("Enlace copiado", {
      icon: <CircleCheckIcon className="size-4" />,
      description: `Mándaselo a ${m.firstName} por WhatsApp. Vence el ${m.expiresText}.`,
    });
  }

  async function resend(m: TeamListMember) {
    setBusy(m.id);
    const result = await resendInvite(m.id);
    setBusy(null);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(
      result.emailSent
        ? `Le enviamos otra invitación a ${m.email}`
        : `No pudimos enviarle el correo. Toca «Copiar enlace» y mándaselo a ${m.firstName} por WhatsApp.`,
    );
    router.refresh();
  }

  function onAdd() {
    if (!full) return;
    if (planKind === "max") setTopOpen(true);
    else setMaxOpen(true);
  }

  const addButton = full ? (
    <Button type="button" className="w-full" onClick={onAdd}>
      Agregar persona
    </Button>
  ) : (
    <Button asChild className="w-full">
      <Link href="/profile/equipo/nuevo">Agregar persona</Link>
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      {cap <= 0 && members.length > 0 ? (
        <Notice title="Tu equipo no puede entrar">
          <p className="text-[13px] leading-[19px]">
            {planKind === "trial_ended" ? "Tu prueba gratis terminó y el plan gratis no incluye equipo." : "El plan gratis no incluye equipo."}{" "}
            Con el plan Pro vuelven 2 personas, y con Max hasta 10.
          </p>
          <ActivatePlanButton className="self-start" />
        </Notice>
      ) : null}

      {cap > 0 && waiting > 0 && live === 0 ? (
        <Notice title="Tu equipo no puede entrar">
          <p className="text-[13px] leading-[19px]">
            Tu plan cambió a {planName}, que permite {cap === 1 ? "1 persona" : `${cap} personas`} además de ti, y
            tienes {live + waiting}. Elige quién sigue: hasta entonces, nadie de tu equipo entra.
          </p>
          <Button asChild className="self-start">
            <Link href="/profile/equipo/elegir">Elegir quién sigue</Link>
          </Button>
        </Notice>
      ) : null}

      <section className="flex flex-col gap-3 rounded-xl border p-4">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-[15px] font-medium leading-[22px]">{owner.name}</p>
          <Chip tone="neutral">Tú</Chip>
        </div>
        <p className="text-[13px] leading-[19px] text-muted-foreground">Dueño(a) · {owner.email}</p>
        {members.length === 0 ? (
          <p className="text-[13px] leading-[19px] text-muted-foreground">Puedes ver y hacer todo.</p>
        ) : null}
      </section>

      {members.length === 0 && cap > 0 ? (
        <section className="flex flex-col gap-3 rounded-xl border border-dashed p-4">
          <p className="text-[15px] font-medium leading-[22px]">Todavía no has agregado a nadie</p>
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            Agrega a quien te ayuda en el negocio y elige qué puede ver y hacer. Le llegará un correo para crear su
            contraseña.
          </p>
          <Button asChild className="self-start">
            <Link href="/profile/equipo/nuevo">Agregar persona</Link>
          </Button>
        </section>
      ) : null}

      {members.length === 0 && cap <= 0 ? (
        <section className="flex flex-col gap-3 rounded-xl border p-4">
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            Con el plan Pro puedes sumar hasta 2 personas, y con el plan Max hasta 10. Cada una entra con su propio
            correo y ve solo lo que tú le permitas.
          </p>
          <ActivatePlanButton className="self-start" />
        </section>
      ) : null}

      {members.map((m) => (
        <section key={m.id} aria-label={m.name} className="flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-[15px] font-medium leading-[22px]">{m.name}</p>
            {m.view === "active" ? <Chip tone="neutral">Activo</Chip> : null}
            {m.view === "invited" ? <Chip tone="neutral">Invitación enviada</Chip> : null}
            {m.view === "expired" ? <Chip tone="amber">Invitación vencida</Chip> : null}
            {m.view === "no_access" ? <Chip tone="neutral">Sin acceso</Chip> : null}
          </div>
          <p className="break-words text-[13px] leading-[19px] text-muted-foreground">
            {[m.jobTitle, m.email].filter(Boolean).join(" · ")}
          </p>
          {m.view === "active" ? (
            <p className="text-[13px] leading-[19px] text-muted-foreground">
              {m.permissionCount === 1 ? "1 permiso" : `${m.permissionCount} permisos`}
              {m.lastSeen ? ` · Entró por última vez ${m.lastSeen}` : null}
            </p>
          ) : null}
          {m.view === "invited" ? (
            <p className="text-[13px] leading-[19px] text-muted-foreground">
              Todavía no ha creado su contraseña. El enlace vence el {m.expiresText}.
            </p>
          ) : null}
          {m.view === "expired" ? (
            <p className="text-[13px] leading-[19px] text-muted-foreground">
              El enlace venció el {m.expiresText}, sin que creara su contraseña.
            </p>
          ) : null}
          {m.view !== "no_access" ? (
            <div className="flex flex-wrap gap-2">
              {m.view === "invited" ? (
                <Button type="button" variant="outline" disabled={busy === m.id} onClick={() => copy(m)}>
                  Copiar enlace
                </Button>
              ) : null}
              {m.view === "expired" ? (
                <Button type="button" variant="outline" disabled={busy === m.id} onClick={() => resend(m)}>
                  <SendIcon aria-hidden />
                  Enviar de nuevo
                </Button>
              ) : null}
              <Button asChild variant="outline">
                <Link href={`/profile/equipo/${m.id}`}>Editar</Link>
              </Button>
            </div>
          ) : null}
        </section>
      ))}

      {members.length > 0 && cap > 0 ? (
        <div className="flex flex-col gap-3 pt-2">
          {full ? (
            <p className="text-[13px] leading-[19px] text-muted-foreground">
              Tu equipo está completo: {live} de {cap} personas en tu plan {planName}.
            </p>
          ) : null}
          {addButton}
          {waiting > 0 && live > 0 ? (
            <Button asChild variant="outline" className="w-full">
              <Link href="/profile/equipo/elegir">Elegir quién sigue</Link>
            </Button>
          ) : null}
        </div>
      ) : null}

      <MaxPlanNotice
        open={maxOpen}
        onOpenChange={setMaxOpen}
        feature="employees"
        title="Tu equipo está completo"
        description={
          planKind === "trial"
            ? `Tu prueba gratis permite ${cap} personas además de ti. Con el plan Max puedes tener hasta 10.`
            : `Tu plan ${planName} permite ${cap} personas además de ti. Con el plan Max puedes tener hasta 10.`
        }
      />
      <AlertDialog open={topOpen} onOpenChange={setTopOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tu equipo está completo</AlertDialogTitle>
            <AlertDialogDescription>
              Tu plan Max permite hasta {cap} personas además de ti, que es el máximo de Sevenz.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Entendido</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
