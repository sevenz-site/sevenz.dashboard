"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MoreVertical, Package, Pencil, Share2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { Button } from "@/components/ui/button";
import { useCatalogFilters } from "@/components/dashboard/catalog-filters";
import { useBarcodeScanner } from "@/components/barcode/scanner-provider";
import { setProductPublished } from "@/app/(app)/productos/actions";
import { formatPriceAmount } from "@/lib/products/price";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { ProductInitials } from "@/components/product-initials";
import { StockBadge } from "@/components/stock-badge";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import type { BolivarRates } from "@/lib/products/price";
import { BolivarEquivalent } from "@/components/dashboard/bolivar-equivalent";
import { CreateFirstProductButton, CreateProductMenu } from "@/components/dashboard/create-product-sheet";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ListPagination, PAGE_SIZE } from "@/components/dashboard/list-pagination";
import { marcarPantallaVacia } from "@/components/dashboard/pantalla-vacia";
import { useProductShare } from "@/components/dashboard/product-share-button";
import { LongPressMenu, useLongPressMenu } from "@/components/dashboard/long-press-menu";
import { TrashProductDialog } from "@/components/dashboard/trash-product-dialog";
import { CatalogVisibilityChip } from "@/components/dashboard/catalog-visibility-chip";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import { applyPromotion } from "@/lib/promotions/pricing";
import {
  isPublished,
  listPrice,
  type ProductRow,
} from "@/lib/products/catalog";

