"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { track } from "@/lib/mixpanel";
import { useSearchEvent } from "@/lib/analytics/use-search-event";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/dashboard/client-search-sheet";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { CartPillButton } from "@/components/cart-pill-button";
import { BolivarEquivalent } from "@/components/dashboard/bolivar-equivalent";
import { CurrencySheet } from "@/components/dashboard/currency-sheet";
import { StockBadge } from "@/components/stock-badge";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { CategoryChips, type CategoriaConProductos } from "@/components/category-chips";
import { NumberedPagination } from "@/components/numbered-pagination";
import { EmptyState } from "@/components/dashboard/empty-state";
import { pageCount } from "@/lib/products/pagination";
import {
  buscarProductosParaVenta,
  productoParaVentaPorId,
  type ProductoParaVenta,
  type ProductosParaVenta,
} from "@/app/(app)/ventas/actions";
import {
  cantidadMinima,
  escalonParaCantidad,
  monedasDelBloque,
  precioEnMoneda,
  type ProductoPublico,
} from "@/lib/products/public-pricing";
import {
  formatPriceAmount,
  type BolivarRates,
  type PriceCurrency,
} from "@/lib/products/price";
import type { DatosRapidos } from "@/components/dashboard/quick-product-sheet";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import { priceToday, type OwnerPromotion } from "@/lib/promotions/owner";
import { roundMoney } from "@/lib/money/decimals";
import { useRouter } from "next/navigation";
import { ProductInitials } from "@/components/product-initials";

const QuickProductSheet = dynamic(
  () => import("@/components/dashboard/quick-product-sheet").then((m) => m.QuickProductSheet),
  { ssr: false },
);

// THE «PRODUCTO» STEP OF A SALE, AS ITS OWN COMPONENT — moved out of
// `nueva-venta.tsx` on 2026-11-19 without changing what it does.
//
// It moved because a second screen mounts it: «Agregar producto» on step 1/3
// of registering a catalogue order (owner's request of 2026-11-19, «mismo
// patrón que Nueva venta 1/4 Producto»). The repo's rule is that a thing shown
// on two screens is written once; importing it from inside the 2,500-line sale
// wizard would have dragged that whole module into the order flow's bundle.
//
// WHAT THE ORDER SCREEN CHANGES, through props and nothing else:
//   · `monedaFija` -- prices on the rows are shown and taken in the order
//     block's currency only, so a tap never asks for a currency there.
//   · `pantalla` -- the analytics screen name, so a search in the order's
//     sheet is not counted as a search at the sale counter.
//   · no `onIrAlCarrito` -- there is no cart there, so no cart pill.

export type LineaVenta = {
  productId: string;
  name: string;
  unit: string | null;
  photoPath: string | null;
  // La ficha entera del producto viaja con la línea para poder recalcular:
  // subir la cantidad puede cruzar el mínimo del mayoreo y cambiar el precio,
  // y cambiar la moneda lo cambia también.
  producto: ProductoPublico;
  quantity: number;
  currency: PriceCurrency;
  // Set when the product was created in this sale with the quick sheet: its line gets
  // «Editar», which reopens that sheet (owner's request of 2026-11-16). What the sheet typed
  // and the product row does not carry back rides here.
  creadoEnVenta?: DatosRapidos;
};

