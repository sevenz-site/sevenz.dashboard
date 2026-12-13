"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

// THE CATALOGUE'S PROMOTION VIEW, shared between the header (server-drawn) and the grid that
// opens it (`catalog-search-grid.tsx`).
//
// Owner's request of 2026-12-11, with the open promotion on screen and the header, the search
// and the chips circled: «Al abrir el banner de la promoción, se deben ocultar todos los
// elementos de la pantalla a excepción de los productos que pertenecen a esa promoción, el
// banner completo pasaría a estar alineado a la parte superior y el resto de los productos
// debajo».
//
// A CONTEXT, NOT A PROP: the header is a server component drawn by `app/c/[token]/page.tsx`,
// outside the grid that holds the state. The header is passed in as `children`, so it stays a
// server component and only this wrapper runs in the browser.
//
// HIDDEN, NOT UNMOUNTED: `BackToBalance` inside the header reads `sessionStorage` once on
// mount, and closing the promotion must bring it back as it was.

const PromoFocus = createContext<{ open: boolean; setOpen: (open: boolean) => void } | null>(null);

export function CatalogPromoFocusProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <PromoFocus.Provider value={{ open, setOpen }}>{children}</PromoFocus.Provider>;
}

/** The promotion view's state; `null` outside the provider, where the grid keeps its own. */
export function useCatalogPromoFocus() {
  return useContext(PromoFocus);
}

/** Whatever must disappear while the promotion is open. `contents` keeps the page's layout. */
export function HiddenWhilePromoOpen({ children }: { children: ReactNode }) {
  const open = useContext(PromoFocus)?.open ?? false;
  return <div className={open ? "hidden" : "contents"}>{children}</div>;
}
