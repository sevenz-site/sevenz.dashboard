"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { beginRecoverySession, resetPassword, type ResetPasswordState } from "./actions";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { PasswordCriteriaChecklist } from "@/components/password-criteria-checklist";
import { useFieldErrors, useFormRef } from "@/hooks/use-field-errors";
import { newPassword, confirmPassword } from "@/lib/form-validation";

const initialState: ResetPasswordState = { error: null };

type SessionStatus = "checking" | "ready" | "invalid";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [status, setStatus] = useState<SessionStatus>("checking");
  const [state, formAction, pending] = useActionState(resetPassword, initialState);
  const [password, setPassword] = useState("");
  const [formRef, setFormRef] = useFormRef();
  const { errors, validate, recheck } = useFieldErrors({
    new_password: newPassword,
    confirm_password: confirmPassword("new_password"),
  });

  // Supabase's recovery link lands here with the tokens in the URL. Since 2026-12-08 the
  // SERVER turns them into the session (`beginRecoverySession`), because the session cookie
  // is HttpOnly and JavaScript may no longer write it. This page only reads the URL, hands
  // the tokens over and wipes them from the address bar, so they do not sit in the
  // history or get shared with a screenshot (once the server has answered: see below).
  //
  // Once only, even under React's double effect in development: the second call would be
  // harmless, but there is no reason to spend it.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const query = new URLSearchParams(window.location.search);
    const accessToken = hash.get("access_token") ?? undefined;
    const refreshToken = hash.get("refresh_token") ?? undefined;
    const code = query.get("code") ?? undefined;
    // Supabase reports a used or expired link as `#error=…` (or `?error=`): nothing to hand over.
    const linkError = hash.get("error") ?? query.get("error");
    const outcome = linkError
      ? Promise.resolve({ ok: false })
      : beginRecoverySession({ accessToken, refreshToken, code });
    outcome
      .then(({ ok }) => setStatus(ok ? "ready" : "invalid"))
      .catch(() => setStatus("invalid"))
      // The wipe goes through the router, after the round trip. Measured on 2026-12-08, a
      // bare `history.replaceState` left the tokens in the address bar seconds later, done
      // early or late: the app router keeps its own canonical URL (hash included) and writes
      // it back on its next commit, and the server action that set the cookie triggers one.
      // `router.replace` changes that canonical URL itself, queued after the action.
      .finally(() => {
        if (window.location.hash || code) router.replace("/reset-password", { scroll: false });
      });
    // `router` is stable; this runs once on purpose (see `started`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <Image src="/logo-primary.svg" alt="Sevenz" width={120} height={44} className="mb-2" />
          <CardDescription>Elige tu nueva contraseña.</CardDescription>
        </CardHeader>
        <CardContent>
          {status === "checking" ? (
            <p className="text-sm text-muted-foreground">Verificando tu link...</p>
          ) : status === "invalid" ? (
            <p className="text-sm text-destructive">
              El link expiró o ya se usó. Vuelve a la pantalla de inicio de sesión y solicita uno
              nuevo.
            </p>
          ) : (
            <form
              ref={setFormRef}
              action={formAction}
              onSubmit={(e) => {
                if (!validate(e.currentTarget)) e.preventDefault();
              }}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor="new_password">Nueva contraseña</Label>
                <PasswordInput
                  id="new_password"
                  name="new_password"
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    recheck("new_password", formRef.current);
                    // A confirm error is "doesn't match new_password" — it
                    // can go stale the moment new_password itself changes,
                    // not just when confirm_password does.
                    recheck("confirm_password", formRef.current);
                  }}
                  aria-invalid={Boolean(errors.new_password)}
                  aria-describedby="new-password-criteria"
                />
                <PasswordCriteriaChecklist id="new-password-criteria" password={password} />
                {errors.new_password ? (
                  <p className="text-xs text-destructive">{errors.new_password}</p>
                ) : null}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="confirm_password">Confirmar contraseña</Label>
                <PasswordInput
                  id="confirm_password"
                  name="confirm_password"
                  autoComplete="new-password"
                  required
                  aria-invalid={Boolean(errors.confirm_password)}
                  onChange={() => recheck("confirm_password", formRef.current)}
                />
                {errors.confirm_password ? (
                  <p className="text-xs text-destructive">{errors.confirm_password}</p>
                ) : null}
              </div>
              {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
              <Button type="submit" className="w-full" disabled={pending}>
                {pending ? "Guardando..." : "Guardar contraseña"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
