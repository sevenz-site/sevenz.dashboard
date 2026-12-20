"use client";

import { useState, type ReactNode } from "react";
import { ChevronRight, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RowOutcome } from "@/components/spreadsheet-import/spreadsheet-import-provider";
import { currencyName, formatPriceAmount, parseMoneyInput, type CostCurrency, type PriceCurrency } from "@/lib/products/price";
import type { ExistingProduct, ImportRow, RowState } from "@/lib/products/spreadsheet-import";
import type { UsdEurDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { cn } from "@/lib/utils";

// ONE PRODUCT OF THE FILE, in «Importar excel». Its look is the one of «Crear con AI»'s line card.

export type RowView = { row: ImportRow; match: ExistingProduct | null; notes: string[]; status: RowState | RowOutcome };

const quantityFormat = new Intl.NumberFormat("es-VE", { maximumFractionDigits: 3 });
export const qty = (v: number) => quantityFormat.format(v);
export const costText = (amount: number, currency: CostCurrency, usdEur: UsdEurDecimals) => (currency === "OTHER" ? qty(amount) : formatPriceAmount(amount, currency, usdEur));

const CHIP: Record<RowView["status"], { text: string; cls: string }> = {
  ready: { text: "Por crear", cls: "border-border text-muted-foreground" },
  no_price: { text: "Sin precio", cls: "border-amber-400/60 text-amber-700 dark:text-amber-400" },
  exists: { text: "Ya lo tienes", cls: "border-amber-400/60 text-amber-700 dark:text-amber-400" },
  review: { text: "Revisar", cls: "border-amber-400/60 text-amber-700 dark:text-amber-400" },
  created: { text: "Creado", cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" },
  updated: { text: "Actualizado", cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" },
  kept: { text: "Sin cambios", cls: "border-border text-muted-foreground" },
  removed: { text: "Quitado", cls: "border-border text-muted-foreground" },
};
const AMBER = "border-amber-300 bg-amber-50 dark:border-amber-500/20 dark:bg-amber-500/10";
const GREEN = "border-emerald-500/30 bg-emerald-50/60 dark:border-emerald-500/20 dark:bg-emerald-500/5";
const BACKGROUND: Record<RowView["status"], string> = {
  ready: "",
  no_price: AMBER,
  exists: AMBER,
  review: AMBER,
  created: GREEN,
  updated: GREEN,
  kept: "",
  removed: "opacity-60",
};

export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

export function ImportRowCard({
  view: { row, match, notes, status },
  target,
  disabled,
  saving,
  onOpen,
  onPrice,
  onAccept,
  onSeparate,
  onOutcome,
  onUpdate,
}: {
  view: RowView;
  // The currency a price typed here is in.
  target: PriceCurrency;
  disabled: boolean;
  saving: boolean;
  onOpen: () => void;
  onPrice: (price: number) => void;
  onAccept: () => void;
  onSeparate: () => void;
  onOutcome: (o: RowOutcome | null) => void;
  onUpdate: (change: { price: number | null; stock: number | null }) => void;
}) {
  const [typed, setTyped] = useState("");
  const usdEur = useUsdEurDecimals();
  const chip = CHIP[status];
  const done = status === "created" || status === "updated" || status === "kept" || status === "removed";
  const detail = [
    row.price != null ? formatPriceAmount(row.price, row.priceCurrency, usdEur) : null,
    row.wholesale != null ? `Mayor ${formatPriceAmount(row.wholesale, row.wholesaleCurrency, usdEur)}` : null,
    row.cost != null ? `Costo ${costText(row.cost, row.costCurrency, usdEur)}` : null,
    row.stock != null ? `${qty(row.stock)} und` : "Sin cantidad",
  ].filter(Boolean);
  const typedPrice = parseMoneyInput(typed);
  const validPrice = typedPrice != null && typedPrice > 0;

  // ── WHAT «ACTUALIZAR» WOULD CHANGE. Only what is different, and the price only in the product's
  // own currency (see `updateProductFromSheet`).
  const sameCurrency = match?.price != null && row.priceCurrency === match.priceCurrency;
  const newPrice = match && row.price != null && sameCurrency && row.price !== match.price ? row.price : null;
  const newStock = match && row.stock != null && row.stock !== match.stock ? row.stock : null;

  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border p-3", BACKGROUND[status])}>
      <button type="button" onClick={onOpen} disabled={disabled || done || status === "exists"} className="-m-1 flex items-center gap-3 rounded-md p-1 text-left">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 break-words font-semibold">{row.name}</span>
          <span className="text-sm text-muted-foreground">{detail.join(" · ")}</span>
          <span className="line-clamp-1 text-xs text-muted-foreground">
            {[`Fila ${row.line}`, row.category, row.supplier, row.barcode].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium", chip.cls)}>{chip.text}</span>
        {done || status === "exists" ? null : <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
      </button>

      {done ? null : notes.map((n) => <Note key={n}>{n}</Note>)}

      {status === "no_price" ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (validPrice) onPrice(typedPrice);
          }}
        >
          <Input
            aria-label={`Precio de ${row.name} en ${currencyName(target)}`}
            placeholder={`Precio en ${currencyName(target)}`}
            inputMode="decimal"
            className="h-10 min-w-0 flex-1 bg-background"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={disabled}
          />
          <Button type="submit" variant="outline" className="h-10 bg-background" disabled={!validPrice || disabled}>
            Poner precio
          </Button>
        </form>
      ) : null}

      {status === "exists" && match ? (
        <div className="flex flex-col gap-2 border-t border-amber-300/60 pt-2 text-sm dark:border-amber-500/20">
          <p className="break-words">
            Ya tienes <strong>«{match.name}»</strong> en tu catálogo.
          </p>
          {newPrice != null ? (
            <p>
              Precio: {formatPriceAmount(match.price!, match.priceCurrency, usdEur)} → <strong>{formatPriceAmount(newPrice, match.priceCurrency, usdEur)}</strong>
            </p>
          ) : null}
          {newStock != null ? (
            <p>
              Cantidad: {match.stock == null ? "sin cantidad" : qty(match.stock)} → <strong>{qty(newStock)}</strong>. Reemplaza la que tienes, no se suma.
            </p>
          ) : null}
          {row.price != null && !sameCurrency ? (
            <p className="text-muted-foreground">
              {match.price == null
                ? "No lo vendes al detal, así que su precio no cambia."
                : `Su precio está en ${currencyName(match.priceCurrency)} y el del archivo en ${currencyName(row.priceCurrency)}, así que no cambia.`}
            </p>
          ) : null}
          {newPrice != null && match.otherPrices.length > 0 ? (
            <p className="text-muted-foreground">Sigue igual: {match.otherPrices.map((o) => formatPriceAmount(o.amount, o.currency, usdEur)).join(" · ")}.</p>
          ) : null}
          {newPrice != null || newStock != null ? (
            <Button type="button" className="w-full" disabled={disabled} onClick={() => onUpdate({ price: newPrice, stock: newStock })}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {newPrice != null && newStock != null ? "Actualizar precio y cantidad" : newPrice != null ? "Actualizar precio" : "Actualizar cantidad"}
            </Button>
          ) : (
            <p className="text-muted-foreground">El archivo no cambia nada de este producto.</p>
          )}
          <Button type="button" variant="outline" className="w-full bg-background" disabled={disabled} onClick={() => onOutcome("kept")}>
            Dejar como está
          </Button>
          <Button type="button" variant="ghost" className="w-full" disabled={disabled} onClick={onSeparate}>
            Es otro producto: crearlo
          </Button>
        </div>
      ) : null}

      {status === "kept" || status === "removed" ? (
        <Button type="button" variant="ghost" size="sm" className="self-start" disabled={disabled} onClick={() => onOutcome(null)}>
          Deshacer
        </Button>
      ) : done || status === "exists" ? null : (
        <div className="flex flex-wrap gap-2">
          {status === "review" ? (
            <Button type="button" variant="outline" size="sm" className="bg-background" disabled={disabled} onClick={onAccept}>
              Está bien así
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm" className="bg-background" disabled={disabled} onClick={onOpen}>
            Abrir y crear
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onOutcome("removed")}>
            Quitar
          </Button>
        </div>
      )}
    </div>
  );
}
