"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-context";
import { IconoVolver } from "@/components/dashboard/screen-chrome";

// The same "← Inicio" contextual bar used on Malas pagas and a client's
// screen is a plain Link there, since neither has anything to lose. "Mi
// negocio" does — BusinessDataForm registers dirty state with
// UnsavedChangesProvider so the sidebar and bottom nav already ask before
// leaving with unsaved edits. A plain Link here would be a second exit that
// silently doesn't, so this one goes through the same guard() instead.
// `href` and `label` since 2026-12-28: the screens of the Mi negocio menu that hold a form
// (Datos del negocio, Tasa y decimales) go back to the menu through the same guard. With no
// props it is the arrow to Inicio it always was. `push` for those: the same as the Link of the
// screens next to them (Equipo, Métodos de pago), so the phone's back button walks the same
// history whichever screen of the menu it starts from.
export function CarteraBackButton({
  href = "/dashboard",
  label = "Volver a Inicio",
  push = false,
}: {
  href?: string;
  label?: string;
  push?: boolean;
} = {}) {
  const router = useRouter();
  const { guard } = useUnsavedChangesGuard();

  return (
    <Button variant="ghost" size="icon" asChild className="-ml-2">
      <Link
        href={href}
        aria-label={label}
        onClick={(e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          guard(() => (push ? router.push(href) : router.replace(href)));
        }}
      >
        <IconoVolver className="text-primary" />
      </Link>
    </Button>
  );
}
