"use client";

import { moneyDecimals, roundMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ChipDePago } from "@/components/dashboard/chip-de-pago";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { NOMBRE } from "@/components/dashboard/pago-campos";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { formatBsHoy } from "@/lib/exchange-rate/format";
import { bolivaresEnLibro } from "@/lib/exchange-rate/monto-en-bolivares";
import type { LedgerCurrency } from "@/lib/types";
import { useGroupedAmount } from "@/hooks/use-grouped-amount";
import { formatPriceAmount, parseMoneyInput, type BolivarRates, type PriceCurrency } from "@/lib/products/price";

// STEP 2 OF A SALE WITH NO PRODUCT: «2/4 Monto». Option A of «Omitir», chosen by the owner on
// 2026-11-25, with his addition of the same day: «Debajo del input "Monto de venta" agrega botón
// "Agregar monto en Euro" con estilo outlined», so the payment step draws both cards «como ocurre
// actualmente si selecciona producto con euros y dolares».
//
// ONE FIELD PER CURRENCY, NEVER TWO OF THE SAME. With one field its currency can be changed; with
// two, each one has its own and neither changes, or the pair could end up both in euros.
//
// ONLY THE CURRENCIES OF THE LEDGER (owner's decision: «Solo dólares y euros», pesos in
// Colombia). A Colombian sale has one book, so there is no menu and no second amount.
//
// THE DESCRIPTION IS THE SALE'S NAME, up to 120 characters like any line's, and it is asked here
// and not again in the payment sheet.
//
// ── BOLÍVARES, AND THE LEDGER THEY ARE SAVED IN (owner's request of 2026-12-17) ──
//
// «se debe agregar en el dropdown donde se seleccionan las monedas la opción de Bolívares y mostrar
// equivalencia en dólares y Euros, ya que los clientes pagan en Bolívares, el dueño selecciona en
// cuál equivalencia guardar». The ledger is still dollars or euros (bolívares are never a book), so
// a field typed in bolívares carries its `destino`, and two rows under it say what each ledger
// would keep: «Guardar en dólares · $10,63».
//
// ASKED EVERY TIME, NEVER REMEMBERED: the owner's answer of that day, «Preguntar siempre la
// equivalencia, sino la selecciona se muestra en rojo como inputs obligatorios». It was offered
// to remember the last choice and he declined. The rows are born empty and go red like
// «¿Cómo paga?» (DESIGN-SYSTEM.md, «Una elección obligatoria con chips nace vacía…»).
//
// THE TYPED FIGURE TRAVELS TO THE SERVER, which converts it again with the same formula
// (`bolivaresEnLibro`) and keeps it on the line (`sale_lines.entry_amount`, migration 271): the
// sale's card and the client's link show «Bs. 10.000,00» as typed, never a reconversion
// (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»).

export type MontoTecleado = {
  /** `"VES"` when typed in bolívares; otherwise the ledger currency itself. */
  currency: PriceCurrency;
  text: string;
  /** Only with `"VES"`: the ledger it is saved in. Null until the owner taps a row. */
  destino?: LedgerCurrency | null;
};

/** The ledger a typed amount lands in; null for bolívares whose ledger is not chosen yet. */
export function libroDelMonto(m: MontoTecleado): PriceCurrency | null {
  return m.currency === "VES" ? (m.destino ?? null) : m.currency;
}

/** What the ledger keeps for a typed amount, converted when it was typed in bolívares. */
export function montoEnLibro(m: MontoTecleado, rates: BolivarRates | null, usdEur: UsdEurDecimals): number | null {
  const valor = montoValido(m.text, usdEur, m.currency);
  if (valor == null) return null;
  if (m.currency !== "VES") return valor;
  if (!m.destino || !rates) return null;
  const enLibro = bolivaresEnLibro(valor, m.destino, rates, usdEur);
  return enLibro != null && enLibro > 0 ? enLibro : null;
}

/** Longest name of a sale line (migration 124). */
const MAX_DESCRIPCION = 120;

const SINGULAR: Partial<Record<PriceCurrency, string>> = { USD: "Dólar", EUR: "Euro" };

/** What each field holds as a number; `null` when there is nothing that can be charged. */
export function montoValido(text: string, usdEur: UsdEurDecimals, currency?: PriceCurrency): number | null {
  // `parseMoneyInput`, not `parseAmount`: this is a grouped field, and with dollars and euros at
  // three decimals (owner's decision of 2026-12-17) a typed «12,345» is twelve dollars, never
  // twelve thousand.
  const n = parseMoneyInput(text);
  if (n == null || !Number.isFinite(n)) return null;
  // Bolívares keep four decimals (owner's rule of 2026-11-17, `BS_DECIMALS`); dollars and euros
  // three (owner's decision of 2026-12-17); the rest, two. `roundMoney` knows each.
  const redondeado = roundMoney(n, currency, usdEur);
  return redondeado > 0 ? redondeado : null;
}

