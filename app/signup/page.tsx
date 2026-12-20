"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { TEXTO_AVISOS_WHATSAPP_REGISTRO_V2 } from "@/lib/whatsapp-opt-in";
import Image from "next/image";
import Link from "next/link";
import { signup, type SignupState } from "./actions";
import { Globe, Mail, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputWithIcon } from "@/components/ui/input-with-icon";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WhatsappInput } from "@/components/whatsapp-input";
import { AuthBackLink } from "@/components/auth-back-link";
import { PasswordCriteriaChecklist } from "@/components/password-criteria-checklist";
import { getPasswordCriteria } from "@/lib/password";
import { OWNER_COUNTRY_DIAL_CODE } from "@/lib/countries";
import { REFERRAL_SOURCES } from "@/lib/referral-source";
import type { OwnerCountry } from "@/lib/types";
import { StepProgress } from "@/components/dashboard/step-progress";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { SIGNUP_STEPS, SIGNUP_TOTAL, type SignupStep } from "@/lib/signup-steps";
import { useStepHistory } from "@/hooks/use-step-history";
import { newFlowId } from "@/lib/analytics/flow-client";
import { cn } from "@/lib/utils";
import { useFieldErrors, useFormRef } from "@/hooks/use-field-errors";
import { required, email as emailRule, whatsapp as whatsappRule, confirmPassword } from "@/lib/form-validation";

const initialState: SignupState = { error: null, success: false };

// Dial code each country's WhatsApp field jumps to the moment "País" changes
// — the owner can still pick a different code afterward, this just saves
// the common case of it matching their own country.

