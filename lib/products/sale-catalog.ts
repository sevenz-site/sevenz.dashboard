"use client";

import { useEffect, useSyncExternalStore } from "react";
import { catalogoParaVenta, type ProductoParaVenta, type ProductosParaVenta } from "@/app/(app)/ventas/actions";

// THE SALE'S PRODUCTS, KEPT ON THE PHONE — owner's rule of 2026-12-22 (CLAUDE.md, «LA BÚSQUEDA DE
// PRODUCTOS SE HACE EN EL TELÉFONO»): «Al cargar el app por primera vez se debe cargar el flujo de
// ventas en segundo plano incluso si el usuario no lo abre, se deben guardar en caché los productos
// cargados, cada nuevo producto debe actualizar la caché revisando primero la caché y luego yendo
// al servidor para actualizar».
//
// HOW IT FLOWS. `SaleCatalogPrefetch` (app layout) asks for the whole catalogue when the app opens.
// Every screen that reads it gets the copy at hand AT ONCE -- memory, or `localStorage` from the
// last visit -- and a fresh read in the background, which replaces it when it arrives. The sale and
// the order's «Agregar producto» search, filter and page this copy on the phone.
//
// A PRICE ON THE PHONE NEVER CHARGES. `registrarVenta` reads every price again from the database
// when the sale is saved. What a stale copy can do is SHOW an old price, which is why a fresh copy
// is asked for on every entry and why the sale warns when a line in its cart changed (owner's
// decision of 2026-12-22, «Actualiza y avisa»).
//
// THE RATE TRAVELS WITH IT and the last one stored is used until a fresh one arrives (owner's
// decision of 2026-12-22, «La última que haya», taken knowing that offline on a Monday the
// bolívares on screen are Friday's while the server seals today's when saving).
//
// WHAT `localStorage` MAY DO, AND WHY IT IS FINE HERE: iOS wipes it after a while, and a full one
// refuses to write. Either way the phone just reads from the server, as before. Nothing that
// matters depends on it (CLAUDE.md, «Every requirement must account for iPhone»).
//
// A SHARED PHONE: the copy is per business, the copies of any other business are deleted when one
// loads, and signing out deletes them all (`clearSaleCatalogs`).

const PREFIX = "sevenz:catalogo-venta:v1:";
// A fresh read on returning to the app, at most this often.
const REFRESH_AFTER_MS = 60_000;

type Status = "idle" | "loading" | "ready" | "error";
export type SaleCatalogState = {
  key: string | null;
  data: ProductosParaVenta | null;
  status: Status;
  // Bumped when a fresh read lands, so a screen can tell «the server answered» from a re-render.
  version: number;
};

const EMPTY: SaleCatalogState = { key: null, data: null, status: "idle", version: 0 };
let state: SaleCatalogState = EMPTY;
const listeners = new Set<() => void>();
let inflight: { key: string; promise: Promise<void> } | null = null;
let lastFetch = 0;

function set(next: Partial<SaleCatalogState>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

function readStored(key: string): ProductosParaVenta | null {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const v = JSON.parse(raw) as ProductosParaVenta;
    // Whatever is in storage is checked before it is used: an old shape or a hand edit is ignored.
    return v && v.completo === true && Array.isArray(v.productos) && Array.isArray(v.monedasDelLibro) ? v : null;
  } catch {
    return null;
  }
}

// Another business's copy goes as soon as this one is in use: a shared phone keeps only one.
function forgetOthers(key: string) {
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(PREFIX) && k !== PREFIX + key) window.localStorage.removeItem(k);
    }
  } catch {}
}

function writeStored(key: string, data: ProductosParaVenta) {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(data));
  } catch {
    // Full or blocked: the copy in memory covers this visit.
  }
}

function select(key: string) {
  if (state.key === key) return;
  forgetOthers(key);
  inflight = null;
  set({ key, data: readStored(key), status: "idle", version: 0 });
  lastFetch = 0;
}

/** The copy at hand at once, and a fresh one from the server behind it. */
export function loadSaleCatalog(key: string, { force = true }: { force?: boolean } = {}): Promise<void> {
  select(key);
  if (inflight?.key === key) return inflight.promise;
  if (!force && state.data && Date.now() - lastFetch < REFRESH_AFTER_MS) return Promise.resolve();
  set({ status: "loading" });
  const promise = catalogoParaVenta()
    .then((r) => {
      if (state.key !== key) return;
      // Without `completo` the server refused (no session, no permission): nothing to keep.
      if (!r.completo) throw new Error("catalogue not served");
      lastFetch = Date.now();
      writeStored(key, r);
      set({ data: r, status: "ready", version: state.version + 1 });
    })
    .catch((e: unknown) => {
      console.error("[sale-catalog]", e instanceof Error ? e.message : e);
      if (state.key === key) set({ status: "error" });
    })
    .finally(() => {
      if (inflight?.promise === promise) inflight = null;
    });
  inflight = { key, promise };
  return promise;
}

/**
 * A product just created on this phone goes into the copy at once, where it sorts, and the server
 * is asked again behind it (the owner's «revisando primero la caché y luego yendo al servidor»).
 */
export function addToSaleCatalog(key: string, producto: ProductoParaVenta) {
  select(key);
  if (state.data) {
    const productos = [...state.data.productos.filter((p) => p.id !== producto.id), producto].sort(
      (a, b) => a.name.localeCompare(b.name, "es") || a.id.localeCompare(b.id),
    );
    const data = { ...state.data, productos, total: productos.length, totalProductos: productos.length };
    writeStored(key, data);
    set({ data });
  }
  void loadSaleCatalog(key);
}

/** On sign-out: no business's products stay on the phone. */
export function clearSaleCatalogs() {
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(PREFIX)) window.localStorage.removeItem(k);
    }
  } catch {}
  inflight = null;
  state = EMPTY;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * The catalogue for a screen. `refresh` (default) asks the server again on mount: a screen that
 * shows prices wants the newest ones, with the copy at hand drawn meanwhile.
 */
export function useSaleCatalog(key: string, { refresh = true }: { refresh?: boolean } = {}) {
  const snap = useSyncExternalStore(
    subscribe,
    () => state,
    () => EMPTY,
  );
  useEffect(() => {
    void loadSaleCatalog(key, { force: refresh });
  }, [key, refresh]);
  return {
    data: snap.key === key ? snap.data : null,
    status: snap.key === key ? snap.status : ("idle" as Status),
    version: snap.key === key ? snap.version : 0,
    reload: () => loadSaleCatalog(key),
  };
}
