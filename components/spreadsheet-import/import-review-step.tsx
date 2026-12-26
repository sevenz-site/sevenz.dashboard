"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { finishFlow } from "@/lib/navigation/finished-flows";
import { toast } from "sonner";
import { Percent } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { ImportRowCard, Note, costText, qty, type RowView } from "@/components/spreadsheet-import/import-row-card";
import type { ImportFlowProps } from "@/components/spreadsheet-import/spreadsheet-import-flow";
import { useSpreadsheetImport, type RowOutcome } from "@/components/spreadsheet-import/spreadsheet-import-provider";
import { createProductsFromSheet, updateProductFromSheet } from "@/app/(app)/productos/actions";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { currencyName, formatPercent, formatPriceAmount, parseMoneyInput, type PriceCurrency } from "@/lib/products/price";
import { IMPORT_CHUNK, existingIndex, priceWithMargin, rowState, type ImportRow } from "@/lib/products/spreadsheet-import";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { cn } from "@/lib/utils";

// THE PRODUCTS OF THE FILE, the last step of «Importar excel». «Crear N productos» takes only the
// rows with nothing left to decide; the rest wait in the list with the reason beside them.

const PAGE = 50;
const plural = (n: number, one: string, many: string) => `${qty(n)} ${n === 1 ? one : many}`;

const FILTERS: { key: string; label: string; has: RowView["status"][] }[] = [
  { key: "all", label: "Todos", has: ["ready", "no_price", "exists", "review", "created", "updated", "kept", "removed"] },
  { key: "ready", label: "Por crear", has: ["ready"] },
  { key: "no_price", label: "Sin precio", has: ["no_price"] },
  { key: "exists", label: "Ya los tienes", has: ["exists"] },
  { key: "review", label: "Revisar", has: ["review"] },
  { key: "done", label: "Listos", has: ["created", "updated", "kept", "removed"] },
];

