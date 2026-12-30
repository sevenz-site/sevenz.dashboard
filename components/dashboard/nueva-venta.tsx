"use client";

import { roundMoney, tidyMoney, moneyTolerance, floorMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { track } from "@/lib/mixpanel";
import { newFlowId } from "@/lib/analytics/flow-client";
import { useSearchEvent } from "@/lib/analytics/use-search-event";
import type { EntryPoint } from "@/lib/analytics/events";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type Dispatch,
  type SetStateAction,
} from "react";
import { productoParaEdicionRapida, type EdicionRapida } from "@/app/(app)/productos/actions";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { finishFlow } from "@/lib/navigation/finished-flows";
import {
  Banknote,
  CalendarClock,
  ChevronRight,
  Minus,
  MoreVertical,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { estadoDeCliente } from "@/lib/estado-del-plazo";
import { Checkbox } from "@/components/ui/checkbox";
import { ConsentCheckboxRow } from "@/components/dashboard/whatsapp-consent-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchField } from "@/components/dashboard/client-search-sheet";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { conHoy, formatBs } from "@/lib/exchange-rate/format";
import { bolivaresEnLibro } from "@/lib/exchange-rate/monto-en-bolivares";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { ClientResultList } from "@/components/dashboard/client-result-list";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { CrearProductoParaVenta, CreateProductButton, PasoProducto, type LineaVenta } from "@/components/dashboard/paso-producto";
import { ProductSheet } from "@/components/dashboard/product-sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ProductoParaVenta } from "@/app/(app)/ventas/actions";
import {
  libroDelMonto,
  montoEnLibro,
  montoValido,
  PasoMonto,
  type MontoTecleado,
} from "@/components/dashboard/paso-monto";
import { SaleScanner } from "@/components/barcode/sale-scanner";
import { lineaParaProducto } from "@/lib/barcodes/sale-line";
import { BolivarEquivalent, bolivarsToday } from "@/components/dashboard/bolivar-equivalent";
import { CurrencySheet } from "@/components/dashboard/currency-sheet";
import { DocumentIdInput } from "@/components/dashboard/document-id-input";
import { WhatsappInput } from "@/components/whatsapp-input";
import { usePermisoDelNumero } from "@/hooks/use-permiso-del-numero";
import { AvisoNumeroYaAcepta } from "@/components/dashboard/aviso-numero-ya-acepta";
import { OWNER_COUNTRY_DIAL_CODE } from "@/lib/countries";
import {
  CONSENT_FIELD,
  CONSENT_SHOWN_FIELD,
  textoPermisoDeclarado,
} from "@/lib/whatsapp-opt-in";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { toast } from "sonner";
import { useSaleCatalog } from "@/lib/products/sale-catalog";
import { aplicarCatalogoFresco } from "@/lib/products/price-changes";
import {
  contextoParaMonto,
  crearApartado,
  productoParaVentaPorId,
  registrarVenta,
  resolverMostrador,
  datosDelCliente,
  guardarPermisoDeVenta,
  type ProductosParaVenta,
  type DatosDelCliente,
} from "@/app/(app)/ventas/actions";
// LA MISMA ACCIÓN QUE USA `/clients/nuevo`, y no una copia: el alta del paso 4
// y la pantalla de cliente nuevo crean la misma fila con las mismas
// comprobaciones —duplicados incluidos— y dos caminos se separan.
import { registrarCliente } from "@/app/(app)/clients/nuevo/actions";
import {
  cantidadMinima,
  escalonParaCantidad,
  monedasDelBloque,
  precioEnMoneda,
} from "@/lib/products/public-pricing";
import {
  formatPriceAmount,
  parseAmount,
  type BolivarRates,
  type PriceCurrency,
} from "@/lib/products/price";
import { formatCantidad } from "@/lib/products/cantidad";
import {
  type ClientSummary,
  type OwnerCountry,
} from "@/lib/types";
import {
  ClientCardBody,
  CLIENT_CARD_INNER,
  clientCardShell,
} from "@/components/dashboard/client-card";
import { cn } from "@/lib/utils";
import { ColumnaDeTotalDelPie } from "@/components/dashboard/columna-de-total-del-pie";
// TWO SHEETS LOADED ONLY WHEN OPENED, for performance on weak signals (owner's go-ahead
// of 2026-11-15). The account sheet pulls in recharts through the credit-score chart, and
// with the quick-create sheet they were ~300 KB the sale screen downloaded before it could
// draw, for two sheets most sales never open. Both are already mounted only while in use,
// so the first open now waits for its chunk; `loading` stays empty because each is a
// sheet that slides in, not a box holding a place on the page.
const ClientAccountSheet = dynamic(
  () => import("@/components/dashboard/client-account-sheet").then((m) => m.ClientAccountSheet),
  { ssr: false },
);
// Types only: the sheet itself stays lazily loaded.
import type { DatosRapidos } from "@/components/dashboard/quick-product-sheet";

const QuickProductSheet = dynamic(
  () => import("@/components/dashboard/quick-product-sheet").then((m) => m.QuickProductSheet),
  { ssr: false },
);
import type { OwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import type { LedgerDisplay } from "@/lib/exchange-rate/movement-display";
import { IconoVolver, ScreenTitle } from "@/components/dashboard/screen-chrome";
import { EmptyState } from "@/components/dashboard/empty-state";
import { NOMBRE, PagoCampos, type Registro } from "@/components/dashboard/pago-campos";
import { PromoChip, PromoPrice } from "@/components/public/promo-price";
import { ownerPercent, priceToday, type OwnerPromotion } from "@/lib/promotions/owner";
import { creditLeavesNothing, modeOf, onlyMode, onlyModeNote, reaches, type PaymentMode } from "@/lib/promotions/channels";
import { foldForSearch } from "@/lib/search/fold";
import {
  LayawayPaymentFields,
  type LayawayDraft,
  type LayawayTotal,
} from "@/components/dashboard/layaway-payment-fields";
import { layawayWords, type LayawayWords } from "@/lib/layaways/naming";
import { percentLabel } from "@/lib/layaways/percent";
import { addDays, businessToday, dayLabel } from "@/lib/promotions/rules";
import { ProductInitials } from "@/components/product-initials";

// EL ASISTENTE DE UNA VENTA — sitemap `1269:6051`, encargo del dueño del
// 2026-10-17.
//
// Cuatro pasos: cliente, producto, carrito y pago.
//
// LO QUE EL PASO 4 NO TIENE TODAVÍA es la foto del comprobante. La acción del
// servidor ya acepta `photoPath`, así que conectarla es una línea — pero el
// componente que sube la foto y devuelve su ruta vive dentro del diálogo de
// movimientos y no está extraído. Se deja fuera a propósito en vez de dejar un
// control que no sube nada: es la lección de `CT-92`.
//
// ===========================================================================
// EL PRECIO SALE DE LAS MISMAS FUNCIONES QUE VE EL CLIENTE
//
// `escalonParaCantidad`, `monedasDelBloque` y `precioEnMoneda` son las tres
// que usa el catálogo público en `/c/[token]`. No es comodidad: el precio que
// el tendero cobra en el mostrador y el que su cliente leyó en el catálogo
// tienen que salir del mismo sitio. Con dos caminos, el día que uno cambie
// —un escalón, un precio fijado a mano, una moneda desactivada— los dos
// empiezan a decir cifras distintas y nadie se entera hasta que un cliente lo
// reclama.
//
// Y de ahí sale gratis `CT-101`: cambiar la moneda de una línea RECALCULA el
// precio en vez de cambiarle la etiqueta. Si solo cambiara la etiqueta, se
// vendería 51,34 € a precio de 51,34 $ — un 8 % de diferencia, perfectamente
// creíble y sin un solo error en ninguna parte.

// `LineaVenta` lives in `paso-producto.tsx` since 2026-11-19, with the step that builds it.

// LA FILA DE `client_summary`, no `{id, name}`: la tarjeta del paso 4 es la
// misma que la de la lista de Clientes y necesita documento, estado y saldo.
type Cliente = ClientSummary;
// El cliente elegido, con la única cosa que la pantalla necesita saber además
// de su nombre: si es el comodín, porque al mostrador no se le puede fiar.
// A QUIÉN SE LE REGISTRA, y es SU PROPIO TIPO y no una fila de la lista: el
// mostrador no está en la lista, y un cliente recién creado en el paso 4
// tampoco —llegó después de que el servidor la mandara—. Pedirle aquí las
// dieciséis columnas de `client_summary` haría inexpresables esos dos casos.
// `marcada` ES «MALA PAGA», y viaja con el cliente elegido desde el
// 2026-10-27. Encargo del dueño: *«en el flujo de "Venta o fiado" desde el
// perfil de un cliente mala paga no muestra el mensaje ni el botón
// "Registrar y finalizar" en destructive»*.
//
// VIAJA EN EL ELEGIDO Y NO SE BUSCA AL FINAL, porque hay DOS puertas y solo
// una tiene lista donde buscar: entrando desde la ficha del cliente
// (`?cliente=`) no se pasa por el paso de elegir, así que la marca la tiene
// que traer puesta la página. Es la regla de `CLAUDE.md` sobre un campo que
// entra por todas las puertas de su acción.
type Elegido = {
  id: string;
  name: string;
  esMostrador: boolean;
  marcada: boolean;
};

export function NuevaVenta({
  entryPoint,
  clientes,
  inicial,
  ownerId,
  ownerCountry,
  rateContext,
  umbralDeStock,
  productoInicial = null,
  promocion = null,
}: {
  // Where this sale started, resolved by the page. Only for the funnels.
  entryPoint: EntryPoint;
  // CT-184 (migrations 231 and 232): the active promotion, read by the page. It only SHOWS the
  // discount; `registrarVenta` decides it again when saving, with the same functions.
  promocion?: OwnerPromotion | null;
  // La lista del buscador del paso 3, sin el mostrador: se elige con su propio
  // botón y no buscándolo por nombre.
  clientes: Cliente[];
  // YA RESUELTO cuando se entra con `?cliente=` — desde la ficha de alguien, o
  // desde «Continuar con venta» de la pantalla de cliente nuevo. `null` = se
  // entró por «Fiado o venta» de la hoja de Registrar, y entonces NO se
  // pregunta todavía: ver el comentario de los tres pasos, abajo.
  inicial: Elegido | null;
  ownerId: string;
  /** `owners.low_stock_threshold`, para el chip de existencias de la hoja de producto. */
  umbralDeStock: number;
  // Para pintar los saldos de la tarjeta del paso 4 en el libro del negocio.
  // `null` en uno colombiano: no hay equivalencias que enseñar.
  rateContext: OwnerRateContext | null;
  // Decide las letras del documento (V/E/J o CC/CE/NIT) y el prefijo del
  // WhatsApp en el paso 4.
  ownerCountry: OwnerCountry | null;
  // CT-182: the product the scanner's «Vender» or «Guardar y vender» brought, already
  // checked against the owner by the page. The sale opens on the cart with it.
  productoInicial?: { id: string; cantidad: number; creadoEnVenta?: DatosRapidos } | null;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const [paso, setPaso] = useState<1 | 2 | 3 | 4>(1);
  // THE CURRENCY WHOSE PAYMENT IS BEING REGISTERED, inside step «Pago». Up here and not in
  // `PasoPago` since 2026-12-11, when «Registrar pago» stopped being a sheet: it is a screen
  // now, so this screen's back arrow has to close it instead of leaving the step.
  const [cobrando, setCobrando] = useState<PriceCurrency | null>(null);

  // THE SALE FUNNEL. Owner's request of 2026-11-04: *«entender dónde ocurren los
  // drop-off de cada flujo»*. All four steps are `useState` in this one component,
  // so `Page Viewed` cannot see them and nothing else would. What it decides: which
  // step to make shorter, and whether asking for the client loses sales. Leaving is
  // not an event of its own: the funnel shows it as the step nobody reached.
  //
  // These are browser gestures and a floor. The count of sales is `Sale Completed`,
  // on the server, joined by this same `flow_id`. Filed under the owner.
  const [flujo] = useState(newFlowId);
  const contexto = { flow_id: flujo, entry_point: entryPoint };
  const empezada = useRef(false);
  useEffect(() => {
    if (empezada.current) return;
    empezada.current = true;
    track("Sale Started", { flow_id: flujo, entry_point: entryPoint, has_client: inicial != null });
  }, [flujo, entryPoint, inicial]);

  // ── CUÁNTOS PASOS TIENE ESTA VENTA ──────────────────────────────────
  //
  // Tres o cuatro, y lo decide POR DÓNDE SE ENTRÓ. Regla del dueño,
  // 2026-10-18:
  //
  //   · Entrando con el cliente ya puesto —«Continuar con venta» del alta, o
  //     el botón de la ficha de alguien— son TRES y el botón dice «Finalizar»:
  //     la venta ya sabe a nombre de quién queda.
  //   · Entrando por «Fiado o venta» de la hoja de Registrar son CUATRO: el
  //     tercero dice «Continuar» y el cuarto capta al cliente.
  //
  // SE FIJA CON `inicial` Y NO CON `cliente`, que cambia. Si dependiera del
  // estado, elegir a alguien en el paso 4 convertiría el total en 3 y la
  // pantalla diría «4/3».
  //
  // Since 2026-12-11 the count is `nombresDePasos`, further down: one more step when «Pago»
  // (the cards) is shown. The client part of it is still read from `inicial`.
  // El mismo `ledger` que arma la lista de Clientes, para que las dos tarjetas
  // enseñen la misma cifra del mismo modo.
  const ledger = rateContext ? { rate: rateContext.effectiveRate } : null;
  const [cliente, setCliente] = useState<Elegido | null>(inicial);
  const [lineas, setLineas] = useState<LineaVenta[]>([]);
  const [catalogo, setCatalogo] = useState<ProductosParaVenta | null>(null);

  // THE CATALOGUE KEPT ON THE PHONE, and a fresh read on entering the sale (owner's rule of
  // 2026-12-22, `lib/products/sale-catalog.ts`). Read up here and not only in step 1, so a fresh
  // copy that lands while the shopkeeper is on the cart or the payment still reaches the lines.
  //
  // «ACTUALIZA Y AVISA» (owner's decision of 2026-12-22): when the server's copy arrives, every
  // line in the cart takes its product's new data and each price that moved is said out loud.
  // `version` moves only when the server answered, so the copy at hand never warns about itself.
  const { data: catalogoGuardado, version: versionDelCatalogo } = useSaleCatalog(ownerId);
  // The phone's copy wins; `catalogo` is what step 1 reported, kept for its own prop.
  const catalogoVigente = catalogoGuardado ?? catalogo;
  const lineasAlDia = useRef<LineaVenta[]>([]);
  useEffect(() => {
    lineasAlDia.current = lineas;
  });
  useEffect(() => {
    if (!versionDelCatalogo || !catalogoGuardado || lineasAlDia.current.length === 0) return;
    const frescos = new Map(catalogoGuardado.productos.map((p) => [p.id, p]));
    const { lineas: nuevas, cambios } = aplicarCatalogoFresco(lineasAlDia.current, frescos, catalogoGuardado.rates, usdEur);
    if (cambios.length === 0) return;
    setLineas(nuevas);
    for (const c of cambios) toast.warning(c.text, { duration: 8000 });
    // Only a new server read decides: the lines are read through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionDelCatalogo]);

  // THE HEADER'S «BUSCAR PRODUCTO», on steps 1/4 and 2/4 (frames `2703:22670` and `2703:23105`,
  // 2026-12-17). The text belongs to the step it was typed on: moving to another step, by any door
  // (a tap on a product, the arrow, the phone's back button), starts that step with the box empty.
  // On 1/4 it filters the list; on 2/4 the results show in place of the cart (owner's answer of
  // 2026-12-17, «Los resultados salen ahí mismo en el carrito»), and a tap adds and shows the cart.
  const [busquedaDelPaso, setBusquedaDelPaso] = useState<{ paso: number; texto: string }>({ paso: 1, texto: "" });
  const busqueda = busquedaDelPaso.paso === paso ? busquedaDelPaso.texto : "";
  const buscarEnElPaso = (texto: string) => setBusquedaDelPaso({ paso, texto });
  // The header's «Crear» (the quick product sheet), open.
  const [creandoProducto, setCreandoProducto] = useState(false);

  // CT-182: A SALE OPENED BY THE SCANNER starts on the cart with the scanned product. Its
  // rates and currencies come with that product's own fetch and are kept apart from
  // `catalogo`, which is the product grid's search: setting it here would make step 1 show
  // a grid of one product.
  const [delEscaner, setDelEscaner] = useState<Pick<ProductosParaVenta, "rates" | "monedasDelLibro" | "prevista"> | null>(null);
  const productoInicialCargado = useRef(false);

  // THE LINE A SCAN JUST ADDED TO, lit in green for a moment (frame 11 of the scanner flow,
  // approved 2026-11-23). With the camera or the gun the shopkeeper is looking at the
  // product, not the screen: the green tells him which line moved without reading it.
  // `vez` restarts the light when the same product is scanned again.
  const [resaltado, setResaltado] = useState<{ productId: string; vez: number } | null>(null);
  useEffect(() => {
    if (!resaltado) return;
    const t = window.setTimeout(() => setResaltado(null), 2500);
    return () => window.clearTimeout(t);
  }, [resaltado]);
  useEffect(() => {
    if (!productoInicial || productoInicialCargado.current) return;
    productoInicialCargado.current = true;
    void (async () => {
      try {
        const r = await productoParaVentaPorId(productoInicial.id);
        const linea = lineaParaProducto(r, productoInicial.id, productoInicial.cantidad, usdEur, productoInicial.creadoEnVenta);
        setDelEscaner({ rates: r.rates, monedasDelLibro: r.monedasDelLibro, prevista: r.prevista });
        if (!linea) {
          toast.error("Ese producto no tiene precio en una moneda de tu negocio. Edítalo para venderlo.");
          return;
        }
        track("Sale Product Added", { ...contexto, added_via: "scan", cart_lines: 1 });
        setLineas((xs) => agregar(xs, linea));
        setPaso(2);
      } catch (e) {
        console.error("[NuevaVenta] scanned product:", e);
        toast.error("No pudimos agregar el producto escaneado. Búscalo por su nombre.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, [productoInicial]);

  // ── A SALE WITH NO PRODUCT: «OMITIR» ────────────────────────────────
  //
  // Owner's request of 2026-11-25: «Selección de producto en venta opcional (botón "Omitir" en el
  // header donde está el botón "<" alineado a la derecha)», option A: step 2 becomes «Monto».
  //
  // `sinProducto` IS DERIVED FROM THE CART, not only from the tap: a product added later by any
  // door (the grid, the camera, the gun) makes it a sale of products again, and the typed amounts
  // are then not sent. Both at once would charge twice for the same thing.
  const [omitido, setOmitido] = useState(false);
  const sinProducto = omitido && lineas.length === 0;
  const [montosTecleados, setMontosTecleados] = useState<MontoTecleado[]>([]);
  const [descripcionVenta, setDescripcionVenta] = useState("");
  const [leyendoContexto, setLeyendoContexto] = useState(false);
  const monedasDelLibro = catalogoVigente?.monedasDelLibro ?? delEscaner?.monedasDelLibro ?? [];
  // UNTIL SOMETHING IS TYPED, one field in the ledger's first currency. Not stored: the currencies
  // may arrive after the screen does.
  const montos: MontoTecleado[] =
    montosTecleados.length > 0 ? montosTecleados : monedasDelLibro[0] ? [{ currency: monedasDelLibro[0], text: "" }] : [];

  // «OMITIR» CAN BE TOUCHED BEFORE THE GRID FINISHES LOADING, so the rates and currencies are
  // asked for when nothing has brought them.
  async function leerContexto() {
    setLeyendoContexto(true);
    try {
      const r = await contextoParaMonto();
      if (r) setDelEscaner(r);
    } catch (e) {
      console.error("[NuevaVenta] amount context:", e);
    } finally {
      setLeyendoContexto(false);
    }
  }

  function omitirProductos() {
    track("Sale Products Skipped", contexto);
    setOmitido(true);
    setPaso(2);
    if (monedasDelLibro.length === 0) void leerContexto();
  }

  // A PAYMENT WAS AGREED FOR THE AMOUNT THAT WAS THERE. Changing that amount drops the payment of
  // its currency, and step 3 asks for it again: kept, it could be larger than the sale.
  //
  // BY LEDGER, AND WITH THE TYPED BOLÍVARES IN THE COMPARISON (2026-12-17): a field typed in
  // bolívares belongs to the ledger it is saved in, and Bs. 10.000 and Bs. 10.001 can both be
  // $10,63 while the payment recorded the first as typed.
  function cambiarMontos(siguientes: MontoTecleado[]) {
    const r = catalogoVigente?.rates ?? delEscaner?.rates ?? null;
    const firma = (m: MontoTecleado | undefined) =>
      m ? `${montoEnLibro(m, r, usdEur)}|${m.currency === "VES" ? montoValido(m.text, usdEur, "VES") : ""}` : "";
    const distintas = new Set<PriceCurrency>();
    const libros = [...montos, ...siguientes].map(libroDelMonto).filter((c): c is PriceCurrency => c != null);
    for (const c of new Set(libros)) {
      const antes = montos.find((m) => libroDelMonto(m) === c);
      const ahora = siguientes.find((m) => libroDelMonto(m) === c);
      if (firma(antes) !== firma(ahora)) distintas.add(c);
    }
    setMontosTecleados(siguientes);
    if (distintas.size > 0) {
      setRegistros((xs) => Object.fromEntries(Object.entries(xs).filter(([c]) => !distintas.has(c as PriceCurrency))));
    }
  }

  // A PRODUCT IN, AND THE CART ON SCREEN with the search box empty. From 1/4 this moves to 2/4
  // (whose box starts empty by itself); from the cart's own search it clears the search.
  function agregarYVerCarrito(l: LineaVenta) {
    volverAProductos();
    setLineas((xs) => agregar(xs, l));
    setBusquedaDelPaso({ paso: 2, texto: "" });
    setPaso(2);
  }

  // BACK TO PRODUCTS: whatever was agreed to pay was about the typed amounts.
  function volverAProductos() {
    if (!omitido) return;
    setOmitido(false);
    setRegistros({});
  }

  const total = useMemo(
    () =>
      sinProducto
        ? montosTecleados.flatMap((m) => {
            // Typed in bolívares: the ledger keeps the conversion, and only once it is chosen.
            const currency = libroDelMonto(m);
            const amount = montoEnLibro(m, catalogoVigente?.rates ?? delEscaner?.rates ?? null, usdEur);
            return amount == null || currency == null
              ? []
              : [
                  {
                    currency,
                    amount,
                    amountCredit: amount,
                    amountLayaway: amount,
                    listTotal: amount,
                    aviso: null,
                    avisoLayaway: null,
                    pcts: [],
                  },
                ];
          })
        : totalesPorMoneda(lineas, catalogoVigente?.rates ?? delEscaner?.rates ?? null, promocion, usdEur),
    [sinProducto, montosTecleados, lineas, catalogoVigente, delEscaner, promocion, usdEur],
  );
  // THE BOLÍVARES TYPED FOR EACH LEDGER of a sale with no product: sent so the server keeps them,
  // and handed to the pay step so it opens on them instead of a reconversion.
  const bolivaresTecleados = useMemo(() => {
    const porLibro: Partial<Record<PriceCurrency, number>> = {};
    if (!sinProducto) return porLibro;
    for (const m of montosTecleados) {
      const libro = libroDelMonto(m);
      const bs = m.currency === "VES" ? montoValido(m.text, usdEur, "VES") : null;
      if (libro && bs != null) porLibro[libro] = bs;
    }
    return porLibro;
  }, [sinProducto, montosTecleados, usdEur]);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicado, setDuplicado] = useState<{ id: string; name: string } | null>(null);
  const rates = catalogoVigente?.rates ?? delEscaner?.rates ?? null;

  // ── THE LAYAWAY («APARTADO» / «PLAN SEPARE», CT-186, stage 3) ───────────
  //
  // Chosen from the pay sheet's third chip, PER CURRENCY: each currency of the sale is de contado,
  // a fiado or set aside. Owner's decision of 2026-12-04 («Sí, por moneda»), which displaces the
  // stage-3 rule «"Apartado" vale para la venta entera» (2026-12-03). The currencies set aside in
  // one sale form ONE layaway, with one deadline and one set of installments (same day, «B · Un
  // apartado»): the sheet opened from any of them shows them all, so changing the deadline from
  // the euros' card visibly changes it for the dollars too -- the worst case the owner chose
  // knowing it. Never in a sale with no product: there is nothing to keep aside.
  //
  // THE DRAFT IS TIED TO THE TOTALS IT WAS AGREED ON. Going back to the cart and changing a line
  // changes what the layaway adds up to, and an initial payment or an «Otro monto» typed for the
  // old cart could then exceed the new one. So the draft keeps the signature of ITS currencies'
  // totals and stops counting the moment they differ: the cards go back to «Pagar» and the sheet
  // asks again. The server refuses an overpayment anyway; this keeps the screen from offering one.
  const words = layawayWords(ownerCountry);
  // Every currency's layaway total: the sheet opened from a currency not yet set aside shows the
  // layaway as it would be with it.
  const totalesTodos: LayawayTotal[] = total.map((t) => {
    // What it would cost paid any other way: the cheaper of de contado and a fiado, the figure the
    // cart showed. Only when the layaway costs more because a discount did not reach it.
    const fuera = Math.min(t.amount, t.amountCredit);
    return {
      currency: t.currency,
      amount: t.amountLayaway,
      listTotal: t.listTotal,
      pcts: t.pcts,
      sinPromo:
        t.avisoLayaway && t.amountLayaway > fuera + moneyTolerance(t.currency)
          ? { ...t.avisoLayaway, desde: fuera }
          : null,
    };
  });
  const firmaDe = (monedas: readonly PriceCurrency[]) =>
    JSON.stringify(totalesTodos.filter((t) => monedas.includes(t.currency)));
  const [borrador, setBorrador] = useState<{ draft: LayawayDraft; monedas: PriceCurrency[]; firma: string } | null>(null);
  const vigente = !sinProducto && borrador != null && borrador.monedas.length > 0 && borrador.firma === firmaDe(borrador.monedas);
  const apartado = vigente ? borrador.draft : null;
  const monedasApartadas: PriceCurrency[] = vigente ? borrador.monedas : [];
  const apartada = (c: PriceCurrency) => monedasApartadas.includes(c);
  const totalesApartado = totalesTodos.filter((t) => apartada(t.currency));
  // A sale saved in this run while its layaway then failed: a retry writes only the layaway, never
  // the sale a second time (see `guardar`).
  const [ventaHecha, setVentaHecha] = useState<string | null>(null);
  const [registros, setRegistros] = useState<Partial<Record<PriceCurrency, Registro>>>({});
  // LO QUE EL CLIENTE YA DEBÍA ANTES DE ESTA VENTA, para la fila «Deuda
  // antigua» del frame `1389:8504`. Vacío mientras no haya cliente: hasta
  // entonces no hay saldo que leer, y un «0,00» ahí afirmaría que no debe
  // nada, que es una afirmación y no una ausencia.
  //
  // SE GUARDA JUNTO AL ID DEL CLIENTE AL QUE PERTENECE, y eso hace dos cosas
  // a la vez. La obvia: cambiando de cliente, el saldo del anterior deja de
  // enseñarse en cuanto el id no coincide, sin esperar a que llegue la
  // consulta nueva — enseñar la deuda de Pedro bajo el nombre de Ana aunque
  // sea medio segundo es decirle al tendero algo falso sobre dinero.
  //
  // La menos obvia: sin él haría falta limpiar el estado en el cuerpo del
  // efecto cuando no hay cliente, y `react-hooks/set-state-in-effect` lo
  // prohíbe con razón.
  const [datos, setDatos] = useState<{ clienteId: string; valores: DatosDelCliente } | null>(null);

  // SE PIDE AL CAMBIAR DE CLIENTE, no en cada render. La dependencia es
  // `cliente?.id` y no el objeto: `SelectorDeCliente` entrega uno nuevo cada
  // vez que se repinta, y con el objeto esto consultaría en bucle.
  const clienteId = cliente?.id ?? null;
  useEffect(() => {
    if (!clienteId) return;
    let vivo = true;
    void datosDelCliente(clienteId).then((d) => {
      if (vivo) setDatos({ clienteId, valores: d });
    });
    return () => {
      vivo = false;
    };
  }, [clienteId]);

  const delElegido = clienteId && datos?.clienteId === clienteId ? datos.valores : null;
  const saldoDelElegido = delElegido?.saldo ?? {};
  // WHICH CURRENCIES THE SHOPKEEPER CHOSE TO PAY WITH SALDO A FAVOR. Keyed by
  // currency and read against the chosen client's saldo, so changing client
  // leaves it at zero with nothing to reset.
  const [conSaldo, setConSaldo] = useState<Partial<Record<PriceCurrency, boolean>>>({});

  // LO COBRADO, LO FIADO Y LO QUE QUEDA SUELTO, por moneda. Se calcula en el
  // render y no se guarda aparte: un total derivado que vive por su cuenta es
  // un total que algún día se queda viejo.
  // Rounded and compared at each currency's precision: three decimals for dollars and euros
  // (owner's decision of 2026-12-17), via `roundMoney` / `moneyTolerance`.
  const cuentas = total.map((t) => {
    const r = registros[t.currency] ?? null;
    const cobrado = r?.amount ?? 0;
    const disponible = delElegido?.saldoAFavor?.[t.currency] ?? 0;
    // DOWN, never up: of $5,006 in favour a business at two decimals can use $5,00, not $5,01.
    const saldoPara = (monto: number) =>
      conSaldo[t.currency] ? floorMoney(Math.min(disponible, Math.max(0, monto - cobrado)), t.currency, usdEur) : 0;
    // ── DE CONTADO O A FIADO DECIDE EL TOTAL (migration 232) ──────────
    //
    // A promotion may hold only de contado or only a fiado, so a currency has two totals:
    // `amount` (de contado) and `amountCredit` (a fiado). Which one counts is `modeOf`, the
    // same rule `registrarVenta` applies: today's money -- what was paid plus the saldo a
    // favor -- covers the de-contado total, or it does not. Without a registered payment the
    // card shows the de-contado total, the one the pay sheet opens with.
    const saldoContado = saldoPara(t.amount);
    const modo: PaymentMode = modeOf(cobrado + saldoContado, t.amount, t.currency);
    const usaFiado = r != null && modo === "credit";
    const amount = usaFiado ? t.amountCredit : t.amount;
    const saldoUsado = usaFiado ? saldoPara(t.amountCredit) : saldoContado;
    return {
      ...t,
      amount,
      amountCash: t.amount,
      modo,
      // What the pay sheet works against, the saldo already taken off each.
      aPagarContado: tidyMoney(t.amount - saldoContado, t.currency),
      aPagarFiado: tidyMoney(t.amountCredit - saldoPara(t.amountCredit), t.currency),
      // A discount only a fiado, with nothing left owed: `registrarVenta` refuses it.
      conflicto: r != null && creditLeavesNothing(cobrado + saldoUsado, { cash: t.amount, credit: t.amountCredit }, t.currency),
      registro: r,
      cobrado,
      saldoDisponible: disponible,
      saldoUsado,
      // LO QUE QUEDA DEBIENDO, calculado. Sin registro es la venta entera: una
      // moneda que el tendero no toca queda fiada completa, que es lo que el
      // paso 3 dice con «Finalizar».
      debe: tidyMoney(amount - cobrado - saldoUsado, t.currency),
    };
  });

  // THE SALE'S PART: every currency not set aside. Everything below that speaks of a sale -- what
  // is owed, the mala-paga warning, what is left to register, what `registrarVenta` receives --
  // reads these, never `cuentas`: a currency set aside has no registro and would otherwise count
  // as «fiada entera».
  const cuentasDeVenta = cuentas.filter((c) => !apartada(c.currency));
  const hayDeuda = cuentasDeVenta.some((c) => c.registro != null && c.debe > moneyTolerance(c.currency));

  // ── ¿QUEDA ALGO DEBIENDO EN ESTA VENTA? ───────────────────────────
  //
  // NO ES `hayDeuda`, y confundirlas sería el fallo: esa mira si hay un pago
  // PARCIAL --para decidir si el cliente es obligatorio-- y una moneda que el
  // tendero no ha tocado no tiene registro ninguno. Pero sin tocarla queda
  // fiada entera, que es lo que dice `debe` unas líneas más arriba.
  //
  // Así que la pregunta del aviso es sobre `debe` a secas: una venta pagada
  // entera deja todas las cuentas en cero y no presta nada.
  const quedaFiadoEnLaVenta = cuentasDeVenta.some((c) => c.debe > moneyTolerance(c.currency));

  // ── EL AVISO DE «MALA PAGA», IGUAL QUE EN EL PEDIDO ───────────────
  //
  // Encargo del dueño el 2026-10-27: *«implementa el mismo patrón del
  // registro de la orden de compra de un cliente mala paga a esos flujos de
  // venta o fiado desde el botón "Registrar" y desde el perfil del cliente
  // marcado»*. Y su límite, en la misma frase: *«para el caso de venta
  // directa y abono no debería aparecer la alerta»*.
  //
  // LAS DOS CONDICIONES HACEN FALTA. Un cliente marcado al que se le cobra
  // entero no recibe nada prestado, y avisar ahí sería una alarma que suena
  // siempre -- y una que suena siempre se deja de leer, que es justo lo que no
  // le puede pasar a esta.
  //
  // EL ABONO NO PASA POR AQUÍ: es otra pantalla (`abono-monto.tsx`), y por eso
  // no hay nada que apagar para cumplir esa mitad del encargo.
  // NOT FOR WHAT IS SET ASIDE (APARTADO-PLAN, decision of 2026-12-03): nothing is lent -- the
  // products stay in the shop until they are paid. `quedaFiadoEnLaVenta` reads only the sale's
  // part, so a fiado in euros next to a layaway in dollars still warns.
  const marcadaYFiando = cliente?.marcada === true && quedaFiadoEnLaVenta;

  // ── «PAGO» (THE CARDS) EXISTS ONLY WHEN IT HAS SOMETHING TO OFFER ──────────────────────────
  //
  // Owner's report of 2026-12-11, with «3/4 Pago» and «3/4 Registrar pago» on screen: *«Cuando
  // hay pago en una sola moneda el paso de "Pago" no debería existir y 3/4 es "Registrar pago",
  // ese paso existe solo cuando hay pago en dólares y euros y "Registrar pago" es el paso 4/5»*.
  //
  // ONE EXCEPTION, HIS TOO, the same day: the cards are also the only place with «Usar saldo a
  // favor», so with saldo a favor they stay even with one currency («Tarjetas solo si hay saldo
  // a favor»). What one currency without saldo gives up, and he chose it knowing: the cards'
  // summary «Debe (esta venta) · Deuda antigua · Deuda total» before closing the sale.
  //
  // WHILE THE CHOSEN CLIENT'S DATA IS STILL LOADING the saldo is unknown, so on the payment step
  // the cards stay: a screen that flips from the cards to «Registrar pago» loses nothing typed; the
  // other way round would hide the saldo a favor the shopkeeper came to use. Only there: before it
  // the number is just a count, and counting long while loading made «1/4» flicker to «1/3» on
  // every sale opened from a client's page (seen 2026-12-11).
  //
  // COUNTED FROM THE CART, so it can change while it is filled (owner, «Según lo que lleva el
  // carrito»): an empty cart counts the short way, «1/4», and a product in the other currency
  // makes it «1/5».
  const saldoPorSaber = paso === 3 && clienteId != null && delElegido == null;
  const conTarjetas = total.length > 1 || saldoPorSaber || cuentas.some((c) => c.saldoDisponible > moneyTolerance(c.currency));
  const nombresDePasos = [
    "Producto",
    sinProducto ? "Monto" : "Carrito",
    ...(conTarjetas ? ["Pago", "Registrar pago"] : ["Registrar pago"]),
    ...(inicial ? [] : ["Información del cliente"]),
  ];
  const pasos = nombresDePasos.length;
  // `paso` is the screen (1 to 4); this is the number it shows. Step 3 is two screens when there
  // are cards: the cards, then «Registrar pago» of one currency (`cobrando`).
  const pasoEnPantalla =
    paso === 4 ? pasos : paso === 3 && conTarjetas && cobrando ? 4 : paso;
  // Steps 1/4 and 2/4 of a sale WITH products: the header with the search box (2026-12-17). A sale
  // that skipped the product has «Monto» as its step 2, which keeps the arrow and «Cancelar».
  const cabeceraDeProducto = paso === 1 || (paso === 2 && !sinProducto);
  // SCREENS WHOSE FRAMES DROP THE «Nueva venta» TITLE (2026-12-17): the two product steps above,
  // «Registrar pago» of one currency (frame `2711:27100`) and «Información del cliente» (owner:
  // «elimina título "Nueva venta"»). The «Pago» cards of a sale in two currencies and the «Monto»
  // of a sale with no product have no frame of this round, and keep it.
  const sinTitulo =
    cabeceraDeProducto ||
    paso === 4 ||
    (paso === 3 && (conTarjetas ? cuentas.some((c) => c.currency === cobrando) : cuentas.length > 0));

  // ── THE PHONE'S BACK BUTTON GOES BACK ONE STEP, AND STAYS IN THE FLOW ───────────────────────
  //
  // Owner's request of 2026-12-11: «Al seleccionar el botón regresar nativo del dispositivo está
  // sacando al usuario del flujo de venta, está mal, debería regresarlo al paso anterior pero no
  // sacarlo del flujo». The steps live in `useState`, so the browser held ONE history entry for
  // the whole flow and its back button left the page, cart and all.
  //
  // Every screen the flow moves FORWARD to pushes a history entry with no URL of its own, and the
  // back button pops it: the listener below puts that screen back. A move BACK made inside the flow
  // (the arrow, «Seguir comprando») rewinds the history to the entry it already has instead of
  // pushing a new one, so the stack never holds a screen twice and one tap is always one step.
  //
  // `pushState` without a URL is safe with Next: its patched `pushState` copies `__NA` and the
  // route tree into the entry, so popping it restores this same page without remounting it (read
  // in node_modules/next/dist/client/components/app-router.js, 2026-12-11).
  //
  // ENTRIES OF AN EARLIER SALE are skipped: after «Finalizar», going back reaches this page again
  // as a fresh flow, and the entries the old one pushed would otherwise be taps that do nothing.
  const pila = useRef<Posicion[]>([]);
  const indice = useRef(0);
  const posicion: Posicion = { paso, cobrando: paso === 3 ? cobrando : null };
  useEffect(() => {
    const actual = pila.current[indice.current];
    if (!actual) {
      pila.current = [posicion];
      indice.current = 0;
      window.history.replaceState({ ...window.history.state, sevenzVenta: { flujo, i: 0 } }, "");
      return;
    }
    if (mismaPosicion(actual, posicion)) return;
    let atras = -1;
    for (let i = indice.current - 1; i >= 0; i--) {
      if (mismaPosicion(pila.current[i], posicion)) {
        atras = i;
        break;
      }
    }
    if (atras >= 0) {
      window.history.go(atras - indice.current);
      indice.current = atras;
      return;
    }
    pila.current = [...pila.current.slice(0, indice.current + 1), posicion];
    indice.current += 1;
    window.history.pushState({ sevenzVenta: { flujo, i: indice.current } }, "");
    // Only when the screen changes; `posicion` is rebuilt on every render and `flujo` never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso, posicion.cobrando]);
  useEffect(() => {
    function alRetroceder(e: PopStateEvent) {
      const marca = (e.state as { sevenzVenta?: { flujo: string; i: number } } | null)?.sevenzVenta;
      if (!marca) return;
      if (marca.flujo !== flujo) {
        window.history.back();
        return;
      }
      const destino = pila.current[marca.i];
      if (!destino) return;
      indice.current = marca.i;
      setPaso(destino.paso);
      setCobrando(destino.cobrando);
    }
    window.addEventListener("popstate", alRetroceder);
    return () => window.removeEventListener("popstate", alRetroceder);
  }, [flujo]);

  // ── «CANCELAR» LEAVES THE FLOW, AFTER ASKING ────────────────────────────────────────────────
  //
  // Owner's request of 2026-12-11: «Agregar botón "Cancelar" en los headers del flujo de venta o
  // fiado, el botón cancela/saca al usuario del flujo, muestra modal de confirmación (pasos: 2/4,
  // 3/4, 4/4)». From step 2 on, every screen; step 1 keeps «Omitir» and its arrow already leaves.
  //
  // IT REWINDS THE WHOLE FLOW, to the page the sale was opened from: the same place the arrow of
  // step 1 goes, without walking every step back. A flow opened with nothing before it in the
  // history (a link typed, the app's start screen) has nowhere to rewind to, so after a moment it
  // goes to Inicio.
  //
  // Not an analytics event of its own: leaving shows in the funnel as the step nobody reached (see
  // «THE SALE FUNNEL» above).
  const [cancelando, setCancelando] = useState(false);
  function salirDelFlujo() {
    setCancelando(false);
    window.history.go(-(indice.current + 1));
    window.setTimeout(() => {
      if (window.location.pathname.startsWith("/ventas/nueva")) router.replace("/dashboard");
    }, 600);
  }
  const [avisando, setAvisando] = useState<Elegido | null>(null);

  // ── NO SE TERMINA UNA VENTA A MEDIO REGISTRAR ──────────────────────
  //
  // Regla del dueño, 2026-10-18: «el botón Finalizar debe poder seleccionarse
  // solo cuando se han pagado todos los saldos en las respectivas monedas,
  // bien sean pagos de contado o fiados».
  //
  // Antes, una moneda que el tendero no tocara se iba como fiado completo al
  // pulsar «Finalizar». Era una decisión tomada por la app sobre el dinero de
  // alguien, en silencio y por omisión — exactamente lo contrario de lo que
  // debería hacer la pantalla donde se cobra.
  //
  // PAID ENTIRELY WITH SALDO A FAVOR COUNTS AS REGISTERED: there is nothing to
  // open the pay sheet for.
  // A CURRENCY SET ASIDE IS REGISTERED: the layaway's card is its decision.
  const sinRegistrar = cuentasDeVenta.filter((c) => c.registro == null && c.debe > moneyTolerance(c.currency));

  // SAVING THE LAYAWAY. Its own action, `crearApartado`, with only the lines of the currencies set
  // aside: nothing of the layaway's is written as a sale (no `sales`, no `movements`) until it is
  // delivered. Called by `guardar`, after the sale's part when there is one.
  async function escribirApartado(draft: LayawayDraft, destino: Elegido, saleId: string | null) {
    const r = await crearApartado({
      clientId: destino.id,
      lineas: lineas
        .filter((l) => apartada(l.currency))
        .map((l) => ({ productId: l.productId, quantity: l.quantity, currency: l.currency })),
      plazoDias: draft.plazoDias,
      cuotas: draft.cuotas,
      retencion: draft.retencion,
      abonoInicial: draft.abono
        ? {
            currency: draft.abono.currency,
            amount: draft.abono.amount,
            entryCurrency: draft.abono.entryCurrency ?? draft.abono.currency,
            entryAmount: draft.abono.entryAmount,
            paymentMethod: draft.abono.paymentMethod,
            usarPrevista: draft.abono.usarPrevista,
          }
        : null,
      photoPath: draft.photoPath,
      descripcion: draft.descripcion,
      // The same attempt as the sale's steps, so the funnel closes on «Layaway Created».
      analitica: { flowId: flujo, entryPoint },
    });
    if (!r.ok) {
      // HALF WAY: the sale is written and the layaway is not. Said by name, so the shopkeeper does
      // not register the sale again; the retry (`ventaHecha`) writes only the layaway.
      setError(
        saleId
          ? `La venta en ${listaDeMonedas(cuentasDeVenta.map((c) => c.currency))} ya quedó guardada. Falta ${words.verb.toLowerCase()} lo de ${listaDeMonedas(monedasApartadas)}: ${r.error}`
          : r.error,
      );
      setGuardando(false);
      return;
    }
    // THE LAYAWAY'S SCREEN, with «Ver venta» when a sale was written too (owner's decision of
    // 2026-12-04, «A · La del apartado»): what the shopkeeper has to tell the client right now is
    // how much is left and until when.
    finishFlow("sale");
    router.push(`/ventas/apartado/${r.layawayId}${saleId ? `?venta=${saleId}` : ""}`);
  }

  // `destinoForzado` LLEGA DEL PASO 4 cuando acaba de crear al cliente. Sin
  // él, `guardar` leería `cliente` del cierre del render anterior —todavía
  // nulo— y la venta se iría al mostrador justo después de registrar a alguien.
  // `yaConfirmado` VIENE DEL DIÁLOGO de «mala paga». Sin él, confirmar
  // volvería a abrir el mismo diálogo para siempre.
  async function guardar(destinoForzado?: Elegido, yaConfirmado = false) {
    // EVERY DOOR OF STEP 4 PASSES HERE (see «ANTES DE ESCRIBIR, EL AVISO» below), so the layaway
    // is handled here and not in each button.
    setError(null);
    // NO MOSTRADOR WITH A LAYAWAY: it needs someone to give the money back to and to call when
    // the deadline comes (frame 1b). The button that reaches here without a client is disabled,
    // and this says so anyway, because `crearApartado` refuses it too. Checked BEFORE the sale's
    // part is written, so a refusal leaves nothing half done.
    if (apartado && (!(destinoForzado ?? cliente) || (destinoForzado ?? cliente)?.esMostrador)) {
      setError(`Para ${words.verb.toLowerCase()} tienes que elegir o crear un cliente.`);
      return;
    }
    setGuardando(true);

    // ── A NOMBRE DE QUIÉN QUEDA ESTA VENTA ──────────────────────────
    //
    // `sales.client_id` es `not null` y la RLS de `movements` deriva el dueño
    // ENTERAMENTE a través del cliente, así que no hay venta sin uno. Lo que
    // sí hay es una venta sin cliente CON NOMBRE: el mostrador existe para
    // eso, y se resuelve AL GUARDAR y no al entrar — crear la fila al abrir la
    // pantalla le pondría un «Mostrador» en la lista a cualquiera que solo
    // mire el catálogo.
    let destino = destinoForzado ?? cliente;
    if (!destino) {
      const r = await resolverMostrador();
      if ("error" in r) {
        setError(r.error);
        setGuardando(false);
        return;
      }
      // EL MOSTRADOR NO PUEDE ESTAR MARCADO: lo crea la app para una venta sin
      // cliente, no tiene historial y además no puede quedar debiendo.
      destino = { ...r, esMostrador: true, marcada: false };
      setCliente(destino);
    }

    // ── ANTES DE ESCRIBIR, EL AVISO ───────────────────────────────
    //
    // VA AQUÍ Y NO EN LOS BOTONES, que son cuatro: «Finalizar · ‹nombre›»,
    // «Finalizar», «Registrar a cuenta existente» y «Registrar a cuenta
    // separada», repartidos en dos ramas de `PasoCliente`. `guardar` es por
    // donde pasan los cuatro, y la regla de `CLAUDE.md` es que un campo entra
    // por TODAS las puertas de su acción: la forma de no olvidarse de una es
    // no tener cuatro sitios donde acordarse.
    //
    // SE MIRA `destino` Y NO `cliente`: con un destino forzado --el cliente
    // recién creado, o el duplicado que se decide usar-- el estado todavía no
    // se ha repintado, y preguntarle a él dejaría pasar justo esos dos casos.
    // Not again once the sale is written: a retry of the layaway lends nothing.
    if (!yaConfirmado && !ventaHecha && destino.marcada && quedaFiadoEnLaVenta) {
      setAvisando(destino);
      setGuardando(false);
      return;
    }

    // ── TWO WRITES WHEN SOME CURRENCIES ARE SOLD AND OTHERS SET ASIDE ───────
    //
    // The sale first, then the layaway: they are two actions and cannot share a transaction. If
    // the layaway then fails, the sale stays written -- money already taken, recorded -- and the
    // error names both halves; `ventaHecha` makes the retry write only the layaway. Undoing the
    // sale instead would delete a charge the customer was already told about. The same reasoning
    // as the catalogue order's loop (`lib/orders/registrar-todo.ts`).
    if (cuentasDeVenta.length === 0 || ventaHecha) {
      if (apartado) return escribirApartado(apartado, destino, ventaHecha);
      setGuardando(false);
      return;
    }
    const resultado = await registrarVenta({
      analitica: { flowId: flujo, entryPoint },
      clientId: destino.id,
      lineas: lineas
        .filter((l) => !apartada(l.currency))
        .map((l) => ({
          productId: l.productId,
          quantity: l.quantity,
          currency: l.currency,
        })),
      sinProducto: sinProducto
        ? {
            montos: total.map((t) => ({
              currency: t.currency,
              amount: t.amount,
              // The server converts these again with the same formula and keeps them on the line.
              ...(bolivaresTecleados[t.currency] != null ? { entryBs: bolivaresTecleados[t.currency] } : {}),
            })),
            descripcion: descripcionVenta,
          }
        : undefined,
      pagos: cuentasDeVenta
        .filter((c) => c.cobrado > 0)
        .map((c) => ({
          currency: c.currency,
          amount: c.cobrado,
          entryCurrency: c.registro?.entryCurrency ?? c.currency,
          entryAmount: c.registro?.entryAmount ?? null,
          photoPath: c.registro?.photoPath ?? null,
          description: c.registro?.description ?? "",
          paymentMethod: c.registro?.paymentMethod ?? null,
          // The prevista box applies to what is paid now as well as to the fiado left over.
          usarPrevista: c.registro?.usarPrevista === true,
        })),
      saldoAFavor: cuentasDeVenta
        .filter((c) => c.saldoUsado > 0)
        .map((c) => ({ currency: c.currency, amount: c.saldoUsado })),
      // EL CRÉDITO VA POR MONEDA Y NO POR REGISTRO: el servidor calcula el
      // resto él mismo —total menos pagos— y de aquí solo toma los TÉRMINOS.
      // Por eso lo pactado y lo que quedó suelto se mandan en una sola fila:
      // son la misma deuda.
      credito: cuentasDeVenta
        .filter((c) => c.debe > moneyTolerance(c.currency))
        .map((c) => {
          const k = c.registro;
          const plazo = k?.plazo ?? "";
          return {
            currency: c.currency,
            // «Sin especificar» es una respuesta válida y viaja como null: el
            // fiado manual la admite desde siempre.
            plazoDias:
              plazo && plazo !== "sin_especificar" && Number.isFinite(Number(plazo))
                ? Number(plazo)
                : null,
            // Una sola cuota va como null: es lo mismo, y el `check` de la
            // migración `118` empieza en 2.
            cuotas: Number(k?.cuotas ?? "1") > 1 ? Number(k?.cuotas) : null,
            // Dates typed by hand ride along only with cuotas (`PagoCampos` already sends the
            // last one as the term).
            cuotaDays: Number(k?.cuotas ?? "1") > 1 ? (k?.cuotaDays ?? null) : null,
            usarPrevista: k?.usarPrevista === true,
            photoPath: k?.photoPath ?? null,
            description: k?.description ?? "",
          };
        }),
    });

    if (!resultado.ok) {
      setError(resultado.error);
      setGuardando(false);
      return;
    }

    // THE OTHER HALF: the currencies set aside. Remembered first, so a failed layaway is retried
    // without writing this sale again.
    if (apartado) {
      setVentaHecha(resultado.saleId);
      return escribirApartado(apartado, destino, resultado.saleId);
    }

    // AL RESUMEN DE LA VENTA, frame `1389:8595`. Encargo del dueño el
    // 2026-10-18: «Al completar el pago se debe mostrar resumen de la compra».
    //
    // ANTES IBA A LA FICHA DEL CLIENTE —o al panel, en el mostrador—, y eso
    // dejaba al tendero mirando un saldo nuevo sin decirle de dónde salía.
    // Peor en el contado: la venta pagada no escribe nada en `movements`, así
    // que el panel se veía EXACTAMENTE igual que antes de cobrar y la única
    // señal de que algo se había guardado era que la pantalla cambió.
    //
    // `push` y no `replace`: el resumen es el final del camino y el botón de
    // atrás tiene que poder volver a él, que es lo que pasa en cuanto el
    // tendero toca algo de la barra de abajo y se arrepiente.
    //
    // BACK FROM IT GOES TO WHERE THE SALE WAS OPENED, never into the sale again: `finishFlow`
    // closes the steps this flow left in the history (owner's rule of 2026-12-19).
    finishFlow("sale");
    router.push(`/ventas/${resultado.saleId}`);
  }


  // CREAR AL CLIENTE Y GUARDAR SON UN SOLO GESTO para el tendero, y dos
  // escrituras para la base. El orden importa: si el alta falla, la venta no
  // se escribe y el formulario sigue en pantalla con lo tecleado. Al revés
  // —guardar primero— habría que decidir qué hacer con una venta ya cerrada a
  // nombre del mostrador cuando el cliente que iba a llevarla no se pudo
  // crear.
  async function finalizar(form: HTMLFormElement | null, permiso: boolean) {
    track("Sale Client Chosen", {
      ...contexto,
      method: form ? (duplicado ? "duplicate_separate" : "inline_new") : cliente ? "existing" : "walk_in",
    });
    if (!form) {
      // CLIENTE QUE YA EXISTE. El permiso va por su cuenta y ANTES de guardar:
      // si la venta falla, el tendero reintenta y no vuelve a ver la casilla
      // —ya está marcada— así que escribirlo después la dejaría perdida.
      if (cliente && permiso) await guardarPermisoDeVenta(cliente.id, cliente.name, true);
      void guardar();
      return;
    }
    setError(null);
    setGuardando(true);

    // EL SEGUNDO INTENTO LLEVA LA CONFIRMACIÓN. El servidor para la primera
    // vez y devuelve de quién es la cédula; si el tendero insiste —ahora el
    // botón dice «Crear cuenta separada»— se manda `confirm_duplicate` y se
    // crea la segunda ficha, que es lo que la otra puerta de alta permite
    // desde siempre.
    const datos = new FormData(form);
    if (duplicado) datos.set("confirm_duplicate", "true");
    datos.set("analytics_flow_id", flujo);
    datos.set("analytics_entry_point", "sale_step_client");

    const r = await registrarCliente(datos);
    if (!r.ok) {
      setError(r.error);
      setDuplicado(r.duplicado ?? null);
      setGuardando(false);
      return;
    }
    setDuplicado(null);
    // UN CLIENTE RECIÉN CREADO NO PUEDE ESTAR MARCADO: la marca la pone el
    // tendero sobre alguien con historial, y este nace en esta pantalla.
    const nuevo = {
      id: r.clientId,
      name: String(datos.get("name") ?? "").trim(),
      esMostrador: false,
      marcada: false,
    };
    setCliente(nuevo);
    await guardar(nuevo);
  }


  return (
    // SIN `p-4` PROPIO, desde el 2026-10-18. `AppMain` ya envuelve toda
    // pantalla en 16px; este añadía otros 16 encima y el flujo entero salía
    // con 32px de margen lateral. Lo vio el dueño con el inspector abierto
    // —«los que agregaste son muy altos»— y la respuesta a cuánto quería fue
    // exactamente lo que `AppMain` ya ponía: 16px.
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4">
      {/* LA MISMA FILA QUE NOTIFICACIONES, a petición del dueño el 2026-10-18.
          Antes era una flecha suelta flotando sobre el contenido; ahora es una
          barra pegada arriba, de borde a borde y con su línea.

          `soloEnTelefono={false}`: `app-header.tsx` esconde la cabecera de la
          app en todo `/ventas`, así que esta es la ÚNICA cabecera a cualquier
          anchura. Con el `sm:hidden` por defecto, un escritorio se quedaría
          sin salida.

          Y la flecha RETROCEDE UN PASO, no navega: es la diferencia entre
          corregir el carrito y perderlo entero. */}
      {/* STEPS 1/4 AND 2/4: THE ARROW, «BUSCAR PRODUCTO» AND «CREAR» IN ONE ROW (frames
          `2703:22670` and `2703:23105`, owner's request of 2026-12-17). The box searches from the
          cart too, so the cart has no «Agregar más productos» and no «Cancelar» any more (the
          owner's «Se quita» and «Se elimina solo de estos frames», same day): «Cancelar» stays on
          the steps after the cart, with its confirmation.

          The arrow still GOES BACK ONE STEP and does not navigate, except on 1/4 where there is
          no step before. With a search typed on the cart it first clears the search, which is
          the screen the shopkeeper came from. */}
      {cabeceraDeProducto ? (
        <ScreenBackRow soloEnTelefono={false}>
          <div className="-mx-2 flex w-full min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 shrink-0"
              aria-label="Volver"
              onClick={() =>
                paso === 1 ? router.back() : busqueda !== "" ? buscarEnElPaso("") : setPaso(1)
              }
            >
              <IconoVolver className="text-primary" />
            </Button>
            <div className="min-w-0 flex-1">
              <SearchField value={busqueda} onChange={buscarEnElPaso} placeholder="Buscar producto" />
            </div>
            <CreateProductButton disabled={monedasDelLibro.length === 0} onClick={() => setCreandoProducto(true)} />
          </div>
        </ScreenBackRow>
      ) : paso === 4 ? (
        // «INFORMACIÓN DEL CLIENTE»: THE SEARCH BOX BESIDE THE ARROW, as on the product steps
        // (owner's request of 2026-12-17). «Cancelar» stays on the right, where «Crear» is on the
        // product steps: the owner kept it on every step after the cart. The arrow goes back to
        // the payment, as before.
        <ScreenBackRow soloEnTelefono={false}>
          <div className="-mx-2 flex w-full min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 shrink-0"
              aria-label="Volver"
              onClick={() => {
                setCobrando(null);
                setPaso(3);
              }}
            >
              <IconoVolver className="text-primary" />
            </Button>
            <div className="min-w-0 flex-1">
              <SearchField value={busqueda} onChange={buscarEnElPaso} placeholder="Buscar cliente" />
            </div>
            <Button type="button" variant="ghost" className="h-10 shrink-0 px-2.5" onClick={() => setCancelando(true)}>
              Cancelar
            </Button>
          </div>
        </ScreenBackRow>
      ) : (
        <ScreenBackRow
          soloEnTelefono={false}
          onClick={() =>
            // From «Registrar pago» the arrow goes back to the «Pago» cards, with nothing saved.
            // Without cards, «Registrar pago» IS step 3 and the arrow goes to the cart.
            paso === 3 && cobrando && conTarjetas
              ? setCobrando(null)
              : (setCobrando(null), setPaso((p) => (p - 1) as 1 | 2 | 3))
          }
          acciones={
            <Button type="button" variant="ghost" className="-my-1 -mr-2 h-10" onClick={() => setCancelando(true)}>
              Cancelar
            </Button>
          }
        />
      )}
      <AlertDialog open={cancelando} onOpenChange={setCancelando}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Cancelar esta venta?</AlertDialogTitle>
            <AlertDialogDescription>
              Se pierden los productos del carrito y los pagos que anotaste. La venta no se guarda.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Seguir con la venta</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={salirDelFlujo}>
              Cancelar venta
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── TRES PASOS, Y EL CLIENTE NO ES UNO DE ELLOS ──────────────────
          Frame `1389:8329`, que dice «1/3 Producto». Hasta esta mañana eran
          cuatro y el primero preguntaba a quién se le vende.

          POR QUÉ SE CAE ESE PASO, decisión del dueño del 2026-10-18: **una
          venta de contado no necesita cliente**. Preguntarlo de entrada le
          cobraba un toque a todo el mundo para un dato que la mayoría de las
          ventas no usa. Ahora se pregunta en el paso 3, y SOLO si algo queda
          fiado — que es el único caso en que hace falta saber a quién cobrarle
          después.

          Quien entra con `?cliente=` —desde la ficha de alguien, o desde
          «Continuar con venta» de la pantalla de cliente nuevo— ya lo trae
          puesto y no ve la pregunta en ningún momento. */}
      <div className="flex flex-col gap-2">
        {/* NO TITLE on the screens listed in `sinTitulo` (2026-12-17): the frames put the search
            box, or nothing, where the title was. */}
        {sinTitulo ? null : <ScreenTitle>Nueva venta</ScreenTitle>}
        <p className="text-sm text-muted-foreground">
          {pasoEnPantalla}/{pasos} {nombresDePasos[pasoEnPantalla - 1]}
        </p>
        {/* `aria-hidden` porque la línea de arriba ya dice «1/3 Producto» con
            palabras: repetirlo en el lector de pantalla sería ruido, no
            accesibilidad. */}
        <div aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-foreground transition-all"
            style={{ width: `${(pasoEnPantalla / pasos) * 100}%` }}
          />
        </div>
      </div>

      {/* CT-182: «Escanear productos» and the gun's continuous mode. Renders nothing when
          the business does not work with codes. */}
      <SaleScanner
        cartOpen={paso === 1 || (paso === 2 && !sinProducto)}
        closedMessage={sinProducto ? "Para agregar productos, vuelve al paso 1." : undefined}
        lineas={lineas}
        ownerId={ownerId}
        monedas={catalogoVigente?.monedasDelLibro ?? delEscaner?.monedasDelLibro ?? []}
        onLinea={(l) => {
          track("Sale Product Added", { ...contexto, added_via: "scan", cart_lines: agregar(lineas, l).length });
          volverAProductos();
          setLineas((xs) => agregar(xs, l));
          setResaltado({ productId: l.productId, vez: Date.now() });
        }}
        onIrAlCarrito={() => {
          volverAProductos();
          setPaso(2);
        }}
        // CLEAR OF THE BAR UNDER IT: «Continuar sin producto» on 1/4 (about 92px with the safe
        // area's 40) and the total with «Ir a pago» on 2/4 (121px with one currency, 169 with two:
        // each has its bolívares under it since 2026-12-18).
        fabClassName={
          paso === 2 && busqueda.trim() === ""
            ? total.length > 1
              ? "bottom-[calc(env(safe-area-inset-bottom)+11.5rem)]"
              : "bottom-[calc(env(safe-area-inset-bottom)+8.5rem)]"
            : "bottom-[calc(env(safe-area-inset-bottom)+6.5rem)]"
        }
      />

      {/* 1/4, AND THE CART'S SEARCH. A tap on a product puts it in and lands on the cart (owner,
          2026-12-17: «Al seleccionar un producto, se redirigirá automáticamente al carrito»); from
          the cart's search it shows the cart again with the product in it. */}
      {paso === 1 || (paso === 2 && !sinProducto && busqueda.trim() !== "") ? (
        <PasoProducto
          key={paso}
          catalogo={catalogo}
          onCatalogo={setCatalogo}
          lineas={lineas}
          query={busqueda}
          onQuery={buscarEnElPaso}
          onAgregar={(l, via) => {
            track("Sale Product Added", { ...contexto, added_via: via, cart_lines: agregar(lineas, l).length });
            agregarYVerCarrito(l);
          }}
          onIrAlCarrito={paso === 1 ? () => setPaso(2) : undefined}
          ownerId={ownerId}
          umbralDeStock={umbralDeStock}
          promocion={promocion}
        />
      ) : null}
      {/* ROOM FOR THE SCAN BUTTON UNDER THE PAGER (phone only, like the button). The owner let it
          cover rows (2026-12-17, «Está bien»), which scroll out from under it; the pager is the
          list's last control and cannot scroll further. Measured at 375px on 2026-12-17 with the
          page scrolled to the end: «Siguiente» ran 12px under the button with the cart pill on
          screen. With no bar under the list (the cart's search) the list ends lower, so more. */}
      {paso === 1 || (paso === 2 && !sinProducto && busqueda.trim() !== "") ? (
        <div aria-hidden="true" className={cn("md:hidden", paso === 1 ? "h-24" : "h-40")} />
      ) : null}

      {/* «CONTINUAR SIN PRODUCTO», where «Omitir» was in the header until 2026-12-17 (frame
          `2703:22670`). Only with the cart empty (owner: «El botón debe verse sólo cuando no hay
          producto seleccionado»): with products in it, skipping them would throw them away. */}
      {paso === 1 && lineas.length === 0 ? (
        <StickyActions>
          <div className="flex justify-end">
            {/* GRAY AT THE WCAG FLOOR, so it reads as the way out and not as the next step (owner's
                request of 2026-12-17: «gris con contraste 4.5 exacto de la WCAG para no hacerlo tan
                visible»). Exactly 4.5:1 does not exist in 8-bit grays: #767676 gives 4.54:1 on the
                white of `StickyActions` (`bg-background`, the app has no dark theme) and #777777
                already fails at 4.48:1. So this is the lightest gray that passes. `muted-foreground`
                (#737373, 4.74:1) is a shade darker. */}
            <Button
              type="button"
              variant="ghost"
              className="h-auto px-1 py-1.5 text-sm font-normal text-[#767676]"
              onClick={omitirProductos}
            >
              Continuar sin producto
              <ChevronRight className="size-5" aria-hidden="true" />
            </Button>
          </div>
        </StickyActions>
      ) : null}

      {creandoProducto ? (
        <CrearProductoParaVenta
          ownerId={ownerId}
          monedas={monedasDelLibro}
          onCerrar={() => setCreandoProducto(false)}
          onCreado={() => {}}
          onAgregar={(l) => {
            track("Sale Product Added", { ...contexto, added_via: "quick_create", cart_lines: agregar(lineas, l).length });
            agregarYVerCarrito(l);
          }}
        />
      ) : null}

      {paso === 2 && sinProducto ? (
        <PasoMonto
          montos={montos}
          onMontos={cambiarMontos}
          descripcion={descripcionVenta}
          onDescripcion={setDescripcionVenta}
          monedas={monedasDelLibro}
          rates={rates}
          cargando={leyendoContexto}
          onReintentar={() => void leerContexto()}
          onContinuar={() => {
            // HOW MANY WHO SKIP THE PRODUCT GET AS FAR AS CHARGING. What it decides: if they
            // stop here, the amount step asks for too much. Browser gesture, so a floor. Filed
            // under the owner; the sale itself is `Sale Completed` with `without_product`.
            track("Sale Amount Confirmed", {
              ...contexto,
              currencies_count: montos.length,
              has_description: descripcionVenta.trim() !== "",
            });
            setPaso(3);
          }}
        />
      ) : null}

      {paso === 2 && !sinProducto && busqueda.trim() === "" ? (
        <PasoCarrito
          lineas={lineas}
          resaltado={resaltado?.productId ?? null}
          ownerId={ownerId}
          rates={catalogoVigente?.rates ?? delEscaner?.rates ?? null}
          monedasDelLibro={catalogoVigente?.monedasDelLibro ?? delEscaner?.monedasDelLibro ?? []}
          onCambiar={setLineas}
          promocion={promocion}
          onSeguirComprando={() => setPaso(1)}
          totales={total}
          umbralDeStock={umbralDeStock}
          onIrAPago={() => {
            track("Sale Cart Confirmed", {
              ...contexto,
              lines: lineas.length,
              units: lineas.reduce((suma, l) => suma + l.quantity, 0),
              currencies_count: new Set(lineas.map((l) => l.currency)).size,
            });
            setPaso(3);
          }}
        />
      ) : null}

      {paso === 3 ? (
        <PasoPago
          bolivaresTecleados={bolivaresTecleados}
          directo={!conTarjetas}
          ocupado={guardando}
          malaPaga={cliente?.marcada === true}
          conCliente={inicial != null}
          debeAvisar={marcadaYFiando}
          // Asked already in «Monto», where it names the sale.
          pideDescripcion={!sinProducto}
          cobrando={cobrando}
          setCobrando={setCobrando}
          registros={registros}
          setRegistros={setRegistros}
          saldoDelElegido={saldoDelElegido}
          conSaldo={conSaldo}
          setConSaldo={setConSaldo}
          sinRegistrar={sinRegistrar.map((c) => c.currency)}
          cuentas={cuentas}
          guardando={guardando}
          error={error}
          rates={rates}
          prevista={catalogoVigente?.prevista ?? delEscaner?.prevista ?? null}
          ownerId={ownerId}
          onContinuar={() => {
            track("Sale Client Step Viewed", contexto);
            setPaso(4);
          }}
          onPagoDecidido={(currency, decision) => track("Sale Payment Decided", { ...contexto, currency, decision })}
          guardar={() => void guardar()}
          // CT-186: the third chip, only in a sale with products.
          layaway={
            sinProducto
              ? null
              : {
                  words,
                  totalesTodos,
                  monedas: monedasApartadas,
                  today: businessToday(ownerCountry),
                  draft: apartado,
                  onGuardar: (draft, monedas) => {
                    // Set aside PER CURRENCY (owner, 2026-12-04): only what was registered in the
                    // currencies now set aside, and their saldo a favor, are dropped. The other
                    // currencies keep their payment.
                    setBorrador({ draft, monedas, firma: firmaDe(monedas) });
                    setRegistros((xs) =>
                      Object.fromEntries(Object.entries(xs).filter(([c]) => !monedas.includes(c as PriceCurrency))),
                    );
                    setConSaldo((xs) =>
                      Object.fromEntries(Object.entries(xs).filter(([c]) => !monedas.includes(c as PriceCurrency))),
                    );
                    setError(null);
                  },
                  // A payment registered from the sheet for a currency that was set aside takes
                  // that currency out of the layaway; the rest of the layaway stays.
                  onQuitarMoneda: (c) =>
                    setBorrador((b) => {
                      if (!b || !b.monedas.includes(c)) return b;
                      const monedas = b.monedas.filter((x) => x !== c);
                      return monedas.length === 0
                        ? null
                        : { draft: sinMoneda(b.draft, c), monedas, firma: firmaDe(monedas) };
                    }),
                }
          }
        />
      ) : null}

      {paso === 4 ? (
        <PasoCliente
          query={busqueda}
          setQuery={buscarEnElPaso}
          clientes={clientes}
          cliente={cliente}
          onElegirCliente={(c) => {
            setCliente(c);
            // ── Y SE LLEVA EL ERROR POR DELANTE ──────────────────────
            //
            // El choque de cédula hablaba del formulario de alta; elegir a
            // alguien de la lista es resolverlo —«ah, es él»— y la frase roja
            // se quedaba en pantalla contradiciendo a la tarjeta que acababa
            // de salir encima. El dueño lo reportó el 2026-10-18: «al
            // seleccionarlo me sigue mostrando el mensaje de error».
            //
            // VA AQUÍ Y NO EN `PasoCliente` porque los dos estados viven en
            // este componente: el paso solo los pinta. Ponerlo allí obligaría
            // a subir dos avisos más por props para lo mismo.
            setError(null);
            setDuplicado(null);
          }}
          // OBLIGATORIO SOLO SI QUEDÓ DEUDA: «si se registra al menos 1 pago
          // como parcial, el registro del cliente es obligatorio; cuando se
          // registran de contado, es opcional» — el dueño, 2026-10-18.
          // A layaway always needs a client (frame 1b, «sin Mostrador»).
          obligatorio={hayDeuda || apartado != null}
          apartado={apartado ? { words, falta: faltaParaRetirar(apartado, totalesApartado, usdEur) } : null}
          // EL BOTÓN EN ROJO CUANDO VA A FIARLE A UNA MALA PAGA. Es la mitad
          // del aviso que llega ANTES de tocar, igual que en el pedido.
          debeAvisar={marcadaYFiando}
          ownerCountry={ownerCountry}
          aceptaAvisos={delElegido ? delElegido.aceptaAvisos : null}
          ledger={ledger}
          duplicado={duplicado}
          guardando={guardando}
          error={error}
          // ── TOCAR EL FORMULARIO VUELVE A DEJARLO SIN VEREDICTO ──────
          //
          // Reportado por el dueño el 2026-10-21: *«al corregir la cédula e
          // intentar registrar, el sistema no hace la validación nuevamente
          // del documento sino que registra como cuenta separada o cuenta
          // existente según lo que seleccione»*.
          //
          // `duplicado` guarda el cliente que el SERVIDOR encontró para la
          // cédula que se envió. En cuanto esa cédula cambia, ese veredicto
          // habla de otro documento — pero los dos botones seguían ahí, y
          // «Registrar a cuenta existente» mandaba la venta al cliente de la
          // cédula ANTERIOR. Corregir el dato y pulsar el botón que la
          // pantalla ofrecía bastaba para cargarle una compra a quien no la
          // hizo.
          //
          // Limpiarlo devuelve el botón a «Finalizar», que vuelve a mandar el
          // formulario y a comprobar la cédula nueva. Es el mismo gesto que ya
          // hacía elegir a un cliente de la lista, dos props más arriba.
          onEditarFormulario={() => {
            setError(null);
            setDuplicado(null);
          }}
          onFinalizar={(form, permiso) => void finalizar(form, permiso)}
          // LA VENTA SE VA AL CLIENTE QUE YA ESTABA. `guardar` acepta un
          // destino forzado desde que existe el paso 4 —se añadió para el
          // cliente recién creado— y aquí sirve igual: no se crea a nadie y
          // la venta queda en su cuenta.
          // LA MARCA SE BUSCA EN LA LISTA, porque el servidor solo devuelve
          // el id y el nombre del duplicado. `clientes` es `client_summary`
          // ENTERA del dueño --sin límite, ver la página-- así que el
          // duplicado está ahí por definición: es un cliente suyo.
          //
          // SI NO ESTUVIERA, se asume MARCADO y no sin marcar. Un aviso de más
          // cuesta un toque; uno de menos es fiarle a quien el tendero puso en
          // su lista negra sin decírselo, que es el fallo entero de `PR-E6`.
          onUsarExistente={(c) => {
            track("Sale Client Chosen", { ...contexto, method: "duplicate_existing" });
            void guardar({
              ...c,
              esMostrador: false,
              marcada:
                clientes.find((x) => x.client_id === c.id)?.is_flagged ?? true,
            });
          }}
        />
      ) : null}

      {/* ═══════════════════════════════════════════════════════════════
          «ESTÁ MARCADO COMO MALA PAGA. ¿FIARLE DE TODAS FORMAS?»
          ═══════════════════════════════════════════════════════════════

          EL MISMO DIÁLOGO, PALABRA POR PALABRA, que el flujo de registrar un
          pedido (`order-client-step.tsx`). Encargo del dueño el 2026-10-27:
          *«implementa el mismo patrón»*. No se reescribió el texto: dos
          avisos sobre lo mismo con dos redacciones distintas se leen como dos
          cosas distintas.

          ES UN `AlertDialog` Y NO UN `Dialog`: se cierra solo con uno de sus
          dos botones. Tocar fuera no vale, que es lo que separa una pregunta
          de un aviso.

          «Fiar de todas formas» NO ES EL BOTÓN POR DEFECTO ni va en rojo: lo
          rojo ya es el botón de la pantalla de detrás. Aquí lo que se ofrece
          es seguir, y lo que se destaca es poder echarse atrás. */}
      <AlertDialog
        open={avisando != null}
        onOpenChange={(abierto: boolean) => {
          if (!abierto) {
            // DOES THE FLAG STOP A LOAN, OR IS IT WAVED THROUGH? It is the reason the
            // mala paga mark exists. Cancelling reaches here; proceeding closes it
            // from its own button, which counts itself below.
            if (avisando) track("Mala Paga Warning Answered", { ...contexto, choice: "cancel", flow: "sale" });
            setAvisando(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {avisando?.name} está marcado como Mala paga
            </AlertDialogTitle>
            <AlertDialogDescription>
              Revisa el motivo en su historial. ¿Fiarle de todas formas?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const destino = avisando;
                track("Mala Paga Warning Answered", { ...contexto, choice: "proceed", flow: "sale" });
                setAvisando(null);
                if (destino) void guardar(destino, true);
              }}
            >
              Fiar de todas formas
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── 3/4 ────────────────────────────────────────────────────────────────
function PasoCarrito({
  lineas,
  resaltado = null,
  ownerId,
  rates,
  monedasDelLibro,
  onCambiar,
  onSeguirComprando,
  onIrAPago,
  totales,
  umbralDeStock,
  promocion = null,
}: {
  promocion?: OwnerPromotion | null;
  /** One total per currency, the same `totalesPorMoneda` the payment step charges. */
  totales: { currency: PriceCurrency; amount: number }[];
  /** For the stock chip of «Ver producto». */
  umbralDeStock: number;
  lineas: LineaVenta[];
  // CT-182: the product a scan just added a unit to; its line is lit for a moment.
  resaltado?: string | null;
  ownerId: string;
  rates: BolivarRates | null;
  monedasDelLibro: PriceCurrency[];
  onCambiar: (l: LineaVenta[]) => void;
  onSeguirComprando: () => void;
  onIrAPago: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  // THE LINE WHOSE PRODUCT IS BEING EDITED, by index. Every line has «Editar» since
  // 2026-11-26 (owner's request); until then only the lines created in this sale had it.
  const [editando, setEditando] = useState<number | null>(null);
  const lineaEditada = editando == null ? null : lineas[editando] ?? null;
  // A CATALOGUE PRODUCT'S FIELDS, read from the server when its «Editar» is tapped: the cart
  // line carries its prices, not its cost, description or what may be edited. The sheet
  // opens once they are here. See `editarProductoDesdeVenta` for why it never wipes a field.
  const [delCatalogo, setDelCatalogo] = useState<EdicionRapida | null>(null);
  const [abriendo, startAbriendo] = useTransition();

  function editarDelCatalogo(indice: number, productId: string) {
    startAbriendo(async () => {
      try {
        const r = await productoParaEdicionRapida(productId);
        if ("error" in r) {
          toast.error(r.error);
          return;
        }
        setDelCatalogo(r);
        setEditando(indice);
      } catch (e) {
        console.error("[PasoCarrito] open catalogue product:", e);
        toast.error("No pudimos abrir el producto. Revisa tu conexión e intenta de nuevo.");
      }
    });
  }

  function cerrarEdicion() {
    setEditando(null);
    setDelCatalogo(null);
  }
  // ⋮ → «VER PRODUCTO» (owner's request of 2026-12-17): the product sheet the list used to open
  // before adding, read again from the server because a line carries the prices but not the
  // stock or the description. Opened to look: no «Agregar», its «Editar» is the line's.
  const [viendo, setViendo] = useState<{ indice: number; ficha: ProductoParaVenta } | null>(null);
  const [abriendoFicha, startAbriendoFicha] = useTransition();
  function verProducto(indice: number, productId: string) {
    startAbriendoFicha(async () => {
      try {
        const r = await productoParaVentaPorId(productId);
        const ficha = r.productos.find((x) => x.id === productId);
        if (!ficha) {
          toast.error("Este producto ya no está en tu catálogo.");
          return;
        }
        setViendo({ indice, ficha });
      } catch (e) {
        console.error("[PasoCarrito] view product:", e);
        toast.error("No pudimos abrir el producto. Revisa tu conexión e intenta de nuevo.");
      }
    });
  }
  const editarLinea = (i: number, l: LineaVenta) =>
    l.creadoEnVenta ? setEditando(i) : editarDelCatalogo(i, l.productId);

  // AFTER SAVING, EVERY LINE OF THAT PRODUCT IS REBUILT FROM THE SAVED ROW, never from what
  // was typed: the cart prices from the product's whole block (tiers, pinned prices), the
  // same reason the line is fetched by id when the product is created. A line whose currency
  // the product no longer offers moves to the first one it does, and lines that end up equal
  // are merged, as `agregar` does when adding.
  async function alEditar(productId: string, cantidad: number, datos: DatosRapidos) {
    const indice = editando;
    cerrarEdicion();
    for (let intento = 0; intento < 2; intento++) {
      try {
        const r = await productoParaVentaPorId(productId);
        const nuevo = r.productos.find((x) => x.id === productId);
        if (!nuevo) break;
        const rehechas = lineas.map((l, j) => {
          if (l.productId !== productId) return l;
          const unidades = j === indice ? Math.max(cantidad, cantidadMinima(nuevo.producto)) : l.quantity;
          const escalon = escalonParaCantidad(nuevo.producto, unidades);
          const bloque = escalon === "wholesale" ? nuevo.producto.wholesale : nuevo.producto.retail;
          const ofrecidas = monedasDelBloque(bloque ?? null, r.rates, usdEur).filter((c) => r.monedasDelLibro.includes(c));
          return {
            ...l,
            name: nuevo.name,
            unit: nuevo.unit,
            photoPath: nuevo.photoPath,
            producto: nuevo.producto,
            quantity: unidades,
            currency: ofrecidas.includes(l.currency) ? l.currency : ofrecidas[0] ?? l.currency,
            creadoEnVenta: l.creadoEnVenta ? datos : undefined,
          } satisfies LineaVenta;
        });
        onCambiar(rehechas.reduce<LineaVenta[]>((xs, l) => agregar(xs, l), []));
        // CT-184 (frame 42): the edit may have put the product in a campaign or taken it out,
        // and the page read the promotion when it opened. Refreshing re-reads it, keeping the
        // cart, so the line charges with or without the discount as the owner just chose.
        router.refresh();
        return;
      } catch (e) {
        console.error("[PasoCarrito] edited product:", e);
        if (intento === 0) await new Promise((ok) => setTimeout(ok, 1500));
      }
    }
    // THE PRODUCT IS SAVED BUT THE CART STILL HOLDS THE OLD PRICE. Said plainly, because the
    // worst case is charging the old price without knowing it.
    toast.error(
      "Guardamos los cambios del producto, pero el carrito sigue con los datos anteriores. Quítalo y agrégalo de nuevo.",
    );
  }

  if (lineas.length === 0) {
    return (
      <div className="flex flex-1 flex-col gap-4">
        <EmptyState title="Todavía no has agregado nada" />
        <div className="flex-1" />
        <Button type="button" variant="outline" className="h-10 w-full" onClick={onSeguirComprando}>
          Elegir productos
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* NO «AGREGAR MÁS PRODUCTOS» SINCE 2026-12-17: it sat above the lines from 2026-11-26 and
          went back to 1/4. The header's «Buscar producto» now finds the next product from here,
          and the arrow still goes back to 1/4 (owner, «Se quita»). */}
      {lineas.map((l, i) => (
        <TarjetaDeLinea
          key={`${l.productId}-${l.currency}`}
          linea={l}
          resaltada={resaltado === l.productId}
          rates={rates}
          promocion={promocion}
          monedasDelLibro={monedasDelLibro}
          onCantidad={(q) => onCambiar(lineas.map((x, j) => (j === i ? { ...x, quantity: q } : x)))}
          onMoneda={(c) => onCambiar(lineas.map((x, j) => (j === i ? { ...x, currency: c } : x)))}
          onQuitar={() => onCambiar(lineas.filter((_, j) => j !== i))}
          onEditar={l.creadoEnVenta || !abriendo ? () => editarLinea(i, l) : undefined}
          onVer={abriendoFicha ? undefined : () => verProducto(i, l.productId)}
        />
      ))}
      {viendo ? (
        <ProductSheet
          key={viendo.ficha.id}
          open
          onOpenChange={(abierto: boolean) => !abierto && setViendo(null)}
          producto={viendo.ficha}
          rates={rates}
          monedasPermitidas={monedasDelLibro}
          umbralDeStock={umbralDeStock}
          promoPercent={
            promocion && reaches(promocion.channels, "sale")
              ? {
                  retail: ownerPercent(promocion, viendo.ficha.id, "retail"),
                  wholesale: ownerPercent(promocion, viendo.ficha.id, "wholesale"),
                }
              : undefined
          }
          onEditar={() => {
            const i = viendo.indice;
            setViendo(null);
            const l = lineas[i];
            if (l) editarLinea(i, l);
          }}
        />
      ) : null}

      {/* MOUNTED ONLY WHILE EDITING, like the create sheet: Radix leaves a closed sheet in
          the DOM, and its own `useState` would reopen with the previous product's fields. */}
      {lineaEditada?.creadoEnVenta && lineaEditada.producto.retail ? (
        <QuickProductSheet
          open
          onOpenChange={(next: boolean) => !next && setEditando(null)}
          ownerId={ownerId}
          monedas={monedasDelLibro}
          onCreado={() => {}}
          editando={{
            productId: lineaEditada.productId,
            nombre: lineaEditada.name,
            precio: lineaEditada.producto.retail.price,
            moneda: lineaEditada.producto.retail.base,
            cantidad: lineaEditada.quantity,
            photoPath: lineaEditada.photoPath,
            ...lineaEditada.creadoEnVenta,
          }}
          onEditado={alEditar}
        />
      ) : null}

      {/* A CATALOGUE PRODUCT, mounted only while editing for the same reason as above. */}
      {lineaEditada && !lineaEditada.creadoEnVenta && delCatalogo?.productId === lineaEditada.productId ? (
        <QuickProductSheet
          open
          onOpenChange={(next: boolean) => !next && cerrarEdicion()}
          ownerId={ownerId}
          monedas={monedasDelLibro}
          onCreado={() => {}}
          editando={{
            productId: delCatalogo.productId,
            nombre: delCatalogo.nombre,
            precio: delCatalogo.precio,
            moneda: delCatalogo.moneda,
            cantidad: lineaEditada.quantity,
            photoPath: delCatalogo.photoPath,
            publicar: delCatalogo.publicar,
            descripcion: delCatalogo.descripcion,
            costo: delCatalogo.costo,
            costoMoneda: delCatalogo.costoMoneda ?? undefined,
            inventario: delCatalogo.inventario,
          }}
          delCatalogo={delCatalogo.bloqueos}
          onEditado={alEditar}
        />
      ) : null}

      {/* WHERE THE DISCOUNT HOLDS (frame 21b, owner's answer of 2026-11-28): a promotion
          limited to one payment kind says so under the lines -- «El 30% de descuento aplica
          solo para pago de contado». The cart shows the discounted price either way. */}
      {(() => {
        const modo = promocion ? onlyMode(promocion.channels, "sale") : null;
        const pcts = lineas.flatMap((l) => {
          const p = precioDeLinea(l, rates, promocion, usdEur);
          return p?.percent ? [p.percent] : [];
        });
        return modo && pcts.length > 0 ? (
          <p className="text-[13px] leading-[19px] text-muted-foreground">{onlyModeNote(modo, pcts)}</p>
        ) : null;
      })()}

      {/* EL TOTAL NO SALE EN EL FRAME, y no se añade: cada línea ya enseña su
          subtotal con su bandera, y la pantalla de pago abre con una tarjeta
          por moneda y su total. Ponerlo aquí además sería la misma cifra dicha
          dos veces, y la primera —sin el contexto del cobro— no decide nada. */}
      {/* «TOTAL» BESIDE «IR A PAGO» (frame `2703:23105`, 2026-12-17). Until then the cart had no
          total, each line carrying its subtotal. With two currencies it reads «Total por
          moneda» (see `ColumnaDeTotalDelPie`). */}
      <StickyActions>
        <div className="flex items-center gap-4">
          <ColumnaDeTotalDelPie
            totales={totales.map((t) => ({ ...t, bolivares: bolivarsToday(t.amount, t.currency, rates, usdEur) }))}
          />
          <Button type="button" className="h-10 flex-1" onClick={onIrAPago}>
            <Banknote className="size-6" aria-hidden="true" />
            Ir a pago
          </Button>
        </div>
      </StickyActions>
    </div>
  );
}

// UNA LÍNEA DEL CARRITO — frame `1389:8379`.
function TarjetaDeLinea({
  linea,
  resaltada = false,
  rates,
  monedasDelLibro,
  onCantidad,
  onMoneda,
  onQuitar,
  onEditar,
  onVer,
  promocion = null,
}: {
  promocion?: OwnerPromotion | null;
  /** ⋮ → «Ver producto». Absent while the sheet is being read. */
  onVer?: () => void;
  linea: LineaVenta;
  resaltada?: boolean;
  rates: BolivarRates | null;
  monedasDelLibro: PriceCurrency[];
  onCantidad: (q: number) => void;
  onMoneda: (c: PriceCurrency) => void;
  onQuitar: () => void;
  // Only on a line whose product was created in this sale.
  onEditar?: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  const [eligiendoMoneda, setEligiendoMoneda] = useState(false);

  // EL ESCALÓN SE DECIDE POR LA CANTIDAD, en cada render. Subir de 5 a 6
  // unidades puede cruzar el mínimo del mayoreo y bajar el precio unitario: si
  // esto se calculara una vez al agregar, el carrito cobraría el precio de
  // detal por una cantidad de mayoreo.
  const escalon = escalonParaCantidad(linea.producto, linea.quantity);
  const bloque = escalon === "wholesale" ? linea.producto.wholesale : linea.producto.retail;
  const minimo = cantidadMinima(linea.producto);
  const foto = linea.photoPath || null;

  // ── LA CANTIDAD SE PUEDE ESCRIBIR, NO SOLO PULSAR ────────────────────
  //
  // Encargo del dueño el 2026-10-21: *«el input del carrito debe permitir
  // escribir con el teclado, no solo incrementar o decrementar por botones»*.
  // Era un `<span>`, así que llevar una línea a 100 unidades costaba noventa y
  // nueve toques — y la captura que lo reporta tiene un 100 escrito.
  //
  // UN ESTADO DE TEXTO APARTE, y no `String(linea.quantity)` directo, porque
  // mientras se teclea hay estados que no son un número: el campo vacío al
  // borrar para reescribir, y el «12,» de quien va a poner 12,5 —esta columna
  // es `numeric(14,3)` para los negocios que venden a peso—. Con el valor
  // atado al número, borrar el último dígito lo devolvía a 1 y el campo se
  // peleaba con los dedos. Es el mismo fallo que el precio fijado del producto
  // tuvo el 2026-10-14 y por el que su estado vive en la CLAVE y no en el
  // contenido.
  //
  // SE RESINCRONIZA AL PINTAR cuando el número cambia por fuera —los botones
  // «−» y «+», o quitar una línea de arriba—. Ajustar estado durante el render
  // es el patrón que este repo usa en vez de un efecto, que `eslint` rechaza.
  const [textoCantidad, setTextoCantidad] = useState(() => formatCantidad(linea.quantity));
  const [ultimaCantidad, setUltimaCantidad] = useState(linea.quantity);
  if (linea.quantity !== ultimaCantidad) {
    setUltimaCantidad(linea.quantity);
    setTextoCantidad(formatCantidad(linea.quantity));
  }
  // CT-184: the line's price with the promotion, the same as `registrarVenta` charges.
  const conPromo = precioDeLinea(linea, rates, promocion, usdEur);
  const unitario = conPromo?.unitPrice ?? null;

  // LAS MONEDAS CON SU SUBTOTAL, que es lo que la hoja enseña. Cada cifra sale
  // de `precioEnMoneda` para SU moneda y no de convertir la primera, y eso es
  // lo que respeta un precio fijado a mano: un producto con 10 $ y 9 € escritos
  // por el tendero tiene que enseñar 9 €, no los 9,20 que daría la tasa.
  const opciones = monedasDelBloque(bloque, rates, usdEur)
    .filter((c) => monedasDelLibro.includes(c))
    .map((c) => ({ currency: c, precio: precioDeLinea({ ...linea, currency: c }, rates, promocion, usdEur)?.unitPrice ?? null }))
    .filter((o): o is { currency: PriceCurrency; precio: number } => o.precio != null)
    .map((o) => ({
      currency: o.currency,
      subtotal: roundMoney(o.precio * linea.quantity, o.currency, usdEur),
    }));

  return (
    // The green of frame 11, from the app's own «A favor» palette (CLIENT_STATUS_BADGE_CLASS),
    // a shade stronger on the border so the moved line reads at arm's length.
    <div
      className={cn(
        "flex flex-col gap-3 rounded-[10px] border p-2.5 transition-colors duration-500",
        resaltada && "border-emerald-600 bg-emerald-50 dark:border-emerald-500/60 dark:bg-emerald-500/10",
      )}
    >
      <div className="flex items-center gap-2">
        {/* THE PHOTO AND THE NAME OPEN THE PRODUCT SHEET, the same as ⋮ → «Ver producto»
            (owner's request of 2026-12-17: «al seleccionar la card (foto o nombre del producto)
            abre la ficha»). Only those two: the quantity buttons beside them keep their own taps.
            A plain block where no sheet is offered (`onVer` absent). */}
        {(() => {
          const contenido = (
            <>
              <span className="relative size-12 shrink-0 overflow-hidden bg-muted">
                {foto ? (
                  <ProductThumbnail path={foto} alt="" fill sizes="48px" fit="list" />
                ) : (
                  <ProductInitials name={linea.name} className="text-sm" />
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-base leading-6 font-semibold">{linea.name}</span>
                {escalon === "wholesale" ? (
                  <span className="text-xs text-muted-foreground">precio al mayor</span>
                ) : null}
              </span>
            </>
          );
          return onVer ? (
            <button
              type="button"
              onClick={onVer}
              aria-label={`Ver ${linea.name}`}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {contenido}
            </button>
          ) : (
            <span className="flex min-w-0 flex-1 items-center gap-2">{contenido}</span>
          );
        })()}

        {/* EL «−» EN EL MÍNIMO QUITA LA LÍNEA, y es la única salida del carrito:
            el frame no dibuja papelera, y sin una, un producto tocado por error
            se queda dentro para siempre. Bajar de uno es, en la cabeza del
            tendero, quitarlo — así que el icono cambia a una papelera para que
            nadie lo pulse creyendo que resta. */}
        <span className="flex shrink-0 items-start gap-1">
          {/* EL MISMO BOTÓN CAMBIA DE PAPEL EN EL MÍNIMO: resta mientras hay
              de sobra, y quita la línea cuando ya no. Desde el 2026-10-18
              también cambia de COLOR —`destructive` en vez de `outline`— a
              petición del dueño: el icono solo avisa a quien lo mire, y en el
              mínimo este botón deja de ser reversible de un toque. */}
          <Button
            type="button"
            variant={linea.quantity <= minimo ? "destructive" : "outline"}
            size="icon"
            className="size-10 rounded-xl"
            aria-label={linea.quantity <= minimo ? `Quitar ${linea.name}` : "Quitar uno"}
            onClick={() => (linea.quantity <= minimo ? onQuitar() : onCantidad(linea.quantity - 1))}
          >
            {linea.quantity <= minimo ? (
              <Trash2 className="size-4" aria-hidden="true" />
            ) : (
              <Minus className="size-4" aria-hidden="true" />
            )}
          </Button>
          {/* `inputMode="decimal"` ABRE EL TECLADO NUMÉRICO en el teléfono,
              que es donde esto se usa. Sin él sale el alfabético y escribir un
              100 pide tres toques más de los necesarios. */}
          <input
            type="text"
            inputMode="decimal"
            value={textoCantidad}
            aria-label={`Cantidad de ${linea.name}`}
            onChange={(e) => {
              // SOLO DÍGITOS Y UN SEPARADOR. Una letra en este campo no es un
              // error que corregir después: es una cantidad que no existe.
              const limpio = e.target.value.replace(/[^\d.,]/g, "");
              setTextoCantidad(limpio);
              const n = parseAmount(limpio);
              // SE AVISA AL CARRITO EN CUANTO HAY UN NÚMERO USABLE, para que
              // el subtotal y el escalón de precio sigan a los dedos. Un campo
              // a medio escribir —vacío, o «12,»— no manda nada todavía.
              if (n != null && n >= minimo) onCantidad(n);
            }}
            onBlur={() => {
              // AL SALIR, EL CAMPO VUELVE A DECIR LA VERDAD. Si se quedó
              // vacío o por debajo del mínimo, lo que vale es lo que el
              // carrito tiene — no se quita la línea, que para eso está el
              // botón de la papelera y es una decisión distinta de «me
              // equivoqué escribiendo».
              const n = parseAmount(textoCantidad);
              if (n == null || n < minimo) {
                setTextoCantidad(formatCantidad(linea.quantity));
              } else {
                setTextoCantidad(formatCantidad(n));
              }
            }}
            className="size-10 rounded-xl border bg-transparent text-center text-base font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-10 rounded-xl"
            aria-label="Agregar uno"
            onClick={() => onCantidad(linea.quantity + 1)}
          >
            <Plus className="size-4" aria-hidden="true" />
          </Button>
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 py-2 pl-2">
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
            Subtotal:
            {/* THE DISCOUNT IS SEEN (CLAUDE.md, «Todo descuento se ve»): its chip, the subtotal
                and the subtotal before it, struck. */}
            {conPromo?.percent ? <PromoChip percent={conPromo.percent} /> : null}
            <PromoPrice
              before={
                conPromo?.listPrice != null ? formatPriceAmount(roundMoney(conPromo.listPrice * linea.quantity, linea.currency, usdEur), linea.currency, usdEur) : null
              }
            >
              <span className="truncate tabular-nums">
                {unitario != null ? formatPriceAmount(roundMoney(unitario * linea.quantity, linea.currency, usdEur), linea.currency, usdEur) : "—"}
              </span>
            </PromoPrice>
            <CurrencyFlagIcon currency={linea.currency} className="size-4 shrink-0" />
          </span>
          <BolivarEquivalent
            amount={unitario != null ? roundMoney(unitario * linea.quantity, linea.currency, usdEur) : null}
            currency={linea.currency}
            rates={rates}
          />
        </span>
        {/* THE LINE'S ⋮ (frame `2705:23462`, owner's request of 2026-12-17). It gathers what sat
            beside the subtotal and what the product sheet did before adding:
            · «Ver producto» -- the sheet, to look (stock, tiers, description).
            · «Editar producto» -- what «Editar» did since 2026-11-16.
            · «Cambiar moneda» -- what «Cambiar» did since 2026-10-18, the sheet with the
              equivalences. NOT LISTED WITH ONE CURRENCY, for the reason «Cambiar» was hidden: a
              choice with one option, already marked, changes nothing and makes the shopkeeper
              wonder whether prices are missing (a Colombian business, pesos only).
            · «Eliminar de carrito» -- the same as the trash at the minimum, from any quantity. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-label={`Más opciones de ${linea.name}`}
            >
              <MoreVertical className="size-6 text-muted-foreground" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className="text-xs" disabled={!onVer} onSelect={() => onVer?.()}>
              Ver producto
            </DropdownMenuItem>
            <DropdownMenuItem className="text-xs" disabled={!onEditar} onSelect={() => onEditar?.()}>
              Editar producto
            </DropdownMenuItem>
            {opciones.length > 1 ? (
              <DropdownMenuItem className="text-xs" onSelect={() => setEligiendoMoneda(true)}>
                Cambiar moneda
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem className="text-xs" variant="destructive" onSelect={onQuitar}>
              Eliminar de carrito
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {eligiendoMoneda ? (
        <CurrencySheet
          rates={rates}
          open
          onOpenChange={(abierto: boolean) => !abierto && setEligiendoMoneda(false)}
          opciones={opciones}
          seleccionada={linea.currency}
          onSeleccionar={onMoneda}
        />
      ) : null}
    </div>
  );
}

// ── 3/3 ────────────────────────────────────────────────────────────────
//
// EL COBRO, UNA TARJETA POR MONEDA — frame `1389:8451`.
//
// Cada moneda enseña su total y un botón que abre la hoja de registrar pago.
// Lo que no se cobre ni se pacte queda fiado al «Finalizar». El tendero no
// clasifica la venta de antemano: cobra lo que le den y lo que sobre se fía.
function PasoPago({
  onPagoDecidido,
  conCliente,
  debeAvisar,
  registros,
  setRegistros,
  saldoDelElegido,
  conSaldo,
  setConSaldo,
  sinRegistrar,
  cuentas,
  guardando,
  error,
  rates,
  prevista,
  ownerId,
  onContinuar,
  guardar,
  pideDescripcion = true,
  layaway = null,
  cobrando,
  setCobrando,
  directo = false,
  ocupado = false,
  malaPaga = false,
  bolivaresTecleados = {},
}: {
  // A sale with no product typed in bolívares: the figure typed for each ledger.
  bolivaresTecleados?: Partial<Record<PriceCurrency, number>>;
  // NO CARDS: one currency and no saldo a favor (owner, 2026-12-11; see `conTarjetas` in the
  // parent). «Registrar pago» of that currency is the whole step, and its button ends it.
  directo?: boolean;
  // The sale is being saved: the button that ends the step is disabled meanwhile.
  ocupado?: boolean;
  // The client already chosen is marked mala paga. Only paints the button red on a fiado; the
  // warning dialog is still opened by `guardar`.
  malaPaga?: boolean;
  // The currency whose payment is on screen, or null for the cards. Owned by the parent: see there.
  cobrando: PriceCurrency | null;
  setCobrando: (currency: PriceCurrency | null) => void;
  // CT-186: the «Apartado» chip and its draft. Null in a sale with no product.
  layaway?: LayawayEnPago | null;
  /** False when the description was asked before this step. */
  pideDescripcion?: boolean;
  onPagoDecidido: (currency: PriceCurrency, decision: "full" | "partial" | "none") => void;
  // POR DÓNDE SE ENTRÓ, no si hay cliente ahora. Decide si el botón dice
  // «Finalizar» o «Continuar».
  conCliente: boolean;
  registros: Partial<Record<PriceCurrency, Registro>>;
  setRegistros: Dispatch<SetStateAction<Partial<Record<PriceCurrency, Registro>>>>;
  saldoDelElegido: Partial<Record<PriceCurrency, number>>;
  conSaldo: Partial<Record<PriceCurrency, boolean>>;
  setConSaldo: Dispatch<SetStateAction<Partial<Record<PriceCurrency, boolean>>>>;
  // LAS MONEDAS QUE TODAVÍA NO SE HAN REGISTRADO. Se calcula arriba, donde
  // vive `cuentas`, para que el paso 4 pueda leerlo también sin recalcularlo.
  sinRegistrar: PriceCurrency[];
  cuentas: {
    currency: PriceCurrency;
    amount: number;
    amountCash: number;
    amountCredit: number;
    listTotal: number;
    aviso: { pcts: number[]; nombres: string[] } | null;
    pcts: number[];
    aPagarContado: number;
    aPagarFiado: number;
    conflicto: boolean;
    registro: Registro | null;
    cobrado: number;
    debe: number;
    saldoDisponible: number;
    saldoUsado: number;
  }[];
  guardando: boolean;
  error: string | null;
  // `true` cuando el cliente ya puesto esta marcado como mala paga Y la venta
  // deja algo debiendo. Solo pinta el boton: el dialogo lo abre `guardar`.
  debeAvisar: boolean;
  onContinuar: () => void;
  guardar: () => void;
  rates: BolivarRates | null;
  prevista: { fecha: string; usd: number; eur: number } | null;
  ownerId: string;
}) {
  const usdEur = useUsdEurDecimals();
  const draft = layaway?.draft ?? null;
  // The currencies set aside (owner, 2026-12-04, «por moneda»); empty without a draft.
  const apartadas: PriceCurrency[] = draft && layaway ? layaway.monedas : [];
  const esApartada = (c: PriceCurrency) => apartadas.includes(c);
  // Without cards, the one currency is always on screen.
  const unica = directo ? (cuentas[0]?.currency ?? null) : null;
  // WHICH FIELDS THE SCREEN SHOWS: the sale's (`PagoCampos`) or the layaway's. A card opens on the
  // layaway's when one is drafted, so the chevron reopens what is on the card. Without cards there
  // is no card to open it, so coming back to the step with a layaway drafted starts on it.
  const [modo, setModo] = useState<"pago" | "apartado">(() =>
    unica && draft && layaway?.monedas.includes(unica) ? "apartado" : "pago",
  );
  // The chip touched to come back from the layaway's fields, so it is the one lit.
  const [tipoAlVolver, setTipoAlVolver] = useState<"contado" | "credito" | undefined>(undefined);

  function abrir(currency: PriceCurrency) {
    setModo(esApartada(currency) ? "apartado" : "pago");
    setTipoAlVolver(undefined);
    setCobrando(currency);
  }

  // ¿ESTÁ TODO REGISTRADO? Una sola condición, y de ella cuelga lo único que
  // puede hacer avanzar esta pantalla. Antes había dos —la que dibujaba el
  // aviso al pulsar y la que dejaba guardar— y dos condiciones para la misma
  // pregunta es como acaban diciendo cosas distintas.
  // A discount only a fiado with nothing left owed cannot be saved (see `conflicto`).
  // A currency set aside is registered by its layaway card, and has no sale price to conflict.
  const todoRegistrado = sinRegistrar.length === 0 && !cuentas.some((c) => !esApartada(c.currency) && c.conflicto);

  // EL TOTAL EN BOLÍVARES es la primera tarjeta del frame, y SOLO existe
  // teniendo tasa — o sea, en un negocio venezolano.
  //
  // SUMA MONEDAS DISTINTAS, y conviene decir por qué aquí sí: lo que esta app
  // nunca suma son los SALDOS de un cliente, porque cinco dólares y tres euros
  // son dos deudas independientes que se cobran por separado. Esto es otra
  // cosa — lo que cuesta esta cesta, hoy, si se pagara entera — y es una
  // referencia para quien está cobrando. No se escribe en ninguna parte.
  // A currency set aside counts at its layaway total: a promotion may not reach it (migration 238).
  // THE BOLÍVARES TYPED FOR A CURRENCY, while they still convert to exactly `amount` (2026-12-17).
  // A card shows them as typed, without «hoy»; once saldo a favor or anything else changes the
  // figure, the card goes back to today's equivalence.
  const bsTecleadosDe = (currency: PriceCurrency, amount: number): number | null => {
    const bs = bolivaresTecleados[currency];
    if (bs == null || !rates || (currency !== "USD" && currency !== "EUR")) return null;
    return bolivaresEnLibro(bs, currency, rates, usdEur) === roundMoney(amount, currency, usdEur) ? bs : null;
  };
  // «hoy» on the total unless every part of it was typed.
  let totalTodoTecleado = true;
  const totalEnBolivares = rates
    ? cuentas.reduce((acc, c) => {
        const monto = esApartada(c.currency)
          ? (layaway?.totalesTodos.find((t) => t.currency === c.currency)?.amount ?? c.amount)
          : c.amount;
        const tecleado = bsTecleadosDe(c.currency, monto);
        if (tecleado == null) totalTodoTecleado = false;
        return acc + (tecleado ?? monto * (c.currency === "EUR" ? rates.eur : rates.usd));
      }, 0)
    : null;


  // ── «REGISTRAR PAGO» IS A SCREEN OF THE FLOW, NOT A SHEET ─────────────────────────────────
  //
  // Owner's request of 2026-12-11: «Paso de registrar pago debe ser un step más en el flujo, no
  // un sheet», and, asked how with two currencies: «Una pantalla por moneda». Until then
  // «Pagar» on a card opened these same fields in a bottom sheet over the cards.
  //
  // WHAT STAYS: the cards. They hold what no single currency's screen can -- the total in
  // bolívares, the saldo a favor, the layaway's card, and the button that ends the step -- so
  // «Pagar» still starts there and the back arrow returns there with nothing saved.
  //
  // WITH MORE THAN ONE CURRENCY the screen says «Pago 1 de 2 · Dólares», and saving one goes
  // BACK TO THE CARDS, where the currency still unpaid shows its «Pagar». Owner's request of
  // 2026-12-11: «al seleccionar "Pagar" el flujo debe redireccionar nuevamente al paso "3/5
  // Pago" con la card de la moneda pendiente por pagar y el botón "Pagar"». It displaces what I
  // had built that morning without a frame: saving one went straight to the next currency's
  // screen, so the two payments came one after the other and the cards were skipped.
  //
  // THE BUTTONS ARE PINNED THROUGH `StickyActions` (`botonPegadoAbajo`), as on the order's
  // payment page, which mounts these same two components full-screen since 2026-10-27.
  useEffect(() => {
    // A new screen starts at its top: the cards may have been scrolled to reach «Pagar».
    window.scrollTo({ top: 0 });
  }, [cobrando]);

  // ── WITHOUT CARDS, SAVING THE PAYMENT ENDS THE STEP ──────────────────────────────────────
  //
  // What the cards' button did: «Finalizar» saves the sale, «Continuar» goes to the client. It
  // cannot run in the save's own handler: `registros` is the parent's state, and `guardar` read
  // there would still see the sale without this payment. So the handler raises a flag and this
  // runs once the new `registros` has come back down as a prop. A payment the server would refuse
  // -- a discount only a fiado, paid in full (`conflicto`) -- does not end the step: the screen
  // stays, saying why, as the card said it.
  const terminarAlGuardar = useRef(false);
  useEffect(() => {
    if (!terminarAlGuardar.current) return;
    terminarAlGuardar.current = false;
    if (!todoRegistrado) return;
    if (conCliente) guardar();
    else onContinuar();
    // Only when what was registered changes; the callbacks are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registros, draft]);

  // A currency left open by an earlier visit counts only while it is still in the cart: the cards
  // can vanish under an open «Registrar pago» (a saldo that loads as zero), and the cart can change
  // after that.
  const enPantalla = (cobrando && cuentas.some((c) => c.currency === cobrando) ? cobrando : null) ?? unica;
  if (enPantalla) {
    const monedaEnPantalla = enPantalla;
    const orden = cuentas.map((c) => c.currency);
    // Without cards, saving ends the step; with them, it returns to them (see above).
    const seguir = () => {
      if (directo) terminarAlGuardar.current = true;
      else setCobrando(null);
    };
    // The cards' button, moved here (owner, 2026-12-11: «Finalizar / Continuar»), with its rule:
    // «Finalizar» when the sale already has its client, «Continuar» when the next step asks for one.
    const etiquetaFinal = ocupado ? "Guardando…" : conCliente ? "Finalizar" : "Continuar";
    const cuenta = cuentas.find((x) => x.currency === monedaEnPantalla);
    return (
      <div className="flex flex-1 flex-col gap-4">
        {/* ONLY WITH SOMETHING TO SAY: empty, this block still took the column's gap and left 32px
            between the step line and «¿Cómo paga?» where the frame has 16 (measured 2026-12-17). */}
        {orden.length > 1 || (directo && cuenta?.conflicto && !esApartada(monedaEnPantalla)) || (directo && error) ? (
        <div className="flex flex-col gap-1">
          {orden.length > 1 ? (
            <p className="text-sm text-muted-foreground">
              Pago {orden.indexOf(monedaEnPantalla) + 1} de {orden.length} · {NOMBRE[monedaEnPantalla] ?? monedaEnPantalla}
            </p>
          ) : null}
          {/* NO «Registrar pago» HEADING since 2026-12-17: frame `2711:27100` goes from the step
              line («3/4 Registrar pago», which already says it) straight to «¿Cómo paga?». */}
          {/* WHAT THE CARDS SAID, WITHOUT CARDS: why the payment did not end the step, and why the
              sale was not saved. Up here, under the title, where it is read before anything else. */}
          {directo && cuenta?.conflicto && !esApartada(monedaEnPantalla) ? (
            <p className="text-xs text-destructive">
              Ese descuento es solo para ventas a fiado: tiene que quedar algo por pagar. Si paga todo hoy, cobra el precio de
              contado ({formatPriceAmount(cuenta.amountCash, monedaEnPantalla, usdEur)}).
            </p>
          ) : null}
          {directo && error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        ) : null}
        {/* The mode is in the key so switching chips, or moving on to the next currency, mounts
            the fields fresh. */}
        <div key={`${monedaEnPantalla}-${modo}`} className="flex flex-1 flex-col">
          {modo === "apartado" && layaway ? (
            <LayawayPaymentFields
              words={layaway.words}
              ownerId={ownerId}
              // The layaway as it would be with this currency in it: the ones already set aside
              // plus this one, in the cards' order. So the deadline and installments, shared by
              // all of them (owner, «B · Un apartado»), are edited with every currency in view.
              totales={layaway.totalesTodos.filter((t) => esApartada(t.currency) || t.currency === monedaEnPantalla)}
              rates={rates}
              prevista={prevista}
              today={layaway.today}
              inicial={draft}
              botonPegadoAbajo
              etiquetaBoton={directo ? (ocupado ? "Guardando…" : conCliente ? undefined : "Continuar") : undefined}
              ocupado={directo && ocupado}
              onTipo={(tipo) => {
                setTipoAlVolver(tipo);
                setModo("pago");
              }}
              onGuardar={(d) => {
                layaway.onGuardar(
                  d,
                  cuentas.map((c) => c.currency).filter((c) => esApartada(c) || c === monedaEnPantalla),
                );
                seguir();
              }}
            />
          ) : (
            <PagoCampos
              moneda={monedaEnPantalla}
              ownerId={ownerId}
              // WHAT IS LEFT TO PAY, not the whole sale: the saldo already covered
              // its part. De contado, and -- when a promotion makes them differ -- a fiado.
              total={cuentas.find((x) => x.currency === monedaEnPantalla)?.aPagarContado ?? 0}
              totalAFiado={cuentas.find((x) => x.currency === monedaEnPantalla)?.aPagarFiado}
              avisoPromo={cuentas.find((x) => x.currency === monedaEnPantalla)?.aviso ?? null}
              listas={(() => {
                // The list total with the same saldo a favor taken off as the figure it strikes.
                const c = cuentas.find((x) => x.currency === monedaEnPantalla);
                return c
                  ? {
                      contado: c.listTotal - (c.amountCash - c.aPagarContado),
                      fiado: c.listTotal - (c.amountCredit - c.aPagarFiado),
                      pcts: c.pcts,
                    }
                  : null;
              })()}
              rates={rates}
              bolivaresTecleados={bolivaresTecleados[monedaEnPantalla] ?? null}
              prevista={prevista}
              pideDescripcion={pideDescripcion}
              // Coming back from a currency set aside, nothing of it is registered.
              inicial={esApartada(monedaEnPantalla) ? null : (registros[monedaEnPantalla] ?? null)}
              tipoInicial={tipoAlVolver}
              botonPegadoAbajo
              etiquetaBoton={directo ? etiquetaFinal : undefined}
              ocupado={directo && ocupado}
              destructivoSiFiado={directo && conCliente && malaPaga}
              apartado={layaway ? { texto: layaway.words.noun, onElegir: () => setModo("apartado") } : undefined}
              onGuardar={(r) => {
                const aPagar = cuentas.find((x) => x.currency === monedaEnPantalla);
                const falta = aPagar ? aPagar.aPagarContado : 0;
                onPagoDecidido(monedaEnPantalla, r.amount <= 0 ? "none" : r.amount >= falta - moneyTolerance(monedaEnPantalla) ? "full" : "partial");
                // A PAYMENT SAVED HERE TAKES THIS CURRENCY OUT OF THE LAYAWAY, and only this one:
                // the other currencies set aside stay set aside.
                if (esApartada(monedaEnPantalla)) layaway?.onQuitarMoneda(monedaEnPantalla);
                setRegistros((xs) => ({ ...xs, [monedaEnPantalla]: r }));
                seguir();
              }}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-2">
      {/* TOTAL EN BOLÍVARES — la primera tarjeta del frame. Sin botón: no se
          cobra en bolívares como libro propio, se cobra en dólares o en euros y
          se anota lo que de verdad entregaron. Esta cifra es para que el
          tendero sepa qué pedir. */}
      {totalEnBolivares != null ? (
        // NEITHER SIDE BREAKS; THE FIGURE MOVES DOWN WHOLE. With four decimals and «hoy» the figure
        // does not fit beside the label at 375px: measured 2026-12-09 with Bs. 756.732,8571 hoy, the
        // label split into «Total en / Bolívares» and «hoy» fell alone onto a line of its own. Now,
        // when they do not fit, the figure wraps to its own line, still right-aligned (`ml-auto`);
        // when they fit, nothing changes.
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[10px] border px-4 py-2">
          <span className="whitespace-nowrap text-sm">Total en Bolívares</span>
          {/* LA BANDERA, DESPUÉS DEL IMPORTE. Esta fila es un
              `justify-between`: el rótulo queda pegado a la izquierda y la
              cifra a la derecha, así que la bandera va al borde derecho.
              Regla del dueño del 2026-10-24, en `DESIGN-SYSTEM.md`.

              LA TARJETA DE DEBAJO NO CAMBIA y no es una incoherencia: allí el
              rótulo y la cifra viven en una columna alineada a la IZQUIERDA,
              así que su bandera va delante. La regla mira hacia qué borde
              empuja el contenedor, no qué tipo de dato es. */}
          <span className="ml-auto flex items-center gap-1 whitespace-nowrap">
            <span className="text-base font-semibold tabular-nums">
              {totalTodoTecleado ? formatBs(totalEnBolivares) : conHoy(formatPriceAmount(totalEnBolivares, "VES", usdEur))}
            </span>
            <CurrencyFlagIcon currency="VES" className="size-4" />
          </span>
        </div>
      ) : null}

      {cuentas.map((c) => {
        // A CURRENCY SET ASIDE DRAWS THE LAYAWAY'S CARD, in its place among the others.
        const delApartado = esApartada(c.currency)
          ? layaway?.totalesTodos.find((t) => t.currency === c.currency)
          : undefined;
        if (draft && layaway && delApartado) {
          return (
            <TarjetaDeApartado
              key={c.currency}
              total={delApartado}
              draft={draft}
              words={layaway.words}
              today={layaway.today}
              rates={rates}
              bsTecleados={bsTecleadosDe(c.currency, delApartado.amount)}
              onAbrir={() => abrir(c.currency)}
            />
          );
        }
        const bsTecleados = bsTecleadosDe(c.currency, c.amount);
        const bs = rates ? c.amount * (c.currency === "EUR" ? rates.eur : rates.usd) : null;
        // LA DEUDA QUE DEJA ESTA VENTA: lo pactado a crédito más lo que quedó
        // suelto. Las dos cosas acaban en el mismo cargo — el servidor calcula
        // el resto él mismo y de la pantalla solo toma los términos.
        const registrado = c.registro != null;
        // LA DEUDA SOLO EXISTE SI SE REGISTRÓ ALGO. El frame `1389:8476`
        // dibuja la tarjeta por defecto con el total y «Pagar», y nada más.
        //
        // LO TENÍA MAL Y SE VEÍA EN LA PANTALLA: trataba «sin registrar» como
        // «debe todo», así que una venta recién abierta ya enseñaba «Debe
        // (esta venta)» y «Deuda total» por el importe entero — afirmando una
        // deuda que el tendero no ha pactado y que puede acabar siendo un
        // cobro de contado.
        const debeEstaVenta = registrado ? Math.max(0, c.debe) : 0;
        const antigua = saldoDelElegido[c.currency] ?? null;

        return (
          <div
            key={c.currency}
            className="flex flex-col justify-center rounded-[10px] border px-4 py-2"
          >
            {/* ── LA CABECERA, IGUAL EN LOS TRES ESTADOS ──────────────── */}
            <div className="flex items-center justify-between gap-3 py-2">
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
                <span className="text-sm">Total en {NOMBRE[c.currency] ?? c.currency}</span>
                <span className="flex items-center gap-1">
                  <CurrencyFlagIcon currency={c.currency} className="size-4 shrink-0" />
                  <PromoPrice
                    before={c.listTotal > c.amount + moneyTolerance(c.currency) ? formatPriceAmount(c.listTotal, c.currency, usdEur) : null}
                  >
                    <span className="text-base font-semibold tabular-nums">
                      {formatPriceAmount(c.amount, c.currency, usdEur)}
                    </span>
                  </PromoPrice>
                </span>
                {/* «hoy»: worked out with today's rate, so it reads different tomorrow. Missing
                    until 2026-12-09, when the owner asked for it (CLAUDE.md, «"hoy" se escribe de
                    una sola forma»); `qa:bs-hoy` row 3 now fails on a bare one. */}
                {bsTecleados != null ? (
                  // Typed in bolívares (2026-12-17): as typed, without «hoy».
                  <span className="pl-5 text-xs tabular-nums text-muted-foreground">{formatBs(bsTecleados)}</span>
                ) : bs != null ? (
                  <span className="pl-5 text-xs tabular-nums text-muted-foreground">
                    {conHoy(formatPriceAmount(bs, "VES", usdEur))}
                  </span>
                ) : null}
              </div>

              {/* SIN NADA REGISTRADO, UN BOTÓN; CON ALGO, UNA FLECHA. Es lo que
                  dibuja el frame y dice la verdad: el botón invita a empezar, y
                  una vez hay cifras debajo lo que se ofrece es volver a
                  abrirlas. Dejar «Pagar» sobre una tarjeta que ya enseña un
                  cobro haría dudar de si se va a cobrar dos veces. */}
              {c.debe <= moneyTolerance(c.currency) && !registrado ? null : registrado ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-10 shrink-0"
                  aria-label={`Cambiar el pago en ${NOMBRE[c.currency] ?? c.currency}`}
                  onClick={() => abrir(c.currency)}
                >
                  <ChevronRight className="size-5" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  type="button"
                  className="h-10 shrink-0"
                  onClick={() => abrir(c.currency)}
                >
                  Pagar
                </Button>
              )}
            </div>

            {/* ── SALDO A FAVOR, CUANDO EL CLIENTE LO TIENE ─────────────────
                Owner's decision of 2026-11-03: the exchange of a returned
                product has to work in a cash sale too. It lowers what is left
                to pay, and the pay sheet opens for that remainder. */}
            {c.saldoDisponible > moneyTolerance(c.currency) ? (
              <label className="flex items-center justify-between gap-2 border-t py-2 text-xs">
                <span className="flex items-center gap-2">
                  <Checkbox
                    checked={conSaldo[c.currency] === true}
                    onCheckedChange={(v) => setConSaldo((xs) => ({ ...xs, [c.currency]: v === true }))}
                    aria-label={`Usar saldo a favor en ${NOMBRE[c.currency] ?? c.currency}`}
                  />
                  Usar saldo a favor
                </span>
                <span className="tabular-nums">
                  {formatPriceAmount(c.saldoUsado > 0 ? c.saldoUsado : c.saldoDisponible, c.currency, usdEur)}
                </span>
              </label>
            ) : null}

            {/* ── LO COBRADO ─────────────────────────────────────────────
                «Pago de contado» cuando la venta queda saldada, «Abonó en X»
                cuando además queda debiendo. No es adorno: la primera cierra
                la cuenta y la segunda es un abono a una deuda que sigue viva,
                y el tendero necesita saber cuál de las dos acaba de registrar. */}
            {c.cobrado > 0 ? (
              (() => {
                // ── LOS BOLÍVARES QUE TECLEÓ, SI LOS TECLEÓ ─────────────
                //
                // `entryAmount` solo vale cuando pagó en bolívares; en
                // cualquier otro caso el billete y el libro son lo mismo y no
                // hay nada que enseñar dos veces.
                const tecleadoBs =
                  c.registro?.entryCurrency === "VES" && c.registro.entryAmount != null
                    ? c.registro.entryAmount
                    : null;
                const esAbono = debeEstaVenta > moneyTolerance(c.currency);
                return (
                  <div className="flex items-start justify-between gap-1 border-t py-2">
                    {/* «Abonó» A SECAS, SIN LA MONEDA — frames `1606:11312` y
                        `1606:11432`. Hasta hoy decía «Abonó en Dólares»; la
                        moneda la dice ahora la bandera pegada al importe, que
                        es la regla de `DESIGN-SYSTEM.md`: la bandera va en el
                        monto. Repetirla en el rótulo sobra justo cuando lo
                        grande es una cifra en bolívares y lo de al lado es su
                        equivalencia — ahí «en Dólares» contradecía al número.

                        «Pago de contado» NO CAMBIA: los dos frames dibujan el
                        caso fiado, y el encargo del dueño era ese. Una venta
                        saldada no deja nada debiendo y su fila ya se lee bien. */}
                    <span className="flex-1 text-xs">
                      {esAbono ? "Abonó" : "Pago de contado"}
                    </span>
                    {esAbono ? (
                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        {/* MANDA LO QUE TECLEÓ, en 16px y con su bandera. Es la
                            misma regla que ya gobierna el historial y la ficha
                            del abono: Bs. 100.000 escritos no pueden volver
                            como Bs. 100.001,87. */}
                        <span className="flex items-center gap-1 text-base font-semibold tabular-nums">
                          {tecleadoBs != null
                            ? formatBs(tecleadoBs)
                            : formatPriceAmount(c.cobrado, c.currency, usdEur)}
                          <CurrencyFlagIcon
                            currency={tecleadoBs != null ? "VES" : c.currency}
                            className="size-4 shrink-0"
                          />
                        </span>
                        {/* LA EQUIVALENCIA, SOLO CUANDO PAGÓ EN BOLÍVARES. El
                            frame del abono en divisa (`1606:11432`) no dibuja
                            segunda línea: ahí el billete y el libro son la
                            misma cifra, y repetirla parecería otra cosa. */}
                        {tecleadoBs != null ? (
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatPriceAmount(c.cobrado, c.currency, usdEur)}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="shrink-0 text-xs tabular-nums">
                        {formatPriceAmount(c.cobrado, c.currency, usdEur)}
                      </span>
                    )}
                  </div>
                );
              })()
            ) : null}

            {c.conflicto ? (
              <p className="border-t py-2 text-xs text-destructive">
                Ese descuento es solo para ventas a fiado: tiene que quedar algo por pagar. Si paga todo hoy, cobra el precio de
                contado ({formatPriceAmount(c.amountCash, c.currency, usdEur)}).
              </p>
            ) : null}

            {/* ── LO QUE QUEDA DEBIENDO ──────────────────────────────── */}
            {debeEstaVenta > moneyTolerance(c.currency) ? (
              <div className="flex flex-col gap-2 border-t pt-3 pb-1">
                <div className="flex items-center justify-end gap-1">
                  <span className="text-xs">Debe (esta venta)</span>
                  <span className="flex-1 text-right text-xs tabular-nums">
                    {formatPriceAmount(debeEstaVenta, c.currency, usdEur)}
                  </span>
                </div>

                {/* «DEUDA ANTIGUA» SOLO CUANDO SE SABE DE QUIÉN. Hasta que el
                    cliente no está elegido no hay saldo que leer, y poner un
                    «0,00» ahí diría que no debe nada — que es una afirmación,
                    no una ausencia. La fila aparece al elegirlo. */}
                {antigua != null ? (
                  <div className="flex items-center justify-end gap-1">
                    <span className="text-xs">Deuda antigua</span>
                    <span className="flex-1 text-right text-xs tabular-nums">
                      {formatPriceAmount(antigua, c.currency, usdEur)}
                    </span>
                  </div>
                ) : null}

                <div className="flex items-start gap-1">
                  <span className="text-base font-semibold">Deuda total</span>
                  <span className="flex flex-1 flex-col items-end gap-1">
                    <span className="text-base font-semibold tabular-nums">
                      {formatPriceAmount(debeEstaVenta + (antigua ?? 0), c.currency, usdEur)}
                    </span>
                    {rates ? (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {conHoy(
                          formatPriceAmount(
                            (debeEstaVenta + (antigua ?? 0)) * (c.currency === "EUR" ? rates.eur : rates.usd),
                            "VES", usdEur,
                          ),
                        )}
                      </span>
                    ) : null}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <div className="flex-1" />
      {/* ── «FINALIZAR» O «CONTINUAR», y lo decide por dónde se entró ─────
          Regla del dueño, 2026-10-18:

            · Con el cliente ya puesto —«Continuar con venta» del alta, o el
              botón de la ficha de alguien— el botón dice «Finalizar» y guarda:
              la venta ya sabe a nombre de quién queda.
            · Sin cliente, dice «Continuar» y lleva a un paso más para captarlo.

          Lo decide `conCliente`, que es por dónde se ENTRÓ, y no si hay
          cliente ahora mismo: en el paso 4 se elige uno, y con la otra regla
          el botón cambiaría de palabra a mitad del recorrido. */}
      {/* ── EL BOTÓN NO ESTÁ HASTA QUE TODO ESTÉ REGISTRADO ──────────────
          Regla del dueño, 2026-10-23: *«el botón "Finalizar" estará oculto
          hasta que todos los totales estén pagos. Cuando los totales estén
          pagos (de contado o fiado/crédito) el botón "Finalizar" se hará
          visible»*. Vale igual para «Continuar», que es el mismo botón cuando
          se entró sin cliente: no se puede pasar al paso 4 dejando una moneda
          sin decidir.

          ESTO DESPLAZA UNA DECISIÓN ESCRITA AQUÍ MISMO, y las dos quedan.
          Decía: «NO SE DESHABILITA, SE EXPLICA. Un botón apagado significa que
          pulsarlo no hace nada, y lo que hace falta aquí es que DIGA por qué
          no se puede.» La razón seguía siendo buena — y es justamente la que
          obliga a lo de abajo.

          POR ESO EL AVISO SE QUEDA, Y AHORA SE VE SIN PULSAR NADA. Ocultar el
          botón se lleva por delante el único sitio donde la pantalla contaba
          qué falta: el tendero termina su venta, no ve ningún botón, y nada le
          dice por qué. Con el cliente delante. Así que el mismo texto que
          antes salía AL PULSAR sale ahora MIENTRAS FALTE, en el hueco del
          botón — la pantalla nunca se queda muda.

          Y va dentro de `StickyActions`, no fuera: es lo que ocupa el borde de
          abajo mientras el botón no está, y lo de ahí abajo se esconde con el
          teclado arriba como todo lo demás. */}
      <StickyActions>
        {todoRegistrado ? (
          <Button
            type="button"
            className="h-10 w-full"
            // ROJO CUANDO VA A FIARLE A UNA MALA PAGA. ES LA QUINTA PUERTA, y
            // la que se habría olvidado: entrando desde la ficha del cliente
            // (`?cliente=`) el flujo tiene TRES pasos y no cuatro, así que la
            // venta se cierra AQUÍ y la pantalla del cliente no existe.
            //
            // LO CAZÓ EL NAVEGADOR, no el compilador: el diálogo ya salía
            // —lo abre `guardar`, por donde pasan las cinco— y lo que se
            // quedaba negro era el botón. Es justo el camino que el dueño
            // nombró: *«desde el perfil del cliente marcado»*.
            variant={conCliente && debeAvisar ? "destructive" : undefined}
            disabled={guardando}
            onClick={() => {
              if (conCliente) void guardar();
              else onContinuar();
            }}
          >
            {/* Every currency set aside: «Apartar» / «Separar», the frame's own button, and it says
                that nothing is sold yet. Some sold and some set aside: «Finalizar», which is ours
                -- no frame draws the mixed case. Without a client the next step is choosing one. */}
            {guardando
              ? "Guardando…"
              : conCliente
                ? layaway && cuentas.length > 0 && cuentas.every((c) => esApartada(c.currency))
                  ? layaway.words.verb
                  : "Finalizar"
                : "Continuar"}
          </Button>
        ) : (
          // EN GRIS Y NO EN ROJO: no hay nada mal, solo queda trabajo por
          // hacer. El rojo de antes tenía sentido como respuesta a un intento
          // fallido; permanente, sería una pantalla que riñe desde que se abre.
          <p className="text-center text-sm text-muted-foreground">
            {textoFaltaRegistrar(sinRegistrar)}
          </p>
        )}
      </StickyActions>

    </div>
  );
}

// ── EL ÚLTIMO PASO: A QUIÉN SE LE REGISTRA ESTA VENTA ──────────────────
//
// Frame `1393:11611`. Es una pantalla COMBINADA: el buscador arriba para
// quien ya existe, y debajo el alta entera para quien no. No son dos
// caminos que el tendero elija de antemano — escribe el nombre, y si sale en
// la lista lo toca, y si no, sigue rellenando.
//
// Solo existe entrando por «Fiado o venta» de la hoja de Registrar, que es la
// única puerta que no trae cliente. Reglas del dueño, 2026-10-18:
//
//   · Si quedó algo debiendo, elegir o registrar cliente es OBLIGATORIO: un
//     fiado sin dueño no se puede cobrar después, y la base lo rechaza igual
//     (`sales.client_id` es `not null`, y la RLS de `movements` deriva el
//     dueño a través del cliente).
//   · Si todo se cobró de contado es OPCIONAL: la venta se va al mostrador.
//
// EL RÓTULO DEL BOTÓN DICE LA CONSECUENCIA, elegido por el dueño el
// 2026-10-18 entre tres propuestas: «Finalizar sin cliente» con todo vacío,
// «Finalizar» en cuanto hay un nombre escrito, y «Finalizar · Nombre» con uno
// elegido. Lo que gana sobre un «Finalizar» fijo es que un nombre a medio
// escribir ya no se puede descartar sin querer: en cuanto hay algo en el
// campo, el botón deja de ofrecer saltarlo.
function PasoCliente({
  clientes,
  cliente,
  onElegirCliente,
  obligatorio,
  ownerCountry,
  aceptaAvisos,
  ledger,
  duplicado,
  guardando,
  error,
  debeAvisar,
  onFinalizar,
  onUsarExistente,
  onEditarFormulario,
  apartado = null,
  query,
  setQuery,
}: {
  // THE SEARCH BOX LIVES IN THE PARENT'S HEADER since 2026-12-17 (owner: «el search "Buscar
  // cliente" pásalo al header al lado de la flecha igual que buscar producto»); the results and
  // what picking one does stay here.
  query: string;
  setQuery: (texto: string) => void;
  // CT-186, frame 1b: a layaway is being set aside. The client is mandatory and the card says
  // what is left to collect.
  apartado?: { words: LayawayWords; falta: string } | null;
  clientes: Cliente[];
  cliente: Elegido | null;
  onElegirCliente: (c: Elegido | null) => void;
  obligatorio: boolean;
  ownerCountry: OwnerCountry | null;
  // `null` mientras no se sabe — la consulta no ha vuelto. Decide si se pinta
  // la casilla del permiso o la frase de que ya los recibe.
  aceptaAvisos: boolean | null;
  ledger: LedgerDisplay | null;
  // El cliente que ya lleva la cédula tecleada, si el servidor lo rechazó.
  duplicado: { id: string; name: string } | null;
  guardando: boolean;
  error: string | null;
  // El segundo argumento es la casilla del permiso para un cliente que YA
  // existe: el alta lo manda dentro de su `FormData`, pero aquí no hay
  // formulario que enviar.
  // `true` cuando el cliente elegido está marcado como mala paga Y la venta
  // deja algo debiendo. Pinta de rojo el botón que cierra; el diálogo lo abre
  // `guardar`, que es por donde pasan los cuatro botones de este paso.
  debeAvisar: boolean;
  onFinalizar: (form: HTMLFormElement | null, permiso: boolean) => void;
  // GUARDA LA VENTA EN EL CLIENTE QUE YA EXISTE, sin crear nada y sin tocar su
  // ficha. Ver el comentario de los dos botones.
  onUsarExistente: (c: { id: string; name: string }) => void;
  onEditarFormulario: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [nombre, setNombre] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [acepta, setAcepta] = useState(false);
  // EL NÚMERO QUE YA TIENE PERMISO. La misma comprobación que la tarjeta del
  // cliente ya elegido hace más arriba con `aceptaAvisos` — aquí no se puede
  // preguntar por ficha porque todavía no existe, así que se pregunta por el
  // teléfono que se está tecleando.
  const [whatsappAlta, setWhatsappAlta] = useState("");
  const permisoAlta = usePermisoDelNumero(whatsappAlta);
  // EL CLIENTE QUE YA LLEVA ESA CÉDULA, cuando el servidor lo rechaza. Lo
  // devuelve `registrarCliente` con el error, así que no hace falta una
  // consulta propia: la misma comprobación que para el alta es la que avisa.
  const [verCuenta, setVerCuenta] = useState(false);

  // SE FILTRA EN EL NAVEGADOR y no con una consulta por cada letra: la lista
  // llega entera con la pantalla, y es la misma que alimenta el buscador de
  // «agregar movimiento» de Inicio.
  //
  // CON EL CAMPO VACÍO NO SE LISTA A NADIE, al revés que en el paso 1 de
  // antes: aquí debajo hay un formulario entero, y veinte filas de clientes
  // empujándolo fuera de la pantalla convertirían el alta en algo que hay que
  // buscar. Las coincidencias aparecen al escribir.
  const texto = foldForSearch(query.trim());
  const encontrados = texto === "" ? [] : clientes.filter((c) => foldForSearch(c.name).includes(texto));
  useSearchEvent("sale_client", query, encontrados.length);

  // FRAME 1b'S GREY NOTE (`2424:24964`), above the search on both branches: the button cannot
  // skip the client, and this says why before anyone wonders where «Finalizar sin cliente» went.
  // Frame 1b's line under the card about the T1/T3/T4 messages is stage 7's, left out until
  // those templates exist.
  const avisoApartado = apartado ? (
    <p className="rounded-lg bg-muted p-3 text-sm">
      Un {apartado.words.lower} necesita un cliente: no se puede {apartado.words.verb.toLowerCase()} a Mostrador.
    </p>
  ) : null;

  // ── YA ELEGIDO ──────────────────────────────────────────────────────
  //
  // LA MISMA TARJETA QUE LA LISTA DE CLIENTES, por decisión del dueño el
  // 2026-10-18 y no por ahorrar trabajo: ahí el tendero ya aprendió que la
  // pestaña de color es el estado y que debajo del nombre va la cédula.
  // Dibujar otra cosa aquí le pediría aprenderlo dos veces, y el día que la
  // de Clientes cambie —como cambió entera el 2026-10-04— esta se quedaría
  // vieja sin que nadie lo note.
  //
  // Y EL BUSCADOR SE QUEDA EN PANTALLA, también del frame: elegir mal es un
  // toque, y teniendo el buscador delante se corrige sin tener que descubrir
  // antes cómo se deshace.
  if (cliente) {
    const fila = clientes.find((c) => c.client_id === cliente.id) ?? null;
    // `CT-137`, un libro a la vez, igual que la lista de la que sale este
    // cliente. Es la tarjeta que el tendero tiene delante justo antes de
    // fiarle, así que es el último sitio donde conviene un chip más suave que
    // el de su ficha.
    const { status, currency, overdueCount } = fila
      ? estadoDeCliente({
          fila,
          saldos: { cop: fila.balance, usd: fila.balance_usd, eur: fila.balance_eur },
          // Como antes de `CT-137`: esta pantalla juzgaba por `fila.balance`,
          // y eso es lo que sigue haciendo si la `146` no está corrida.
          saldoCombinado: fila.balance,
          dosLibros: ledger !== null,
        })
      : { status: "sin_deuda" as const, currency: null, overdueCount: null };

    return (
      <div className="flex flex-1 flex-col gap-4">
        {avisoApartado}

        {/* EL BUSCADOR SIGUE BUSCANDO CON UN CLIENTE YA ELEGIDO, y elegir otro
            lo CAMBIA. Petición del dueño el 2026-10-18.

            Antes el campo se quedaba en pantalla —eso ya lo pedía el frame—
            pero no dibujaba resultados: escribir no hacía nada. Un campo que
            acepta letras y no contesta se lee como roto, y la única forma de
            cambiar de cliente era el botón de la papelera, que no se parece a
            «me equivoqué de persona».

            LA LISTA VA ENTRE EL CAMPO Y LA TARJETA, no debajo: así se ve la
            relación entre lo que se escribe y lo que va a sustituir a lo que
            hay. */}
        <ClientResultList
          results={encontrados
            .filter((c) => c.client_id !== cliente.id)
            .map((c) => ({
              id: c.client_id,
              name: c.name,
              documentId: c.document_id,
              documentType: c.document_type ?? null,
            }))}
          onSelect={(id) => {
            const c = encontrados.find((x) => x.client_id === id);
            if (!c) return;
            onElegirCliente({
              id: c.client_id,
              name: c.name,
              esMostrador: false,
              marcada: c.is_flagged === true,
            });
            // El campo se vacía al cambiar: la lista ya cumplió, y dejarla
            // abierta encima de la tarjeta nueva tapa justo lo que se acaba de
            // elegir.
            setQuery("");
          }}
        />

        <div className={clientCardShell(status)}>
          <div className={cn(CLIENT_CARD_INNER, "flex flex-col gap-1.5 px-4 py-2")}>
            <div className="flex items-start gap-1.5">
              {fila ? (
                <ClientCardBody
                  name={fila.name}
                  documentId={fila.document_id}
                    documentType={fila.document_type}
                  status={status}
                  overdueCount={overdueCount}
                  monedaDelEstado={currency}
                  isFlagged={fila.is_flagged}
                  balance={fila.balance}
                  balanceUsd={fila.balance_usd}
                  balanceEur={fila.balance_eur}
                  ledger={ledger}
                  // Esta tarjeta no se toca: lo que hay a su lado es la
                  // papelera, y la flecha prometía abrir una ficha que desde
                  // aquí no se puede abrir sin perder la venta.
                  conFlecha={false}
                />
              ) : (
                // UN CLIENTE RECIÉN CREADO EN ESTA MISMA PANTALLA no está en
                // la lista, que llegó con el servidor. Se enseña su nombre y ya
                // — inventarle un estado sería afirmar que no debe nada antes
                // de que la venta se guarde.
                <span className="min-w-0 flex-1 truncate text-lg font-medium">{cliente.name}</span>
              )}
              <Button
                type="button"
                variant="destructive"
                size="icon"
                className="size-10 shrink-0"
                aria-label={`Quitar a ${cliente.name} de esta venta`}
                onClick={() => onElegirCliente(null)}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </div>

            {/* Frame 1b (`2424:24976`): what the client still has to pay to take it home. */}
            {apartado ? <p className="text-sm">Falta para retirar: {apartado.falta}</p> : null}

            {/* ── EL PERMISO DE WHATSAPP, DENTRO DE LA TARJETA ──────────
                La casilla SOLO si este cliente no tiene los avisos activados;
                si ya los tiene, una frase y nada que tocar. Es del frame, y
                además es lo correcto: volver a pedir un permiso que ya está
                dado invita a desmarcarlo sin querer, y aquí desmarcar no
                significa «retirar el permiso» — significa «no lo guardo esta
                vez», que no es lo que el tendero leería.

                MIENTRAS NO SE SABE no se pinta ninguna de las dos: `delCliente`
                llega `null` hasta que vuelve la consulta, y enseñar la casilla
                a alguien que ya aceptó, aunque sea medio segundo, es ofrecerle
                deshacer algo por error. */}
            {aceptaAvisos === true ? (
              <p className="rounded-lg border bg-accent p-2.5 text-xs leading-4 text-muted-foreground">
                {cliente.name} ya recibe notificaciones de abono y cobro por WhatsApp.
              </p>
            ) : aceptaAvisos === false ? (
              <ConsentCheckboxRow checked={acepta} onCheckedChange={setAcepta}>
                {textoPermisoDeclarado(cliente.name)}
              </ConsentCheckboxRow>
            ) : null}
          </div>
        </div>

        {/* AQUÍ EL ERROR VA SOLO, SIN EL ENLACE «Ver cliente.». Con un
            cliente ya elegido no se llama a `registrarCliente`, así que no
            puede haber choque de cédula: lo que llegue aquí es un fallo al
            guardar la venta. Un enlace a «ver al duplicado» sería un control
            que nunca se enciende. */}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        {/* SE LE OLVIDÓ LA BARRA A ESTA RAMA. El 2026-10-18 se pasaron a
            `StickyActions` los botones del flujo, y esta —la del cliente ya
            elegido— se quedó con el suyo al final de la columna: el mismo
            fallo de dos ramas que hacen lo mismo y solo una entera que ya
            costó el buscador sin vaciar, en este mismo componente y el mismo
            día. */}
        <StickyActions>
          <Button
            type="button"
            className="h-10 w-full"
            variant={debeAvisar ? "destructive" : undefined}
            disabled={guardando}
            onClick={() => onFinalizar(null, acepta)}
          >
            {guardando ? "Guardando…" : `Finalizar · ${cliente.name}`}
          </Button>
        </StickyActions>
      </div>
    );
  }

  const hayNombre = nombre.trim() !== "";

  return (
    <div className="flex flex-1 flex-col gap-4">
      {avisoApartado}

      {/* EL MISMO DESPLEGABLE QUE EL BUSCADOR DEL INICIO, a petición del dueño
          el 2026-10-18. Tenía una lista propia: nombre y una flecha, sin
          documento.

          LO QUE FALTABA ERA EL DOCUMENTO, y no es un adorno: dos clientes que
          se llaman igual son corrientes en una bodega —hermanos, padre e
          hijo— y el nombre solo no los distingue. Esa es justo la pantalla
          donde elegir mal pone una deuda en la cuenta equivocada.

          `ClientResultList` ya existía y lo montan el buscador de Inicio y el
          diálogo de buscar cliente. Esta era la tercera lista de resultados
          del mismo producto, y la única sin cédula. */}
      <ClientResultList
        results={encontrados.map((c) => ({
          id: c.client_id,
          name: c.name,
          documentId: c.document_id,
          documentType: c.document_type ?? null,
        }))}
        onSelect={(id) => {
          const c = encontrados.find((x) => x.client_id === id);
          if (!c) return;
          onElegirCliente({
            id: c.client_id,
            name: c.name,
            esMostrador: false,
            marcada: c.is_flagged === true,
          });
          // EL BUSCADOR SE VACÍA, igual que al cambiar de cliente más abajo.
          //
          // SE OLVIDÓ EN ESTA RAMA Y SOLO EN ESTA, que es por qué el dueño lo
          // vio «una sola vez»: la PRIMERA elección dejaba el texto escrito,
          // así que al redibujarse la pantalla con el cliente puesto la lista
          // salía otra vez —ahora sin él— encima de su propia tarjeta. De la
          // segunda en adelante ya se limpiaba.
          //
          // Dos ramas que hacen lo mismo y solo una lo hacía entero: por eso
          // el `setQuery("")` va pegado a cada `onElegirCliente` y no dentro
          // de él, donde sería invisible desde aquí.
          setQuery("");
        }}
      />

      {/* EL ALTA, DEBAJO DEL BUSCADOR Y SIEMPRE A LA VISTA. Es el mismo
          formulario de `/clients/nuevo` y los mismos campos — pero NO se
          reutiliza aquel componente, porque aquel navega a la ficha del
          cliente al guardar y aquí lo que sigue es cobrar la venta. Lo que sí
          se comparte es lo que importa: los campos mandan los mismos nombres y
          los recibe `registrarCliente`, la misma acción. */}
      {/* `onChange` EN EL FORM Y NO EN CADA CAMPO: el evento burbujea, así
          que un solo manejador cubre el nombre, el tipo de documento, el
          número, el teléfono y la dirección — y cubrirá lo que se añada
          mañana sin que nadie se acuerde de engancharlo. Ese olvido es
          exactamente la clase de fallo que esto viene a cerrar. */}
      <form ref={formRef} className="flex flex-col gap-4" onChange={onEditarFormulario}>
        <input type="hidden" name={CONSENT_SHOWN_FIELD} value="1" />
        {acepta ? <input type="hidden" name={CONSENT_FIELD} value="1" /> : null}

        <div className="flex flex-col gap-1">
          <Label htmlFor="venta-nombre">Nombre del cliente</Label>
          <Input
            id="venta-nombre"
            name="name"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="Escribe nombres y apellidos"
            autoComplete="off"
          />
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="venta-documento">Documento</Label>
          <DocumentIdInput
            id="venta-documento"
            country={ownerCountry}
            value={documentId}
            onChange={setDocumentId}
          />
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="venta-whatsapp">WhatsApp (opcional)</Label>
          {/* EL PREFIJO ARRANCA EN EL PAÍS DEL NEGOCIO. Sin esto el selector se
              queda en su primera opción —Colombia, +57— y un tendero
              venezolano guarda a todos sus clientes con un prefijo que no es el
              suyo; pasó en la pantalla de alta y lo vio el dueño. */}
          <WhatsappInput
            id="venta-whatsapp"
            name="whatsapp"
            preferredDialCode={ownerCountry ? OWNER_COUNTRY_DIAL_CODE[ownerCountry] : undefined}
            onValueChange={setWhatsappAlta}
          />
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="venta-correo">Correo (opcional)</Label>
          {/* Owner's request of 2026-12-11, migration 263. Uncontrolled like the address: it
              travels in this form's FormData to `registrarCliente`, which validates it. */}
          <Input
            id="venta-correo"
            name="email"
            inputMode="email"
            placeholder="Escribe correo"
            maxLength={254}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="venta-direccion">Dirección (opcional)</Label>
          <Input
            id="venta-direccion"
            name="address"
            placeholder="Escribe dirección"
            autoComplete="off"
          />
        </div>

        {/* EL PERMISO DE WHATSAPP (MS-34). La frase se genera con
            `textoPermisoDeclarado`, LA MISMA función con la que el servidor la
            guarda: esa cadena es la evidencia ante Meta, y dos textos distintos
            —uno en pantalla y otro en la base— la convertirían en una
            reconstrucción en vez de una prueba. */}
        {permisoAlta?.granted ? (
          <AvisoNumeroYaAcepta clientName={permisoAlta.clientName} />
        ) : (
          <ConsentCheckboxRow checked={acepta} onCheckedChange={setAcepta}>
            {textoPermisoDeclarado(nombre)}
          </ConsentCheckboxRow>
        )}
      </form>

      {/* EL ERROR Y SU ENLACE, en una línea, del mockup del dueño del
          2026-10-18. Aquí «Ver cliente.» ABRE LA HOJA y no navega: la venta
          vive en memoria y salir de esta pantalla la tira entera. */}
      {error ? (
        <p className="text-sm text-destructive">
          {error}
          {duplicado ? (
            <>
              {" "}
              <button
                type="button"
                onClick={() => setVerCuenta(true)}
                className="font-medium text-foreground underline underline-offset-2"
              >
                Ver cliente.
              </button>
            </>
          ) : null}
        </p>
      ) : null}

      {/* ── LA CÉDULA YA ES DE ALGUIEN: DOS FORMAS DE SEGUIR ───────
          Del mockup del dueño del 2026-10-18, y el cambio no es de rótulos.

          · «Registrar a cuenta SEPARADA» (outlined) crea un cliente nuevo con
            el mismo documento y le carga la venta. Es lo que el botón negro
            hacía antes, movido al lado menos probable.
          · «Registrar a cuenta EXISTENTE» (relleno) guarda la venta en el
            cliente que ya estaba. ESTO ES NUEVO: hasta hoy no había forma de
            decir «sí, es él» sin salir de la pantalla y perder la venta.

          LO TECLEADO SE DESCARTA en el segundo caso —decisión del dueño,
          preguntada antes de construir—: el nombre y el teléfono se
          escribieron para crear a alguien que resultó existir, y pisarle la
          ficha a un cliente con datos escritos deprisa en mitad de un cobro es
          la clase de pérdida que nadie reporta. Nada de su ficha cambia.

          Y GUARDA EN EL ACTO, también su decisión: el rótulo dice «registrar»
          y lo hace. La tarjeta del cliente no llega a verse, que es el precio
          — por eso el enlace «Ver cliente.» de arriba y el botón de dentro de
          la hoja existen: para mirar ANTES de decidir. */}
      <StickyActions>
        {duplicado ? (
          <Button
            type="button"
            variant="outline"
            className="h-10 w-full"
            disabled={guardando}
            onClick={() => onFinalizar(formRef.current, acepta)}
          >
            {guardando ? "Guardando…" : "Registrar a cuenta separada"}
          </Button>
        ) : null}
        <Button
          type="button"
          className="h-10 w-full"
          variant={debeAvisar ? "destructive" : undefined}
          disabled={guardando || (obligatorio && !hayNombre && !duplicado)}
          onClick={() => {
            if (duplicado) onUsarExistente(duplicado);
            else onFinalizar(hayNombre ? formRef.current : null, acepta);
          }}
        >
          {guardando
            ? "Guardando…"
            : duplicado
              ? "Registrar a cuenta existente"
              : hayNombre
                ? "Finalizar"
                : obligatorio
                  ? "Escribe o elige un cliente"
                  : "Finalizar sin cliente"}
        </Button>
      </StickyActions>

      {duplicado && verCuenta ? (
        <ClientAccountSheet
          open
          onOpenChange={(abierto: boolean) => !abierto && setVerCuenta(false)}
          clientId={duplicado.id}
          clientName={duplicado.name}
          ledger={ledger}
          guardando={guardando}
          onUsarEstaCuenta={() => onUsarExistente(duplicado)}
        />
      ) : null}
    </div>
  );
}


// THE PAYMENT SHEET LIVED HERE (`PagoSheet`) until 2026-12-11: the fields of `PagoCampos`, or of
// `LayawayPaymentFields`, inside a bottom sheet titled «Registrar pago». The owner had it made a
// screen of the flow; see «REGISTRAR PAGO IS A SCREEN» in `PasoPago`.

// ── WHAT THE PAY STEP NEEDS FOR A LAYAWAY (CT-186) ────────────────────────
type LayawayEnPago = {
  words: LayawayWords;
  // Every currency of the sale, as a layaway would add it up.
  totalesTodos: LayawayTotal[];
  // The currencies set aside so far (owner's decision of 2026-12-04, «por moneda»).
  monedas: PriceCurrency[];
  today: string;
  draft: LayawayDraft | null;
  onGuardar: (draft: LayawayDraft, monedas: PriceCurrency[]) => void;
  onQuitarMoneda: (currency: PriceCurrency) => void;
};

// At the currency's precision: three decimals for dollars and euros (owner's decision of 2026-12-17).
const r2 = (n: number, currency: PriceCurrency, usdEur: UsdEurDecimals) => roundMoney(n, currency, usdEur);

// THE LAYAWAY WITHOUT ONE OF ITS CURRENCIES, when the shopkeeper registers a sale payment for it
// instead. What belonged to that currency goes with it: its «Otro monto» retention, and the
// initial payment if it was paid into that currency -- that money is now the sale's payment the
// shopkeeper just typed, and keeping it would count it twice. The other currencies' cards then
// show no «Abono inicial», which is how the shopkeeper sees that it went.
function sinMoneda(draft: LayawayDraft, c: PriceCurrency): LayawayDraft {
  return {
    ...draft,
    abono: draft.abono?.currency === c ? null : draft.abono,
    retencion:
      draft.retencion.tipo === "montos"
        ? { ...draft.retencion, montos: draft.retencion.montos.filter((m) => m.currency !== c) }
        : draft.retencion,
  };
}

// «Falta para retirar: $40,00 y €15,00», for step 4's client card (frame 1b). What is left per
// currency after the initial payment, which goes to one currency only.
function faltaParaRetirar(draft: LayawayDraft, totales: LayawayTotal[], usdEur: UsdEurDecimals): string {
  const partes = totales.map((t) =>
    formatPriceAmount(r2(t.amount - (draft.abono?.currency === t.currency ? draft.abono.amount : 0), t.currency, usdEur), t.currency, usdEur),
  );
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : (partes[0] ?? "");
}

// ── A CURRENCY'S CARD WITH A LAYAWAY DRAFTED ──────────────────────────────
//
// NO FRAME DRAWS THIS CARD. Frame 1 is the sheet and 1b the client step; what step 3 looks like
// once the sheet closes is ours, flagged to the owner in the stage-3 report. It says what was
// agreed, so nobody presses «Apartar» on terms he cannot see: the total (struck when a discount
// reaches the layaway), the deadline and installments, the initial payment in this currency, and
// what is left to collect it. Every amount carries its percentage of the total, the owner's rule
// of 2026-12-03 («En el apartado, todo monto va con su porcentaje»).
function TarjetaDeApartado({
  total,
  draft,
  words,
  today,
  rates,
  bsTecleados = null,
  onAbrir,
}: {
  total: LayawayTotal;
  draft: LayawayDraft;
  words: LayawayWords;
  today: string;
  rates: BolivarRates | null;
  // The bolívares typed for this total (a sale with no product, 2026-12-17), shown as typed.
  bsTecleados?: number | null;
  onAbrir: () => void;
}) {
  const usdEur = useUsdEurDecimals();
  const c = total.currency;
  const abono = draft.abono?.currency === c ? draft.abono : null;
  const falta = r2(total.amount - (abono?.amount ?? 0), c, usdEur);
  const bs = rates && (c === "USD" || c === "EUR") ? total.amount * (c === "EUR" ? rates.eur : rates.usd) : null;
  const limite = addDays(today, draft.plazoDias);
  const conAnio = limite.slice(0, 4) !== today.slice(0, 4);
  return (
    <div className="flex flex-col justify-center rounded-[10px] border px-4 py-2">
      <div className="flex items-center justify-between gap-3 py-2">
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
          <span className="text-sm">Total en {NOMBRE[c] ?? c}</span>
          <span className="flex items-center gap-1">
            <CurrencyFlagIcon currency={c} className="size-4 shrink-0" />
            <PromoPrice before={total.listTotal > total.amount + moneyTolerance(c) ? formatPriceAmount(total.listTotal, c, usdEur) : null}>
              <span className="text-base font-semibold tabular-nums">{formatPriceAmount(total.amount, c, usdEur)}</span>
            </PromoPrice>
          </span>
          {bsTecleados != null ? (
            <span className="pl-5 text-xs tabular-nums text-muted-foreground">{formatBs(bsTecleados)}</span>
          ) : bs != null ? (
            <span className="pl-5 text-xs tabular-nums text-muted-foreground">{conHoy(formatPriceAmount(bs, "VES", usdEur))}</span>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-10 shrink-0"
          aria-label={`Cambiar el ${words.lower}`}
          onClick={onAbrir}
        >
          <ChevronRight className="size-5" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex items-center justify-between gap-2 border-t py-2 text-xs">
        <span className="flex items-center gap-1.5">
          <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
          {words.noun}
        </span>
        <span className="text-right">
          Hasta el {dayLabel(limite, conAnio)} · {draft.cuotas > 1 ? `${draft.cuotas} cuotas` : "pago único"}
        </span>
      </div>

      {abono ? (
        <div className="flex items-start justify-between gap-2 border-t py-2">
          <span className="text-xs">Abono inicial</span>
          <span className="flex shrink-0 flex-col items-end gap-0.5">
            {/* THE TYPED FIGURE, as everywhere: Bs. 1.000 typed is never shown back as
                Bs. 1.003,02 (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL TENDERO»). */}
            <span className="flex items-center gap-1 text-sm font-semibold tabular-nums text-money-in">
              {abono.entryCurrency === "VES" ? formatBs(abono.entryAmount) : formatPriceAmount(abono.entryAmount, c, usdEur)}
              <CurrencyFlagIcon currency={abono.entryCurrency === "VES" ? "VES" : c} className="size-4 shrink-0" />
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {abono.entryCurrency === "VES" ? `${formatPriceAmount(abono.amount, c, usdEur)} · ` : ""}
              {percentLabel(abono.amount, total.amount)} del total
            </span>
          </span>
        </div>
      ) : null}

      <div className="flex items-start justify-between gap-2 border-t pt-3 pb-1">
        <span className="text-base font-semibold">Falta para retirar</span>
        <span className="flex flex-col items-end gap-0.5">
          <span className="text-base font-semibold tabular-nums">{formatPriceAmount(falta, c, usdEur)}</span>
          <span className="text-xs tabular-nums text-muted-foreground">
            {percentLabel(falta, total.amount)} del total
          </span>
        </span>
      </div>
    </div>
  );
}

// EL AVISO DE «TE FALTA REGISTRAR», propuesto el 2026-10-18 a petición del
// dueño: «al seleccionar el botón se debe mostrar mensaje de support texto de
// error mencionando que se deben pagar los saldos de las monedas
// correspondientes».
//
// NOMBRA LAS MONEDAS QUE FALTAN, no dice «faltan monedas»: la pantalla puede
// tener dos tarjetas y un aviso genérico obligaría a mirarlas una por una para
// descubrir cuál. Y dice QUÉ HACER —tocar «Pagar»— y que fiar también cuenta
// como registrar, porque la queja natural al leerlo es «pero si no me lo va a
// pagar hoy».
//
// Tono in-app: neutro y sin jerga. Es la pantalla del dinero.
function listaDeMonedas(monedas: readonly PriceCurrency[]): string {
  const nombres = monedas.map((c) => NOMBRE[c] ?? c);
  return nombres.length > 1 ? `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}` : (nombres[0] ?? "");
}

function textoFaltaRegistrar(monedas: PriceCurrency[]): string {
  const lista = listaDeMonedas(monedas);
  return monedas.length > 1
    ? `Falta registrar el pago en ${lista}. Toca «Pagar» en cada una y di si fue de contado o fiado.`
    : `Falta registrar el pago en ${lista}. Toca «Pagar» en esa tarjeta y di si fue de contado o fiado.`;
}


// UNA LÍNEA MÁS, O UNA UNIDAD MÁS DE LA MISMA. La identidad de una línea es
// el producto Y SU MONEDA: el mismo producto cobrado en dólares y en euros
// son dos líneas, que es justo lo que el carrito del sitemap dibuja con dos
// banderas distintas.
function agregar(lineas: LineaVenta[], nueva: LineaVenta): LineaVenta[] {
  const i = lineas.findIndex((l) => l.productId === nueva.productId && l.currency === nueva.currency);
  if (i === -1) return [...lineas, nueva];
  return lineas.map((l, j) => (j === i ? { ...l, quantity: l.quantity + nueva.quantity } : l));
}

// UN TOTAL POR MONEDA, nunca uno solo. Sumar dólares con euros exigiría una
// tasa, y el resultado sería un número que el tendero no puede cobrar: el
// cliente paga en cada moneda lo suyo. Es la misma forma que tiene la
// pantalla de Pago del sitemap.
//
// CT-184 (migration 232): each currency carries its total de contado (`amount`) and a fiado
// (`amountCredit`) -- they differ when the promotion holds for one payment kind only --, the
// total before any discount (`listTotal`, struck on the card) and what the pay sheet needs
// to say why the total changes (`aviso`).
function totalesPorMoneda(
  lineas: LineaVenta[],
  rates: BolivarRates | null,
  promocion: OwnerPromotion | null, usdEur: UsdEurDecimals,
): {
  currency: PriceCurrency;
  amount: number;
  amountCredit: number;
  // CT-186 (migration 238): what the cart adds up to if it is set aside as a layaway. The
  // discount only when the promotion reaches «Ventas en apartado», the rule `crearApartado`
  // applies through `resolverLineasDeVenta` when saving.
  amountLayaway: number;
  listTotal: number;
  aviso: { pcts: number[]; nombres: string[] } | null;
  // 2026-12-27 (owner: «Avisar en pantalla»): the lines whose discount holds de contado or a fiado
  // but not in a layaway, so the layaway says why its total is higher. And every discounted
  // line's %, for the «−X%» chip beside a struck footer total (`totalPercentOff`).
  avisoLayaway: { pcts: number[]; nombres: string[] } | null;
  pcts: number[];
}[] {
  const porMoneda = new Map<
    PriceCurrency,
    {
      cash: number;
      credit: number;
      layaway: number;
      list: number;
      pcts: number[];
      nombres: string[];
      fueraPcts: number[];
      fueraNombres: string[];
      todosPcts: number[];
    }
  >();
  for (const l of lineas) {
    const p = precioDeLinea(l, rates, promocion, usdEur);
    if (!p) continue;
    const acc = porMoneda.get(l.currency) ?? {
      cash: 0,
      credit: 0,
      layaway: 0,
      list: 0,
      pcts: [],
      nombres: [],
      fueraPcts: [],
      fueraNombres: [],
      todosPcts: [],
    };
    const lista = p.listPrice ?? p.unitPrice;
    acc.cash += l.quantity * (p.cash ? p.unitPrice : lista);
    acc.credit += l.quantity * (p.credit ? p.unitPrice : lista);
    acc.layaway += l.quantity * (p.layaway ? p.unitPrice : lista);
    acc.list += l.quantity * lista;
    if (p.percent && (!p.cash || !p.credit)) {
      acc.pcts.push(p.percent);
      acc.nombres.push(l.name);
    }
    if (p.percent && !p.layaway && (p.cash || p.credit)) {
      acc.fueraPcts.push(p.percent);
      acc.fueraNombres.push(l.name);
    }
    if (p.percent) acc.todosPcts.push(p.percent);
    porMoneda.set(l.currency, acc);
  }
  return [...porMoneda.entries()].map(([currency, a]) => ({
    currency,
    // Each total at its currency's precision (two or three in $ and €, as the business chose).
    amount: roundMoney(a.cash, currency, usdEur),
    amountCredit: roundMoney(a.credit, currency, usdEur),
    amountLayaway: roundMoney(a.layaway, currency, usdEur),
    listTotal: roundMoney(a.list, currency, usdEur),
    aviso: a.nombres.length > 0 ? { pcts: a.pcts, nombres: a.nombres } : null,
    avisoLayaway: a.fueraNombres.length > 0 ? { pcts: a.fueraPcts, nombres: a.fueraNombres } : null,
    pcts: a.todosPcts,
  }));
}

// A CART LINE'S PRICE TODAY, with the promotion through the SALE channels: the tier by the
// quantity, the price in the line's currency, and the discount when the product is in the
// active promotion. The same functions `registrarVenta` uses. Null without a price.
function precioDeLinea(
  l: LineaVenta,
  rates: BolivarRates | null,
  promocion: OwnerPromotion | null, usdEur: UsdEurDecimals,
): ReturnType<typeof priceToday> | null {
  const escalon = escalonParaCantidad(l.producto, l.quantity);
  const bloque = escalon === "wholesale" ? l.producto.wholesale : l.producto.retail;
  const lista = precioEnMoneda(bloque, l.currency, rates, usdEur);
  if (lista == null) return null;
  // Below the minimum there is no tier; the price shown is the retail block's, as before.
  return priceToday(promocion, "sale", l.productId, escalon ?? "retail", lista, l.currency, usdEur);
}

/** One screen of the sale flow, as the browser history holds it: the step, and inside «Pago» the
 * currency whose «Registrar pago» is open. */
type Posicion = { paso: 1 | 2 | 3 | 4; cobrando: PriceCurrency | null };

function mismaPosicion(a: Posicion, b: Posicion): boolean {
  return a.paso === b.paso && a.cobrando === b.cobrando;
}
