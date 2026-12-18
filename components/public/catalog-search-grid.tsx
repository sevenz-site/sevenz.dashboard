"use client";

import { sendPublicEvent } from "@/components/public/public-event";
import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { NumberedPagination } from "@/components/numbered-pagination";
import { PRODUCTS_PER_PAGE, clampPage, pageCount } from "@/lib/products/pagination";
import type { ReactNode } from "react";
import { SearchField } from "@/components/dashboard/client-search-sheet";
import { EmptyState } from "@/components/dashboard/empty-state";
import { forgivingSearch } from "@/lib/search/forgiving";
import { CategoryChips } from "@/components/category-chips";
import type { Categoria } from "@/lib/products/categories";
import { useCatalogPromoFocus } from "@/components/public/catalog-promo-focus";

// EL BUSCADOR DEL CATÁLOGO QUE VE EL CLIENTE.
//
// Pedido por el dueño el 2026-10-17: *«agregar search "Buscar producto" en
// todas las vistas del catálogo donde se listan los productos, tanto perfil
// del dueño como cliente»*. El del dueño ya existía desde el 2026-10-16; esta
// pantalla era la que faltaba.
//
// `SearchField` Y NO UN CAMPO NUEVO, y esa decisión ya la tomó él: *«el
// componente que usas en "Clientes" es el que debería ir en todas las
// pantallas mencionadas»*. Trae el aspa de limpiar, que es la mitad de cómo
// este campo dice si está filtrando — en su variante oscura el texto escrito
// y el marcador de posición son el mismo color a propósito, así que lo único
// que distingue un campo lleno de uno vacío es ese icono.
//
// ===========================================================================
// POR QUÉ ESTE COMPONENTE RECIBE TARJETAS YA PINTADAS
//
// Lo normal sería pasarle los productos y que pintara él. No se hace, y la
// razón es el riesgo, no la elegancia: la tarjeta del catálogo público son
// ~110 líneas con seis decisiones del dueño comentadas encima —la palabra
// «equivale», la etiqueta de inventario sin cifra, los tres estados de
// `stock`, el color que no sale de un token de tema— y moverlas a un
// componente de cliente para añadir una caja de texto es tocar todo eso sin
// necesidad.
//
// Así que el servidor sigue pintando cada `<li>` con sus comentarios donde
// están, y aquí solo llegan `{ id, name, card }`. Pasar elementos ya
// construidos de un componente de servidor a uno de cliente es lo que los
// React Server Components hacen por diseño: viajan en la carga RSC como
// cualquier otro hijo.
//
// LO QUE ESTO CUESTA, dicho entero: las tarjetas de TODOS los productos
// viajan al navegador aunque el filtro enseñe una. Con los catálogos de hoy
// —seis productos el mayor de dev— no es nada. Si algún día un negocio
// publica cientos, esto se nota antes que ninguna otra cosa de esta pantalla,
// y entonces el arreglo es filtrar en el servidor con el texto en la URL.
export function CatalogSearchGrid({
  items,
  categorias = [],
  analyticsToken = null,
  promo = null,
}: {
  // `null` in the shopkeeper's preview, which is not a customer browsing.
  analyticsToken?: string | null;
  // `inPromo`: the card shows the active promotion's discount (`promotionPercentFor`).
  items: { id: string; name: string; categoryId?: string | null; inPromo?: boolean; card: ReactNode }[];
  // THE ACTIVE PROMOTION, drawn by the server (`PromotionSummary` and `PromotionBanner`) and
  // switched here, because the filter it opens lives here. Owner's request of 2026-12-11:
  // *«el botón "Ver" del banner de la promo filtra los productos de esa campaña y muestra el
  // banner completo subido de la promoción»*, and, asked how to go back to everything, *«Una
  // "X" en el banner, la X debe cumplir con WCAG tomando en cuenta que el banner puede ser de
  // cualquier color, recomiendo que la X tenga un color de fondo fijo»*.
  promo?: { name: string; summary: ReactNode; banner: ReactNode; hasImage: boolean } | null;
  // Migration 184: already filtered by the database to those with a
  // published product, so no chip here can lead to an empty grid.
  categorias?: Categoria[];
}) {
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  // Shared with the page's header when the provider is there (`catalog-promo-focus.tsx`), so
  // opening the promotion can hide it; on its own otherwise.
  const focus = useCatalogPromoFocus();
  const [ownPromoOpen, setOwnPromoOpen] = useState(false);
  const promoOpen = focus?.open ?? ownPromoOpen;
  const setPromoOpen = focus?.setOpen ?? setOwnPromoOpen;
  // PAGES OF TEN, the same numbered pages as the sale's product step: owner's decision
  // of 2026-11-15, «mismo paginado y filtros para ambos».
  //
  // PAGED HERE, IN THE BROWSER, NOT IN THE DATABASE, and what that buys is said plainly:
  // the cards' text still arrives whole (see the cost noted above), but only the ten
  // cards on screen are in the page, so only their photos download — and the photos are
  // what weigh, hundreds of KB each against a few hundred bytes of text. Paging the RPC
  // instead would need `get_shared_catalog` to take a page and a category, a migration
  // on a public function, for a saving the catalogues of today do not need yet.
  const [pagina, setPagina] = useState(1);
  const arribaDeLaLista = useRef<HTMLDivElement>(null);
  const buscar = (texto: string) => {
    setQuery(texto);
    setPagina(1);
  };
  const filtrar = (id: string | null) => {
    setCategoryId(id);
    setPagina(1);
  };
  // Opening the promotion clears the category: a chip picked before could hold none of its
  // products and the customer would land on an empty list.
  //
  // AND THE SEARCH TEXT, since 2026-12-11: the open promotion hides the search field (owner's
  // request, see `catalog-promo-focus.tsx`), so a word typed before would keep filtering its
  // products with nothing on screen saying so. Ana types «arroz», taps «Ver», and sees one of
  // twelve discounted products with no way to know why. It stayed and filtered inside the
  // promotion until then, when the field was still visible.
  //
  // BACK TO THE TOP both ways: open, the banner is the first thing on screen, as asked; closed,
  // the header and the strip come back above where the customer was looking.
  const abrirPromo = (abierta: boolean) => {
    setPromoOpen(abierta);
    setCategoryId(null);
    if (abierta) setQuery("");
    setPagina(1);
    window.scrollTo({ top: 0 });
  };
  const irAPagina = (n: number) => {
    setPagina(n);
    arribaDeLaLista.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  // With the promotion open, everything below (chips, counts, search, pages) works on its
  // products only.
  const base = useMemo(() => (promoOpen ? items.filter((i) => i.inPromo) : items), [items, promoOpen]);
  const enPromo = useMemo(() => items.filter((i) => i.inPromo).length, [items]);
  // THE SEARCH FORGIVES TYPOS since 2026-12-17 (owner's request: «aplícalo también al
  // buscador del catálogo del cliente»), with the same function as step 1 of the sale,
  // `lib/search/forgiving.ts`: spelling slips, word order and plurals, closest first. Its
  // first rule is the one this box used before (`foldForSearch`, accent-insensitive, the
  // text inside the name), so everything the customer found is still found, and on top.
  // The owner's own catalogue (`catalog-filters.tsx`) moved to accent-insensitive together
  // with this box on 2026-10-31 and is still on the old rule.
  const visibles = useMemo(() => {
    const enCategoria = base.filter((i) => !categoryId || i.categoryId === categoryId);
    return query.trim() ? forgivingSearch(query, enCategoria, (i) => i.name) : enCategoria;
  }, [base, query, categoryId]);

  // Counted over what this page lists, which is only what the shop published
  // — owner's decision of 2026-11-03: *«Al cliente: solo los publicados»*. So
  // a chip never promises a product the customer cannot open.
  const conChips = useMemo(() => {
    const conteo = new Map<string, number>();
    for (const i of base) if (i.categoryId) conteo.set(i.categoryId, (conteo.get(i.categoryId) ?? 0) + 1);
    const todas = categorias.map((c) => ({ id: c.id, name: c.name, productos: conteo.get(c.id) ?? 0 }));
    // Inside the promotion, a category with none of its products would be a chip that empties
    // the list, the thing migration 184 keeps out of the full catalogue.
    return promoOpen ? todas.filter((c) => c.productos > 0) : todas;
  }, [base, categorias, promoOpen]);

  // DOES THE CUSTOMER SEARCH, OR USE THE CHIPS? It decides whether categories earn
  // their room on this screen. Once per search, after a pause and never per letter,
  // and the text itself never travels: it can be anything. Filed under the owner.
  const cuantos = visibles.length;
  useEffect(() => {
    if (!analyticsToken || !query.trim()) return;
    const espera = setTimeout(() => {
      sendPublicEvent(analyticsToken, "catalog_filtered", { filter: "search", results_count: cuantos });
    }, 1500);
    return () => clearTimeout(espera);
  }, [analyticsToken, query, cuantos]);
  useEffect(() => {
    if (!analyticsToken || !categoryId) return;
    sendPublicEvent(analyticsToken, "catalog_filtered", { filter: "category", results_count: cuantos });
    // Only when the chip changes: the count follows it and must not send a second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyticsToken, categoryId]);

  const paginas = pageCount(visibles.length);
  const enPagina = clampPage(pagina, paginas);
  const deEstaPagina = visibles.slice((enPagina - 1) * PRODUCTS_PER_PAGE, enPagina * PRODUCTS_PER_PAGE);

  // The X: a fixed dark disc with a white ring, so it reads on a banner of any colour. White
  // on #272727 is 15:1; the ring keeps the disc's edge visible on a dark banner and the dark
  // fill on a light one (WCAG 1.4.11 asks 3:1 for a control's edge). 40px, a thumb's size.
  const cerrar = (
    <button
      type="button"
      onClick={() => abrirPromo(false)}
      aria-label={`Cerrar ${promo?.name ?? "la promoción"} y ver todos los productos`}
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-primary text-white shadow-md ring-2 ring-white outline-none focus-visible:ring-4 focus-visible:ring-ring/60"
    >
      <X className="size-5" aria-hidden="true" />
    </button>
  );

  return (
    // 16px above the banner when it is alone at the top: the header that gave that room is hidden.
    <div className={promoOpen ? "flex flex-col gap-3 pt-3 md:pt-4" : "flex flex-col gap-3"}>
      {promo ? (
        promoOpen ? (
          promo.hasImage ? (
            <div className="relative">
              {promo.banner}
              <div className="absolute top-2 right-2">{cerrar}</div>
            </div>
          ) : (
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">{promo.banner}</div>
              {cerrar}
            </div>
          )
        ) : enPromo > 0 ? (
          <button
            type="button"
            onClick={() => {
              abrirPromo(true);
              // Once per tap on «Ver», never on render; the business question lives with
              // `catalog_filtered` in lib/analytics/public-events.ts.
              if (analyticsToken) {
                sendPublicEvent(analyticsToken, "catalog_filtered", { filter: "promotion", results_count: enPromo });
              }
            }}
            aria-label={`Ver ${promo.name}: sus productos y el banner completo`}
            className="flex w-full items-center gap-3 rounded-xl bg-orange-50 py-2 pr-3 pl-2 text-foreground outline-none transition-colors hover:bg-orange-100 focus-visible:ring-3 focus-visible:ring-ring/50 md:max-w-[640px]"
          >
            {promo.summary}
            <span className="shrink-0 text-[13px] leading-[18px] font-medium">Ver ›</span>
          </button>
        ) : (
          // No product of this catalogue carries the discount (they may all be unpublished):
          // a «Ver» would open an empty list, so the strip only informs.
          <div className="flex w-full items-center gap-3 rounded-xl bg-orange-50 py-2 pr-3 pl-2 md:max-w-[640px]">
            {promo.summary}
          </div>
        )
      ) : null}

      {/* 640px wide on the web, as frame `2115:21784` draws it, now that the catalogue
          takes the full width there. */}
      {/* Hidden with the promotion open, like the chips below: only its banner and its products
          stay (owner's request of 2026-12-11, `catalog-promo-focus.tsx`). */}
      {promoOpen ? null : (
        <div className="w-full md:max-w-[640px]">
          <SearchField value={query} onChange={buscar} placeholder="Buscar producto" />
        </div>
      )}

      {/* THE OWNER'S SECTION, WITH A VARIANT — his answer of 2026-11-03: the
          same title and chips, no «Editar», because the customer manages
          nothing here. No categories, no section: a title over nothing. */}
      {conChips.length > 0 && !promoOpen ? (
        // NO VISIBLE «Categorías» TITLE since 2026-12-11, owner's answer with layout A:
        // «Quitarlo, como en el frame A». It undoes his answer of 2026-11-03 (the same title
        // as the owner's screen), and he took it knowing that: 24px more of products before
        // the fold. The name stays for screen readers.
        <section aria-label="Categorías" className="flex flex-col">
          <CategoryChips categorias={conChips} total={base.length} value={categoryId} onChange={filtrar} />
        </section>
      ) : null}

      <div ref={arribaDeLaLista} className="scroll-mt-4" aria-hidden="true" />

      {visibles.length === 0 ? (
        // DICE QUÉ SE BUSCÓ, no solo que no hay nada. En un teléfono es fácil
        // dejarse una letra de más y no verla dentro del campo.
        // Inside the promotion it says so, and how to leave: Ana searching «arroz» inside
        // «Black Friday» must not read that the shop has no rice.
        promoOpen ? (
          <EmptyState
            title={`No encontramos «${query.trim()}» en ${promo?.name ?? "la promoción"}`}
            subtitle="Toca la × del banner para buscar en todo el catálogo."
          />
        ) : (
          <EmptyState
            title={`No encontramos nada con «${query.trim()}»`}
            subtitle="Prueba con otra palabra."
          />
        )
      ) : (
        <>
          {/* Four a row from `lg`, frame `2115:21794` (owner's choice of 2026-11-15). */}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {deEstaPagina.map((i) => i.card)}
          </ul>
          <NumberedPagination page={enPagina} pages={paginas} onChange={irAPagina} />
        </>
      )}
    </div>
  );
}
