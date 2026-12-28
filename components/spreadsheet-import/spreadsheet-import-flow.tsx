"use client";

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { FileSpreadsheet, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { ImportReviewStep } from "@/components/spreadsheet-import/import-review-step";
import { Note, qty } from "@/components/spreadsheet-import/import-row-card";
import { useSpreadsheetImport } from "@/components/spreadsheet-import/spreadsheet-import-provider";
import type { SpreadsheetResponse } from "@/app/api/read-spreadsheet/route";
import { currencyName, type BolivarRates, type CostCurrency, type PriceCurrency } from "@/lib/products/price";
import { columnCurrency, FIELD_LABEL, FIELD_ORDER, readRows, suggestMapping, type ExistingProduct, type ImportField, type Mapping } from "@/lib/products/spreadsheet-import";
import { newFlowId } from "@/lib/analytics/flow-client";
import { IMPORT_SHEET_ROUTE } from "@/lib/products/routes";
import { cn } from "@/lib/utils";

// «IMPORTAR EXCEL», owner's request of 2026-12-18, in three steps: the file, what each column is, and
// the products. His answers of that day decide the third: save them one by one or all at once, ask
// row by row about the ones he already has, and one margin for every row with a cost and no price.
//
// THE STEP IS IN THE ADDRESS (`?paso=`), so the phone's back button goes back one step and not out of
// the flow (CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ»). `pushState` and not `router.push`: the
// page reads the whole catalogue, and a change of step needs none of it again.

const MAX_BYTES = 4 * 1024 * 1024;

const STEPS = [
  "Elige tu archivo de Excel (.xlsx) o .csv. Puede tener las columnas en cualquier orden.",
  "Revisa qué es cada columna: nombre, precio, costo, cantidad.",
  "Revisa los productos y créalos todos juntos, o ábrelos uno por uno.",
];

export type ImportFlowProps = {
  catalogue: ExistingProduct[];
  categories: string[];
  rates: BolivarRates | null;
  home: PriceCurrency;
  lastCostCurrency: CostCurrency | null;
};

const goTo = (step: "columnas" | "productos" | null) =>
  window.history.pushState(null, "", step ? `${IMPORT_SHEET_ROUTE}?paso=${step}` : IMPORT_SHEET_ROUTE);

const COLUMN = "flex flex-1 flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]";

const cellFormat = new Intl.NumberFormat("es-VE", { maximumFractionDigits: 4, useGrouping: false });
const cellText = (v: string | number | null | undefined) => (v == null ? "" : typeof v === "number" ? cellFormat.format(v) : v);
// Excel's own column letters, for a file with no titles.
const columnLetter = (i: number): string => (i < 26 ? "" : columnLetter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

export function SpreadsheetImportFlow(props: ImportFlowProps) {
  const step = useSearchParams().get("paso");
  const { state } = useSpreadsheetImport();
  // THE CATALOGUE IS READ AGAIN WITH EVERY FILE. The page read it when it opened, and the steps never
  // ask the server for it: on 2026-12-18 the same file loaded twice in a row offered to create its
  // products again instead of saying «Ya lo tienes». Here and not in the upload step, which unmounts.
  const router = useRouter();
  const [checking, startCheck] = useTransition();
  // After a reload the address still names a step and the file is gone: back to the first one.
  if (step === "productos" && state.rows.length > 0) {
    return (
      <div className={COLUMN}>
        <ImportReviewStep {...props} onBack={() => goTo("columnas")} />
      </div>
    );
  }
  if (step && state.mapping) return <ColumnsStep {...props} mapping={state.mapping} checking={checking} />;
  return <UploadStep {...props} onLoaded={() => startCheck(() => router.refresh())} />;
}

// ── 1. THE FILE ───────────────────────────────────────────────────────

function UploadStep({ home, lastCostCurrency, onLoaded }: ImportFlowProps & { onLoaded: () => void }) {
  const { state, patch, reset } = useSpreadsheetImport();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > MAX_BYTES) {
      setError("El archivo pesa más de 4 MB. Quítale las imágenes o divídelo en dos.");
      return;
    }
    setReading(true);
    const flowId = newFlowId();
    try {
      const res = await fetch("/api/read-spreadsheet", { method: "POST", headers: { "Content-Type": "application/octet-stream", "x-flow-id": flowId }, body: file });
      const data = (await res.json().catch(() => null)) as (SpreadsheetResponse & { error?: string }) | null;
      if (!res.ok || !data?.sheets?.length) {
        setError(data?.error ?? "No pudimos leer el archivo. Intenta de nuevo.");
        return;
      }
      reset();
      patch({ flowId, fileName: file.name, sheets: data.sheets, sheetIndex: 0, mapping: suggestMapping(data.sheets[0].rows, home, lastCostCurrency) });
      goTo("columnas");
      onLoaded();
    } catch {
      setError("No pudimos subir el archivo. Revisa tu conexión e intenta de nuevo.");
    } finally {
      setReading(false);
    }
  }

  return (
    <div className={COLUMN}>
      <ScreenBackRow href="/productos" label="Volver al catálogo" soloEnTelefono={false} />
      <ScreenTitle>Importar excel</ScreenTitle>
      <ol className="-mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground marker:font-medium marker:text-foreground">
        {STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>

      {state.mapping ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <p className="text-sm">
            Tienes abierto <strong className="break-all">{state.fileName}</strong>.
          </p>
          <Button type="button" variant="outline" onClick={() => goTo(state.rows.length > 0 ? "productos" : "columnas")}>
            Continuar con este archivo
          </Button>
        </div>
      ) : null}

      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <label
            htmlFor="sheet-file"
            className={cn(
              "flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground hover:bg-accent/50",
              reading && "pointer-events-none opacity-60",
            )}
          >
            {reading ? <Loader2 className="size-6 animate-spin" /> : <FileSpreadsheet className="size-6" />}
            {reading ? "Leyendo el archivo..." : "Toca para elegir tu archivo .xlsx o .csv"}
          </label>
          <input
            id="sheet-file"
            type="file"
            // The types beside the extensions: a phone can grey out a .csv when only its extension
            // is given.
            accept=".xlsx,.xlsm,.csv,text/csv,text/comma-separated-values,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            disabled={reading}
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          {error ? (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

// ── 2. WHAT EACH COLUMN IS ────────────────────────────────────────────

function ColumnsStep({ home, lastCostCurrency, mapping, checking }: ImportFlowProps & { mapping: Mapping; checking: boolean }) {
  const { state, patch } = useSpreadsheetImport();
  const sheet = state.sheets[state.sheetIndex];
  const setMapping = (m: Partial<Mapping>) => patch({ mapping: { ...mapping, ...m } });

  const columns = mapping.fields.map((field, i) => ({
    field,
    title: (mapping.headerRow >= 0 && cellText(sheet.rows[mapping.headerRow][i]?.value)) || `Columna ${columnLetter(i)}`,
    samples: sheet.rows
      .slice(mapping.headerRow + 1)
      .map((r) => cellText(r[i]?.value))
      .filter(Boolean)
      .slice(0, 3),
  }));
  const hasName = mapping.fields.includes("name");
  const hasPrice = mapping.fields.includes("price") || mapping.fields.includes("wholesale");
  const hasCost = mapping.fields.includes("cost");

  function setField(index: number, field: ImportField) {
    // One column per field, except what is added to the name: the new one takes it from the old.
    const fields = mapping.fields.map((f, i): ImportField => (i === index ? field : f === field && field !== "name_extra" ? "ignore" : f));
    const shown = field === "price" || field === "wholesale" || field === "cost" ? columnCurrency(sheet.rows, mapping.headerRow, index, home) : undefined;
    if (!shown) return setMapping({ fields });
    setMapping(field === "cost" ? { fields, costCurrency: shown } : { fields, priceCurrency: shown, priceCurrencyKnown: true });
  }

  function review() {
    const key = JSON.stringify([state.sheetIndex, mapping]);
    if (key !== state.readWith || state.rows.length === 0) {
      const { products, skipped, sections } = readRows(sheet, mapping, home);
      if (products.length === 0) {
        toast.error("No encontramos productos con esas columnas. Revisa cuál es el nombre.");
        return;
      }
      const proposed = suggestMapping(sheet.rows, home, lastCostCurrency).fields;
      const columnsCorrected = mapping.fields.filter((f, i) => f !== proposed[i]).length;
      patch({ columnsCorrected, rows: products, skipped, sections, readWith: key, outcomes: {}, errors: {}, reviewed: {}, separate: {}, byMargin: {} });
    }
    goTo("productos");
  }

  return (
    <div className={COLUMN}>
      <ScreenBackRow onClick={() => goTo(null)} label="Volver a elegir el archivo" soloEnTelefono={false} />
      <ScreenTitle>Revisa las columnas</ScreenTitle>
      <p className="-mt-2 text-sm text-muted-foreground">Esto es lo que entendimos de tu archivo. Si una columna es otra cosa, cámbiala.</p>

      {state.sheets.length > 1 ? (
        <Pick
          id="sheet-pick"
          label="Hoja"
          value={String(state.sheetIndex)}
          onChange={(v) => patch({ sheetIndex: Number(v), mapping: suggestMapping(state.sheets[Number(v)].rows, home, lastCostCurrency) })}
          options={state.sheets.map((s, i) => [String(i), `${s.name} (${qty(s.rows.length)} filas)`])}
        />
      ) : null}
      <Pick
        id="header-pick"
        label="Fila con los títulos"
        value={String(mapping.headerRow)}
        onChange={(v) => setMapping({ headerRow: Number(v) })}
        options={[
          ["-1", "Mi archivo no tiene títulos"],
          ...sheet.rows.slice(0, 15).map((r, i): [string, string] => [
            String(i),
            `Fila ${sheet.lines[i]}: ${r
              .map((c) => cellText(c.value))
              .filter(Boolean)
              .join(" · ")
              .slice(0, 40)}`,
          ]),
        ]}
      />

      <div className="flex flex-col gap-3">
        {columns.map((c, i) => (
          <div key={i} className={cn("flex flex-col gap-2 rounded-lg border p-3", c.field === "ignore" && "bg-muted/40")}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="line-clamp-2 break-words font-semibold">{c.title}</span>
              <span className="truncate text-sm text-muted-foreground">{c.samples.length > 0 ? c.samples.join(" · ") : "Vacía"}</span>
            </div>
            <Pick
              ariaLabel={`Qué es la columna ${c.title}`}
              value={c.field}
              onChange={(v) => setField(i, v as ImportField)}
              options={FIELD_ORDER.map((f) => [f, FIELD_LABEL[f]])}
            />
          </div>
        ))}
      </div>

      {hasPrice ? (
        <CurrencyPick id="price-currency" label="Los precios están en" value={mapping.priceCurrency} onChange={(v) => setMapping({ priceCurrency: v, priceCurrencyKnown: true })} />
      ) : null}
      {hasPrice && !mapping.priceCurrencyKnown ? (
        <Note>
          Tu archivo no dice en qué moneda están los precios. Pusimos {currencyName(mapping.priceCurrency)}: cámbiala si no es esa.
        </Note>
      ) : null}
      {hasPrice && mapping.priceCurrency === "VES" ? (
        <Note>
          En Sevenz los precios se guardan en dólares o euros. Si tu archivo trae esa columna, elígela como precio. Si no, pon un margen sobre el costo en el paso
          siguiente.
        </Note>
      ) : null}
      {hasCost ? (
        <CurrencyPick
          id="cost-currency"
          label="Los costos están en"
          value={mapping.costCurrency === "OTHER" ? home : mapping.costCurrency}
          onChange={(v) => setMapping({ costCurrency: v })}
        />
      ) : null}
      {!hasPrice ? (
        <Note>
          {hasCost
            ? "Ninguna columna es el precio de venta. En el paso siguiente puedes ponerle un margen a todos."
            : "Ninguna columna es el precio de venta ni el costo. Tendrás que escribir el precio de cada producto."}
        </Note>
      ) : null}
      {!hasName ? <Note>Elige cuál columna es el nombre del producto.</Note> : null}

      <StickyActions>
        <Button type="button" className="h-10 w-full text-base font-semibold" disabled={!hasName || checking} onClick={review}>
          {checking ? <Loader2 className="size-4 animate-spin" /> : null}
          Continuar
        </Button>
      </StickyActions>
    </div>
  );
}

function Pick({
  id,
  label,
  ariaLabel,
  value,
  onChange,
  options,
  flags = false,
}: {
  id?: string;
  label?: string;
  ariaLabel?: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
  // The options are currencies: each one carries its flag (DESIGN-SYSTEM.md).
  flags?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {label ? <Label htmlFor={id}>{label}</Label> : null}
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-label={ariaLabel} className="w-full min-w-0 bg-background data-[size=default]:h-10">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([v, text]) => (
            <SelectItem key={v} value={v}>
              {flags ? <CurrencyFlagIcon currency={v as PriceCurrency} className="size-4 shrink-0" /> : null}
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function CurrencyPick({ id, label, value, onChange }: { id: string; label: string; value: PriceCurrency; onChange: (v: PriceCurrency) => void }) {
  const options: PriceCurrency[] = ["USD", "EUR", "VES", "COP"];
  return (
    <Pick
      flags
      id={id}
      label={label}
      value={value}
      onChange={(v) => onChange(v as PriceCurrency)}
      options={options.map((c) => [c, currencyName(c).replace(/^./, (x) => x.toUpperCase())])}
    />
  );
}
