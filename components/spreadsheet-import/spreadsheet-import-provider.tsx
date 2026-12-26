"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { ImportRow, Mapping } from "@/lib/products/spreadsheet-import";
import type { SheetData } from "@/lib/products/spreadsheet-read";

// «IMPORTAR EXCEL» KEEPS ITS FILE AND ITS LIST HERE, mounted in `app/(app)/layout.tsx`, for the same
// reason as `CreateWithAiProvider`: the owner opens one row in «Crear producto», saves it and comes
// back to the list, and that trip unmounts the screen. Memory only: a full reload loses the list,
// never a product already created.

// `kept`: he already has it and left it as it was. `removed`: he took the row off the list. Both can
// be undone; the other two are saved.
export type RowOutcome = "created" | "updated" | "kept" | "removed";

export type ImportState = {
  // One per file read, for the events: it ties the file to the products saved from it.
  flowId: string;
  fileName: string;
  sheets: SheetData[];
  sheetIndex: number;
  mapping: Mapping | null;
  // What `rows` was read with. Going back to the columns and changing nothing keeps the prices he
  // already typed; changing one reads the file again.
  readWith: string;
  rows: ImportRow[];
  skipped: number;
  // The section titles left out, by name: one could be a product of his.
  sections: string[];
  outcomes: Record<string, RowOutcome>;
  // How many columns he set differently from what the app proposed. For the events.
  columnsCorrected: number;
  // Why the server refused a row, by row id. Cleared when the row is tried again.
  errors: Record<string, string>;
  // Rows whose notes he has read and accepted, and the ones he said are a different product.
  reviewed: Record<string, true>;
  separate: Record<string, true>;
  // Rows priced by the margin, so a second margin replaces the first and never a price he typed.
  byMargin: Record<string, true>;
  publish: boolean;
  // The row open in «Crear producto».
  pendingId: string | null;
};

const EMPTY: ImportState = {
  flowId: "",
  fileName: "",
  sheets: [],
  sheetIndex: 0,
  mapping: null,
  readWith: "",
  rows: [],
  skipped: 0,
  sections: [],
  outcomes: {},
  columnsCorrected: 0,
  errors: {},
  reviewed: {},
  separate: {},
  byMargin: {},
  // On, as a product created by hand starts (owner's decision of 2026-10-10). The database's own
  // default is off precisely for imports «que nadie decidiera»: here it is a switch in sight.
  publish: true,
  pendingId: null,
};

type Value = {
  state: ImportState;
  patch: (p: Partial<ImportState> | ((s: ImportState) => Partial<ImportState>)) => void;
  reset: () => void;
};

const Context = createContext<Value | null>(null);

export function useSpreadsheetImport(): Value {
  const v = useContext(Context);
  if (!v) throw new Error("useSpreadsheetImport needs SpreadsheetImportProvider");
  return v;
}

export function SpreadsheetImportProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ImportState>(EMPTY);
  const patch = useCallback<Value["patch"]>((p) => setState((s) => ({ ...s, ...(typeof p === "function" ? p(s) : p) })), []);
  const reset = useCallback(() => setState(EMPTY), []);
  return <Context.Provider value={{ state, patch, reset }}>{children}</Context.Provider>;
}