// THE CATALOGUE AS A LIST OF ROWS, since 2026-12-22.
//
// It was a grid of square photo cards from 2026-10-09 (frame 1175:5881) until the owner asked
// for the sale's rows here: «rediseña las cards para que sean las mismas del flujo de ventas»,
// and for the web, «Lista 2 columnas». So: one column on a phone, two from `md` up. The grid's
// reasoning (a photo is how a product is recognised) still holds at 48px, which is the size
// the sale has always recognised products by.
//
// THE ROW IS NOT ONE BUTTON. It holds two controls -- the part that opens the product page,
// and ⋮ -- and a control inside a `<button>` is invalid HTML: the browser rebuilds the tree as
// it likes and the inner tap bubbles to the outer one. So the `<li>` carries the border and
// the two buttons sit side by side. Until 2026-12-22 the second control was the «Publicar»
// switch, in its own footer, for the same reason.
// OCHO PROPS MENOS DESDE EL 2026-10-20. `overrides`, `currencies`,
// `supplierSuggestions`, las dos monedas del último producto, `rates`,
// `defaultCurrency` y `ownerId` llegaban hasta aquí SOLO para alimentar los
// dos diálogos que esta lista montaba. Con el alta y la edición en sus
// propias rutas, cada una pide lo suyo al servidor y esta tabla vuelve a ser
// lo que su nombre dice: la rejilla.
export function CatalogTable({ loadFailed, sharePriceLines, catalogToken, promoPercents = {}, rates, lowStockThreshold }: {
  // For each row's bolívares line and stock chip, the same two the sale row takes (2026-12-22).
  rates: BolivarRates | null;
  lowStockThreshold: number;
  // CT-184 (frame 31, approved 2026-11-28): each product's % in the active promotion, by tier.
  // The owner sees the chip and the struck price on his own cards whatever channels the
  // promotion has -- even without the catalogue's, when his customers see nothing.
  promoPercents?: Record<string, { retail: number | null; wholesale: number | null }>;
  // La consulta del catalogo fallo. NO es lo mismo que no tener productos, y
  // esa diferencia tiene su propia pantalla — ver la pagina.
  loadFailed: boolean;
  // Los dos bajan hasta el boton «Compartir» de cada tarjeta, y los dos vienen
  // del SERVIDOR por la misma razon que en `catalog-share.tsx`: con el token
  // ya en la mano no hay ningun `await` entre el toque y la hoja nativa, que
  // es lo que iOS Safari rechaza. Solo la primerisima vez hay espera.
  //
  // `sharePriceLines` SINCE 2026-11-09, replacing `businessName`: the price
  // each card's «Compartir» message carries, by product id, computed on the
  // server with `previewPriceLine` (see `ProductShareButton`).
  sharePriceLines: Record<string, string | null>;
  catalogToken: string | null;
}) {
  const router = useRouter();
  const escaner = useBarcodeScanner();
  const { visible, total, query, sortBy, status, minAmount, maxAmount, categoryId } = useCatalogFilters();
  // ── PAGINADO, LA MISMA REGLA QUE CLIENTES ────────────────────────────
  //
  // Encargo del dueño el 2026-10-20. Hasta hoy esta rejilla pintaba TODOS
  // los productos de un negocio: con ciento y pico, el teléfono renderiza
  // ciento y pico de tarjetas con su foto para enseñar seis.
  //
  // VUELVE A LA 1 AL FILTRAR O BUSCAR, por lo mismo que el historial: sin
  // ello, quien esté en la página 3 y escriba en el buscador ve una rejilla
  // vacía con el paginador diciendo «Página 1 de 1». Se hace con un efecto y
  // no en el setter porque el filtro vive en un contexto, no aquí.
  const [page, setPage] = useState(1);
  const paginas = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const paginaSegura = Math.min(page, paginas);
  const pagina = visible.slice((paginaSegura - 1) * PAGE_SIZE, paginaSegura * PAGE_SIZE);

  // SE AJUSTA DURANTE EL RENDER, NO EN UN EFECTO. Un `useEffect` aquí pinta
  // la página vieja y la corrige después --dos renders donde cabe uno-- y
  // `eslint` lo rechaza con `react-hooks/set-state-in-effect`. Es el patrón
  // que React documenta para «ajustar estado cuando cambia una prop».
  //
  // LA CLAVE SON LOS FILTROS, NO `visible.length`. Parece lo mismo y no lo
  // es: borrar un producto también cambia esa longitud, y con ella en la
  // clave el tendero que borra algo desde la página 3 aterriza en la 1 sin
  // haber tocado ningún filtro.
  // LA BANDERA PARA LA BARRA DE ABAJO. Ver `catalogo-vacio.ts`: con el estado
  // vacío a la vista, su botón flotante de «Crear producto» sobra, porque esa
  // caja ya trae el suyo.
  //
  // `marcarPantallaVacia` NO es `setState`, así que este efecto no choca con
  // `react-hooks/set-state-in-effect`. Y la limpieza del `return` es lo que
  // evita que el flotante desaparezca del resto de la app al salir de aquí.
  const estadoVacioALaVista = total === 0 && !loadFailed;
  useEffect(() => {
    marcarPantallaVacia(estadoVacioALaVista);
    return () => marcarPantallaVacia(false);
  }, [estadoVacioALaVista]);

  const claveDeFiltros = `${query}|${sortBy}|${status}|${minAmount}|${maxAmount}|${categoryId ?? ""}`;
  const [claveprevia, setClavePrevia] = useState(claveDeFiltros);
  if (claveDeFiltros !== claveprevia) {
    setClavePrevia(claveDeFiltros);
    setPage(1);
  }
  // AQUÍ VIVÍA EL APARATO DE `?nuevo=1`: el estado del diálogo de alta, la
  // transición false -> true que lo abría en cada toque del flotante, y el
  // efecto que limpiaba el marcador de la dirección al cerrar. Las tres
  // piezas existían porque un diálogo comparte pantalla con lo que hay
  // detrás; con una ruta propia, el flotante NAVEGA y no hay nada que
  // sincronizar. El historial las guarda con los dos fallos que costaron.

  // AQUÍ VIVÍAN LOS DOS DIÁLOGOS --el de alta y el de edición-- hasta el
  // 2026-10-20. Ahora los dos son PANTALLAS: `/productos/nuevo` y
  // `/productos/<id>/editar`, frame `1465:18582`.
  //
  // Lo que se va con ellos es todo el aparato que un diálogo que no se
  // desmonta necesitaba: la `key` que limpiaba el formulario tras crear, el
  // `onSaved` para distinguir «guardó» de «cerró», y el efecto que borraba el
  // `?nuevo=1` de la dirección. Una pantalla se desmonta al salir, así que
  // vuelve a entrar vacía sin que nadie lo organice.

  // Antes que el estado vacio, porque se parecen y no son lo mismo. Sin esto,
  // un tendero con cuarenta productos y una consulta caida lee «todavia no
  // tienes productos» y entiende que se le borro el catalogo.
  if (loadFailed) {
    return (
      <>
      {/* El dialogo se monta tambien aqui. Sin el, el boton flotante de la
          barra sigue a la vista, navega a `?nuevo=1` y no abre nada: un
          control muerto encima de una pantalla que ya esta diciendo que algo
          fallo. Crear no depende de la lectura que fallo, asi que si la
          creacion tambien esta rota, el tendero recibe el error de verdad en
          vez de un boton que no responde. */}
      <div className="flex flex-col items-center gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-6 py-12 text-center">
        <p className="text-base font-medium">No pudimos cargar tu catálogo</p>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          Tus productos siguen ahí. Vuelve a intentarlo en un momento.
        </p>
        <Button type="button" variant="outline" onClick={() => router.refresh()}>
          Reintentar
        </Button>
      </div>
      </>
    );
  }

  if (total === 0) {
    return (
      <>
        {/* EL ESTADO VACIO NO SE DISCULPA NI EMPUJA.
            Los dos tenderos entrevistados el 2026-10-09 no llevan inventario
            y uno ya tiene un sistema que le funciona: mirar. Si esto dijera
            «carga tus productos», ninguno de los dos pasaria de aqui.

            El texto es el del frame, con dos cambios: «Todavís» era un
            desliz, y se le añade la frase de que se llena solo — que es el
            hallazgo de campo y es lo que quita la sensacion de deberle dos
            horas de trabajo a la pantalla. */}
        {/* FRAME `1500:9705`. El subtítulo es MÁS CORTO que el que había: el
            frame se queda en «Los productos que agregues acá podrán verse
            reflejados en el catálogo» y suelta las dos frases que seguían
            --que los ven tus clientes, y que se agregan solos al fiar--. Se
            respeta: en una pantalla cuyo único trabajo es que pulses un
            botón, cuatro líneas de explicación compiten con él.

            Y EL BOTÓN SALE A TODAS LAS ANCHURAS, relleno y de ancho completo.
            Antes era `hidden md:inline-flex` porque en el teléfono lo hacía
            el flotante de la barra; ahora el flotante es el que se aparta
            --ver `catalogo-vacio.ts`--, que es lo que el dueño pidió. */}
        <EmptyState
          title="Todavía no tienes productos"
          subtitle="Los productos que agregues acá podrán verse reflejados en el catálogo."
        >
          {/* The three ways to create, not only the form: see `create-product-sheet.tsx`. */}
          <CreateFirstProductButton />
        </EmptyState>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Solo escritorio: en telefono esta accion es el boton flotante de la
          barra de abajo, que navega a `?nuevo=1`. Dos disparadores visibles a
          la vez en el mismo tamaño serian dos puertas al mismo cajon. */}
      <div className="hidden md:flex md:justify-end">
        <CreateProductMenu />
      </div>

      {visible.length === 0 ? (
        <p className="px-1 py-8 text-center text-sm text-muted-foreground">
          {/* A category chip with nothing in it is the one empty case that
              has an obvious next step, so it says it (2026-11-03). */}
          {query.trim() === "" && categoryId && status === "todos" && !minAmount && !maxAmount
            ? "Todavía no hay productos en esta categoría. Asígnala al crear o editar un producto."
            : query.trim() === ""
              ? "Ningún producto cumple con esos filtros."
              : "Ningún producto se llama así."}
        </p>
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {pagina.map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                sharePriceLine={sharePriceLines[p.id] ?? null}
                promoPercent={promoPercents[p.id] ?? null}
                catalogToken={catalogToken}
                rates={rates}
                lowStockThreshold={lowStockThreshold}
                // ── A LA FICHA, NO AL EDITOR, DESDE EL 2026-10-26 ──────
                // La tarjeta abría `/productos/<id>/editar` directamente, y la
                // anotación del frame del catálogo (`1175:6069`) lo respalda:
                // «Al seleccionar el producto entra a editar».
                //
                // LA DESPLAZA UN CONECTOR MÁS NUEVO, de esta misma tarjeta
                // (`1175:5758`) a la foto de la ficha (`1730:14330`), y el
                // encargo del dueño de abrir «el detalle del producto desde el
                // lado del dueño» -- que no existiría si esto siguiera yendo al
                // editor. «Editar» vive ahora dentro de la ficha.
                onEdit={() => router.push(`/productos/${p.id}`)}
              />
            ))}
          </ul>
          <ListPagination page={paginaSegura} pageCount={paginas} onPage={setPage} />
        </>
      )}
      {/* ROOM FOR THE SCAN BUTTON, phone only. `AppMain` reserves 5.5rem under this screen for
          «Crear producto»; the scan button floats 0.75rem above it and is 3.5rem tall, and that
          reserve did not count it. Measured 2026-12-22 at 375 with the page scrolled to the end:
          the scan button sat on the last row's ⋮ (it sat on the old card's «Publicar» switch
          before, in the owner's own screenshot). Only when the button is drawn. */}
      {escaner.enabled ? <div aria-hidden="true" className="h-[4.25rem] md:hidden" /> : null}

    </div>
  );
}

