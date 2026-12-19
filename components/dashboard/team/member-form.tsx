"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { finishFlow } from "@/lib/navigation/finished-flows";
import { InfoIcon, MailIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WhatsappInput } from "@/components/whatsapp-input";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { useFieldErrors, useFormRef } from "@/hooks/use-field-errors";
import { email as emailRule, required, whatsapp as whatsappRule } from "@/lib/form-validation";
import { expandPermissions, type PermissionKey } from "@/lib/permissions/catalog";
import { inviteMember, updateMember, type MemberFormState } from "@/app/(app)/profile/equipo/actions";
import { PermissionsPicker } from "./permissions-picker";
import { JobTitleField } from "./job-title-field";
import { RemoveMemberCard } from "./remove-member-card";

// «otros Cajeros» (frame 5). Spanish plural of a free-text title: enough for
// the usual ones (Cajero, Vendedora, Almacén, Encargado); a title that already
// ends in s stays as it is.
function pluralTitle(title: string): string {
  if (/s$/i.test(title)) return title;
  if (/[aeiouáéó]$/i.test(title)) return `${title}s`;
  if (/[íú]$/i.test(title)) return `${title}es`;
  return `${title}es`.replace(/ón(es)$/i, "on$1").replace(/én(es)$/i, "en$1");
}

// «Agregar persona» (frame 4, node 2630:36045). Edit mode is «Editar persona»
// (frame 5, node 2630:36385): the same fields, the address editable (decision
// of 2026-12-11), its own note over the permissions, and «Quitar del equipo».

export type MemberFormTitle = {
  id: string;
  name: string;
  suggestedPermissions: PermissionKey[];
  lastMemberName: string | null;
};

export type MemberFormInitial = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  whatsapp: string | null;
  jobTitle: string | null;
  permissions: PermissionKey[];
  // Still has no password: a new address gets the invitation again.
  invited: boolean;
};

const EMPTY: MemberFormState = { error: null, fieldErrors: {}, done: null };

