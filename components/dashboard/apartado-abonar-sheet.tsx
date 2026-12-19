"use client";

// «REGISTRAR ABONO» TO A LAYAWAY (CT-186, stage 4) -- frames 6 (`2424:24269`) and 7 (`2424:24393`).
//
// One currency per abono (D10b): «¿A qué moneda abona?» picks the book, the amount is typed in
// that currency or in bolívares, and never more than what is left in it (frame 7, D9). The
// server action repeats every check; here they only make the refusal legible before tapping.
//
// WHAT IS HERE AND NOT IN THE FRAMES
//
//   · The abono's percentage of the currency's total, under the equivalence (owner's rule of
//     2026-12-03, «En el apartado, todo monto va con su porcentaje»).
//   · A currency already paid in full is not offered: its chip would only lead to frame 7.
//   · «Aplicar tasa BCV prevista», the same box as every other payment, when there is one.
//   · The «Abonar» button is disabled while the amount is over (frame 7 draws it normal; the
//     server would refuse it anyway, and a live button that only errors reads as broken).

import { moneyDecimals, roundMoney, moneyTolerance, moneyUnit, widenDecimals, convertedMoney } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AttachmentUploader } from "@/components/dashboard/attachment-uploader";
import { ChipDePago } from "@/components/dashboard/chip-de-pago";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { MetodoDePagoField } from "@/components/dashboard/metodo-de-pago-field";
import { MovementDescriptionField } from "@/components/dashboard/movement-description-field";
import { NOMBRE } from "@/components/dashboard/pago-campos";
import type { DetalleDeApartado } from "@/components/dashboard/apartado-detalle";
import { abonarApartado } from "@/app/(app)/apartados/actions";
import { useGroupedAmount } from "@/hooks/use-grouped-amount";
import { formatBsHoy } from "@/lib/exchange-rate/format";
import { formatCalendarDate } from "@/lib/format";
import { layawayWords } from "@/lib/layaways/naming";
import { percentLabel } from "@/lib/layaways/percent";
import type { PaymentMethod } from "@/lib/payments/methods";
import { FALTA_METODO, mostrarCampoDeMetodo } from "@/lib/payments/required-method";
import { formatAmountForInput, formatPriceAmount, parseMoneyInput, type PriceCurrency } from "@/lib/products/price";

const nombre = (c: PriceCurrency) => NOMBRE[c] ?? c;