// ── 1/4 ────────────────────────────────────────────────────────────────
//
// A LIST OF ROWS, AND A TAP PUTS THE PRODUCT IN THE CART (owner's request of 2026-12-17, frame
// `2703:22670` of «Registro › Fiado o venta · flujo actual V3»). Until then a tap opened the
// product sheet (frame `1389:8949`, 2026-10-18) where the quantity, the currency and the tier
// were chosen before adding. The owner moved those choices to the cart: the quantity is the
// line's stepper, the currency its ⋮ → «Cambiar moneda», the sheet itself ⋮ → «Ver producto»,
// and «Editar» ⋮ → «Editar producto». Nothing the sheet did was dropped.
//
// What a tap adds: the product's minimum (1, or the wholesale minimum of a product sold only by
// wholesale, since below it there is no price), in the one currency it can enter in. With two,
// the shopkeeper is asked which (owner, 2026-12-17: «Al tocarlo se debe mostrar modal
// preguntándo en qué moneda lo va a agregar»), so a product priced in dollars and euros never
// lands in a ledger nobody chose.
//
// THE ORDER'S «AGREGAR AL PEDIDO» MOUNTS THIS SAME LIST (owner, 2026-12-17: «Cambiar pedidos a
// este mismo patrón»): a tap adds to the order block, in its currency, and the order closes the
// sheet. That is why the search box and «Agregar producto» still live here when the caller does
// not own them (`onQuery` absent): the sale puts both in its header, the order's sheet has none.
export function PasoProducto({
  catalogo,
  onCatalogo,
  lineas,
  onAgregar,
  onIrAlCarrito,
  ownerId,
  umbralDeStock,
  monedaFija,
  pantalla = "sale_products",
  promocion = null,
  query: queryDelPadre,
  onQuery,
}: {
  // CT-184: the active promotion. Its chip and struck price show on the rows and in the
  // currency question, through the sale's channels or, from an order (`monedaFija`), the
  // catalogue's -- the same ones `registrarVenta` charges through.
  promocion?: OwnerPromotion | null;
  catalogo: ProductosParaVenta | null;
  onCatalogo: (c: ProductosParaVenta) => void;
  lineas: LineaVenta[];
  onAgregar: (l: LineaVenta, via: "catalog" | "quick_create") => void;
  /** Absent where there is no cart (the order's «Agregar al pedido»): no pill. */
  onIrAlCarrito?: () => void;
  // Para el diálogo de alta de producto, que lo pide.
  ownerId: string;
  /** `owners.low_stock_threshold`, for the stock chip on every row. */
  umbralDeStock: number;
  /**
   * The only currency a product may enter in. Set by the order's step 1/3: the
   * added product joins the block being confirmed (owner's decision of
   * 2026-11-19). The NEW-product dialog still offers every ledger currency --
   * that product belongs to the catalogue, not to this order.
   */
  monedaFija?: PriceCurrency;
  /** The `screen` property of the search and filter events. */
  pantalla?: "sale_products" | "order_add_product";
  /**
   * THE SEARCH, WHEN THE CALLER OWNS THE BOX. The sale draws it in its header, beside the back
   * arrow and «Crear», and the same box searches from the cart (frame `2703:23105`). Without
   * `onQuery` this step draws its own box and «Crear», as the order's sheet needs.
   */
  query?: string;
  onQuery?: (q: string) => void;
}) {
  const usdEur = useUsdEurDecimals();
  const [queryPropia, setQueryPropia] = useState("");
  const conBarraPropia = onQuery === undefined;
  const query = conBarraPropia ? queryPropia : (queryDelPadre ?? "");
  // WHICH CURRENCIES A ROW AND THE CURRENCY QUESTION MAY OFFER. The ledger's, or the
  // order block's alone; a product with no price in it shows «Sin precio» and
  // cannot be picked, exactly like a product with no price at the counter.
  const monedasOfrecidas: PriceCurrency[] = monedaFija
    ? (catalogo?.monedasDelLibro ?? []).filter((m) => m === monedaFija)
    : (catalogo?.monedasDelLibro ?? []);
  // `total`, not the page's length: since the list pages by ten (2026-11-15) the rows on
  // screen are at most ten, and the search event asks how many products MATCHED. Until
  // that day the figure was capped at twelve, the old page size; the series changes there.
  useSearchEvent(pantalla, query, catalogo?.total ?? catalogo?.productos.length ?? 0);
  const [cargando, setCargando] = useState(false);
  const [buscado, setBuscado] = useState(false);
  const [creando, setCreando] = useState(false);
  // Bumped when a product is created; the search effect below watches it, so the list is
  // asked for again without touching `query` and the new product shows where it sorts.
  const [recarga, setRecarga] = useState(0);
  // The last product search failed to reach the server.
  const [sinConexion, setSinConexion] = useState(false);
  // THE PRODUCT WAITING FOR ITS CURRENCY, with the choices and the one marked. Starts on the
  // currency the row shows, so «Continuar» without touching anything adds what was on screen.
  const [eligiendo, setEligiendo] = useState<{
    linea: LineaVenta;
    opciones: { currency: PriceCurrency; subtotal: number }[];
  } | null>(null);
  // PAGES OF TEN AND A CATEGORY FILTER (owner's request of 2026-11-15). Both reset the
  // page to 1 when the search or the chip changes, in the handlers below and not in an
  // effect, so a new filter never asks the server for page 4 of a shorter list.
  const [pagina, setPagina] = useState(1);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [chips, setChips] = useState<{ categorias: CategoriaConProductos[]; total: number } | null>(null);
  // The chips are asked for once per visit to this step: they do not change while typing.
  const chipsPedidos = useRef(false);
  const arribaDeLaLista = useRef<HTMLDivElement>(null);
  // A search typed in the sale's header arrives as a prop: the page goes back to 1 the render it
  // changes, as it does when this step's own box is typed in.
  const [ultimaQuery, setUltimaQuery] = useState(query);
  if (query !== ultimaQuery) {
    setUltimaQuery(query);
    setPagina(1);
  }
  const buscar = (texto: string) => {
    setQueryPropia(texto);
    setPagina(1);
  };
  const filtrar = (id: string | null) => {
    // DOES THE SHOPKEEPER USE THE CATEGORIES AT THE COUNTER, OR DOES HE SEARCH? The owner
    // added them «para facilitar la búsqueda del producto» (2026-11-15). If nobody taps
    // them here, they take a row of a screen used with a customer waiting and should go;
    // if they are tapped more than the search box, the search is what is not working.
    // Compared with `Search Performed` on the same `screen`. The same event the owner's
    // catalogue sends for its chips, with this screen's name; no category name travels.
    // A gesture sent from the browser, so a floor, filed under the owner.
    track("List Filtered", { screen: pantalla, filter: "category" });
    setCategoryId(id);
    setPagina(1);
  };
  const irAPagina = (n: number) => {
    setPagina(n);
    // Back to the top of the list: page 2 starts where page 1 started, not where the
    // thumb was when it tapped «Siguiente» at the bottom.
    arribaDeLaLista.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  // SE BUSCA AL ESCRIBIR, con el mismo retardo que el resto de los buscadores
  // de la app. La primera carga trae los primeros por orden alfabético para
  // que la pantalla no empiece vacía: el tendero suele vender lo mismo.
  // (Since 2026-11-15 it is pages of ten with numbered pages, see `pagina`.)
  //
  // `useEffect` Y NO `useMemo`. La primera versión de esto usaba `useMemo`
  // devolviendo una función de limpieza, y `useMemo` NO LAS EJECUTA: cada
  // tecla dejaba vivo su `setTimeout` y su petición, así que la respuesta más
  // lenta podía pisar a la más reciente y la lista acababa enseñando lo que
  // se buscó hace tres letras.
  //
  // Y `setCargando` VA DENTRO DEL TEMPORIZADOR, no en el cuerpo del efecto:
  // `react-hooks/set-state-in-effect` lo prohíbe con razón, y encima mejora
  // lo que se ve — encender «cargando» en cada tecla hacía parpadear la lista
  // durante los 250 ms de espera, cuando todavía no se había pedido nada.
  useEffect(() => {
    let vivo = true;
    const t = setTimeout(async () => {
      setCargando(true);
      setSinConexion(false);
      try {
        const withCategories = !chipsPedidos.current;
        const r = await buscarProductosParaVenta(query, { page: pagina, categoryId, withCategories });
        if (!vivo) return;
        onCatalogo(r);
        if (withCategories && r.categorias) {
          chipsPedidos.current = true;
          setChips({ categorias: r.categorias, total: r.totalProductos ?? 0 });
        }
        // The server may have served an earlier page (the list shrank under this one).
        if (r.page && r.page !== pagina) setPagina(r.page);
        setBuscado(true);
      } catch (e) {
        // A DROPPED REQUEST ON A WEAK SIGNAL used to leave this promise rejected
        // with nobody catching it: «cargando» stayed on and the list stayed empty
        // with no way out but reloading the page, which throws away the cart.
        console.error("[PasoProducto] search:", e);
        if (vivo) setSinConexion(true);
      } finally {
        if (vivo) setCargando(false);
      }
    }, 250);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, recarga, pagina, categoryId]);

  const enElCarrito = lineas.reduce((n, l) => n + l.quantity, 0);
  const paginas = pageCount(catalogo?.total ?? 0);
  const rates = catalogo?.rates ?? null;

  // A TAP ON A ROW. The line is built here with the rules the sheet used to apply (minimum,
  // tier, currency), and either added at once or held while its currency is asked.
  function elegir(p: ProductoParaVenta) {
    const unidades = cantidadMinima(p.producto);
    const escalon = escalonParaCantidad(p.producto, unidades);
    const bloque = escalon === "wholesale" ? p.producto.wholesale : p.producto.retail;
    const canal = monedaFija ? "catalog" : "sale";
    // From an order the currency is the block's, enabled on the product or not (see the row).
    const monedas = monedaFija
      ? precioEnMoneda(bloque ?? null, monedaFija, rates, usdEur) != null
        ? [monedaFija]
        : []
      : monedasDelBloque(bloque ?? null, rates, usdEur).filter((c) => monedasOfrecidas.includes(c));
    if (monedas.length === 0) return;
    const linea: LineaVenta = {
      productId: p.id,
      name: p.name,
      unit: p.unit,
      photoPath: p.photoPath,
      producto: p.producto,
      quantity: unidades,
      currency: monedas[0],
    };
    if (monedas.length === 1) {
      onAgregar(linea, "catalog");
      return;
    }
    // Each figure is the price in THAT currency (`precioEnMoneda` respects a price pinned by
    // hand), with the promotion, times the units: what the line will add up to in each one.
    const opciones = monedas.flatMap((c) => {
      const lista = precioEnMoneda(bloque ?? null, c, rates, usdEur);
      if (lista == null) return [];
      const unitario = priceToday(promocion, canal, p.id, escalon ?? "retail", lista, c, usdEur)?.unitPrice ?? lista;
      // At the currency's precision (two or three in $ and €, as the business chose).
      return [{ currency: c, subtotal: roundMoney(unitario * unidades, c, usdEur) }];
    });
    setEligiendo({ linea, opciones });
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      {conBarraPropia ? (
        // THE ORDER'S SHEET: search and «Crear» in one row, as in the sale's header (owner's frame
        // `2738:26722`, 2026-12-18). Until then «Agregar producto» was an outline button under the
        // box, with the same name as the button that opens this sheet.
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SearchField value={query} onChange={buscar} placeholder="Buscar producto" />
          </div>
          <CreateProductButton disabled={!catalogo} onClick={() => setCreando(true)} />
        </div>
      ) : null}

      {sinConexion ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-sm">
          <span className="text-muted-foreground">No pudimos cargar tus productos. Revisa tu conexión.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setRecarga((n) => n + 1)}>
            Reintentar
          </Button>
        </div>
      ) : null}

      {/* THE SAME CHIPS AS BOTH CATALOGUES (`CategoryChips`). No «Categorías» title above them
          since 2026-12-17: frame `2703:22670` draws the chips alone, right under the progress. */}
      {chips && chips.categorias.length > 0 ? (
        <CategoryChips categorias={chips.categorias} total={chips.total} value={categoryId} onChange={filtrar} />
      ) : null}

      <div ref={arribaDeLaLista} className="scroll-mt-20" aria-hidden="true" />

      {catalogo && catalogo.productos.length === 0 && buscado && !cargando ? (
        <EmptyState
          title={
            query.trim() !== ""
              ? `No encontramos nada con «${query.trim()}»`
              : categoryId
                ? "No hay productos en esta categoría"
                : "Todavía no tienes productos en tu catálogo"
          }
        />
      ) : null}

      <ul className="flex flex-col gap-4">
        {(catalogo?.productos ?? []).map((p) => (
          <FilaDeProducto
            key={p.id}
            producto={p}
            rates={rates}
            monedasDelLibro={monedasOfrecidas}
            monedaFija={monedaFija}
            umbralDeStock={umbralDeStock}
            onElegir={elegir}
            promocion={promocion}
          />
        ))}
      </ul>

      {/* «‹ Anterior · 1 [2] 3 · Siguiente ›», as it was under the grid (owner, 2026-12-17:
          «se debe incluir tal cuál está hoy con botones "Anterior" y "Siguiente"»). */}
      <NumberedPagination page={pagina} pages={paginas} onChange={irAPagina} />

      {/* THE CART PILL, ONLY WITH SOMETHING IN THE CART. A tap on a row already lands on the
          cart, so the pill is only seen after coming back to this step with products in it;
          then it is the way back without adding anything. With the cart empty the sale shows
          «Continuar sin producto» in its place. */}
      {onIrAlCarrito && enElCarrito > 0 ? <CartPillButton total={enElCarrito} onClick={onIrAlCarrito} /> : null}
      {/* The room the pill covers. Without it the last row sits under it and cannot be tapped. */}
      {onIrAlCarrito && enElCarrito > 0 ? <div aria-hidden="true" className="h-16" /> : null}

      {eligiendo ? (
        <CurrencySheet
          open
          onOpenChange={(abierto: boolean) => !abierto && setEligiendo(null)}
          opciones={eligiendo.opciones}
          rates={rates}
          seleccionada={eligiendo.linea.currency}
          onSeleccionar={(c) => setEligiendo((e) => (e ? { ...e, linea: { ...e.linea, currency: c } } : e))}
          onContinuar={() => {
            const linea = eligiendo.linea;
            setEligiendo(null);
            onAgregar(linea, "catalog");
          }}
        />
      ) : null}

      {creando ? (
        <CrearProductoParaVenta
          ownerId={ownerId}
          monedas={catalogo?.monedasDelLibro ?? []}
          monedaFija={monedaFija}
          onCerrar={() => setCreando(false)}
          onCreado={() => setRecarga((n) => n + 1)}
          onAgregar={(l) => onAgregar(l, "quick_create")}
        />
      ) : null}
    </div>
  );
}

