"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { ExchangeRateLegalDisclaimer } from "@/components/exchange-rate-legal-disclaimer";
import { updateUsdEurDecimals } from "@/app/(app)/profile/actions";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-context";
import { useTrampaDeAtras } from "@/hooks/use-trampa-de-atras";
import { formatPriceAmount } from "@/lib/products/price";
import { asUsdEurDecimals, USD_EUR_DECIMAL_OPTIONS, type UsdEurDecimals } from "@/lib/money/decimals";

// Mi negocio › «Tasa y decimales» (frame MP-04 of «Mi negocio · propuesta: un menú que abre
// pantallas (2026-12-28)»). Venezuela only. It gathers the two sections that sat in the middle of
// the long Mi negocio page until 2026-12-28, with their copy unchanged:
//
// - «Tasa de cambio». Not drawn in frame 1928:24764, kept by the owner's decision on 2026-11-02
//   («Mantenerla»): it can't be changed, but it is where a Venezuelan owner reads which rate the
//   app uses and its legal note.
// - «Decimales en dólares y euros» (owner's request of 2026-12-18). It saved with the business's
//   data until 2026-12-28; on its own screen it has its own «Guardar cambios», and leaving with
//   a choice not saved asks first, like «Datos del negocio» does.
export function CurrencySettingsForm({ initialDecimals }: { initialDecimals: UsdEurDecimals }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initialDecimals);
  const [decimals, setDecimals] = useState(initialDecimals);
  const [pending, setPending] = useState(false);
  const { setDirty, guard } = useUnsavedChangesGuard();
  const isDirty = decimals !== saved;

  async function saveNow(): Promise<boolean> {
    const result = await updateUsdEurDecimals(decimals);
    if (result.error) {
      toast.error(result.error);
      return false;
    }
    toast.success("Cambios guardados");
    setSaved(decimals);
    setDirty(false);
    router.refresh();
    return true;
  }

  async function save() {
    setPending(true);
    await saveNow();
    setPending(false);
  }

  const consumeSentinelIfAny = useTrampaDeAtras(isDirty, guard);

  // The shared guard (sidebar, bottom nav, the back arrow) follows the choice: picking the saved
  // value again leaves nothing to lose.
  useEffect(() => {
    if (isDirty) setDirty(true, saveNow, consumeSentinelIfAny);
    else setDirty(false);
    // saveNow and consumeSentinelIfAny read the current choice when called; re-registering on
    // every render would not change what they do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDirty, decimals]);

  // A real browser exit (reload, close the tab) with a choice not saved.
  useEffect(() => {
    if (!isDirty) return;
    function handler(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  return (
    <div className="flex w-full max-w-lg flex-1 flex-col gap-6">
      <section className="flex flex-col gap-4">
        <h2 className="text-base font-semibold">Tasa de cambio</h2>
        <div className="flex flex-col gap-2">
          <Label>Tasa de cambio</Label>
          {/* Locked to BCV_AUTO — owners can't set their own rate right now. "Mi propia tasa" is
              hidden entirely rather than shown disabled, since offering a choice that can never
              be picked is more confusing than just not showing it. */}
          <RadioGroup disabled value="BCV_AUTO">
            <label className="flex items-center gap-2 text-sm">
              <RadioGroupItem value="BCV_AUTO" />
              Tasa BCV automática
            </label>
          </RadioGroup>
        </div>
        <ExchangeRateLegalDisclaimer />
      </section>

      {/* Each option is shown as the amount it writes. */}
      <section className="flex flex-col gap-4">
        <h2 className="text-base font-semibold">Decimales en dólares y euros</h2>
        <RadioGroup
          aria-label="Decimales en dólares y euros"
          value={String(decimals)}
          onValueChange={(v) => setDecimals(asUsdEurDecimals(v))}
        >
          {USD_EUR_DECIMAL_OPTIONS.map((n) => (
            <label key={n} className="flex min-h-11 items-center gap-2.5 rounded-[8px] border bg-background p-3 text-sm leading-5">
              <RadioGroupItem value={String(n)} />
              <span className="flex-1">{n} decimales</span>
              <span className="tabular-nums text-muted-foreground">{formatPriceAmount(13.12, "USD", n)}</span>
            </label>
          ))}
        </RadioGroup>
        <p className="text-xs leading-[17px] text-muted-foreground">
          Así se calculan y se muestran tus montos, también en el catálogo y en el enlace de tus clientes. Las
          ventas que ya registraste no cambian. Un precio que tenga 3 decimales se queda igual hasta que lo edites.
        </p>
      </section>

      <StickyActions>
        <Button type="button" onClick={save} disabled={pending} className="h-10 w-full text-base font-semibold">
          {pending ? "Guardando..." : "Guardar cambios"}
        </Button>
      </StickyActions>
    </div>
  );
}