export function AbonarApartadoSheet({
  detalle,
  abierta,
  onAbiertaChange,
}: {
  detalle: DetalleDeApartado;
  abierta: boolean;
  onAbiertaChange: (v: boolean) => void;
}) {
  return (
    <Sheet open={abierta} onOpenChange={onAbiertaChange}>
      <SheetContent side="bottom" className="max-h-[90svh] overflow-y-auto rounded-t-2xl">
        <SheetHeader className="px-4 pt-4 pb-0">
          <SheetTitle className="text-xl font-medium">Registrar abono</SheetTitle>
        </SheetHeader>
        <Contenido detalle={detalle} onListo={() => onAbiertaChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function Contenido({ detalle, onListo }: { detalle: DetalleDeApartado; onListo: () => void }) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const words = layawayWords(detalle.country);
  const [trabajando, startTransition] = useTransition();

  // The books with something left: the only ones an abono can go to.
  const libros = detalle.book.filter((b) => b.remaining > moneyTolerance(b.currency));
  const monedas = libros.map((b) => b.currency as PriceCurrency);
  const faltaEn = (c: PriceCurrency) => Math.max(libros.find((b) => b.currency === c)?.remaining ?? 0, 0);
  const totalEn = (c: PriceCurrency) => detalle.book.find((b) => b.currency === c)?.total ?? 0;
  const tasaDe = (c: PriceCurrency): number | null =>
    detalle.rates && (c === "USD" || c === "EUR") ? (c === "EUR" ? detalle.rates.eur : detalle.rates.usd) : null;
  const hayBolivares = monedas.some((c) => tasaDe(c) != null);

  const [destino, setDestino] = useState<PriceCurrency>(monedas[0] ?? "USD");
  // Bolívares by default where there are any: the owner's rule for every payment field since
  // 2026-10-18, and what frame 6 draws.
  const [enBs, setEnBs] = useState(hayBolivares && tasaDe(monedas[0] ?? "USD") != null);
  const [monto, setMonto] = useState("");
  // The cap follows the currency being typed: the business's two or three decimals in dollars and
  // euros (three if what is left has one), four in bolívares, two in pesos.
  const { ref, onChange } = useGroupedAmount(
    monto,
    setMonto,
    moneyDecimals(enBs && tasaDe(destino) != null ? "VES" : destino, widenDecimals(usdEur, [faltaEn(destino)])),
  );
  const [usarPrevista, setUsarPrevista] = useState(false);
  const [metodo, setMetodo] = useState<PaymentMethod | null>(null);
  const [faltaMetodo, setFaltaMetodo] = useState(false);
  const [foto, setFoto] = useState<string | null>(null);
  const [descripcion, setDescripcion] = useState("");

  const tasaPrevista =
    detalle.prevista && (destino === "USD" || destino === "EUR") ? (destino === "EUR" ? detalle.prevista.eur : detalle.prevista.usd) : null;
  const tasa = usarPrevista && tasaPrevista ? tasaPrevista : tasaDe(destino);
  const bsDisponible = tasaDe(destino) != null;
  const usaBs = enBs && bsDisponible;

  // A grouped field: `parseMoneyInput`, never `parseAmount`, which reads a typed $12,345 (three
  // decimals, owner's decision of 2026-12-17) as twelve thousand.
  const tecleado = parseMoneyInput(monto) ?? 0;
  const falta = faltaEn(destino);
  const convertido = usaBs && tasa ? tecleado / tasa : tecleado;
  // Within one cent of what is left, it IS what is left: the same rule as the server action, so
  // the shopkeeper's exact bolívares are not refused for a cent of conversion. «One cent» is one
  // unit of the decimals the business chose.
  const abono = convertido - falta > 0 && convertido - falta <= moneyUnit(destino, usdEur) ? falta : convertedMoney(convertido, falta, destino, usdEur);
  const deMas = abono - falta > moneyTolerance(destino);
  const faltaBsHoy = tasaDe(destino) ? formatBsHoy(roundMoney(falta * (tasaDe(destino) as number), "VES", usdEur)) : null;

  function cambiarMoneda(c: PriceCurrency) {
    setDestino(c);
    if (tasaDe(c) == null) setEnBs(false);
  }

  function guardar() {
    if (detalle.paused || tecleado <= 0 || deMas) return;
    if (!metodo) {
      setFaltaMetodo(true);
      mostrarCampoDeMetodo("apartado-abono-metodo");
      return;
    }
    startTransition(async () => {
      const r = await abonarApartado({
        layawayId: detalle.id,
        // A layaway's books are USD, EUR or COP; bolívares only ever arrive as `entryCurrency`.
        currency: destino as "USD" | "EUR" | "COP",
        amount: usaBs ? null : abono,
        entryCurrency: usaBs ? "VES" : null,
        entryAmount: usaBs ? tecleado : null,
        usarPrevista: usaBs && usarPrevista,
        paymentMethod: metodo,
        photoPath: foto,
        description: descripcion,
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Abono registrado");
      onListo();
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-5 px-4 pt-4 pb-6">
      {detalle.paused ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-400">
          Tu cuenta está pausada. Por ahora no puedes registrar ni modificar nada.
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5 rounded-[14px] border p-4">
        <span className="text-sm">Falta para retirar</span>
        {detalle.book.map((b) => (
          <span key={b.currency} className="flex items-center gap-2">
            <CurrencyFlagIcon currency={b.currency as PriceCurrency} className="size-4 shrink-0" />
            <span className="text-base font-semibold tabular-nums">
              {formatPriceAmount(Math.max(b.remaining, 0), b.currency as PriceCurrency, usdEur)}
            </span>
          </span>
        ))}
      </div>

      <p className="text-base font-semibold">Detalles del abono</p>

      <div className="flex flex-col gap-3 rounded-[14px] border p-4">
        {monedas.length > 1 ? (
          <>
            <p className="text-sm">¿A qué moneda abona?</p>
            <div className="flex flex-wrap gap-2">
              {monedas.map((c) => (
                <ChipDePago key={c} texto={nombre(c)} activo={destino === c} onClick={() => cambiarMoneda(c)}>
                  <CurrencyFlagIcon currency={c} className="size-4 shrink-0" />
                </ChipDePago>
              ))}
            </div>
          </>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="apartado-abono-monto">Monto</Label>
          <div className="flex items-start gap-1">
            <div className="relative min-w-0 flex-1">
              <Input
                id="apartado-abono-monto"
                ref={ref}
                className={`${monto ? "pr-9" : ""} ${deMas ? "border-destructive" : ""}`}
                inputMode="decimal"
                value={monto}
                onChange={onChange}
                placeholder="00"
                aria-invalid={deMas ? true : undefined}
              />
              {monto ? (
                <button
                  type="button"
                  aria-label="Borrar el monto"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setMonto("")}
                  className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {bsDisponible ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="outline" className="h-9 shrink-0 gap-2" aria-label="Moneda que te entrega">
                    <CurrencyFlagIcon currency={usaBs ? "VES" : destino} className="size-4 shrink-0" />
                    <span className="text-xs">{usaBs ? "Bolívares" : nombre(destino)}</span>
                    <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {[true, false].map((bs) => (
                    <DropdownMenuItem
                      key={String(bs)}
                      onSelect={() => {
                        if (bs === usaBs) return;
                        // Re-expressed, as in the sale's sheet: the figure keeps its value.
                        const n = parseMoneyInput(monto);
                        const t = tasaDe(destino);
                        // Written with the target currency's decimals: the business's two or three in dollars and euros.
                        if (n != null && n > 0 && t)
                          setMonto(formatAmountForInput(bs ? n * t : n / t, { miles: true, maxDecimales: moneyDecimals(bs ? "VES" : destino, usdEur) }));
                        setEnBs(bs);
                      }}
                    >
                      <CurrencyFlagIcon currency={bs ? "VES" : destino} className="size-4 shrink-0" />
                      {bs ? "Bolívares" : nombre(destino)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
          {deMas ? (
            <p className="text-xs text-destructive">
              Al {words.lower} le faltan {formatPriceAmount(falta, destino, usdEur)} en {nombre(destino).toLowerCase()}
              {faltaBsHoy ? ` (${faltaBsHoy})` : ""}. Escribe esa cantidad o menos.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Falta {formatPriceAmount(falta, destino, usdEur)} en {nombre(destino).toLowerCase()}
              {faltaBsHoy ? `: ${faltaBsHoy}` : ""}.
            </p>
          )}
        </div>

        {usaBs && detalle.prevista && tasaPrevista ? (
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox checked={usarPrevista} onCheckedChange={(v) => setUsarPrevista(v === true)} />
            Aplicar tasa BCV prevista para el {formatCalendarDate(detalle.prevista.fecha)}
          </label>
        ) : null}

        {usaBs ? (
          <div className="flex items-end justify-between gap-2">
            <span className="flex flex-col gap-0.5">
              <span className="text-xs font-medium">Equivalencia</span>
              <span className={`text-xl font-semibold tabular-nums ${deMas ? "text-destructive" : "text-money-in"}`}>
                {formatPriceAmount(abono, destino, usdEur)}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-xs">
              {nombre(destino)}
              <CurrencyFlagIcon currency={destino} className="size-4" />
            </span>
          </div>
        ) : null}
        {tecleado > 0 && !deMas ? (
          <p className="text-xs text-muted-foreground tabular-nums">
            {percentLabel(abono, totalEn(destino))} del total en {nombre(destino).toLowerCase()}
          </p>
        ) : null}
      </div>

      <MetodoDePagoField
        id="apartado-abono-metodo"
        bookCurrency={destino}
        value={metodo}
        onValueChange={(m) => {
          setMetodo(m);
          setFaltaMetodo(false);
        }}
        error={faltaMetodo && !metodo ? FALTA_METODO : null}
        disabled={detalle.paused}
      />

      <div className="flex flex-col gap-2">
        <Label>Foto (opcional)</Label>
        <AttachmentUploader ownerId={detalle.ownerId} value={foto} onChange={setFoto} />
      </div>

      <MovementDescriptionField id="apartado-abono-nota" value={descripcion} onChange={setDescripcion} maxLength={500} />

      <Button
        type="button"
        className="h-10 w-full text-base"
        disabled={detalle.paused || trabajando || tecleado <= 0 || deMas}
        onClick={guardar}
      >
        {trabajando ? "Guardando…" : "Abonar"}
      </Button>
    </div>
  );
}