export function PasoMonto({
  montos,
  onMontos,
  descripcion,
  onDescripcion,
  monedas,
  rates,
  cargando,
  onReintentar,
  onContinuar,
}: {
  montos: MontoTecleado[];
  onMontos: (m: MontoTecleado[]) => void;
  descripcion: string;
  onDescripcion: (d: string) => void;
  /** The ledger's currencies. Empty while they are being read. */
  monedas: PriceCurrency[];
  rates: BolivarRates | null;
  cargando: boolean;
  onReintentar: () => void;
  onContinuar: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  // A bolívares amount whose ledger was not chosen when «Continuar» was tapped.
  const [faltaDestino, setFaltaDestino] = useState(false);

  // THE CURRENCIES COULD NOT BE READ: said, with a way out, instead of a form that would let the
  // shopkeeper type an amount and refuse it at the end with the client waiting.
  if (monedas.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-start gap-3">
        <p className="text-sm text-muted-foreground">
          {cargando ? "Cargando…" : "No pudimos leer los datos de tu negocio. Revisa tu conexión."}
        </p>
        {cargando ? null : (
          <Button type="button" variant="outline" className="h-10" onClick={onReintentar}>
            Intentar de nuevo
          </Button>
        )}
      </div>
    );
  }

  // The ledgers already taken by a field: a bolívares field without a ledger takes none yet.
  const libre = monedas.find((m) => !montos.some((x) => libroDelMonto(x) === m));
  // Bolívares are offered only where they can be converted: a Venezuelan business with a rate.
  const opcionesDeMoneda: PriceCurrency[] = rates && monedas.some((m) => m !== "COP") ? [...monedas, "VES"] : monedas;
  const montosEscritos = montos.length > 0 && montos.every((m) => montoValido(m.text, usdEur, m.currency) != null);
  const sinDestino = montos.some((m) => m.currency === "VES" && !m.destino);
  const listo = montosEscritos && !sinDestino && montos.every((m) => montoEnLibro(m, rates, usdEur) != null);

  return (
    <div className="flex flex-1 flex-col gap-4">
      {montos.map((m, i) => (
        <CampoDeMonto
          key={i}
          monto={m}
          etiqueta={montos.length > 1 ? `Monto en ${nombreDe(m.currency)}` : "Monto de la venta"}
          opciones={montos.length > 1 ? [] : opcionesDeMoneda}
          // The ledgers this bolívares field may land in: not one another field already holds.
          destinos={monedas.filter(
            (c): c is LedgerCurrency =>
              (c === "USD" || c === "EUR") && !montos.some((x, j) => j !== i && libroDelMonto(x) === c),
          )}
          faltaDestino={faltaDestino}
          onDestino={(destino) => {
            setFaltaDestino(false);
            onMontos(montos.map((x, j) => (j === i ? { ...x, destino } : x)));
          }}
          rates={rates}
          onText={(text) => onMontos(montos.map((x, j) => (j === i ? { ...x, text } : x)))}
          // Into bolívares the ledger starts unchosen (asked every time); out of them it goes.
          onCurrency={(currency) =>
            onMontos(
              montos.map((x, j) =>
                j === i ? { currency, text: x.text, ...(currency === "VES" ? { destino: null } : {}) } : x,
              ),
            )
          }
          onQuitar={i > 0 ? () => onMontos(montos.filter((_, j) => j !== i)) : undefined}
        />
      ))}

      {libre ? (
        <Button
          type="button"
          variant="outline"
          className="h-10 w-full"
          onClick={() => onMontos([...montos, { currency: libre, text: "" }])}
        >
          <Plus className="size-4" aria-hidden="true" />
          Agregar monto en {SINGULAR[libre] ?? NOMBRE[libre] ?? libre}
        </Button>
      ) : null}

      <div className="flex flex-col gap-2">
        <Label htmlFor="venta-descripcion">Descripción (opcional)</Label>
        <Textarea
          id="venta-descripcion"
          className="min-h-24 text-base"
          maxLength={MAX_DESCRIPCION}
          placeholder="Ej.: recarga de teléfono"
          value={descripcion}
          onChange={(e) => onDescripcion(e.target.value)}
        />
      </div>

      <StickyActions>
        {/* ENABLED WITHOUT THE LEDGER CHOSEN, so the tap can say what is missing: the rows go red
            and come into view, as «¿Cómo paga?» does. Disabled only while an amount is missing. */}
        <Button
          type="button"
          className="h-10 w-full"
          disabled={!montosEscritos}
          onClick={() => {
            if (sinDestino) {
              setFaltaDestino(true);
              document.getElementById("venta-monto-destino")?.scrollIntoView({ block: "center", behavior: "smooth" });
              return;
            }
            if (listo) onContinuar();
          }}
        >
          Continuar
        </Button>
      </StickyActions>
    </div>
  );
}

