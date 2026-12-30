// A FINISHED REGISTRATION IS NEVER REOPENED BY THE PHONE'S «<»
//
// Owner's rule of 2026-12-19: «cuando el usuario termina un registro (Venta, cliente, abono o
// creación de producto), y luego presiona el botón "<" (regresar) desde el widget nativo, el
// sistema vuelve a abrir en la última pantalla el flujo que acaba de finalizar (…) eso nunca debe
// pasar». CLAUDE.md, «VOLVER REGRESA A DONDE SE ENTRÓ…».
//
// WHY IT HAPPENED. A flow leaves one history entry per step (so that back goes back one step,
// which is right while it is open) and its success screen was pushed on top of them. Back from
// the success screen therefore landed on the form: an empty sale, or the payment of a fiado with
// its button ready to charge it again.
//
// WHAT THIS DOES. It knows every entry of the visit, in order. When a flow ends, `finishFlow`
// closes its entries; from then on, landing on a closed entry is answered by jumping straight to
// the nearest one that is still open, BEFORE Next hears of it, so the finished form is never
// drawn, not even for a moment. Forward (a desktop browser) is covered the same way.
//
// DISCARDED, so nobody tries them first:
//   · `router.replace` on the success screen: it removes ONE entry, and a sale has up to five.
//   · Rewinding with `history.go(-n)` before showing the success screen: the orders and the split
//     payments are several pages, so the rewind drew an earlier page of the finished flow while
//     the server answered, and each flow had to know how many entries it had left.
//
// The browser gives a page no list of its own history (the Navigation API does, but iPhones
// before iOS 26 lack it), so the list is kept here: the position travels inside each entry's
// `history.state` and the list in `sessionStorage`, which belongs to the tab, like the history.

export type FlowKind =
  | "sale"
  | "payment"
  | "client"
  | "product"
  | "order"
  | "promotion"
  | "member"
  | "notebook_import"
  | "sheet_import"
  | "ai_import";

// The screens each flow is made of. A NEW REGISTRATION FLOW ADDS ITS ROUTES HERE and calls
// `finishFlow` where it saves; `qa:atras-tras-registrar` fails if a kind has no call.
export const FLOW_ROUTES: Record<FlowKind, RegExp> = {
  sale: /^\/ventas\/nueva$/,
  payment: /^\/abonos\/nuevo(\/|$)/,
  client: /^\/clients\/nuevo$/,
  product: /^\/productos\/(nuevo|[^/]+\/editar)$/,
  order: /^\/productos\/ordenes\/[^/]+\/registrar(\/|$)/,
  promotion: /^\/productos\/promociones\/(nueva|[^/]+\/editar)$/,
  member: /^\/profile\/equipo\/(nuevo|[^/]+)$/,
  notebook_import: /^\/import$/,
  sheet_import: /^\/productos\/importar-excel$/,
  // «Crear desde foto (AI)»: the upload and the list of what was read, one route. Its «Finalizar»
  // closes it (2026-12-30). The product form it opens for each line is `product`, closed on its own.
  ai_import: /^\/productos\/crear-con-ai$/,
};

const KEY = "sevenz:historial";
const TAG = "sevenzNav";
// A document loaded from scratch starts an epoch of its own: inside one, positions are exactly
// `history.go` distances, and across two they are not.
const EPOCHS_KEPT = 6;

type Entry = { path: string; closed?: true };
type Position = { e: string; i: number };
type Visit = Record<string, Entry[]>;

let here: Position | null = null;
let memory: Visit = {};

