"use client";

import { track } from "@/lib/mixpanel";
import { useListScreen, useSearchEvent } from "@/lib/analytics/use-search-event";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Broom, ChevronDown, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { combinedBalanceUsd } from "@/lib/exchange-rate/convert";
import type { OwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import {
  CLIENT_STATUS_BADGE_CLASS,
  CLIENT_STATUS_DESCRIPTION,
  CLIENT_STATUS_LABEL,
  type ClientStatus,
  type ClientSummary,
} from "@/lib/types";
import { estadoDeCliente } from "@/lib/estado-del-plazo";
import { foldForSearch } from "@/lib/search/fold";
import { matchesClientDocument } from "@/lib/search/document";

// El estado de filtros y los chips que lo tocan, compartidos por las cuatro
// listas de clientes — Cartera, Clientes, Malas pagas y Papelera — para que no
// se separen: quien aprende los filtros en una pantalla los encuentra iguales
// en la siguiente.
//
// El bloque "Más filtros" que vivía aquí se retiró el 2026-09-20: los mismos
// controles viven ahora dentro de la hoja de búsqueda
// (`client-search-sheet.tsx`), que es el único buscador de la app. Se borró en
// vez de dejarlo sin usar porque dos bloques de filtros sobre el mismo estado
// es exactamente como vuelven a separarse.

const STATUS_OPTIONS: { value: ClientStatus | "todos"; label: string }[] = [
  { value: "todos", label: "Todos los estados" },
  { value: "sin_deuda", label: CLIENT_STATUS_LABEL.sin_deuda },
  { value: "a_favor", label: CLIENT_STATUS_LABEL.a_favor },
  { value: "dentro_del_plazo", label: CLIENT_STATUS_LABEL.dentro_del_plazo },
  { value: "plazo_vencido", label: CLIENT_STATUS_LABEL.plazo_vencido },
  { value: "sin_plazo", label: CLIENT_STATUS_LABEL.sin_plazo },
  { value: "critico", label: CLIENT_STATUS_LABEL.critico },
];

// Alphabetical is the default: an owner looking for a specific person scans
// by name, which is why the search box is the one filter always visible.
// The two amount orders answer the other common question — "quién me debe
// más" — without needing the Monto desde/hasta inputs. "atraso" reproduces
// what this table used to render before any sort control existed (the page
// query's own `order("days_since_payment", desc)`), so an owner who used
// the top of the list as their "who to chase today" view doesn't lose it.
export type SortOption =
  | "nombre"
  | "monto_desc"
  | "monto_asc"
  | "atraso"
  | "fecha_desc"
  | "fecha_asc";

// LAS DOS DE FECHA son del 2026-10-20, pedidas por el dueño. Ordenan por
// `last_movement_at` — la última vez que pasó ALGO con ese cliente, contando
// fiados, abonos y ventas de contado.
//
// NO ES «cliente desde», que ya estaba en la ficha y era gratis. Se le
// preguntó con las tres opciones y su coste delante, y eligió ésta sabiendo
// que era la única que pedía una migración (la `130`). La diferencia se nota
// justo donde importa: un cliente de hace dos años que compró ayer sale
// primero con esta y último con la otra.
const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "nombre", label: "Orden alfabético" },
  { value: "monto_desc", label: "Monto: mayor a menor" },
  { value: "monto_asc", label: "Monto: menor a mayor" },
  { value: "fecha_desc", label: "Más reciente a más antiguo" },
  { value: "fecha_asc", label: "Más antiguo a más reciente" },
  { value: "atraso", label: "Más atrasados primero" },
];

// Which three numbers a row is filtered and sorted by. Defaults to the live
// ledger; Papelera passes the snapshot taken when the client was hidden, so
// its filters agree with the amounts printed on its own cards.
export type RowBalances = { cop: number; usd: number; eur: number };

const liveBalances = (row: ClientSummary): RowBalances => ({
  cop: row.balance,
  usd: row.balance_usd,
  eur: row.balance_eur,
});

// What <ClientFilters> needs, and no more. Written out rather than derived
// with ReturnType<typeof useClientFilters>, because that would pin the hook's
// row type to ClientSummary and reject Papelera's ClientSummaryAll rows — the
// filter UI does not care what shape the rows are.
export type ClientFilterState = {
  hasActiveFilters: boolean;
  clearFilters: () => void;
  controls: {
    nameQuery: string;
    setNameQuery: (v: string) => void;
    statusFilter: ClientStatus | "todos";
    setStatusFilter: (v: ClientStatus | "todos") => void;
    minAmount: string;
    setMinAmount: (v: string) => void;
    maxAmount: string;
    setMaxAmount: (v: string) => void;
    sortBy: SortOption;
    setSortBy: (v: SortOption) => void;
  };
};