function ProductCard({
  product,
  sharePriceLine,
  catalogToken,
  onEdit,
  promoPercent = null,
  rates,
  lowStockThreshold,
}: {
  rates: BolivarRates | null;
  lowStockThreshold: number;
  promoPercent?: { retail: number | null; wholesale: number | null } | null;
  product: ProductRow;
  // Los dos solo existen para el botón «Compartir», que arma el mensaje y la
  // URL del catálogo público. Ver `ProductShareButton`.
  sharePriceLine: string | null;
  catalogToken: string | null;
  onEdit: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  // Sin leer `pending`: era lo que deshabilitaba el interruptor 4,4 segundos.
  // La transición sigue haciendo falta para el `router.refresh()` de dentro.
  const [, startTransition] = useTransition();
  // Optimista: el interruptor se mueve en el acto y se revierte si el servidor
  // dice que no. Sin esto el gesto tarda un viaje de ida y vuelta, y en un
  // telefono barato eso se siente como que no respondio y se vuelve a tocar.
  // EL INTERRUPTOR SE DERIVA DE LOS DATOS, NO LOS SUPLANTA.
  //
  // Esto era `useState(isPublished(product))`, y `useState` solo mira su
  // argumento en el PRIMER render. Reportado por el dueño el 2026-10-10:
  // publicó «Alicate» desde su ficha, la base quedó en `true, true` — está
  // comprobado— y la tarjeta siguió enseñando el interruptor apagado.
  //
  // El motivo: guardar hace `router.refresh()`, llegan datos nuevos y la
  // tarjeta se vuelve a renderizar, pero NO se vuelve a montar — misma clave,
  // misma posición. Así que su estado se quedó con el valor del día que se
  // montó, y a partir de ahí la pantalla contradecía a la base.
  //
  // Lo que manda ahora es la prop. `optimista` solo existe durante el viaje de
  // ida y vuelta de un toque, y se descarta en cuanto el servidor contesta con
  // un valor distinto del que había — que es la señal de que ya no hace falta
  // adivinar.
  const real = isPublished(product);
  const [optimista, setOptimista] = useState<boolean | null>(null);
  const [realPrevio, setRealPrevio] = useState(real);
  if (real !== realPrevio) {
    setRealPrevio(real);
    setOptimista(null);
  }
  const published = optimista ?? real;
  const setPublished = setOptimista;

  // EL INTERRUPTOR DE LA TARJETA ES UNO Y LOS ESCALONES SON DOS, asi que
  // encender tiene que decidir cual. Encender pone DETAL, que es lo que la
  // ficha marca por defecto y el caso corriente; apagar quita los dos, porque
  // un interruptor que dice «Publicar» y deja el producto en el catalogo de
  // mayorista miente.
  //
  // Lo que esto arregla, encontrado mirando la pantalla el 2026-10-10: un
  // producto publicado SOLO al mayor se quedaba en «al detal» al apagarlo y
  // volverlo a encender aqui. Su lista de mayorista pasaba a estar a la vista
  // de cualquier cliente sin que nada lo dijera. Ahora se recuerda el par de
  // esta sesion y se restaura tal cual.
  //
  // Tras recargar la pagina no hay nada que recordar y vuelve a ser detal:
  // esto cubre el toque equivocado, que es el caso real, no una memoria
  // permanente que habria que guardar en algun sitio.
  const [ultimo, setUltimo] = useState<{ retail: boolean; wholesale: boolean }>({
    retail: product.published_retail,
    wholesale: product.published_wholesale,
  });

  // One function for the switch and for «Publicar en catálogo» in the long-press menu
  // (2026-12-11), so the two cannot disagree on which tiers a re-publish restores.
  function cambiarPublicado(next: boolean) {
    setPublished(next);
    const tiers = next
      ? ultimo.retail || ultimo.wholesale
        ? ultimo
        : { retail: true, wholesale: false }
      : { retail: false, wholesale: false };
    if (!next) setUltimo({ retail: product.published_retail, wholesale: product.published_wholesale });
    startTransition(async () => {
      const r = await setProductPublished(product.id, tiers);
      if (r.error) {
        setPublished(!next);
        if (avisarCuentaPausada(r.error)) return;
        toast.error(r.error);
        return;
      }
      router.refresh();
    });
  }

  // HOLD THE CARD (phone) OR RIGHT-CLICK IT (web). Owner's request of 2026-12-11: «Al dejar
  // presionado un producto en el catálogo muestra menú con opciones: compartir, publicar en
  // catálogo, editar y eliminar». Each item is the ficha's own piece: the share disc's
  // `useProductShare`, the switch's `cambiarPublicado`, the ficha's «Editar» route and its
  // `TrashProductDialog`. «Eliminar» is last and red, under a separator.
  const menu = useLongPressMenu();
  const compartir = useProductShare({
    productId: product.id,
    productName: product.name,
    priceLine: sharePriceLine,
    initialToken: catalogToken,
  });
  const [borrando, setBorrando] = useState(false);

  const price = listPrice(product);
  const pct = promoPercent?.[price.tier] ?? null;
  const conPromo = pct ? applyPromotion(price.amount, pct, product.base_currency, usdEur) : null;
  const etiquetaDelPrecio = [price.tier === "wholesale" ? "al mayor" : null, product.unit?.trim() || null]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
    {/* ── THE ROW OF THE SALE, SINCE 2026-12-22 ─────────────────────────────
        Owner's request that day: «rediseña las cards para que sean las mismas del flujo de
        ventas sin el toggle de publicar en catálogo, pasa esa opción de publicar en catálogo
        al menú que se abre al dejar presionado el card y agrega botón "more" para mostrar
        también ese menú (botón more solo en estas cards de catálogo)». Of three mock-ups he
        chose the plain sale row plus ⋮ («Opción 1»), the «Oculto» chip only on hidden
        products, and «Foto alineada hacia arriba con el título, no en el centro de la card».

        THE SAME PIECES AS `FilaDeProducto` (paso-producto.tsx): a 48px square, the name in two
        lines, `StockBadge`, and on the right `PromoChip`, `PromoPrice` with its flag and
        `BolivarEquivalent`. That row is one `<button>` (tap = add to the sale); this one holds
        TWO controls, open and ⋮, so the `<li>` carries the border and the two buttons sit side
        by side -- a button inside a button is invalid HTML (see the header of this file).

        WHAT WENT WHERE, so nothing the old card did is lost (CLAUDE.md, «NUNCA SE ELIMINA
        UNA FUNCIÓN»):
        - The «Publicar» switch → the menu's «Publicar en catálogo», with the same
          `cambiarPublicado`; the «Oculto» chip says the state without opening it.
        - The share disc over the photo → the menu's «Compartir», which was already there.
        - «al detal / al mayor · unidad» under the price → kept only when it says something:
          the row shows the LOWEST of the two prices (`listPrice`, decided 2026-10-10), so a
          wholesale price without its label is read out as the retail one. A retail price
          with no unit carries nothing, which is the row the owner chose. */}
    <li
      className="flex min-w-0 items-start gap-1 rounded-[10px] border bg-background p-2.5 pr-1"
      {...menu.triggerProps}
    >
      {/* «Abrir» Y NO «Editar» desde el 2026-10-26: la tarjeta lleva a la
          ficha, no al editor. */}
      <button
        type="button"
        onClick={onEdit}
        className="flex min-w-0 flex-1 items-start gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Abrir ${product.name}`}
      >
        <span className="relative size-12 shrink-0 overflow-hidden bg-muted">
          {product.photo_path ? (
            <ProductThumbnail path={product.photo_path} alt="" fill sizes="48px" fit="list" />
          ) : (
            <ProductInitials name={product.name} className="text-base" />
          )}
        </span>

        <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
          <span className="line-clamp-2 text-base leading-6 font-semibold">{product.name}</span>
          <span className="flex flex-wrap gap-1">
            <StockBadge quantity={product.stock_opening} threshold={lowStockThreshold} />
            {/* Only when hidden: a «Publicado» on every row is noise, and a product nobody
                can see in the catalogue is the case worth catching at a glance. */}
            {published ? null : (
              <CatalogVisibilityChip published={false} />
            )}
          </span>
        </span>

        <span className="flex shrink-0 flex-col items-end gap-1">
          {pct ? <PromoChip percent={pct} /> : null}
          <span className="flex items-center gap-1 text-sm">
            <PromoPrice before={conPromo != null ? formatPriceAmount(price.amount, product.base_currency, usdEur) : null}>
              {formatPriceAmount(conPromo ?? price.amount, product.base_currency, usdEur)}
            </PromoPrice>
            <CurrencyFlagIcon currency={product.base_currency} className="size-4 shrink-0" />
          </span>
          {etiquetaDelPrecio ? (
            <span className="text-xs text-muted-foreground">{etiquetaDelPrecio}</span>
          ) : null}
          <BolivarEquivalent amount={conPromo ?? price.amount} currency={product.base_currency} rates={rates} />
        </span>
      </button>

      {/* ⋮ OPENS THE SAME MENU AS HOLDING THE ROW, at the button. Only on the catalogue's
          rows, at the owner's word. 40px square: the app's smallest tap target. */}
      <button
        type="button"
        aria-label={`Más opciones de ${product.name}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          menu.openAt(r.right, r.bottom);
        }}
        className="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <MoreVertical className="size-5" aria-hidden="true" />
      </button>
    </li>

    <LongPressMenu state={menu} label={product.name}>
      <DropdownMenuItem onSelect={() => void compartir()}>
        <Share2 />
        Compartir
      </DropdownMenuItem>
      {/* A check, not two wordings: it says which state it is in before it is tapped. Since
          2026-12-22 it is the only «Publicar» on the catalogue: the row's switch moved here. */}
      {/* ICON LEFT, STATE CHIP RIGHT (owner, 2026-12-23). It replaced a checkbox item, whose
          tick was the only sign of the state. The label stays «Publicar en catálogo» in both
          states, as he named it: the chip says where the product is, and tapping flips it,
          exactly what the checkbox did. The icon is the Catálogo tab's own `Package`. */}
      <DropdownMenuItem onSelect={() => cambiarPublicado(!published)}>
        <Package />
        Publicar en catálogo
        <CatalogVisibilityChip published={published} className="ml-auto" />
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => router.push(`/productos/${product.id}/editar`)}>
        <Pencil />
        Editar
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => setBorrando(true)}>
        <Trash2 />
        Eliminar
      </DropdownMenuItem>
    </LongPressMenu>

    {/* Outside the menu: Radix unmounts the menu's content when it closes. */}
    <TrashProductDialog
      open={borrando}
      onOpenChange={setBorrando}
      productId={product.id}
      productName={product.name}
      // The catalogue stays: it only has to drop the card.
      onTrashed={() => router.refresh()}
    />
    </>
  );
}
