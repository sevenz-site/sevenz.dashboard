"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { saveMyName } from "./actions";

export function ProfileForm({
  firstName,
  lastName,
  email,
  ownerFirstName,
  children,
}: {
  // What frame 12 draws between the fields and «Guardar cambios» (security, sign-out).
  children?: React.ReactNode;
  firstName: string;
  lastName: string;
  email: string;
  ownerFirstName: string;
}) {
  const [state, action, pending] = useActionState(saveMyName, {
    error: null,
    ok: false,
  });
  useEffect(() => {
    if (state.ok) toast.success("Cambios guardados");
  }, [state]);
  return (
    <>
      <form action={action} className="flex flex-col gap-4" id="perfil">
        <div className="flex flex-col gap-2">
          <Label htmlFor="first_name">Nombre</Label>
          <Input
            id="first_name"
            name="first_name"
            defaultValue={firstName}
            maxLength={60}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="last_name">Apellido</Label>
          <Input
            id="last_name"
            name="last_name"
            defaultValue={lastName}
            maxLength={60}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Correo</Label>
          <Input id="email" value={email} readOnly disabled />
          <p className="text-xs text-muted-foreground">
            Es el correo con el que entras. Para cambiarlo, habla con{" "}
            {ownerFirstName}.
          </p>
        </div>
        {state.error ? (
          <p className="text-sm text-destructive">{state.error}</p>
        ) : null}
      </form>
      {children}
      {/* Frame 12 ends the screen with «Guardar cambios», under the security
          cards: pinned to the bottom, like the owner's Mi negocio. */}
      <StickyActions>
        <Button
          type="submit"
          form="perfil"
          className="h-10 w-full text-base font-semibold"
          disabled={pending}
        >
          {pending ? "Guardando…" : "Guardar cambios"}
        </Button>
      </StickyActions>
    </>
  );
}
