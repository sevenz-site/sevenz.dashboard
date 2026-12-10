"use client";

import { Suspense, useActionState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { login, type AuthState } from "./actions";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputWithIcon } from "@/components/ui/input-with-icon";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { useFieldErrors, useFormRef } from "@/hooks/use-field-errors";
import { email as emailRule, required } from "@/lib/form-validation";
import { SESSION_CLOSED_PARAM, SESSION_CLOSED_VALUE } from "@/lib/auth/session-closed-notice";

// The login card, moved out of page.tsx on 2026-12-09 when the page became a server
// component to read the BCV rate for the calculator above it (frame A1 of «Propuesta ·
// Calculadora sin cuenta en la pantalla de entrada», approved by the owner that day).
// The logo and the headline left the card for the top of the page, as the frame draws
// them; everything else here is unchanged: the two notices, both fields, «¿Olvidaste tu
// contraseña?», the button and «Regístrate».

const initialState: AuthState = { error: null };

function LinkExpiredNotice() {
  const searchParams = useSearchParams();
  const error = searchParams.get("error");
  if (!error) return null;
  return <p className="text-sm text-destructive">{error}</p>;
}

// The session closed on its own: 72 h without use, or ended from another device. Owner's
// decision of 2026-12-08, copy approved that day. Not red: nothing failed, and an error
// colour here would read as «something is wrong with my account». How the proxy knows to
// send `?sesion=cerrada`: lib/auth/session-closed-notice.ts.
function SessionClosedNotice() {
  const searchParams = useSearchParams();
  if (searchParams.get(SESSION_CLOSED_PARAM) !== SESSION_CLOSED_VALUE) return null;
  return (
    <p role="status" className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
      Por seguridad, tu sesión se cerró. Entra de nuevo.
    </p>
  );
}

export function LoginForm() {
  const [state, formAction, pending] = useActionState(login, initialState);
  const [formRef, setFormRef] = useFormRef();
  // Login only checks that a password was typed, never the complexity
  // policy — an account created before that policy existed still has to be
  // able to sign in with its real (older) password.
  const { errors, validate, recheck } = useFieldErrors({ email: emailRule, password: required });

  return (
    // 24px top and bottom, 16px at the sides: frame A1's «Tarjeta · Iniciar sesión».
    <Card className="w-full py-6">
      <CardContent className="flex flex-col gap-4">
        <Suspense fallback={null}>
          <SessionClosedNotice />
          <LinkExpiredNotice />
        </Suspense>
        <form
          ref={setFormRef}
          action={formAction}
          onSubmit={(e) => {
            if (!validate(e.currentTarget)) e.preventDefault();
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Correo</Label>
            <InputWithIcon
              icon={Mail}
              id="email"
              name="email"
              type="email"
              placeholder="correo@ejemplo.com"
              autoComplete="email"
              defaultValue={state.email ?? ""}
              required
              aria-invalid={Boolean(errors.email)}
              onChange={() => recheck("email", formRef.current)}
            />
            {errors.email ? <p className="text-xs text-destructive">{errors.email}</p> : null}
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">Contraseña</Label>
              <Link
                href="/forgot-password"
                className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                ¿Olvidaste tu contraseña?
              </Link>
            </div>
            <PasswordInput
              id="password"
              name="password"
              autoComplete="current-password"
              required
              aria-invalid={Boolean(errors.password)}
              onChange={() => recheck("password", formRef.current)}
            />
            {errors.password ? <p className="text-xs text-destructive">{errors.password}</p> : null}
          </div>
          {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? "Entrando..." : "Iniciar sesión"}
          </Button>
        </form>
        <p className="text-center text-sm text-muted-foreground">
          ¿No tienes cuenta?{" "}
          <Link href="/signup" className="font-medium text-foreground underline underline-offset-4">
            Regístrate
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
