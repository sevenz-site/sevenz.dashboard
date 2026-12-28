"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-context";
import { correctInvoice } from "@/app/(app)/proveedores/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { formatAmountForInput, type PriceCurrency } from "@/lib/products/price";
import { ALL_FIELDS, PURCHASE_FIELDS, SUPPLIER_FIELDS, TAX_LABEL, TERMS_FIELDS, currenciesFor, fieldLabel, type FieldDef, type SupplierInvoice } from "@/lib/suppliers/invoice";

// «CORREGIR DATOS» (CT-197). Owner's answer of 2026-12-20, with the AI reading «6 meses» where the
// paper says «6 días». The photo stays on this screen, so he corrects looking at it.

// Radix refuses an empty option, and «the invoice does not say» is one of the answers.
const NONE = "none";
const CHOICES: Partial<Record<FieldDef["kind"], [string, string][]>> = {
  currency: [[NONE, "No se ve"], ["USD", "Dólares"], ["EUR", "Euros"], ["VES", "Bolívares"], ["COP", "Pesos"]],
  tax: [[NONE, "No lo dice"], ...Object.entries(TAX_LABEL)],
  fiscal: [[NONE, "No lo dice"], ["true", "Sí"], ["false", "No"]],
};

export function InvoiceForm({ invoice, photos, backHref, country }: { invoice: SupplierInvoice; photos: string[]; backHref: string; country: string | null }) {
  const router = useRouter();
  const { setDirty, guard } = useUnsavedChangesGuard();
  const [busy, startTransition] = useTransition();
  const [initial] = useState(() =>
    Object.fromEntries(
      ALL_FIELDS.map((f) => {
        const v = invoice[f.key];
        return [f.key, v == null ? "" : f.kind === "amount" ? formatAmountForInput(Number(v), { miles: true, maxDecimales: 4 }) : String(v)];
      }),
    ) as Record<string, string>,
  );
  const [values, setValues] = useState(initial);
  // Only what he touched is sent: a field left alone must not come back marked as corrected.
  const touched = Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== initial[k]));
  const dirty = Object.keys(touched).length > 0;

  useEffect(() => {
    setDirty(dirty, undefined, undefined, { titulo: "¿Salir sin guardar los cambios?", cuerpo: "Corregiste datos de esta factura que todavía no se han guardado." });
    return () => setDirty(false);
  }, [dirty, setDirty]);

  function save() {
    startTransition(async () => {
      const r = await correctInvoice(invoice.id, touched);
      if ("error" in r) {
        if (!avisarCuentaPausada(r.error)) toast.error(r.error);
        return;
      }
      setDirty(false);
      toast.success("Factura corregida.");
      router.replace(backHref);
    });
  }

  const field = (f: FieldDef) => {
    const id = `invoice-${f.key}`;
    const value = values[f.key];
    const set = (v: string) => setValues((prev) => ({ ...prev, [f.key]: v }));
    // What the invoice already has stays on the list, so one kept in dollars before still shows it.
    const allowed = [...currenciesFor(country), initial[f.key] || NONE];
    const choices = f.kind === "currency" && country === "CO" ? CHOICES.currency!.filter(([v]) => allowed.includes(v)) : CHOICES[f.kind];
    return (
      <div key={f.key} className="flex min-w-0 flex-col gap-2">
        <Label htmlFor={id}>{fieldLabel(f, country)}</Label>
        {choices ? (
          <Select value={value || NONE} onValueChange={(v) => set(v === NONE ? "" : v)}>
            <SelectTrigger id={id} className="w-full min-w-0 bg-background data-[size=default]:h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {choices.map(([v, text]) => (
                <SelectItem key={v} value={v}>
                  {f.kind === "currency" && v !== NONE ? <CurrencyFlagIcon currency={v as PriceCurrency} className="size-4 shrink-0" /> : null}
                  {text}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : f.kind === "long" ? (
          <Textarea id={id} value={value} maxLength={f.max} rows={3} className="text-base" onChange={(e) => set(e.target.value)} />
        ) : (
          <Input
            id={id}
            type={f.kind === "date" ? "date" : "text"}
            inputMode={f.kind === "amount" ? "decimal" : undefined}
            value={value}
            maxLength={f.max}
            className="h-10 text-base"
            onChange={(e) => set(e.target.value)}
          />
        )}
      </div>
    );
  };

  const section = (title: string, fields: readonly FieldDef[]) => (
    <section className="flex flex-col gap-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {fields.map(field)}
    </section>
  );

  return (
    <div className="flex flex-1 flex-col gap-6 md:mx-auto md:w-full md:max-w-[560px]">
      <ScreenBackRow onClick={() => guard(() => router.replace(backHref))} label="Volver a la factura" soloEnTelefono={false} />
      <div className="-mt-2 flex flex-col gap-1">
        <ScreenTitle>Corregir factura</ScreenTitle>
        <p className="text-sm text-muted-foreground">Escribe lo que dice la foto. Si algo no aparece en ella, déjalo vacío.</p>
      </div>
      {photos.map((url, n) => (
        <a key={url} href={url} target="_blank" rel="noopener noreferrer" aria-label={`Abrir la foto ${n + 1} de la factura`} className="overflow-hidden rounded-[10px] border bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element -- a signed, short-lived URL */}
          <img src={url} alt={`Foto ${n + 1} de la factura`} className="max-h-80 w-full object-contain" />
        </a>
      ))}
      {section("Datos de la compra", PURCHASE_FIELDS)}
      {section("Garantía y devoluciones", TERMS_FIELDS)}
      {section("Datos del proveedor", SUPPLIER_FIELDS)}
      <StickyActions>
        <Button type="button" className="w-full" disabled={busy || !dirty} onClick={save}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          Guardar
        </Button>
      </StickyActions>
    </div>
  );
}