// WHERE THE SIGNUP LOSES PEOPLE, step by step. The business question is in the route. Fire and
// forget: it must never hold the button.
function reportSignupStep(step: SignupStep, flowId: string) {
  try {
    void fetch("/api/signup-step-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ step, flow_id: flowId }),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

export default function SignupPage() {
  const [state, formAction, pending] = useActionState(signup, initialState);
  // Defaults to VE — most signups right now are Venezuelan business owners.
  // This is the only place an owner ever sets their country: it can't be
  // changed later from "Mi negocio" since currency and future DIAN/SENIAT
  // rules key off of it. If a slow connection meant this page's JS hadn't
  // hydrated yet when the owner tapped submit, the browser falls back to a
  // real form POST — a genuine page reload that would otherwise silently
  // wipe every field. state.values (echoed back by the action on any
  // failure) is what this initial value and every defaultValue below
  // restore from, so that reload doesn't lose what was already typed.
  const [country, setCountry] = useState<OwnerCountry>(
    () => (state.values?.country as OwnerCountry) || "VE",
  );
  const [password, setPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  // No default. A pre-selected answer would be answered by the form, not by
  // the owner, and this field exists to be believed.
  const [referralSource, setReferralSource] = useState(
    () => (state.values?.referral_source as string) || "",
  );
  const [formRef, setFormRef] = useFormRef();

  // THREE STEPS, ONE FORM (owner's request of 2026-12-20). The three stay mounted and only one is
  // drawn: unmounting a step would lose what was typed in it, and would leave its fields out of the
  // FormData that creates the account. Which field lives where: lib/signup-steps.ts.
  const [step, setStep] = useState<SignupStep>(() => state.step ?? 1);
  // Born at the first tap, never drawn: an id made while rendering would differ between the server
  // and the phone.
  const flowId = useRef("");
  // An error of the server opens the step its field is on.
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (state.step) setStep(state.step);
  }
  useStepHistory(step, setStep);

  // Each step starts at its top, and a screen reader hears where it is. Not a field: focusing one
  // would raise the keyboard over a step nobody has read yet. Skipped on the first paint.
  const progressRef = useRef<HTMLDivElement | null>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    window.scrollTo({ top: 0 });
    progressRef.current?.focus({ preventScroll: true });
  }, [step]);
  // Password itself isn't in here: the checklist above already shows exactly
  // what's unmet per-criterion, richer than one general message, and the
  // submit button stays disabled until it's satisfied — a redundant red
  // error would just repeat what the checklist already says.
  const { errors, validate, recheck } = useFieldErrors({
    business_name: required,
    first_name: required,
    last_name: required,
    whatsapp: whatsappRule,
    email: emailRule,
    confirm_password: confirmPassword("password"),
    referral_source: () => (referralSource ? null : "Selecciona una opción."),
  });
  useEffect(() => {
    if (referralSource) recheck("referral_source", formRef.current);
  }, [referralSource, recheck, formRef]);

  const passwordMeetsCriteria = getPasswordCriteria(password).every((c) => c.met);

  if (state.success) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <Image src="/logo-primary.svg" alt="Sevenz" width={120} height={44} className="mb-2" />
            <CardTitle className="text-xl">Revisa tu correo</CardTitle>
            <CardDescription>
              Te enviamos un enlace para confirmar tu cuenta antes de entrar.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button asChild className="w-full">
              <Link href="/login">Iniciar sesión</Link>
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      {/* Back one screen, not out to the website: whoever is here came from
          login, or from a "Regístrate" link that login also offers. */}
      <AuthBackLink
        href="/login"
        label={step > 1 ? "Volver al paso anterior" : "Volver a iniciar sesión"}
        onBack={step > 1 ? () => setStep((step - 1) as SignupStep) : undefined}
        // Owner's request of 2026-12-20: up here and without «¿Ya tienes cuenta?», which used to
        // close the card. It leaves the form on any step, so it stays away from «Continuar».
        action={
          <Button variant="ghost" asChild className="-mr-2.5">
            <Link href="/login">Iniciar sesión</Link>
          </Button>
        }
      />
      {/* From the top, not centred: each step has its own height, and a centred card made the bar and
          the title jump up and down with every «Continuar». */}
      <form
        ref={setFormRef}
        // `action` stays only for the no-JS fallback (a tap before hydration posts
        // the form for real, and `state.values` restores it). Once hydrated, the
        // submit is sent from `onSubmit` instead, and that is the fix of
        // 2026-11-26: React 19 RESETS a form after every `<form action>`
        // submission, and the Radix Checkbox and Select listen to that reset and
        // set their React state back to the default. So after a refused password
        // the terms box came back unticked, «¿Cómo conociste Sevenz?» came back
        // empty and «País» went back to Venezuela, while the old error stayed on
        // screen: the button stayed disabled with a new, strong password, and
        // the owner read it as the password still being refused (reported by the
        // owner, reproduced in dev that day). Worse and silent: a Colombian owner
        // who did not look again would create the account as Venezuelan, and the
        // country cannot be changed later. Calling the action from a transition
        // is not a form submission, so React does not reset anything.
        action={formAction}
        onSubmit={(e) => {
          e.preventDefault();
          if (!validate(e.currentTarget, SIGNUP_STEPS[step].fields)) return;
          flowId.current ||= newFlowId();
          reportSignupStep(step, flowId.current);
          if (step < SIGNUP_TOTAL) {
            setStep((step + 1) as SignupStep);
            return;
          }
          const formData = new FormData(e.currentTarget);
          formData.set("flow_id", flowId.current);
          startTransition(() => formAction(formData));
        }}
        className="mx-auto flex w-full max-w-sm flex-1 flex-col px-4 pt-4 sm:pt-10"
      >
      <Card className="mb-6 w-full">
        <CardHeader>
          <Image src="/logo-primary.svg" alt="Sevenz" width={120} height={44} className="mb-2" />
          <CardTitle className="text-xl">Crea tu cuenta</CardTitle>
          {/* The tagline since 2026-11-03 (owner's request); it read «Empieza a
              compartir el saldo con tus clientes.» */}
          <CardDescription>¡Cuentas claras sin tanta vaina!</CardDescription>
        </CardHeader>
        <CardContent>
          <div ref={progressRef} tabIndex={-1} className="outline-none">
            <StepProgress step={step} total={SIGNUP_TOTAL} label={SIGNUP_STEPS[step].label} />
          </div>
          <div className="flex flex-col gap-4">
            {/* Read by the action: a tap before hydration posts the step on screen. */}
            <input type="hidden" name="step" value={step} />
            {/* `required` only on the step on screen: before hydration the browser checks the form
                itself, and a required field it cannot show would block the button in silence. */}
            <div className={cn("flex flex-col gap-4", step !== 1 && "hidden")}>
              <div className="flex flex-col gap-2">
                <Label htmlFor="business_name">Nombre del negocio</Label>
                <InputWithIcon
                  icon={Store}
                  id="business_name"
                  name="business_name"
                  placeholder="Mini abasto El chino"
                  defaultValue={state.values?.business_name ?? ""}
                  required={step === 1}
                  aria-invalid={Boolean(errors.business_name)}
                  onChange={() => recheck("business_name", formRef.current)}
                />
                {errors.business_name ? (
                  <p className="text-xs text-destructive">{errors.business_name}</p>
                ) : null}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="country">País</Label>
                <Select
                  name="country"
                  value={country}
                  onValueChange={(v) => setCountry(v as OwnerCountry)}
                >
                  {/* Leading icon, unlike the trailing ones on the text fields:
                      this trigger already carries a chevron on its right.
                      SelectTrigger is justify-between, which with a third child
                      strands the value in the middle of the row. Fixed from the
                      trigger, not the value: SelectValue is a Radix primitive
                      that drops className, so styling it does nothing. */}
                  <SelectTrigger
                    id="country"
                    className="w-full justify-start gap-2 [&>svg:last-child]:ml-auto"
                  >
                    <Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CO">Colombia (COP)</SelectItem>
                    <SelectItem value="VE">Venezuela (Bs)</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  No podrás cambiarlo después — contáctanos si necesitas hacerlo.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="whatsapp">WhatsApp</Label>
                <WhatsappInput
                  id="whatsapp"
                  name="whatsapp"
                  required={step === 1}
                  defaultValue={state.values?.whatsapp}
                  preferredDialCode={OWNER_COUNTRY_DIAL_CODE[country]}
                  invalid={Boolean(errors.whatsapp)}
                  onValueChange={() => recheck("whatsapp", formRef.current)}
                />
                {errors.whatsapp ? <p className="text-xs text-destructive">{errors.whatsapp}</p> : null}
              </div>
            </div>
            <div className={cn("flex flex-col gap-4", step !== 2 && "hidden")}>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="first_name">Nombre</Label>
                  <Input
                    id="first_name"
                    name="first_name"
                    placeholder="Pedro"
                    autoComplete="given-name"
                    defaultValue={state.values?.first_name ?? ""}
                    required={step === 2}
                    aria-invalid={Boolean(errors.first_name)}
                    onChange={() => recheck("first_name", formRef.current)}
                  />
                  {errors.first_name ? (
                    <p className="text-xs text-destructive">{errors.first_name}</p>
                  ) : null}
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="last_name">Apellido</Label>
                  <Input
                    id="last_name"
                    name="last_name"
                    placeholder="Pérez"
                    autoComplete="family-name"
                    defaultValue={state.values?.last_name ?? ""}
                    required={step === 2}
                    aria-invalid={Boolean(errors.last_name)}
                    onChange={() => recheck("last_name", formRef.current)}
                  />
                  {errors.last_name ? (
                    <p className="text-xs text-destructive">{errors.last_name}</p>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="referral_source">¿Cómo conociste Sevenz?</Label>
                <Select
                  name="referral_source"
                  value={referralSource}
                  onValueChange={setReferralSource}
                >
                  <SelectTrigger
                    id="referral_source"
                    className="w-full"
                    aria-invalid={Boolean(errors.referral_source)}
                  >
                    <SelectValue placeholder="Selecciona una opción" />
                  </SelectTrigger>
                  <SelectContent>
                    {REFERRAL_SOURCES.map((source) => (
                      <SelectItem key={source.value} value={source.value}>
                        {source.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.referral_source ? (
                  <p className="text-xs text-destructive">{errors.referral_source}</p>
                ) : null}
              </div>
            </div>
            <div className={cn("flex flex-col gap-4", step !== 3 && "hidden")}>
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">Correo</Label>
                <InputWithIcon
                  icon={Mail}
                  id="email"
                  name="email"
                  type="email"
                  placeholder="correo@ejemplo.com"
                  autoComplete="email"
                  defaultValue={state.values?.email ?? ""}
                  required={step === 3}
                  aria-invalid={Boolean(errors.email)}
                  onChange={() => recheck("email", formRef.current)}
                />
                {errors.email ? <p className="text-xs text-destructive">{errors.email}</p> : null}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="password">Contraseña</Label>
                <PasswordInput
                  id="password"
                  name="password"
                  autoComplete="new-password"
                  required={step === 3}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    // A confirm error is "doesn't match password" — it can go
                    // stale the moment password itself changes, not just when
                    // confirm_password does.
                    recheck("confirm_password", formRef.current);
                  }}
                  aria-describedby="password-criteria"
                />
                <PasswordCriteriaChecklist id="password-criteria" password={password} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="confirm_password">Confirmar contraseña</Label>
                <PasswordInput
                  id="confirm_password"
                  name="confirm_password"
                  autoComplete="new-password"
                  required={step === 3}
                  aria-invalid={Boolean(errors.confirm_password)}
                  onChange={() => recheck("confirm_password", formRef.current)}
                />
                {errors.confirm_password ? (
                  <p className="text-xs text-destructive">{errors.confirm_password}</p>
                ) : null}
              </div>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="accepted_terms"
                  name="accepted_terms"
                  required={step === 3}
                  checked={acceptedTerms}
                  onCheckedChange={(checked) => setAcceptedTerms(checked === true)}
                  className="mt-0.5"
                />
                <Label htmlFor="accepted_terms" className="text-sm font-normal">
                  Acepto los{" "}
                  <a
                    href="https://sevenz.site/terminos-y-condiciones"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-foreground underline underline-offset-4"
                  >
                    Términos y condiciones
                  </a>
                </Label>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
        {/* The bar hides while the keyboard is up, and a form with several fields and no submit
            button ignores the keyboard's «Ir». This one is never seen and keeps it working. */}
        <button
          type="submit"
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          disabled={step === SIGNUP_TOTAL && (pending || !acceptedTerms || !passwordMeetsCriteria)}
        />
        {/* Always at the bottom of the screen (owner's request of 2026-12-20), with everything that
            goes with the button: the consent is read right above the act that gives it. */}
        <StickyActions>
          {/* EL CONSENTIMIENTO DE LOS AVISOS, y por qué es una frase y no una
              casilla.
              Una casilla premarcada no es autorización *expresa* —la Ley
              1581 colombiana pide previa, expresa e informada— y una sin
              marcar convierte en opcional algo de lo que depende el valor
              del producto. Una frase encima del botón informa, y crear la
              cuenta es el acto afirmativo: el mismo patrón que los Términos,
              que ya se aceptan así.
              El texto es literalmente el que se guarda en la ficha, para que
              la evidencia no sea una reconstrucción. Ver lib/whatsapp-opt-in.ts. */}
          {step === SIGNUP_TOTAL ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {TEXTO_AVISOS_WHATSAPP_REGISTRO_V2}
            </p>
          ) : null}
          {/* Only on the step it is about: going back to fix something else must not drag it along. */}
          {state.error && (state.step ?? 3) === step ? <p className="text-sm text-destructive">{state.error}</p> : null}
          {state.alreadyRegistered && step === 3 ? (
            <Button asChild variant="secondary" className="w-full">
              <Link href="/login">Ir a iniciar sesión</Link>
            </Button>
          ) : null}
          {step < SIGNUP_TOTAL ? (
            <Button type="submit" className="w-full">
              Continuar
            </Button>
          ) : (
            <Button
              type="submit"
              className="w-full"
              disabled={pending || !acceptedTerms || !passwordMeetsCriteria}
            >
              {pending ? "Creando..." : "Crear cuenta"}
            </Button>
          )}
        </StickyActions>
      </form>
    </div>
  );
}