export function ImportReviewStep({ catalogue, categories, rates, home, onBack }: ImportFlowProps & { onBack: () => void }) {
  const router = useRouter();
  const { state, patch, reset } = useSpreadsheetImport();
  const usdEur = useUsdEurDecimals();
  const [filter, setFilter] = useState("all");
  const [shown, setShown] = useState(PAGE);
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [margin, setMargin] = useState("30");
  const busy = progress != null || busyRow != null;
  const target: PriceCurrency = state.mapping && state.mapping.priceCurrency !== "VES" ? state.mapping.priceCurrency : home;

  const { rows, separate, errors, reviewed, outcomes } = state;
  const views: RowView[] = useMemo(() => {
    const find = existingIndex(catalogue);
    const own = new Set(catalogue.map((p) => p.id));
    return rows.map((row) => {
      const match = separate[row.id] ? null : find(row);
      const refused = errors[row.id];
      const r = rowState(row, { match, reviewed: Boolean(reviewed[row.id]), rates, home: target });
      const notes = refused ? [refused, ...r.notes] : r.notes;
      // Its own id in the catalogue: it was saved and the answer got lost on the way.
      const status = outcomes[row.id] ?? (own.has(row.id) ? "created" : refused && r.state === "ready" ? "review" : r.state);
      return { row, match, notes, status };
    });
  }, [catalogue, rates, target, rows, separate, errors, reviewed, outcomes]);

  const count = (has: RowView["status"][]) => views.reduce((n, v) => n + (has.includes(v.status) ? 1 : 0), 0);
  const ready = views.filter((v) => v.status === "ready");
  // Said before creating: a whole list in the wrong currency is hundreds of wrong prices.
  const readyCurrencies = [...new Set(ready.flatMap(({ row }) => [...(row.price != null ? [row.priceCurrency] : []), ...(row.wholesale != null ? [row.wholesaleCurrency] : [])]))];
  const open = count(["ready", "no_price", "exists", "review"]);
  const created = count(["created"]);
  const active = FILTERS.find((f) => f.key === filter && (f.key === "all" || count(f.has) > 0)) ?? FILTERS[0];
  const list = views.filter((v) => active.has.includes(v.status));

  // ── ONE MARGIN FOR ALL. Also over the rows an earlier margin priced, so changing 30 for 40
  // recalculates them; never over a price from the file or one he typed.
  const marginPct = parseMoneyInput(margin);
  const withCost = views.filter(
    (v) => v.row.cost != null && (v.status === "no_price" || (state.byMargin[v.row.id] && (v.status === "ready" || v.status === "review"))),
  );
  const priced =
    marginPct == null
      ? []
      : withCost.flatMap(({ row }) => {
          const price = priceWithMargin(row, marginPct, target, rates, usdEur);
          return price == null ? [] : [{ row, price }];
        });
  const example = priced[0];

  const known = new Set(categories.map((c) => c.toLocaleLowerCase("es")));
  const newCategories = [
    ...new Map(ready.flatMap(({ row: { category: c } }) => (c && !known.has(c.toLocaleLowerCase("es")) ? [[c.toLocaleLowerCase("es"), c] as const] : []))).values(),
  ];

  const setRow = (id: string, change: Partial<ImportRow>) => patch((s) => ({ rows: s.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) }));
  const setOutcome = (id: string, outcome: RowOutcome | null) =>
    patch((s) => {
      const next = { ...s.outcomes };
      if (outcome) next[id] = outcome;
      else delete next[id];
      return { outcomes: next };
    });

  function applyMargin() {
    const prices = new Map(priced.map((p) => [p.row.id, p.price]));
    patch((s) => ({
      rows: s.rows.map((r) => (prices.has(r.id) ? { ...r, price: prices.get(r.id)!, priceCurrency: target } : r)),
      byMargin: { ...s.byMargin, ...Object.fromEntries(priced.map((p) => [p.row.id, true as const])) },
    }));
    toast.success(`${plural(priced.length, "producto quedó", "productos quedaron")} con precio. Todavía no se han creado.`);
  }

  async function createAll() {
    setAsking(false);
    const toSave = ready.map((v) => v.row);
    let saved = 0;
    let refused = 0;
    setProgress({ done: 0, total: toSave.length });
    try {
      for (let i = 0; i < toSave.length; i += IMPORT_CHUNK) {
        const chunk = toSave.slice(i, i + IMPORT_CHUNK);
        const res = await createProductsFromSheet(
          chunk.map((r) => ({
            id: r.id,
            name: r.name,
            price: r.price,
            priceCurrency: r.priceCurrency,
            wholesale: r.wholesale,
            wholesaleCurrency: r.wholesaleCurrency,
            cost: r.cost,
            costCurrency: r.costCurrency,
            stock: r.stock,
            barcode: r.barcode,
            supplier: r.supplier,
            category: r.category,
            description: r.description,
          })),
          state.publish,
          { flowId: state.flowId, productsFound: state.rows.length, columnsCorrected: state.columnsCorrected },
        );
        if ("error" in res) {
          if (!avisarCuentaPausada(res.error)) {
            toast.error(saved > 0 ? `Se crearon ${qty(saved)} y faltan ${qty(toSave.length - saved)}. ${res.error}` : res.error);
          }
          return;
        }
        saved += res.created.length;
        refused += res.failed.length;
        patch((s) => ({
          outcomes: { ...s.outcomes, ...Object.fromEntries(res.created.map((id) => [id, "created" as const])) },
          errors: { ...s.errors, ...Object.fromEntries(res.failed.map((f) => [f.id, f.error])) },
        }));
        setProgress({ done: Math.min(i + IMPORT_CHUNK, toSave.length), total: toSave.length });
      }
      if (saved > 0) toast.success(`${plural(saved, "producto creado", "productos creados")}.`);
      if (refused > 0) toast.error(`${plural(refused, "producto no se pudo crear", "productos no se pudieron crear")}. Mira el motivo en la lista.`);
    } catch {
      // The connection dropped. Tapping again is safe: each row carries its own id.
      toast.error("Se perdió la conexión. Toca el botón otra vez: lo que ya se creó no se repite.");
    } finally {
      setProgress(null);
    }
  }

  async function update(v: RowView, change: { price: number | null; stock: number | null }) {
    if (!v.match) return;
    setBusyRow(v.row.id);
    try {
      const { error } = await updateProductFromSheet(v.match.id, { ...change, priceCurrency: v.match.priceCurrency });
      if (error) {
        if (!avisarCuentaPausada(error)) toast.error(error);
        return;
      }
      setOutcome(v.row.id, "updated");
      toast.success(`${v.match.name} actualizado.`);
    } catch {
      toast.error("Se perdió la conexión. Intenta de nuevo.");
    } finally {
      setBusyRow(null);
    }
  }

  return (
    <>
      <ScreenBackRow onClick={onBack} label="Volver a las columnas" soloEnTelefono={false} />
      <ScreenTitle>Productos del archivo</ScreenTitle>
      <p className="-mt-2 break-words text-sm text-muted-foreground">
        {plural(rows.length, "producto", "productos")} en {state.fileName}.
        {state.skipped > 0 ? ` No tomamos en cuenta ${plural(state.skipped, "fila", "filas")} sin nombre o de totales.` : ""}
        {state.sections.length > 0
          ? ` Saltamos ${plural(state.sections.length, "título de sección", "títulos de sección")}: ${state.sections.slice(0, 8).join(", ")}${state.sections.length > 8 ? ` y ${qty(state.sections.length - 8)} más` : ""}. Si es un producto, escríbele su precio en el archivo.`
          : ""}
      </p>

      {withCost.length > 0 ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <div className="flex flex-col gap-0.5">
            <Label htmlFor="import-margin" className="text-base font-semibold">
              Pon un margen para todos
            </Label>
            <p className="text-sm text-muted-foreground">
              {plural(withCost.length, "producto tiene costo", "productos tienen costo")} y el archivo no trae su precio de venta.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative w-28 shrink-0">
              <Input id="import-margin" inputMode="decimal" className="h-10 pr-9" value={margin} onChange={(e) => setMargin(e.target.value)} disabled={busy} />
              <Percent className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            </div>
            <Button type="button" variant="outline" className="h-10 min-w-0 flex-1" disabled={priced.length === 0 || busy} onClick={applyMargin}>
              Poner precio a {qty(priced.length)}
            </Button>
          </div>
          {example && marginPct != null ? (
            <p className="break-words text-sm text-muted-foreground">
              Ejemplo: {example.row.name} cuesta {costText(example.row.cost!, example.row.costCurrency, usdEur)} y quedaría en {formatPriceAmount(example.price, target, usdEur)} con{" "}
              {formatPercent(marginPct)}.
            </p>
          ) : marginPct != null ? (
            <Note>No podemos pasar esos costos a {currencyName(target)} sin la tasa del día.</Note>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
        <Label htmlFor="import-publish" className="flex min-w-0 flex-col items-start gap-0.5">
          <span className="font-semibold">Mostrar en tu catálogo</span>
          <span className="text-sm font-normal text-muted-foreground">Tus clientes los verán en el enlace que compartes.</span>
        </Label>
        <Switch id="import-publish" checked={state.publish} onCheckedChange={(publish) => patch({ publish })} disabled={busy} />
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar productos">
        {FILTERS.filter((f) => f.key === "all" || count(f.has) > 0).map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={active.key === f.key}
            onClick={() => {
              setFilter(f.key);
              setShown(PAGE);
            }}
            className={cn("rounded-full border px-3 py-2 text-[13px]", active.key === f.key && "border-transparent bg-[#272727] text-white dark:bg-white dark:text-[#272727]")}
          >
            {f.label} ({qty(count(f.has))})
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        {list.slice(0, shown).map((v) => (
          <ImportRowCard
            key={v.row.id}
            view={v}
            target={target}
            disabled={busy}
            saving={busyRow === v.row.id}
            onOpen={() => {
              patch({ pendingId: v.row.id });
              router.push("/productos/nuevo?desde=excel");
            }}
            onPrice={(price) => setRow(v.row.id, { price, priceCurrency: target })}
            onAccept={() =>
              patch((s) => {
                const next = { ...s.errors };
                delete next[v.row.id];
                return { reviewed: { ...s.reviewed, [v.row.id]: true }, errors: next };
              })
            }
            onSeparate={() => patch((s) => ({ separate: { ...s.separate, [v.row.id]: true } }))}
            onOutcome={(o) => setOutcome(v.row.id, o)}
            onUpdate={(change) => void update(v, change)}
          />
        ))}
        {list.length > shown ? (
          <Button type="button" variant="outline" onClick={() => setShown((n) => n + PAGE)}>
            Ver más ({qty(list.length - shown)})
          </Button>
        ) : null}
      </div>

      <StickyActions>
        {progress ? (
          <div className="flex flex-col gap-2" role="status">
            <Progress value={(progress.done / progress.total) * 100} />
            <p className="text-center text-sm text-muted-foreground">
              Creando productos: {qty(progress.done)} de {qty(progress.total)}. No cierres la app.
            </p>
          </div>
        ) : open === 0 ? (
          <>
            <p className="text-center text-sm text-muted-foreground">
              {created > 0 ? `${plural(created, "producto creado", "productos creados")}.` : "No queda nada por revisar."}
            </p>
            <Button
              type="button"
              className="h-10 w-full text-base font-semibold"
              onClick={() => {
                finishFlow("sheet_import", "/productos");
                router.push("/productos");
                reset();
              }}
            >
              Ver mi catálogo
            </Button>
          </>
        ) : (
          <Button type="button" className="h-10 w-full text-base font-semibold" disabled={ready.length === 0 || busy} onClick={() => setAsking(true)}>
            {ready.length === 0 ? "Ninguno está listo para crear" : `Crear ${plural(ready.length, "producto", "productos")}`}
          </Button>
        )}
      </StickyActions>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Crear {plural(ready.length, "producto", "productos")}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2">
                <p>Con sus precios en {readyCurrencies.map(currencyName).join(" y ")}.</p>
                <p>{state.publish ? "Se verán en tu catálogo, en el enlace que compartes." : "Quedarán guardados sin mostrarse en tu catálogo."}</p>
                {open > ready.length ? <p>{plural(open - ready.length, "producto queda", "productos quedan")} en la lista por revisar.</p> : null}
                {newCategories.length > 0 ? (
                  <p className="break-words">
                    También se {newCategories.length === 1 ? "creará la categoría" : `crearán ${newCategories.length} categorías`}: {newCategories.slice(0, 6).join(", ")}
                    {newCategories.length > 6 ? "…" : "."}
                  </p>
                ) : null}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void createAll()}>Crear</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
