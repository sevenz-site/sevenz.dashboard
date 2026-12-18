"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { PasswordCriteriaChecklist } from "@/components/password-criteria-checklist";
import { useFieldErrors, useFormRef } from "@/hooks/use-field-errors";
import { confirmPassword, newPassword } from "@/lib/form-validation";
import { acceptInvite, type EntryState } from "./actions";
import { LinkGone } from "./link-gone";

const initial: EntryState = { error: null, expired: false };

// Frame 8. The address comes filled in and does not change. The password rules
// are the app's own (PasswordCriteriaChecklist, the same as signup and the
// reset): the frame's «Mínimo 8 caracteres.» is one of them, not all of them.
export function EntryForm({ token, email }: { token: string; email: string }) {
  const [state, formAction, pending] = useActionState(acceptInvite, initial);
  const [password, setPassword] = useState("");
  const [formRef, setFormRef] = useFormRef();
  const { errors, validate, recheck } = useFieldErrors({
    new_password: newPassword,
    confirm_password: confirmPassword("new_password"),
  });

  if (state.expired) return <LinkGone />;

  return (
    <form
      ref={setFormRef}
      action={formAction}
      noValidate
      onSubmit={(e) => {
        if (!validate(e.currentTarget)) e.preventDefault();
      }}
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="t" value={token} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Correo</Label>
        <Input id="email" value={email} readOnly disabled autoComplete="username" />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="new_password">Contraseña</Label>
        <PasswordInput
          id="new_password"
          name="new_password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            recheck("new_password", formRef.current);
            recheck("confirm_password", formRef.current);
          }}
          aria-invalid={Boolean(errors.new_password)}
          aria-describedby="new-password-criteria"
        />
        <PasswordCriteriaChecklist id="new-password-criteria" password={password} />
        {errors.new_password ? <p className="text-xs text-destructive">{errors.new_password}</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="confirm_password">Repite la contraseña</Label>
        <PasswordInput
          id="confirm_password"
          name="confirm_password"
          autoComplete="new-password"
          required
          aria-invalid={Boolean(errors.confirm_password)}
          onChange={() => recheck("confirm_password", formRef.current)}
        />
        {errors.confirm_password ? <p className="text-xs text-destructive">{errors.confirm_password}</p> : null}
      </div>
      {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Creando…" : "Crear contraseña y entrar"}
      </Button>
    </form>
  );
}