export function MemberForm({
  titles,
  dialCode,
  initial,
}: {
  titles: MemberFormTitle[];
  dialCode: string;
  initial?: MemberFormInitial;
}) {
  const router = useRouter();
  const editing = Boolean(initial);
  const [formRef, setFormRef] = useFormRef();
  const [selected, setSelected] = useState<Set<PermissionKey>>(
    () => new Set(expandPermissions(initial?.permissions ?? [])),
  );
  const [jobTitle, setJobTitle] = useState(initial?.jobTitle ?? "");
  // Frame 4's grey note: shown when the permissions came from a title.
  const [suggestedBy, setSuggestedBy] = useState<MemberFormTitle | null>(null);
  const [pending, setPending] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const { errors, validate, recheck } = useFieldErrors({
    first_name: required,
    last_name: required,
    email: emailRule,
    whatsapp: whatsappRule,
    job_title: (v) => (v.trim() ? null : "Elige un cargo o escribe uno nuevo."),
  });
  const err = (name: string) => errors[name] ?? serverErrors[name];

  function onTitle(name: string, existing: { id: string } | null) {
    setJobTitle(name);
    setServerErrors((e) => ({ ...e, job_title: "" }));
    const title = existing ? titles.find((t) => t.id === existing.id) ?? null : null;
    // D6: an existing title offers the permissions of the last person saved
    // with it. A new one leaves the boxes as they are.
    if (title && title.suggestedPermissions.length) {
      setSelected(new Set(title.suggestedPermissions));
      setSuggestedBy(title);
    } else {
      setSuggestedBy(null);
    }
    queueMicrotask(() => recheck("job_title", formRef.current));
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!formRef.current || pending) return;
    if (!validate(formRef.current)) return;
    setPending(true);
    const data = new FormData(formRef.current);
    const result = editing ? await updateMember(EMPTY, data) : await inviteMember(EMPTY, data);
    setPending(false);
    setServerErrors(result.fieldErrors);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    if (!result.done) return;
    finishFlow("member", "/profile/equipo");
    if (editing) {
      toast.success(
        result.done.url
          ? result.done.emailSent
            ? "Cambios guardados. Le enviamos la invitación al correo nuevo."
            : "Cambios guardados. Copia el enlace nuevo desde la lista."
          : "Cambios guardados",
      );
      router.push("/profile/equipo");
    } else {
      const q = new URLSearchParams({ invitada: result.done.memberId });
      if (!result.done.emailSent) q.set("sin_correo", "1");
      router.push(`/profile/equipo?${q.toString()}`);
    }
    router.refresh();
  }

  return (
    <form ref={setFormRef} noValidate onSubmit={onSubmit} className="flex flex-1 flex-col gap-6">
      {initial ? <input type="hidden" name="member_id" value={initial.id} /> : null}

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="first_name">Nombre</Label>
          <Input
            id="first_name"
            name="first_name"
            defaultValue={initial?.firstName}
            autoComplete="off"
            maxLength={60}
            required
            aria-invalid={Boolean(err("first_name"))}
            onChange={() => recheck("first_name", formRef.current)}
          />
          {err("first_name") ? <p className="text-xs text-destructive">{err("first_name")}</p> : null}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="last_name">Apellido</Label>
          <Input
            id="last_name"
            name="last_name"
            defaultValue={initial?.lastName}
            autoComplete="off"
            maxLength={60}
            required
            aria-invalid={Boolean(err("last_name"))}
            onChange={() => recheck("last_name", formRef.current)}
          />
          {err("last_name") ? <p className="text-xs text-destructive">{err("last_name")}</p> : null}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Correo</Label>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            defaultValue={initial?.email}
            required
            aria-invalid={Boolean(err("email"))}
            onChange={() => {
              setServerErrors((e) => ({ ...e, email: "" }));
              recheck("email", formRef.current);
            }}
          />
          {err("email") ? (
            <p className="text-xs text-destructive">{err("email")}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {/* The invited case is not in frame 5, which draws someone already in. */}
              {initial
                ? initial.invited
                  ? `Si lo cambias, le enviamos la invitación al correo nuevo y el enlace anterior deja de servir. No puede ser el de otro negocio.`
                  : `Si lo cambias, ${initial.firstName} entra con el correo nuevo desde su próxima entrada, con la misma contraseña. No puede ser el de otro negocio.`
                : "Con este correo entra a Sevenz. No puede ser el de otro negocio."}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="whatsapp">WhatsApp</Label>
          <WhatsappInput
            id="whatsapp"
            name="whatsapp"
            defaultValue={initial?.whatsapp}
            preferredDialCode={dialCode}
            required
            invalid={Boolean(err("whatsapp"))}
            onValueChange={() => recheck("whatsapp", formRef.current)}
          />
          {err("whatsapp") ? <p className="text-xs text-destructive">{err("whatsapp")}</p> : null}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="job_title">Cargo</Label>
          <JobTitleField
            value={jobTitle}
            options={titles}
            onChange={onTitle}
            invalid={Boolean(err("job_title"))}
          />
          {err("job_title") ? (
            <p className="text-xs text-destructive">{err("job_title")}</p>
          ) : (
            <p className="text-xs text-muted-foreground">Elige uno que ya usaste o crea uno nuevo.</p>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">Qué puede ver y hacer</h2>
        {editing && !suggestedBy ? (
          <div className="flex items-start gap-2 rounded-[10px] border bg-muted/40 p-3">
            <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p className="text-[13px] leading-[19px]">
              Cambiar sus permisos no cambia los de otros {jobTitle ? pluralTitle(jobTitle) : "cargos"}. Valen desde
              su próxima acción.
            </p>
          </div>
        ) : null}
        {/* Whenever a title just ticked the boxes, say so: with nobody holding that
            title now (the last one was removed), the boxes still change, and
            without a word the owner would save permissions she never chose.
            The second sentence is not in frame 4, which only draws the first. */}
        {suggestedBy ? (
          <div className="flex items-start gap-2 rounded-[10px] border bg-muted/40 p-3">
            <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p className="text-[13px] leading-[19px]">
              {suggestedBy.lastMemberName
                ? `Marcamos los mismos permisos de ${suggestedBy.lastMemberName}, el último ${suggestedBy.name} que guardaste. Puedes cambiarlos.`
                : `Marcamos los permisos que guardaste para ${suggestedBy.name}. Puedes cambiarlos.`}
            </p>
          </div>
        ) : null}
        <PermissionsPicker selected={selected} onChange={setSelected} />
      </div>

      {initial ? <RemoveMemberCard member={initial} /> : null}

      <StickyActions>
        <div className="flex flex-col gap-2">
          <Button type="submit" disabled={pending} className="w-full">
            {editing ? null : <MailIcon aria-hidden />}
            {editing ? (pending ? "Guardando…" : "Guardar cambios") : pending ? "Enviando…" : "Enviar invitación"}
          </Button>
          <Button type="button" variant="outline" className="w-full" onClick={() => router.push("/profile/equipo")}>
            Cancelar
          </Button>
        </div>
      </StickyActions>
    </form>
  );
}