/** «Dólares», «Euros», «Bolívares». */
function nombreDe(c: PriceCurrency): string {
  return c === "VES" ? "Bolívares" : (NOMBRE[c] ?? c);
}

function CampoDeMonto({
  monto,
  etiqueta,
  opciones,
  destinos,
  faltaDestino,
  onDestino,
  rates,
  onText,
  onCurrency,
  onQuitar,
}: {
  monto: MontoTecleado;
  etiqueta: string;
  /** Empty: the currency is fixed and drawn as a plain chip. */
  opciones: PriceCurrency[];
  /** With bolívares: the ledgers offered as rows. */
  destinos: LedgerCurrency[];
  faltaDestino: boolean;
  onDestino: (d: LedgerCurrency) => void;
  rates: BolivarRates | null;
  onText: (t: string) => void;
  onCurrency: (c: PriceCurrency) => void;
  onQuitar?: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  const { ref, onChange } = useGroupedAmount(monto.text, onText, moneyDecimals(monto.currency, usdEur));
  const id = `venta-monto-${monto.currency}`;
  const valor = montoValido(monto.text, usdEur, monto.currency);
  const enBolivares = monto.currency === "VES";
  const tasa = rates && !enBolivares ? (monto.currency === "EUR" ? rates.eur : rates.usd) : null;
  const nombre = nombreDe(monto.currency);
  const moneda = (
    <>
      <CurrencyFlagIcon currency={monto.currency} className="size-4 shrink-0" />
      <span className="text-xs">{nombre}</span>
    </>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{etiqueta}</Label>
        {onQuitar ? (
          <button
            type="button"
            aria-label={`Quitar el ${etiqueta.toLowerCase()}`}
            onClick={onQuitar}
            className="-m-1 rounded-md p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="flex items-stretch gap-2">
        <Input
          id={id}
          ref={ref}
          className="h-10 min-w-0 flex-1"
          inputMode="decimal"
          autoComplete="off"
          placeholder="00"
          value={monto.text}
          onChange={onChange}
        />
        {opciones.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" className="h-10 w-32 shrink-0 justify-between gap-2" aria-label="Moneda de la venta">
                {moneda}
                <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {opciones.map((c) => (
                <DropdownMenuItem key={c} onSelect={() => onCurrency(c)}>
                  <CurrencyFlagIcon currency={c} className="size-4 shrink-0" />
                  {nombreDe(c)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className="flex h-10 w-28 shrink-0 items-center gap-2 rounded-[10px] border px-3">{moneda}</span>
        )}
      </div>
      {/* The bolívares of today, under what was typed and never in its place. */}
      {valor != null && tasa ? (
        <p className="text-xs text-muted-foreground tabular-nums">{formatBsHoy(valor * tasa)}</p>
      ) : null}

      {/* TYPED IN BOLÍVARES: ONE ROW PER LEDGER, «Guardar en dólares · $10,63», none chosen at
          first. The owner's two answers of 2026-12-17: rows under the field, and asked every
          time. The figure appears as soon as there is an amount to convert. */}
      {enBolivares ? (
        <div id="venta-monto-destino" className="flex flex-col gap-2">
          <div role="radiogroup" aria-label="¿En qué moneda se guarda?" className="flex flex-col items-start gap-2">
            {destinos.map((d) => {
              const enLibro = valor != null && rates ? bolivaresEnLibro(valor, d, rates, usdEur) : null;
              return (
                <ChipDePago
                  key={d}
                  texto={`Guardar en ${d === "EUR" ? "euros" : "dólares"}${enLibro != null ? ` · ${formatPriceAmount(enLibro, d, usdEur)}` : ""}`}
                  activo={monto.destino === d}
                  invalido={faltaDestino && !monto.destino}
                  onClick={() => onDestino(d)}
                >
                  <CurrencyFlagIcon currency={d} className="size-4 shrink-0" />
                </ChipDePago>
              );
            })}
          </div>
          {faltaDestino && !monto.destino ? (
            <p role="alert" className="text-xs text-destructive">
              Elige en qué moneda se guarda.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
