// WHERE THE OWNER WAS INSIDE A CLOSE SHEET when he opened a transaction from it, so its detail's
// back arrow reopens the sheet at that same level (owner's request of 2026-12-11, in
// `lib/transaction-origin.ts`).
//
// THE URL SAYS WHICH SHEET (`seccion=cierre-del-mes&vuelta=1`); THIS SAYS HOW DEEP. A week and
// a day inside a month are a stack of levels with dates in them, too much for a readable link,
// and only this tab needs it: `sessionStorage`, read once and deleted, so a later visit to
// Reportes opens the sheet at its top like any other.
//
// IF IT IS GONE (another tab, a reload, iOS wiping storage) the sheet still reopens, at its first
// level. Nothing that matters depends on it: it saves taps, it does not carry data.

import type { NivelDeCierre } from "@/components/dashboard/reportes-cierres-sheet";

type Hoja = "Cierre del día" | "Cierre de la semana" | "Cierre del mes";
type Guardado = {
  hoja: Hoja;
  /** The month the month sheet was on (its selector), or `null` for the other two. */
  mes: { year: number; month: number } | null;
  bajadas: NivelDeCierre[];
  at: number;
};

const CLAVE = "sevenz:vuelta-al-cierre";
// Long enough to read a transaction and come back; short enough that a forgotten one does not
// reopen a day the owner left an hour ago.
const VIGENCIA_MS = 30 * 60 * 1000;

export function guardarVueltaAlCierre(hoja: Hoja, inicial: NivelDeCierre, bajadas: NivelDeCierre[]) {
  // `hoy` carries today's rows, already in the page; no level below it is kept with rows.
  const guardado: Guardado = {
    hoja,
    mes: inicial.tipo === "semanas" ? { year: inicial.year, month: inicial.month } : null,
    bajadas: bajadas.filter((b) => b.tipo !== "hoy"),
    at: Date.now(),
  };
  try {
    sessionStorage.setItem(CLAVE, JSON.stringify(guardado));
  } catch {
    // Private mode or a full quota: the sheet reopens at its top. Never worth an error.
  }
}

/** The saved level for this sheet, once: reading it deletes it. */
export function leerVueltaAlCierre(hoja: Hoja): Omit<Guardado, "hoja" | "at"> | null {
  try {
    const crudo = sessionStorage.getItem(CLAVE);
    sessionStorage.removeItem(CLAVE);
    if (!crudo) return null;
    const g = JSON.parse(crudo) as Guardado;
    if (g.hoja !== hoja || !(Date.now() - g.at < VIGENCIA_MS) || !Array.isArray(g.bajadas)) return null;
    return { mes: g.mes ?? null, bajadas: g.bajadas };
  } catch {
    return null;
  }
}
