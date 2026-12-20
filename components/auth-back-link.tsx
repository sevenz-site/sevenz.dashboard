import type { ReactNode } from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { IconoVolver } from "@/components/dashboard/screen-chrome";

// The back chevron above the login and signup cards.
//
// It goes to a different place on each screen, and that is the point: from
// login you leave the app entirely (sevenz.site), from signup you step back one
// screen (/login). Both are real destinations rather than history.back(), which
// does nothing at all for the visitor who opened the link directly — from a
// WhatsApp message, say, which is how most owners will arrive.
//
// The label is what a screen reader announces, so it names the destination
// instead of the direction: "Volver" alone tells a blind user nothing about
// where they are about to land.
export function AuthBackLink({
  href,
  label,
  external = false,
  onBack,
  action,
}: {
  href: string;
  label: string;
  external?: boolean;
  // INSIDE A FORM IN STEPS the arrow goes back one step instead of out (CLAUDE.md, «VOLVER
  // REGRESA A DONDE SE ENTRÓ»): leaving from step 3 would lose everything typed.
  onBack?: () => void;
  // At the other end of the row: «Iniciar sesión» on the signup (owner's request of 2026-12-20).
  action?: ReactNode;
}) {
  if (onBack) {
    return (
      <div className="mx-auto flex w-full max-w-sm items-center justify-between px-4 pt-4">
        <Button type="button" variant="ghost" size="icon" onClick={onBack} aria-label={label} className="-ml-2">
          <IconoVolver className="text-primary" />
        </Button>
        {action}
      </div>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-sm items-center justify-between px-4 pt-4">
      <Button variant="ghost" size="icon" asChild className="-ml-2">
        {external ? (
          <a href={href} aria-label={label}>
            <IconoVolver className="text-primary" />
          </a>
        ) : (
          <Link href={href} aria-label={label}>
            <IconoVolver className="text-primary" />
          </Link>
        )}
      </Button>
      {action}
    </div>
  );
}