export function useClientFilters<T extends ClientSummary>(
  rows: T[],
  rateContext: OwnerRateContext | null,
  options?: {
    balancesOf?: (row: T) => RowBalances;
    // Called on every filter change. ClientTable uses it to jump back to page
    // 1, since a filter change invalidates whatever page you were on.
    onFilterChange?: () => void;
  },
) {
  const [nameQuery, setNameQuery] = useState("");
  const pantalla = useListScreen();
  // ── EL ESTADO PUEDE VENIR EN LA URL (`?estado=`), desde el 2026-10-27 ──
  //
  // Lo manda el bloque «Plazos de pago» de Reportes: sus cuatro tarjetas
  // prometen «Ver todo» y lo que abren es ESTA lista ya filtrada.
  //
  // SE SIEMBRA Y NO SE SINCRONIZA. El parámetro decide el valor INICIAL y a
  // partir de ahí manda el chip: si se reescribiera la URL en cada toque, el
  // botón de atrás del navegador recorrería los filtros uno a uno en vez de
  // salir de la pantalla.
  //
  // Un valor que no sea un estado conocido cae en «todos» en lugar de dejar
  // la lista vacía: la URL es compartible y se puede teclear mal, y una lista
  // que no enseña a nadie se lee como «no tienes clientes».
  const estadoEnLaUrl = useSearchParams().get("estado");
  const [statusFilter, setStatusFilter] = useState<ClientStatus | "todos">(
    estadoEnLaUrl && CLIENT_STATUS_LABEL[estadoEnLaUrl as ClientStatus]
      ? (estadoEnLaUrl as ClientStatus)
      : "todos",
  );
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("nombre");

  const balancesOf = options?.balancesOf ?? (liveBalances as (row: T) => RowBalances);
  const onFilterChange = options?.onFilterChange;

  // Status and the amount filter need ONE number per client even though a VE
  // owner may have two independent balances — combined to USD, matching the
  // "uno solo, combinado" decision for status/mora/score.
  const judgementBalance = (row: T) => {
    const b = balancesOf(row);
    return rateContext ? combinedBalanceUsd(b.usd, b.eur, rateContext.effectiveRate) : b.cop;
  };

  // EL ESTADO DE LA FILA, UN LIBRO A LA VEZ — `CT-137`, 2026-10-23.
  //
  // Vive aquí y no en cada tabla porque este hook ya lo comparten las cuatro
  // listas de clientes, y porque el filtro de estado de abajo tiene que
  // decidir con EXACTAMENTE el mismo criterio que el chip que se dibuja: si
  // filtrar por «Plazo vencido» usara un juicio y el chip otro, la lista
  // devolvería filas que no llevan ese chip, que es peor que no filtrar.
  //
  // `judgementBalance` sigue existiendo y sigue siendo la suma convertida: es
  // lo que ordena y filtra por MONTO, donde sumar los dos libros sí es la
  // pregunta («quién me debe más»). Lo que deja de salir de ahí es el estado.
  const estadoDe = (row: T) =>
    estadoDeCliente({
      fila: row,
      saldos: balancesOf(row),
      saldoCombinado: judgementBalance(row),
      dosLibros: rateContext !== null,
    });

  const filteredRows = useMemo(() => {
    // Accent- and case-blind since 2026-10-31: «sofia» finds «Sofía».
    const query = foldForSearch(nameQuery.trim());
    const min = minAmount.trim() ? Number(minAmount) : null;
    const max = maxAmount.trim() ? Number(maxAmount) : null;

    return rows.filter((row) => {
      if (query) {
        const matchesName = foldForSearch(row.name).includes(query);
        // Digits only, with or without the prefix, dots or dashes: see `lib/search/document.ts`.
        const matchesDocument = matchesClientDocument(nameQuery, row.document_id, row.document_type);
        if (!matchesName && !matchesDocument) return false;
      }
      const balance = judgementBalance(row);
      if (statusFilter !== "todos") {
        if (estadoDe(row).status !== statusFilter) return false;
      }
      if (min !== null && !Number.isNaN(min) && balance < min) return false;
      if (max !== null && !Number.isNaN(max) && balance > max) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, nameQuery, statusFilter, minAmount, maxAmount, rateContext]);

  const sortedRows = useMemo(() => {
    const sorted = [...filteredRows];
    if (sortBy === "nombre") {
      // Spanish collation with sensitivity "base" so "Angélica" and
      // "Angelica" land next to each other instead of the accented one
      // being sorted away from its twin.
      sorted.sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }));
    } else if (sortBy === "atraso") {
      sorted.sort((a, b) => b.days_since_payment - a.days_since_payment);
    } else if (sortBy === "fecha_desc" || sortBy === "fecha_asc") {
      // `localeCompare` sobre la cadena ISO y no `new Date()`: la columna
      // llega como texto ISO de Postgres, que ya ordena bien tal cual, y
      // construir una fecha por comparación es trabajo por nada en una lista
      // que se reordena en cada pulsación.
      //
      // EL RESPALDO ES EL ALTA DEL CLIENTE y lo pone la vista, no esto: ver
      // el `coalesce` de la migración `130`. Aquí queda por si una fila vieja
      // llegara sin la columna, que es lo que pasa entre desplegar el código
      // y correr la migración.
      const direccion = sortBy === "fecha_asc" ? 1 : -1;
      sorted.sort(
        (a, b) =>
          (a.last_movement_at ?? a.client_created_at).localeCompare(
            b.last_movement_at ?? b.client_created_at,
          ) * direccion,
      );
    } else {
      // Same combined-to-USD figure the status and amount filters use, so a
      // VE owner's two ledgers order as one number rather than by whichever
      // currency happens to be bigger.
      const direction = sortBy === "monto_asc" ? 1 : -1;
      sorted.sort((a, b) => (judgementBalance(a) - judgementBalance(b)) * direction);
    }
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredRows, sortBy, rateContext]);

  function update<V>(setter: (value: V) => void, value: V) {
    setter(value);
    onFilterChange?.();
  }

  // Sorting is deliberately absent from both: it is a view preference, not a
  // filter that hides rows, and "Limpiar filtros" should not silently throw
  // away the order the owner chose.
  const hasActiveFilters =
    nameQuery.trim() !== "" || statusFilter !== "todos" || minAmount.trim() !== "" || maxAmount.trim() !== "";

  function clearFilters() {
    setNameQuery("");
    setStatusFilter("todos");
    setMinAmount("");
    setMaxAmount("");
    onFilterChange?.();
  }

  useSearchEvent(pantalla, nameQuery, sortedRows.length);

  return {
    sortedRows,
    judgementBalance,
    estadoDe,
    hasActiveFilters,
    clearFilters,
    controls: {
      nameQuery,
      setNameQuery: (v: string) => update(setNameQuery, v),
      statusFilter,
      setStatusFilter: (v: ClientStatus | "todos") => update(setStatusFilter, v),
      minAmount,
      setMinAmount: (v: string) => update(setMinAmount, v),
      maxAmount,
      setMaxAmount: (v: string) => update(setMaxAmount, v),
      sortBy,
      setSortBy: (v: SortOption) => update(setSortBy, v),
    },
  };
}

