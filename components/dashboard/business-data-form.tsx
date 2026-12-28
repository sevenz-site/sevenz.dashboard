"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LogoUploader } from "@/components/dashboard/logo-uploader";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { updateBusinessSettings, type ProfileState } from "@/app/(app)/profile/actions";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-context";
import { useTrampaDeAtras } from "@/hooks/use-trampa-de-atras";
import type { Owner } from "@/lib/types";
import { useFieldErrors, useFormRef } from "@/hooks/use-field-errors";
import { required } from "@/lib/form-validation";

const initialState: ProfileState = { error: null, success: false };

// The submit button lives in the sticky footer, outside the <form>, and
// reaches it through the `form` attribute.
const FORM_ID = "business-data-form";

// Mi negocio › «Datos del negocio» (frame MP-02 of «Mi negocio · propuesta: un menú que abre
// pantallas (2026-12-28)»). It was the top part of the long Mi negocio form, frame `1928:24764`
// (2026-11-02); since 2026-12-28 it is its own screen and the rest of that page is spread over
// the menu's other screens (lib/mi-negocio/routes.ts).
//
// What it no longer carries, and where it went:
// - The grey WhatsApp field. Owner's decision of 2026-12-28, «Quitarlo de Datos»: the number
//   showed twice on the old page, and only «Seguridad de la cuenta» can change it.
// - The two or three decimals, which saved with this button until then. They are on «Tasa y
//   decimales» with their own «Guardar cambios» (`updateUsdEurDecimals`). This form no longer
//   sends `usd_eur_decimals`, and the server writes nothing for a missing field.
// - «Personalizar catálogo», payment methods, notices, barcodes, team and security: one row
//   each on the menu.
export function BusinessDataForm({
  owner,
  logoUrl,
}: {
  owner: Owner;
  logoUrl: string | null;
}) {
  const router = useRouter();
  const [formRef, setFormRef] = useFormRef();
  const [logoPath, setLogoPath] = useState<string | null>(owner.logo_path);
  // País and the exchange-rate mode aren't user-editable — see the note
  // by the "País" field below — so these never change after mount.
  const country = owner.country;
  const { setDirty, guard } = useUnsavedChangesGuard();
  const [isDirty, setIsDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Whether the catalogue shows the address, moved here from «Personalizar catálogo» on
  // 2026-11-18 at the owner's request: it sits under the address it is about. It follows
  // the field as it is typed, so an empty address cannot leave the box ticked.
  const [addressText, setAddressText] = useState(owner.address ?? "");
  const [showAddress, setShowAddress] = useState(Boolean(owner.catalog_show_address) && Boolean(owner.address?.trim()));
  const hasAddress = addressText.trim() !== "";
  const { errors, validate, recheck } = useFieldErrors({
    business_name: required,
    first_name: required,
    last_name: required,
  });

  // Shared by both save paths: the button's own submit and "Guardar y salir"
  // from the unsaved-changes dialog. Calls the server action directly (not
  // through useActionState) so both callers can await the same result. The
  // validate() call here (rather than only in handleSubmit) is what makes
  // "Guardar y salir" from the unsaved-changes dialog check these same
  // fields too, instead of only the button's own click.
  async function saveNow(): Promise<boolean> {
    if (!formRef.current) return false;
    if (!validate(formRef.current)) return false;
    const formData = new FormData(formRef.current);
    const result = await updateBusinessSettings(initialState, formData);
    if (result.error) {
      setError(result.error);
      toast.error(result.error);
      return false;
    }
    setError(null);
    toast.success("Cambios guardados");
    setIsDirty(false);
    setDirty(false);
    router.refresh();
    return true;
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    await saveNow();
    setPending(false);
  }

  function markDirty() {
    if (isDirty) return;
    setIsDirty(true);
    setDirty(true, saveNow, consumeSentinelIfAny);
  }

  // Real browser exits (refresh, close tab, typing a new URL) — Next's
  // client-side router navigation never fires this, so it doesn't overlap
  // with the sidebar/logout guard above.
  useEffect(() => {
    if (!isDirty) return;
    function handler(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  // La trampa del botón atrás vive ahora en useTrampaDeAtras: la necesita
  // también la revisión de una libreta importada, y el fallo del centinela
  // abandonado —el que documenta ese hook— no debe poder repetirse en dos
  // sitios por separado. Se sacó tal cual, sin cambiar la lógica.
  const consumeSentinelIfAny = useTrampaDeAtras(isDirty, guard);

  return (
    <div className="flex w-full max-w-lg flex-1 flex-col gap-4">
      <form id={FORM_ID} ref={setFormRef} onSubmit={handleSubmit} onChange={markDirty} className="flex flex-col gap-4">
        <div className="flex flex-col gap-4">
          <Label>Logo del negocio (opcional)</Label>
          {/* A logo change is a pending change like any field's: it marks the
              form dirty and is applied by "Guardar cambios" (see LogoUploader).
              Deleting fires no change event, so the dirty mark is explicit. */}
          <LogoUploader
            ownerId={owner.id}
            savedPath={owner.logo_path}
            initialPreviewUrl={logoUrl}
            value={logoPath}
            onChange={(path) => {
              setLogoPath(path);
              markDirty();
            }}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="business_name">Nombre del negocio</Label>
          <Input
            id="business_name"
            name="business_name"
            defaultValue={owner.business_name}
            required
            aria-invalid={Boolean(errors.business_name)}
            onChange={() => recheck("business_name", formRef.current)}
          />
          {errors.business_name ? (
            <p className="text-xs text-destructive">{errors.business_name}</p>
          ) : null}
        </div>

        {/* One under the other since 2026-11-02 (frame `1927:24236`/`24246`);
            side by side, two halves of 375px cut long surnames. */}
        <div className="flex flex-col gap-2">
          <Label htmlFor="first_name">Nombres del dueño</Label>
          <Input
            id="first_name"
            name="first_name"
            defaultValue={owner.first_name ?? ""}
            required
            aria-invalid={Boolean(errors.first_name)}
            onChange={() => recheck("first_name", formRef.current)}
          />
          {errors.first_name ? <p className="text-xs text-destructive">{errors.first_name}</p> : null}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="last_name">Apellidos del dueño</Label>
          <Input
            id="last_name"
            name="last_name"
            defaultValue={owner.last_name ?? ""}
            required
            aria-invalid={Boolean(errors.last_name)}
            onChange={() => recheck("last_name", formRef.current)}
          />
          {errors.last_name ? <p className="text-xs text-destructive">{errors.last_name}</p> : null}
        </div>

        {/* El correo con el que entra, en gris y sin poder tocarlo.
            Está por la misma razón que País: es un dato que el dueño necesita
            ver —saber con cuál de sus correos entró— y que no puede cambiar
            desde aquí. Cambiarlo mueve su forma de entrar y de recuperar la
            contraseña, así que pasa por soporte.

            Sin `name`, a propósito: un campo deshabilitado no se envía, y
            listarlo solo invitaría a que alguien intentara guardarlo. */}
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Correo</Label>
          <Input id="email" type="email" value={owner.email} disabled readOnly />
          <p className="mt-2 text-sm text-muted-foreground">
            Es el correo con el que entras a Sevenz. Para cambiarlo, escríbenos.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label>País</Label>
          <Select disabled value={country}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="CO">Colombia (COP)</SelectItem>
              <SelectItem value="VE">Venezuela (Bs.)</SelectItem>
            </SelectContent>
          </Select>
          <input type="hidden" name="country" value={country} readOnly />
          <p className="mt-2 text-sm text-muted-foreground">
            Para cambiar el país de tu negocio, contáctanos.
          </p>
        </div>

        {/* RIF/NIT went above the address on 2026-11-18 (owner's request), so the address,
            its catalogue box and «Personalizar catálogo» read as one block. */}
        <div className="flex flex-col gap-2">
          {/* Lowercase "(opcional)" like every other optional field; the frame
              says "(Opcional)". Owner's decision, 2026-11-02. */}
          <Label htmlFor="tax_id">RIF/NIT (opcional)</Label>
          <Input id="tax_id" name="tax_id" defaultValue={owner.tax_id ?? ""} placeholder="Escribe RIF o NIT" />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="address">Dirección de negocio (opcional)</Label>
          <Input
            id="address"
            name="address"
            defaultValue={owner.address ?? ""}
            placeholder="Escribe dirección"
            onChange={(e) => setAddressText(e.target.value)}
          />
          {/* THE CATALOGUE BOX, moved from «Personalizar catálogo» on 2026-11-18 (owner's
              request: «Debajo de la dirección agrega el check para mostrar dirección en
              catálogo y elimínala de la sección de personalizar el catálogo»). Same copy as
              it had there. Disabled while the address is empty, and the server saves it off
              then too: a ticked box over no address would promise something the catalogue
              cannot show. `catalog_show_address_sent` tells the server this form carries
              the box, so a tab opened before this change does not switch it off by saving. */}
          <input type="hidden" name="catalog_show_address_sent" value="1" />
          <label className="flex items-center gap-2.5 rounded-[8px] border bg-background p-3 text-sm leading-5 has-[button:disabled]:opacity-60">
            <Checkbox
              name="catalog_show_address"
              value="1"
              checked={showAddress && hasAddress}
              disabled={!hasAddress}
              onCheckedChange={(v) => {
                setShowAddress(v === true);
                markDirty();
              }}
            />
            Mostrar mi dirección en el catálogo
          </label>
          <p className="text-xs leading-[17px] text-muted-foreground">
            No se muestra en tu catálogo hasta que marques la casilla.
          </p>
        </div>
      </form>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {/* Pinned to the bottom (owner's choice, 2026-11-02), when this form was the whole of
          Mi negocio and ran about 1.500px. Kept on its own screen: the button stays where the
          owner has always found it. */}
      <StickyActions>
        <Button type="submit" form={FORM_ID} disabled={pending} className="h-10 w-full text-base font-semibold">
          {pending ? "Guardando..." : "Guardar cambios"}
        </Button>
      </StickyActions>
    </div>
  );
}