// «CREAR», BESIDE THE SEARCH BOX: the sale's header (frame `2703:22670`) and the order's sheet
// (frame `2738:26722`).
//
// DISABLED UNTIL THE CURRENCIES ARE KNOWN: the sheet offers the business's currencies, and opened
// before them (a fast tap on a slow signal) it offered an empty list and saved the product in
// dollars.
export function CreateProductButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" className="h-10 shrink-0 px-2.5" disabled={disabled} onClick={onClick}>
      Crear
      <Plus className="size-6" aria-hidden="true" />
    </Button>
  );
}

// THE QUICK SHEET THAT CREATES A PRODUCT AND PUTS IT IN. Its own component since 2026-12-17
// because two places open it: the order's sheet and the sale's header, which is there on the
// cart too. It opens here and not
// on the catalogue: leaving for `/productos?nuevo=1` would throw away the cart, which the
// wizard keeps in memory.
//
// MOUNTED ONLY WHILE OPEN. Radix leaves a closed sheet in the DOM, and this one holds a whole
// form with its own `useState`: kept mounted, the second time it would open with what was typed
// the first.
export function CrearProductoParaVenta({
  ownerId,
  monedas,
  monedaFija,
  onCerrar,
  onCreado,
  onAgregar,
}: {
  ownerId: string;
  /** The ledger's currencies, every one of them even from an order: the product is the catalogue's. */
  monedas: PriceCurrency[];
  monedaFija?: PriceCurrency;
  onCerrar: () => void;
  /** Saved: the caller refreshes what lists products. */
  onCreado: () => void;
  onAgregar: (l: LineaVenta) => void;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  return (
    <QuickProductSheet
      open
      onOpenChange={(next: boolean) => !next && onCerrar()}
      ownerId={ownerId}
      monedas={monedas}
      onCreado={async (productId, cantidad, datos) => {
        onCerrar();
        // CT-184: a product created during a campaign may have just joined it (or left it), and the
        // page read the promotion when it opened. Refreshing re-reads it without losing the cart.
        router.refresh();
        onCreado();
        // SE PIDE EL PRODUCTO RECIÉN CREADO ANTES DE METERLO AL CARRITO, y
        // no se arma aquí con lo que se acaba de teclear: el carrito
        // necesita la ficha ENTERA —escalones, monedas activas, precios
        // fijados— para recalcular el precio al cambiar de moneda o al
        // cruzar el mínimo de mayoreo. Montarla a mano daría una línea que
        // se comporta distinto de las demás hasta recargar la pantalla.
        //
        // IT IS FETCHED BY ITS ID, NOT PICKED OUT OF THE LIST'S SEARCH. Until
        // 2026-11-15 the line was taken from the grid's reload, which returns
        // the first twelve products in alphabetical order: a new product that
        // sorted past the twelfth (any owner with more than twelve products
        // creating «Zapato», say) was saved to the catalogue and silently left
        // out of the cart, so «Ver carrito» never appeared. Reported by the
        // owner on 2026-11-15 and reproduced in dev with a fast connection, so
        // it was never a connectivity problem. One retry covers a dropped
        // request on a weak signal; after that the shopkeeper is told, because
        // a product that vanishes between «Agregar» and the cart is the
        // failure he saw.
        const lineaNueva = (r: ProductosParaVenta) => {
          const nuevo = r.productos.find((x) => x.id === productId);
          if (!nuevo) return null;
          const unidades = Math.max(cantidad, cantidadMinima(nuevo.producto));
          const escalon = escalonParaCantidad(nuevo.producto, unidades);
          const bloque = escalon === "wholesale" ? nuevo.producto.wholesale : nuevo.producto.retail;
          // With `monedaFija`, only that one: a product priced in euros
          // alone, created from an order in dollars, has nothing to enter
          // the dollar block with and falls to the warning below.
          const moneda = monedaFija
            ? precioEnMoneda(bloque ?? null, monedaFija, r.rates, usdEur) != null
              ? monedaFija
              : undefined
            : monedasDelBloque(bloque ?? null, r.rates, usdEur).filter((c) => r.monedasDelLibro.includes(c))[0];
          if (!moneda) return null;
          return {
            productId: nuevo.id,
            name: nuevo.name,
            unit: nuevo.unit,
            photoPath: nuevo.photoPath,
            producto: nuevo.producto,
            quantity: unidades,
            currency: moneda,
            creadoEnVenta: datos,
          } satisfies LineaVenta;
        };
        for (let intento = 0; intento < 2; intento++) {
          try {
            const linea = lineaNueva(await productoParaVentaPorId(productId));
            if (linea) {
              onAgregar(linea);
              return;
            }
            // FROM AN ORDER, THE LIKELY REASON IS THE CURRENCY, and saying so
            // is what tells the shopkeeper the fix: give the product a price
            // in the order's currency.
            if (monedaFija) {
              toast.error(`Guardamos el producto, pero no tiene precio en ${monedaFija}, la moneda de este pedido.`);
              return;
            }
            break;
          } catch (e) {
            console.error("[CrearProductoParaVenta] new product:", e);
            if (intento === 0) await new Promise((ok) => setTimeout(ok, 1500));
          }
        }
        toast.error(
          monedaFija
            ? "Guardamos el producto, pero no pudimos agregarlo al pedido. Búscalo por su nombre y agrégalo."
            : "Guardamos el producto, pero no pudimos agregarlo a la venta. Búscalo por su nombre y agrégalo.",
        );
      }}
    />
  );
}

// ONE ROW OF THE LIST — frame `2703:22670`, 2026-12-17. It replaced the two-column card of
// frame `1389:8364` (2026-10-18): photo, name with its stock chip, price with its flag.
//
// THE WHOLE ROW IS ONE BUTTON and it adds the product (see `PasoProducto`). Without a price it
// cannot be sold, and the row says so by fading instead of letting a line in that could not be
// charged.
//
// THE FLAG STAYS beside the price (owner's decision of 2026-10-18): a Venezuelan business sells
// in dollars and euros, and without it «$10,00» and «€10,00» differ by one character at the end
// of a line read at a glance.
//
// THE PROMOTION IS SEEN (CLAUDE.md, «Todo descuento se ve»): the frame draws a plain price, but
// a discounted product shows the chip and the struck price, like every other screen.
function FilaDeProducto({
  producto,
  rates,
  monedasDelLibro,
  monedaFija,
  umbralDeStock,
  onElegir,
  promocion = null,
}: {
  promocion?: OwnerPromotion | null;
  producto: ProductoParaVenta;
  rates: BolivarRates | null;
  monedasDelLibro: PriceCurrency[];
  /** From an order: the price shown is in this currency, converted if the
   *  product does not enable it (frame `2211:22307`: «el euro del aceite de
   *  oliva va convertido a dólares»). */
  monedaFija?: PriceCurrency;
  umbralDeStock: number;
  onElegir: (p: ProductoParaVenta) => void;
}) {
  const usdEur = useUsdEurDecimals();
  const minimo = cantidadMinima(producto.producto);
  const escalon = escalonParaCantidad(producto.producto, minimo);
  const bloque = escalon === "wholesale" ? producto.producto.wholesale : producto.producto.retail;
  // SOLO LAS MONEDAS QUE EL LIBRO SABE GUARDAR. `monedasDelBloque` devuelve
  // también bolívares y USDT para un negocio venezolano; ninguna de las dos
  // es un libro (ver `buscarProductosParaVenta`).
  const monedas = monedasDelBloque(bloque, rates, usdEur).filter((c) => monedasDelLibro.includes(c));
  // FROM AN ORDER THE CURRENCY IS THE BLOCK'S, enabled on the product or not:
  // the owner's approved frame converts a euro-only product to dollars, and
  // `registrarVenta` prices it the same way (`precioEnMoneda`, which does not
  // read the enabled list). No rate to convert with → «Sin precio», as always.
  const moneda = monedaFija
    ? precioEnMoneda(bloque, monedaFija, rates, usdEur) != null
      ? monedaFija
      : null
    : (monedas[0] ?? null);
  const lista = moneda ? precioEnMoneda(bloque, moneda, rates, usdEur) : null;
  const conPromo =
    lista != null && moneda
      ? priceToday(promocion, monedaFija ? "catalog" : "sale", producto.id, escalon ?? "retail", lista, moneda, usdEur)
      : null;
  const precio = conPromo?.unitPrice ?? lista;
  const foto = producto.photoPath || null;
  const sinPrecio = precio == null || moneda == null;

  return (
    <li className="min-w-0">
      <button
        type="button"
        disabled={sinPrecio}
        aria-label={`Agregar ${producto.name}`}
        onClick={() => !sinPrecio && onElegir(producto)}
        className="flex w-full items-start gap-2 rounded-[10px] border p-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        {/* TOP-ALIGNED, like the catalogue row (owner, 2026-12-22: «Foto alineada hacia arriba con
            el título, no en el centro de la card», and «súbelas» for this list the same day). A
            two-line name used to leave the photo floating halfway down the row. */}
        {/* A 48px SQUARE, filled by the photo like every list thumbnail (DESIGN-SYSTEM, «UNA FOTO
            PEQUEÑA LLENA SU RECUADRO»). Without a photo the same grey box keeps the rows aligned,
            with the product's initials in it (owner, 2026-12-22, `lib/products/initials.ts`); a
            crossed-out picture stood there from 2026-10-18 until then. */}
        <span className="relative size-12 shrink-0 overflow-hidden bg-muted">
          {foto ? (
            <ProductThumbnail path={foto} alt="" fill sizes="48px" fit="list" />
          ) : (
            <ProductInitials name={producto.name} className="text-base" />
          )}
        </span>

        <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
          <span className="line-clamp-2 text-base leading-6 font-semibold">{producto.name}</span>
          {/* THE STOCK CHIP, owner's addition to the frame on 2026-12-17: the sheet that showed it
              before adding is gone, and selling what is not there has to be visible here. */}
          <StockBadge quantity={producto.stock} threshold={umbralDeStock} />
        </span>

        <span className="flex shrink-0 flex-col items-end gap-1">
          {conPromo?.percent ? <PromoChip percent={conPromo.percent} /> : null}
          <span className="flex items-center gap-1 text-sm">
            <PromoPrice before={conPromo?.listPrice != null && moneda ? formatPriceAmount(conPromo.listPrice, moneda, usdEur) : null}>
              {precio != null && moneda ? formatPriceAmount(precio, moneda, usdEur) : "Sin precio"}
            </PromoPrice>
            {moneda ? <CurrencyFlagIcon currency={moneda} className="size-4 shrink-0" /> : null}
          </span>
          {/* The bolívares of the price that is charged: the discounted one, when there is one. */}
          <BolivarEquivalent amount={precio} currency={moneda} rates={rates} />
        </span>
      </button>
    </li>
  );
}