function LegendChips() {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
      {STATUS_OPTIONS.filter((opt) => opt.value !== "todos").map((opt) => {
        const status = opt.value as ClientStatus;
        return (
          <Badge key={status} variant="outline" className={CLIENT_STATUS_BADGE_CLASS[status]}>
            <span className="font-semibold">{CLIENT_STATUS_LABEL[status]}</span>
            <span className="font-normal">: {CLIENT_STATUS_DESCRIPTION[status]}</span>
          </Badge>
        );
      })}
    </div>
  );
}

// The phone's standalone "Qué significa cada estado" panel. Separate from
// ClientFilters because on a phone it belongs *below* the list, not with the
// filters — ClientTable renders it after the cards.
//
// FROM `md` UP THE LEGEND IS `LegendButton`, in the filter row (owner's choice of 2026-11-29,
// option A, frame `2363:27361`). Until that day this comment said the legend «lives inside the
// filter row» above sm; that row lost it when the old filters were removed on 2026-09-20, and
// desktop had no legend at all for two months. Hidden with CSS now, not with `useIsMobile`
// (DESIGN-SYSTEM: layout is decided by media queries), so the switch is exactly at `md`, the
// width where `LegendButton` appears.
export function ClientStatusLegend({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className={`md:hidden ${className ?? ""}`}>
      <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-lg border bg-muted/30 px-3 py-2 text-sm font-medium">
        Qué significa cada estado
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <LegendChips />
      </CollapsibleContent>
    </Collapsible>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// The same three filters as chips. Los usan las dos formas del buscador:
// ClientSearchInline en Clientes, Malas pagas y Papelera, y ClientFilterChipsRow
// en Cartera, que los saca del contexto porque allí el campo y los chips viven
// en sitios distintos del documento.
//
// WHY THEY LIVE HERE and not in their own file: they read STATUS_OPTIONS and
// SORT_OPTIONS, and drive the exact same ClientFilterState as <ClientFilters>
// above. Two files would be two lists of statuses, and the day someone adds a
// status to one the other keeps filtering by the old set — silently, because
// nothing would fail.
//
// Only the presentation is new. No filtering logic is duplicated: everything
// still goes through useClientFilters, which is already proven on four
// screens.
// Exported since 2026-10-09 so the catalogue's own chips reuse this shell
// instead of copying the dark-tone styling, which carries a measured contrast
// decision (`--brand-field-border`, 5,78:1) that a second copy would quietly
// drift from. Only the shell is shared: each screen keeps its own option
// lists, which is what the note above is about.
export function FilterChip({
  label,
  icon,
  active,
  children,
  tone = "light",
}: {
  label: string;
  icon?: React.ReactNode;
  active: boolean;
  // `dark` is the variant that sits on `--brand-primary`, in the headers of
  // Clientes, Malas pagas and Papelera since the spec of 2026-10-04.
  tone?: "light" | "dark";
  // A function when picking an option should dismiss the popover — the chip
  // hands it `close`. A plain node when it should stay open: "Monto" holds two
  // inputs, and closing on the first keystroke would make the second
  // unreachable.
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <FilterChipButton label={label} icon={icon} active={active} tone={tone} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64">
        {typeof children === "function" ? children(() => setOpen(false)) : children}
      </PopoverContent>
    </Popover>
  );
}

// THE CHIP WITHOUT ITS POPOVER, since 2026-11-04: «Fecha» in the history opens a
// sheet, and it has to look like the chips beside it without copying them.
export function FilterChipButton({
  label,
  icon,
  active,
  tone = "light",
  ...props
}: {
  label: string;
  // Before the label: the flag of the currency the list is filtered by.
  icon?: React.ReactNode;
  active: boolean;
  tone?: "light" | "dark";
} & Omit<React.ComponentProps<typeof Button>, "children" | "className">) {
  // Not `size="sm"`: a chip is a filter control, not a labelled action, so the
  // 40px button rule does not apply — same escape hatch the design system already
  // grants to `xs`.
  //
  // shrink-0 because the row scrolls horizontally: without it flex squeezes every
  // chip to fit and the labels — which are the whole point, since they carry the
  // active value — get clipped instead.
  return (
    <Button
      {...props}
      type="button"
      variant="outline"
      size="sm"
      // The active state carries in colour AND in the label below, never
      // colour alone: on a phone in sunlight a subtle border change is
      // invisible, and the label is what tells you the list is filtered.
      className={
        tone === "dark"
          ? // THE BORDER IS THE WHOLE CHIP. It has no fill, so without a
            // visible edge it is a word with an arrow next to it. The spec
            // drew it in #525252, which is 1,91:1 against the header — the
            // same number that made Inicio's search field invisible. It
            // reuses `--brand-field-border` (5,78:1) at 1px instead of the
            // field's 2px: one colour for every control on this surface,
            // and the weight is what says which one is primary.
            `h-[38px] shrink-0 rounded-[10px] border border-brand-field-border bg-transparent px-4 text-sm text-brand-muted hover:bg-white/10 hover:text-white ${active ? "border-white font-medium text-white" : ""}`
          : `shrink-0 ${active ? "border-foreground font-medium" : ""}`
      }
    >
      {icon}
      {label}
      <ChevronDown className={tone === "dark" ? "size-4" : "size-4 opacity-60"} />
    </Button>
  );
}

// «¿QUÉ SIGNIFICA CADA ESTADO?» ON A COMPUTER: a button at the end of the filter row that opens
// the list, one state per row with its chip (owner's choice of 2026-11-29, option A of the web
// proposal, frame `2363:27361`). The texts are `LegendChips`', from lib/types.ts: one source for
// the phone's collapsible and this list, so they cannot say different things.
function LegendButton({ tone }: { tone: "light" | "dark" }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="¿Qué significa cada estado?"
          className={
            tone === "dark"
              ? "hidden h-[38px] shrink-0 rounded-[10px] border border-white bg-transparent px-4 text-sm font-medium text-white hover:bg-white/10 hover:text-white md:inline-flex"
              : "hidden shrink-0 md:inline-flex"
          }
        >
          <Info className="size-4" aria-hidden="true" />
          {/* «Estados» BELOW 1024 PX (owner's decision of 2026-11-29: «acórtalo a "Estados" en ese
              ancho»). At 768 with the sidebar open the row has 480 px, and the full label sat cut
              off at its end, reachable only by scrolling the row sideways. The accessible name
              stays the full question at every width. */}
          <span className="lg:hidden">Estados</span>
          <span className="hidden lg:inline">¿Qué significa cada estado?</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[26rem] max-w-[calc(100vw-2rem)]">
        <p className="mb-3 text-sm font-semibold">Qué significa cada estado</p>
        <ul className="flex flex-col gap-2.5">
          {STATUS_OPTIONS.filter((opt) => opt.value !== "todos").map((opt) => {
            const status = opt.value as ClientStatus;
            return (
              <li key={status} className="flex items-center gap-3">
                <span className="w-32 shrink-0">
                  <Badge variant="outline" className={CLIENT_STATUS_BADGE_CLASS[status]}>
                    {CLIENT_STATUS_LABEL[status]}
                  </Badge>
                </span>
                <span className="text-[13px] text-muted-foreground">{CLIENT_STATUS_DESCRIPTION[status]}</span>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function ClientFilterChips({
  filters,
  className,
  tone = "light",
}: {
  filters: ClientFilterState;
  className?: string;
  tone?: "light" | "dark";
}) {
  const pantalla = useListScreen();
  const c = filters.controls;

  const sortLabel = SORT_OPTIONS.find((o) => o.value === c.sortBy)?.label;
  const statusLabel = STATUS_OPTIONS.find((o) => o.value === c.statusFilter)?.label;

  // "Monto" says what it is filtering by, not just that it is filtering.
  // "1.000–5.000" answers the question the owner actually has; a coloured
  // border does not.
  const amountActive = Boolean(c.minAmount || c.maxAmount);
  const amountLabel = !amountActive
    ? "Monto"
    : c.minAmount && c.maxAmount
      ? `${c.minAmount}–${c.maxAmount}`
      : c.minAmount
        ? `Desde ${c.minAmount}`
        : `Hasta ${c.maxAmount}`;

  return (
    // overflow-x-auto so four chips never push the sheet sideways on a narrow
    // phone; they scroll within their own row instead.
    <div className={`flex items-center gap-2 overflow-x-auto pb-1 ${className ?? ""}`}>
      <FilterChip tone={tone} label={c.sortBy === "nombre" ? "Ordenar por" : (sortLabel ?? "Ordenar por")} active={c.sortBy !== "nombre"}>
        {(close) => (
          <div className="flex flex-col gap-1">
            {SORT_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                type="button"
                variant={c.sortBy === opt.value ? "secondary" : "ghost"}
                size="sm"
                className="justify-start"
                onClick={() => {
                  // WHICH FILTERS EARN THEIR PLACE. Owner's request of 2026-11-04:
                  // *«Search filtro»*. One event for every list, told apart by
                  // `screen`. Filed under the owner.
                  track("List Filtered", { screen: pantalla, filter: "sort", value: String(opt.value) });
                  c.setSortBy(opt.value);
                  close();
                }}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        )}
      </FilterChip>

      <FilterChip tone={tone}
        label={c.statusFilter === "todos" ? "Estado" : (statusLabel ?? "Estado")}
        active={c.statusFilter !== "todos"}
      >
        {(close) => (
          <div className="flex flex-col gap-1">
            {STATUS_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                type="button"
                variant={c.statusFilter === opt.value ? "secondary" : "ghost"}
                size="sm"
                className="justify-start"
                onClick={() => {
                  track("List Filtered", { screen: pantalla, filter: "status", value: String(opt.value) });
                  c.setStatusFilter(opt.value);
                  close();
                }}
              >
                {opt.label}
              </Button>
            ))}
          </div>
        )}
      </FilterChip>

      <FilterChip tone={tone} label={amountLabel} active={amountActive}>
        <div className="flex flex-col gap-2">
          <Input
            type="number"
            inputMode="numeric"
            placeholder="Monto desde"
            value={c.minAmount}
            onChange={(e) => c.setMinAmount(e.target.value)}
          />
          <Input
            type="number"
            inputMode="numeric"
            placeholder="Monto hasta"
            value={c.maxAmount}
            onChange={(e) => c.setMaxAmount(e.target.value)}
          />
        </div>
      </FilterChip>

      {filters.hasActiveFilters ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0 text-muted-foreground"
          onClick={() => {
            track("List Filtered", { screen: pantalla, filter: "clear" });
            filters.clearFilters();
          }}
        >
          <Broom className="size-4" />
          Limpiar
        </Button>
      ) : null}

      <LegendButton tone={tone} />
    </div>
  );
}