function read(): Visit {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) memory = JSON.parse(raw) as Visit;
  } catch {
    // Storage blocked: the copy in memory covers this document, which is nearly every case.
  }
  return memory;
}
function write(visit: Visit) {
  memory = Object.fromEntries(Object.entries(visit).slice(-EPOCHS_KEPT));
  try {
    sessionStorage.setItem(KEY, JSON.stringify(memory));
  } catch {}
}
const currentPath = () => window.location.pathname + window.location.search;
const pathname = (path: string) => path.split(/[?#]/)[0];
const tagOf = (state: unknown): Position | null => {
  const t = (state as Record<string, unknown> | null)?.[TAG] as Position | undefined;
  return t && typeof t.e === "string" && typeof t.i === "number" ? t : null;
};

/**
 * Closes the screens of the flow that has just saved. Called right before navigating to where the
 * flow ends, which is `landing`.
 *
 * Every entry of that kind is closed, also one left half way earlier in the visit: an old form of
 * the same thing, appearing on «<» after finishing, cannot be told from the finished one.
 */
export function finishFlow(kind: FlowKind, landing?: string) {
  if (!here) return;
  try {
    const visit = read();
    for (const entries of Object.values(visit)) {
      for (const entry of entries) {
        if (entry && FLOW_ROUTES[kind].test(pathname(entry.path))) entry.closed = true;
      }
    }
    // A FLOW THAT ENDS WHERE IT STARTED (a product, back to the catalogue) would leave the same
    // screen twice in a row, and the first «<» would seem to do nothing. The older one is closed
    // too, unless it is the first of all: then there is nothing before it to go to.
    const entries = visit[here.e] ?? [];
    const below = openBelow(entries, here.i);
    if (landing && below != null && below > 0 && entries[below].path === landing) entries[below].closed = true;
    write(visit);
  } catch (e) {
    // Never the reason a finished sale does not show its success screen.
    console.error("[finished-flows]", e);
  }
}

function openBelow(entries: Entry[], from: number): number | null {
  for (let i = from - 1; i >= 0; i--) if (entries[i] && !entries[i].closed) return i;
  return null;
}
function openAbove(entries: Entry[], from: number): number | null {
  for (let i = from + 1; i < entries.length; i++) if (entries[i] && !entries[i].closed) return i;
  return null;
}

// Out of a closed entry, backwards. With nothing open below in this document, one step past its
// first entry is what «<» would have done there; if there is nothing before it either (a flow
// opened as the first screen), Inicio.
function leaveBackwards(at: Position, entries: Entry[]) {
  const target = openBelow(entries, at.i);
  window.history.go(target != null ? target - at.i : -(at.i + 1));
  window.setTimeout(() => {
    const now = tagOf(window.history.state);
    if (now?.e === at.e && now.i === at.i) window.location.replace("/dashboard");
  }, 700);
}

/** Installed once, before React starts (`instrumentation-client.ts`). */
export function trackHistory() {
  if (typeof window === "undefined" || here) return;

  const push = window.history.pushState.bind(window.history);
  const replace = window.history.replaceState.bind(window.history);
  const note = (at: Position, pushed: boolean) => {
    here = at;
    try {
      const visit = read();
      const entries = visit[at.e] ?? (visit[at.e] = []);
      if (pushed) entries.length = at.i;
      const path = currentPath();
      const before = entries[at.i];
      // Next rewrites the current entry on every refresh: the same screen keeps its mark, another
      // screen in its place starts open.
      entries[at.i] = before && pathname(before.path) === pathname(path) ? { ...before, path } : { path };
      write(visit);
    } catch {}
  };

  // Every change of screen goes through these two, Next's own included: its router calls
  // `window.history.pushState`, and it wraps whatever it finds there.
  window.history.pushState = (data, unused, url) => {
    const at = { e: here!.e, i: here!.i + 1 };
    push({ ...(data ?? {}), [TAG]: at }, unused, url);
    note(at, true);
  };
  window.history.replaceState = (data, unused, url) => {
    replace({ ...(data ?? {}), [TAG]: here }, unused, url);
    note(here!, false);
  };

  // Registered before Next's, so a closed entry can be answered without Next ever drawing it.
  window.addEventListener("popstate", (event) => {
    const at = tagOf(event.state);
    if (!at) return;
    const from = here;
    here = at;
    const entries = read()[at.e];
    if (!entries?.[at.i]?.closed) return;
    event.stopImmediatePropagation();
    if (from && from.e === at.e && at.i > from.i) {
      const ahead = openAbove(entries, at.i);
      window.history.go((ahead ?? from.i) - at.i);
      return;
    }
    leaveBackwards(at, entries);
  });

  // A document that opens ON a closed entry: back from a page that had been loaded from scratch,
  // or one the browser kept frozen (`pageshow`).
  const leaveIfClosed = () => {
    const at = tagOf(window.history.state);
    const entries = at && read()[at.e];
    if (at && entries?.[at.i]?.closed) leaveBackwards(at, entries);
  };
  const tagged = tagOf(window.history.state);
  if (tagged) {
    here = tagged;
    leaveIfClosed();
  } else {
    here = { e: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, i: 0 };
    // Next rewrites this entry while it starts, and that tags it.
    note(here, false);
  }
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) leaveIfClosed();
  });
}
