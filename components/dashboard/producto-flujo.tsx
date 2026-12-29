"use client";

import { moneyDecimals, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { track } from "@/lib/mixpanel";
import { conHoy } from "@/lib/exchange-rate/format";
import { newFlowId } from "@/lib/analytics/flow-client";
import { useEffect, useRef, useState, useTransition, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { finishFlow } from "@/lib/navigation/finished-flows";
import { Loader2, Minus, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SupplierField } from "@/components/dashboard/supplier-field";
import { CategoryField, type CategoriaConConteo } from "@/components/dashboard/category-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  formatAmountForInput,
  formatPercent,
  formatPriceAmount,
  marginFromPrice,
  mismoNumero,
  parseAmount,
  parseMoneyInput,
  parseTypedAmount,
  priceFromCost,
  priceIn,
  type BolivarRates,
  type CostCurrency,
  type PriceCurrency,
  type PriceTier,
} from "@/lib/products/price";
import { useGroupedAmount } from "@/hooks/use-grouped-amount";
import { MARGIN_PRESETS } from "@/lib/products/options";
import {
  estaDesvinculada,
  margenesPorMoneda,
  precioDelMargen,
  preciosDelBloque,
  textoDeMargenes,
  type MargenDeMoneda,
} from "@/lib/products/margin-price";
import { ProductPhotosInput } from "@/components/dashboard/product-photos-input";
import { isPhotoHiddenFromCustomer, photosInOrder } from "@/lib/products/photos";
import { HiddenProductPhoto } from "@/components/dashboard/hidden-product-photo";
import { Checkbox } from "@/components/ui/checkbox";
import { TarjetaDePublicacion } from "@/components/dashboard/product-detail-rows";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { PRODUCT_PHOTO_BOX, ProductPhoto } from "@/components/product-photo";
import { DuplicateProductNameDialog } from "@/components/dashboard/duplicate-product-name-dialog";
import { BelowCostDialog } from "@/components/dashboard/below-cost-dialog";
import { pricesBelowCost, type BelowCostPrice, type PriceToCheck } from "@/lib/products/below-cost";
import {
  createProduct,
  codigosDelProducto,
  productNameTaken,
  promocionesParaProductoNuevo,
  updateProduct,
  type ProductInput,
} from "@/app/(app)/productos/actions";
import { BarcodeField } from "@/components/barcode/barcode-field";
import { PromoNewProductField } from "@/components/dashboard/promo-new-product-field";
import { changedChoices, groupOf, initialChoices, verifyLine, type NewProductPromo, type NewProductPromoChoice } from "@/lib/promotions/new-product";
import { BolivarHint } from "@/components/dashboard/bolivar-hint";
import { useBarcodeScanner } from "@/components/barcode/scanner-provider";
import type { ProductRow } from "@/lib/products/catalog";
import { CREATE_WITH_AI_LABEL, CREATE_WITH_AI_ROUTE } from "@/lib/products/routes";
import { isFixedByReload } from "@/lib/stale-deployment";
import { ScreenBackRow } from "@/components/dashboard/screen-back-row";
import { DescriptionField } from "@/components/dashboard/description-field";
import { DescriptionText } from "@/components/description-text";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { StickyActions } from "@/components/dashboard/sticky-actions";
import { useCreateWithAi } from "@/components/ai-products/create-with-ai-provider";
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

const DEFAULT_MARGIN: Record<PriceTier, string> = { retail: "30", wholesale: "15" };

// Las monedas en las que un producto puede llevar precio. VES no está: es la
// moneda en la que el cliente PAGA, y desde el frame 1192:4185 se enseña como
// una línea «Hoy: Bs. …» DEBAJO de cada una, no como una fila propia.
// USDT left on 2026-11-12 (CT-171), owner's decision: «Quita USDT del precio de costo y
// del precio de venta».
const SELLABLE: PriceCurrency[] = ["USD", "EUR"];

// LOS CUATRO PASOS, con los rótulos del frame `1465:18582` tal cual: «1/4
// Información del producto», «2/4 Precio», «3/4 Detalles», «4/4 Verifica».
const ETIQUETA_DEL_PASO = [
  "Información del producto",
  "Precio",
  "Detalles",
  "Verifica",
] as const;

const CURRENCY_LABEL: Record<string, string> = {
  USD: "Dólar",
  EUR: "Euro",
  COP: "Peso",
  VES: "Bolívar",
};

// Los del menú del frame, en plural, que es como se nombra una moneda cuando
// se habla de cuánto costó algo.
const COST_LABEL: Record<string, string> = {
  USD: "Dólares",
  EUR: "Euros",
  COP: "Pesos",
  OTHER: "Otro",
};

// LA FICHA DE PRODUCTO, segun el frame 1192:4185.
//
// ─────────────────────────────────────────────────────────────────────────
// AL DETAL VA PRIMERO
//
// El frame lo invierte respecto a la versión anterior, y tiene sentido: el
// precio al detal es el que el tendero usa cien veces al día; el de mayor es
// el caso particular. La sección de mayor es además la más larga, porque lleva
// debajo «a partir de cantidad».
//
// ─────────────────────────────────────────────────────────────────────────
// O HAY MARGEN, O HAY PRECIOS FIJOS POR MONEDA
//
// El desplegable del margen se inhabilita en cuanto alguna moneda que no sea
// la base lleva un importe a mano, y se recupera volviendo a enlazarlas.
//
// Y SIN COSTO, elegir un margen no calcula nada. En vez de dejarlo pasar en
// silencio, la ficha pinta el campo del costo en rojo y lo dice — es lo que
// pidió el dueño el 2026-10-10, y es mejor que inhabilitar el desplegable,
// porque un control apagado no explica qué falta.
// EL FLUJO DE CUATRO PASOS PARA CREAR O EDITAR UN PRODUCTO.
//
// Encargo del dueño el 2026-10-20: *«actualmente es un popup y es muy
// extenso, lo que afecta la experiencia del usuario»*, con el frame
// `1465:18582`. Y, preguntado, que **editar también** pase a pantallas.
//
// NO HAY CAMPOS NI PATRONES NUEVOS, que fue su condición: el formulario es el
// mismo, repartido. Lo único que no existía es el 4/4, que relee lo tecleado.
// What «Crear con AI» hands the form (see the `prefill` prop). Amounts are numbers, as read.
export type ProductPrefill = {
  name: string | null;
  stock: number | null;
  cost: number | null;
  costCurrency: CostCurrency | null;
  supplier: string | null;
  photoPath: string | null;
  // «Importar excel» (2026-12-18): a file brings these too. Absent from a photo's reading.
  price?: number | null;
  wholesale?: number | null;
  description?: string | null;
  categoryId?: string | null;
};

export function ProductoFlujo({
  product,
  rates,
  defaultCurrency,
  overrides,
  initialCurrencies,
  supplierSuggestions,
  categorias: categoriasIniciales = [],
  lastCostCurrency,
  ownerId,
  extraPhotos = [],
  photoCap,
  initialCodes = [],
  prefill,
  exitHref = "/productos",
  exitLabel = "Volver al catálogo",
  onCreated,
  source = "wizard",
}: {
  // Which door opened it, for the events («Product Created»): `photo` and `excel` are the forms
  // opened from a line that was read.
  // `assistant`: the form opened from the sales chat's «Crear producto» (V6, 2026-12-29).
  source?: "wizard" | "photo" | "excel" | "assistant";
  // «CREAR CON AI» (2026-12-13): a line read from an invoice or a product photo opens this
  // form already filled. Creating only, and every field stays editable: it is a suggestion.
  // A value the reading did not have arrives as null and the field stays EMPTY -- never the
  // form's own default «1» for the quantity, which would read as if the photo said 1.
  prefill?: ProductPrefill;
  // Where the back arrow and a successful save go. The catalogue, unless the form was opened
  // from the «Crear con AI» list, which is where it must come back to (CLAUDE.md, «VOLVER
  // REGRESA A DONDE SE ENTRÓ»).
  exitHref?: string;
  exitLabel?: string;
  // Called with the new product's id after a successful create, before leaving. Waited for when it
  // returns a promise: the assistant's form puts the product in the sale before the chat is drawn
  // again (V6), or the chat would open without it.
  onCreated?: (productId: string | null) => void | Promise<void>;
  // How many photos this business's plan allows per product (migration 235).
  photoCap: number;
  product: ProductRow | null;
  // A code scanned on the Catálogo that is not in the catalogue yet (frames 50 to 53,
  // 2026-11-29): «Crear producto» opens with it already in «Código de barras». Creating only.
  initialCodes?: string[];
  // Photos 2 to 5 of the product being edited (CT-171). Empty when creating.
  extraPhotos?: string[];
  // null para un negocio colombiano: no hay equivalencias que enseñar.
  rates: BolivarRates | null;
  defaultCurrency: PriceCurrency;
  overrides: Record<PriceTier, Partial<Record<PriceCurrency, number>>>;
  // UNA LISTA POR ESCALÓN desde la migración 114, cada una con SU base
  // primera. Antes era una sola para los dos, y por eso quitar una moneda en
  // un bloque la quitaba del otro — lo reportó el dueño el 2026-10-15.
  initialCurrencies: Record<PriceTier, PriceCurrency[]>;
  // Los proveedores que este negocio ya escribió, para el autocompletado.
  // Salen de los productos que la página ya cargó, no de una consulta nueva.
  supplierSuggestions: string[];
  // The business's categories with how many products each has (migration
  // 184). The sheet keeps its own copy so creating, renaming or deleting shows
  // at once.
  categorias?: CategoriaConConteo[];
  // La moneda del costo del ULTIMO producto creado por este negocio, o
  // null si todavia no tiene ninguno. Solo la usa el dialogo de alta: al
  // editar manda la del producto que se esta abriendo.
  lastCostCurrency?: CostCurrency | null;
  ownerId: string;
}) {
  const usdEur = useUsdEurDecimals();
  const router = useRouter();
  const [saving, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // THE TIER WHOSE PRICE WAS MISSING when «Continuar» was tapped: its price fields go red with
  // the notice, and both clear as soon as a price is typed (owner's request of 2026-12-17).
  const [faltaPrecio, setFaltaPrecio] = useState<PriceTier | null>(null);

  // BARCODES (CT-182), only when the business works with them (frame 13 of the scanner
  // flow, approved 2026-11-23). Editing, the product's codes are read first; until they
  // arrive -- or if the read fails -- the field is not shown and the save sends
  // `undefined`, which leaves them untouched. Showing an empty field instead would let a
  // save delete codes the shopkeeper never saw.
  const { enabled: conCodigos } = useBarcodeScanner();
  const [codigos, setCodigos] = useState<string[]>(product == null ? initialCodes : []);
  // CT-184 (frames 35 to 37, approved 2026-11-28): the campaigns on or scheduled, and what the
  // owner chooses for each. Read once on entry; a save sent before it answers goes without
  // choices. EDITING too since 2026-11-29 (frames 38 to 43, owner's request: «al editar un
  // producto en el paso "2/4 Precio" debería poder ver las promociones activas con el checkbox»),
  // starting from what the product is in each campaign today -- this displaces the earlier
  // «an existing product is managed from the promotion», which was our call, not his.
  const [promos, setPromos] = useState<NewProductPromo[]>([]);
  const [promoChoices, setPromoChoices] = useState<NewProductPromoChoice[]>([]);
  useEffect(() => {
    let vivo = true;
    promocionesParaProductoNuevo(product?.id)
      .then((p) => {
        if (!vivo) return;
        setPromos(p);
        setPromoChoices(initialChoices(p));
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [product]);
  const [codigosListos, setCodigosListos] = useState(product == null);
  useEffect(() => {
    if (!conCodigos || product == null) return;
    let vivo = true;
    codigosDelProducto(product.id)
      .then((r) => {
        if (!vivo || r === null) return;
        setCodigos(r);
        setCodigosListos(true);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [conCodigos, product]);

  // THE PRODUCT FUNNEL. Owner's request of 2026-11-04: *«productos creados y sus
  // eventos para funnel de creación de un producto»*. The four steps are `useState`
  // and `Page Viewed` cannot see them. Decides which step to shorten, and whether the
  // price screen is where people give up. Gestures, so a floor. The count of products
  // is `Product Created`, on the server, joined by this `flow_id`. Filed under the
  // owner.
  const [flujo] = useState(newFlowId);
  const modo = product != null ? "edit" : "create";
  const empezado = useRef(false);
  useEffect(() => {
    if (empezado.current) return;
    empezado.current = true;
    if (product) track("Product Edit Started", { flow_id: flujo, product_id: product.id });
    else track("Product Creation Started", { flow_id: flujo });
  }, [flujo, product]);

  // ── EL PASO, Y POR QUÉ NO ES UNA RUTA ────────────────────────────────
  //
  // Los cuatro pasos comparten UN formulario: lo que se teclea en el 1 tiene
  // que seguir ahí al volver desde el 4. Con una ruta por paso ese estado
  // habría que levantarlo a un contexto o escribirlo en la dirección, y el
  // asistente de venta --que tiene el mismo problema-- ya resolvió esto con
  // estado interno. Es el patrón de la casa, no una economía.
  const [paso, setPaso] = useState<1 | 2 | 3 | 4>(1);

  // ADÓNDE SE VA AL SALIR. Al catálogo, que es de donde se entra por las dos
  // puertas --el botón flotante y el del estado vacío--.
  const { setBackHref: setAiBackHref } = useCreateWithAi();
  const salir = () => router.push(exitHref);

  // ── THE PHONE'S BACK BUTTON GOES BACK ONE STEP, AND STAYS IN THE FLOW ───────────────────────
  //
  // Owner's request of 2026-12-13: «Al seleccionar el botón nativo del widget "<" atrás, el botón
  // saca al usuario del flujo, está mal, lo que debería pasar es devolver al usuario al paso
  // anterior». The rule «VOLVER … NUNCA SACA DE UN FLUJO A MEDIAS» (CLAUDE.md, 2026-12-11) already
  // said so; this screen was built before it. The steps live in `useState`, so the browser held
  // ONE entry for the whole flow and its back button left the page with everything typed.
  //
  // Same mechanism as the sale (`nueva-venta.tsx`): every step moved FORWARD to pushes a history
  // entry with no URL, and the back button pops it. A move BACK made inside the flow (the arrow,
  // «Editar» on 4/4, the repeated-name and below-cost dialogs) rewinds to the entry it already
  // has instead of pushing, so one tap is always one step. Entries left by an earlier flow are
  // skipped, so going back after saving does not land on taps that do nothing.
  const pila = useRef<(1 | 2 | 3 | 4)[]>([]);
  const indice = useRef(0);
  useEffect(() => {
    const actual = pila.current[indice.current];
    if (actual == null) {
      pila.current = [paso];
      indice.current = 0;
      window.history.replaceState({ ...window.history.state, sevenzProducto: { flujo, i: 0 } }, "");
      return;
    }
    if (actual === paso) return;
    const atras = pila.current.lastIndexOf(paso, indice.current - 1);
    if (atras >= 0) {
      window.history.go(atras - indice.current);
      indice.current = atras;
      return;
    }
    pila.current = [...pila.current.slice(0, indice.current + 1), paso];
    indice.current += 1;
    window.history.pushState({ sevenzProducto: { flujo, i: indice.current } }, "");
    // Only when the step changes; `flujo` never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso]);
  useEffect(() => {
    function alRetroceder(e: PopStateEvent) {
      const marca = (e.state as { sevenzProducto?: { flujo: string; i: number } } | null)?.sevenzProducto;
      if (!marca) return;
      if (marca.flujo !== flujo) {
        window.history.back();
        return;
      }
      const destino = pila.current[marca.i];
      if (destino == null) return;
      indice.current = marca.i;
      setError(null);
      setPaso(destino);
    }
    window.addEventListener("popstate", alRetroceder);
    return () => window.removeEventListener("popstate", alRetroceder);
  }, [flujo]);

  // ── «CANCELAR» LEAVES THE FLOW, AFTER ASKING ────────────────────────────────────────────────
  //
  // Owner's request of 2026-12-13: «En los 4/4 pasos para crear un producto agrega el botón
  // "Cancelar" con modal de confirmación, mismo patrón para cancelar una venta». On all four
  // steps (unlike the sale, whose step 1 keeps «Omitir»), and when editing too, since it is the
  // same screen; there it discards the changes and the product stays as it was.
  //
  // IT REWINDS THE WHOLE FLOW to the page it was opened from (the catalogue, the scanner's
  // «Código nuevo», a product's detail), like the sale. Opened with nothing before it in the
  // history, there is nowhere to rewind to, so after a moment it goes to the catalogue.
  //
  // Not an analytics event of its own: leaving shows in the funnel as the step nobody completed
  // («Product Step Completed»).
  const [cancelando, setCancelando] = useState(false);
  function cancelarFlujo() {
    setCancelando(false);
    const ruta = window.location.pathname;
    window.history.go(-(indice.current + 1));
    window.setTimeout(() => {
      if (window.location.pathname === ruta) router.replace("/productos");
    }, 600);
  }

  // ── «CONTINUAR» VALIDATES ITS OWN SCREEN ─────────────────────────────
  //
  // Owner's instruction on 2026-10-20: *«la validación del nombre debe
  // ocurrir al seleccionar "Continuar" en esa misma pantalla»*, and the same
  // for prices.
  //
  // I HAD LEFT IT TO THE SAVE, reasoning that the server already holds the
  // rules and repeating them here duplicated them. That was bad reasoning and
  // the screenshot shows why: «Escribe el nombre del producto» surfaced on
  // step 2/4, at the foot, below the wholesale price — two screens away from
  // the empty field and saying nothing about where it was. An error has to
  // appear where it can be fixed; otherwise it is just a refusal.
  //
  // ===========================================================================
  // THE PRICE RULE IS STRICTER THAN THE SERVER'S, ON PURPOSE
  //
  // The server asks for ONE price across the whole product (`Pon al menos un
  // precio, al detal o al mayor`). The owner asked for one per ENABLED tier,
  // and the extra strictness earns its keep: a product with «Venta al mayor»
  // on and no wholesale price passes the server's rule on the strength of the
  // retail one, and reaches the catalogue offering a wholesale tier with no
  // figure behind it. An enabled switch is a promise.
  //
  // A TIER «HAS A PRICE» if its base has one OR any of its loose currencies
  // does: breaking the dollar's link and typing only the euro is a valid way
  // to price it, and looking at the base alone would read that as empty.
  function tienePrecio(tier: PriceTier): boolean {
    const base = tier === "retail" ? priceRetail : priceWholesale;
    if (base.trim() !== "") return true;
    return Object.values(fixed[tier]).some((v) => (v ?? "").trim() !== "");
  }

  function continuar() {
    if (paso === 1 && name.trim() === "") {
      setError("Escribe el nombre del producto.");
      return;
    }
    if (paso === 2) {
      if (ventaRetail && !tienePrecio("retail")) {
        setError("Debes fijar al menos un precio al detal");
        setFaltaPrecio("retail");
        document.getElementById("precio_retail")?.focus();
        return;
      }
      if (ventaWholesale && !tienePrecio("wholesale")) {
        setError("Debes fijar al menos un precio al mayor");
        setFaltaPrecio("wholesale");
        document.getElementById("precio_wholesale")?.focus();
        return;
      }
      setFaltaPrecio(null);
    }
    // THE NOTICE CLEARS ON THE WAY FORWARD. Without this, one screen's notice
    // hangs at the foot of the next one — half of what the owner reported.
    setError(null);
    if (paso < 4) {
      const step = paso === 1 ? "info" : paso === 2 ? "price" : "details";
      track("Product Step Completed", { flow_id: flujo, mode: modo, step });
    }
    setPaso((p) => Math.min(4, p + 1) as 1 | 2 | 3 | 4);
  }

  const editing = product != null;

  const [name, setName] = useState(product?.name ?? prefill?.name ?? "");

  // UN PRODUCTO NUEVO ARRANCA CON 1 EN EL INVENTARIO. Frame 1192:4185,
  // 2026-10-14. Hasta hoy arrancaba vacío.
  //
  // El valor sirve porque el caso corriente del alta rápida es «acabo de
  // recibir uno de estos»; y el que recibió veinte cambia un dígito, que es
  // menos trabajo que escribirlo desde cero. Lo que NO puede hacer es tocar
  // una ficha que ya existe: un producto guardado sin cantidad la dejó vacía a
  // propósito, y abrirlo para corregir el precio no puede inventarle un 1.
  // Por eso se mira `product` y no `stock`.
  const [stock, setStock] = useState(
    product != null
      ? formatAmountForInput(product.stock_opening)
      : // A line read with no quantity (a product photo, an illegible ticket) keeps the
        // plain form's 1 instead of an empty field that shows as 0.
        prefill?.stock != null
        ? formatAmountForInput(prefill.stock)
        : "1",
  );
  // SE PASO DEL TOPE AL TECLEAR. No es lo mismo que «el valor es demasiado
  // grande»: con el tope puesto, el valor NUNCA llega a serlo, porque la tecla
  // no entra. Sin este aviso, el campo ignoraría al dedo sin decir nada, que
  // es la peor forma de rechazar algo.
  const [stockTopado, setStockTopado] = useState(false);

  // SE APAGA CON LA SIGUIENTE PULSACION QUE SI ENTRA -- y eso incluye borrar,
  // que es como se corrige un campo en un telefono. Se hace aqui y no en un
  // `useEffect` que vigile `stock`: llamar a setState dentro de un efecto
  // encadena renders y la regla `react-hooks/set-state-in-effect` lo rechaza.
  const cambiarStock: Dispatch<SetStateAction<string>> = (valor) => {
    setStockTopado(false);
    setStock(valor);
  };

  const [cost, setCost] = useState(formatAmountForInput(product?.cost ?? prefill?.cost, { miles: true }));

  // DÓNDE LO COMPRÓ. Migración 103, frame 1192:4185.
  const [supplier, setSupplier] = useState(product?.supplier ?? prefill?.supplier ?? "");
  const [categoryId, setCategoryId] = useState<string | null>(product?.category_id ?? prefill?.categoryId ?? null);
  const [categorias, setCategorias] = useState<CategoriaConConteo[]>(categoriasIniciales);

  // LA MONEDA DEL COSTO DEL ÚLTIMO PRODUCTO QUE CREÓ ESTE NEGOCIO.
  //
  // Decisión del dueño el 2026-10-14, y la TERCERA de ese día sobre este mismo
  // campo. Las tres se dejan escritas porque cada una desplaza a la anterior y
  // ninguna era mala — lo que cambió es qué caso se considera el corriente:
  //
  //   1. «La última moneda usada» (2026-10-10). Un tendero compra casi siempre
  //      en la misma moneda, así que preguntárselo cada vez es una decisión que
  //      ya tomó.
  //   2. «Siempre dólares» (2026-10-14, por la mañana), y pesos en Colombia. El
  //      dólar es la moneda en que se piensa el precio en Venezuela, y arrancar
  //      en otra porque UNA vez se compró en euros convierte un caso raro en el
  //      valor por defecto de todos los productos siguientes.
  //   3. **La del último producto CREADO** (2026-10-14, por la tarde), que es
  //      lo que hay hoy. Lo que desplaza al 2: un tendero que compra en USDT lo
  //      hace SIEMPRE, no una vez, y para él el caso raro es el dólar.
  //
  // Vuelve a salir de su propio historial y NO del navegador: iOS Safari borra
  // `localStorage` y la ficha «olvidaría» lo que lleva meses haciendo.
  //
  // SIN PRODUCTOS TODAVÍA, `lastCostCurrency` llega null y cae en la moneda del
  // negocio — que es la decisión 2, intacta para el primer producto de una
  // cuenta nueva. No hay historial del que tirar, y el país es lo único que se
  // sabe de ese negocio.
  const [costCurrency, setCostCurrency] = useState<CostCurrency>(
    (product?.cost_currency as CostCurrency | null) ?? prefill?.costCurrency ?? lastCostCurrency ?? defaultCurrency,
  );
  // «OTRO» SE QUEDA EN «OTRO», Y NO SE PREGUNTA CUAL. Decisión del dueño el
  // 2026-10-10. Lo que se escribía ahí no servía para nada — no tenemos tasa
  // de esa moneda la llame como la llame— y en dev acabó guardando un «Gjrj».
  // La migración 089 relaja el check que la 087 había puesto para exigirlo.
  // Se enciende al intentar elegir un margen sin costo. Ver `pedirCosto`.
  const [costoFaltante, setCostoFaltante] = useState(false);
  // HERMANO DEL ANTERIOR, PARA EL OTRO MOTIVO. Se enciende al intentar elegir
  // un margen cuando SÍ hay costo pero su moneda es «Otro», de la que no
  // tenemos tasa. Decisión del dueño el 2026-10-14: con «Otro» se guarda sin
  // problema, pero si intenta calcular el margen hay que decírselo en vez de
  // no hacer nada.
  //
  // Son dos estados y no uno con dos valores porque señalan sitios distintos:
  // «falta el costo» pinta el importe en rojo, y esto pinta el SELECTOR DE
  // MONEDA, que es lo que hay que cambiar. Pintar el importe aquí sería el
  // fallo que el dueño reportó el 2026-10-10 — «Primero pon el costo» con un
  // 35 escrito encima.
  const [monedaSinTasa, setMonedaSinTasa] = useState(false);

  const [currencies, setCurrencies] = useState<Record<PriceTier, PriceCurrency[]>>({
    retail: initialCurrencies.retail,
    wholesale: initialCurrencies.wholesale,
  });

  // LA BASE DE CADA ESCALÓN ES LA PRIMERA DE SU LISTA, y ese contrato lo
  // comparte con `currenciesOf` y con `TierSection`. Dos listas, dos bases:
  // un producto puede escribir su detal en dólares y su mayor en euros.
  const baseDe = (tier: PriceTier) => currencies[tier][0] ?? defaultCurrency;

  // A COST THAT ARRIVES ALREADY WRITTEN PRICES THE PRODUCT, the same as typing it. The price was
  // only worked out by `handleCost`, so opening a line of «Crear desde foto (AI)» (or a row of
  // «Importar excel» with a cost and no price) showed «Margen 30 %» over an EMPTY price: cost
  // $1,10 read from the invoice, and no $1,43. Found on 2026-12-19 taking the captures.
  //
  // Only for a new product, and only the tier that brings no price of its own: a price written in
  // the file is the shopkeeper's figure and is never replaced. The wholesale one is worked out too,
  // as typing does, although its switch starts off: it is not saved until somebody turns it on.
  const initialPrice = (tier: PriceTier): string => {
    const saved = tier === "retail" ? product?.price_retail : product?.price_wholesale;
    const given = tier === "retail" ? prefill?.price : prefill?.wholesale;
    if (product == null && given == null && prefill?.cost != null) {
      return priceTextFromCost(cost, costCurrency, DEFAULT_MARGIN[tier], baseDe(tier)) ?? "";
    }
    return formatAmountForInput(saved ?? given, { miles: true });
  };
  const [priceRetail, setPriceRetail] = useState(() => initialPrice("retail"));
  const [priceWholesale, setPriceWholesale] = useState(() => initialPrice("wholesale"));
  // EL MARGEN GUARDADO MANDA SOBRE EL VALOR POR DEFECTO al abrir una ficha que
  // ya existe. Si no, corregir el costo de un producto con 20 % de margen se
  // lo subiría a 30 % sin que nadie lo pidiera — ver `handleCost`.
  const [marginRetail, setMarginRetail] = useState(
    product?.margin_retail_pct != null ? String(product.margin_retail_pct) : DEFAULT_MARGIN.retail,
  );
  const [marginWholesale, setMarginWholesale] = useState(
    product?.margin_wholesale_pct != null
      ? String(product.margin_wholesale_pct)
      : DEFAULT_MARGIN.wholesale,
  );
  // 6 POR DEFECTO EN UN PRODUCTO NUEVO. Frame 1192:4185, 2026-10-14.
  //
  // Misma regla que el inventario de arriba y por la misma razón: se mira
  // `product`, no el valor. Una ficha guardada sin mínimo lo dejó así porque
  // su precio de mayor no depende de la cantidad, y abrirla no puede
  // inventarle un umbral que cambiaría lo que el cliente paga.
  const [minQty, setMinQty] = useState(
    product != null ? formatAmountForInput(product.wholesale_min_quantity) : "6",
  );

  // QUE SE VENDE: AL DETAL, AL MAYOR, O LAS DOS COSAS.
  //
  // Decisión del dueño el 2026-10-10. Un producto nuevo nace con las dos
  // encendidas; uno que ya existe las deduce de si tiene ese precio.
  //
  // SINCE 2026-12-11 A NEW PRODUCT IS BORN WITH «VENTA AL MAYOR» OFF. Owner's request of that
  // day: «Al crear un producto, el toggle switch de precio al mayor debe estar apagado por
  // defecto». It displaces the half of the 2026-10-10 decision above that said both start on;
  // «Venta al detal» still starts on, and an existing product still reads its switch from
  // whether it has that price. What it changes for the shopkeeper: a product saved without
  // touching the switch has no wholesale price and is not published wholesale, where before it
  // got one from the default margin without anybody deciding it.
  //
  // NO HAY COLUMNA NUEVA, y es deliberado: «no lo vendo al mayor» y «no tiene
  // precio al mayor» son la misma cosa dicha dos veces, y un booleano aparte
  // podría acabar contradiciendo al precio — un producto marcado «sí se vende
  // al mayor» con la columna en null, o al revés. Apagar el interruptor manda
  // `null` en ese precio; encenderlo deja escribirlo.
  const [ventaRetail, setVentaRetail] = useState(
    product == null ? !(prefill?.wholesale != null && prefill.price == null) : product.price_retail != null,
  );
  const [ventaWholesale, setVentaWholesale] = useState(
    product == null ? prefill?.wholesale != null : product.price_wholesale != null,
  );

  // The currency whose price was typed last, per tier: the margin is read from it. See
  // `precioDelMargen`.
  const [ultimaTecleada, setUltimaTecleada] = useState<Record<PriceTier, PriceCurrency | null>>({
    retail: null,
    wholesale: null,
  });

  const [fixed, setFixed] = useState<Record<PriceTier, Partial<Record<PriceCurrency, string>>>>({
    retail: Object.fromEntries(
      Object.entries(overrides.retail).map(([c, v]) => [c, formatAmountForInput(v, { miles: true })]),
    ),
    wholesale: Object.fromEntries(
      Object.entries(overrides.wholesale).map(([c, v]) => [c, formatAmountForInput(v, { miles: true })]),
    ),
  });

  // A CURRENCY ADDED IN THIS VISIT CARRIES THE BASE'S NUMBER, not the base converted. Owner's
  // request of 2026-12-10: typed $5 and added the euro, the app wrote €4,59, and he had to retype
  // €5 on every product, «debería ser el mismo número para ambas» (the reason is written on
  // `mismoNumero`, lib/products/price.ts).
  //
  // A MIRROR IS NEITHER PINNED NOR FOLLOWING THE RATE. It shows the base's text and moves with
  // it while the base is typed, so changing $5 to $6 leaves €6 and not a stale €5. Typing in it
  // pins it, as before; emptying a pinned one brings it back here rather than to the rate. On
  // save it is written as a typed price (`fijosParaGuardar`), which is what makes the catalogue
  // charge €5: a currency with no typed price is priced at the rate everywhere else.
  //
  // ONLY WHAT IS ADDED OR EMPTIED IN THIS VISIT. A product saved before keeps its euro following
  // the rate until the owner types in it: owner's decision of 2026-12-10, «Se quedan como están».
  const [espejo, setEspejo] = useState<Record<PriceTier, PriceCurrency[]>>({
    retail: [],
    wholesale: [],
  });

  // UN PRODUCTO NUEVO NACE PUBLICADO EN LOS DOS ESCALONES. Decisión del dueño
  // el 2026-10-10, y va de la mano con que la tarjeta del cliente enseñe el
  // precio más bajo: el caso corriente es querer que se vea.
  //
  // El DEFAULT DE LA BASE sigue siendo `false` (migración 084) y eso no es una
  // incoherencia: ahí protege contra una fila creada por cualquier otra vía
  // —un import, un script— que acabaría publicada sin que nadie lo decidiera.
  // Aquí lo decide el formulario, que es donde hay alguien decidiendo.
  const [pubRetail, setPubRetail] = useState(product?.published_retail ?? true);
  const [pubWholesale, setPubWholesale] = useState(product?.published_wholesale ?? true);
  // WHAT IS ACTUALLY PUBLISHED: a tier that is not sold cannot be shown. The save already said
  // so (`publishedWholesale: ventaWholesale && pubWholesale`), but the publish step and the
  // review read the raw boxes. That only showed when somebody switched a tier off by hand;
  // since 2026-12-11 a new product starts with «Venta al mayor» off, so EVERY new product drew
  // a ticked «Mostrar precio al mayor» that did nothing, and a review card saying it was
  // published wholesale. Found saving one in the browser that day.
  const publishedRetail = ventaRetail && pubRetail;
  const publishedWholesale = ventaWholesale && pubWholesale;
  const publishOn = publishedRetail || publishedWholesale;

  // THE PHOTOS, COVER FIRST (CT-171). One list on screen; on save, the first one is the
  // cover (`photoPath`) and the rest are `extraPhotoPaths`.
  const [photos, setPhotos] = useState<string[]>(() =>
    product == null && prefill?.photoPath ? [prefill.photoPath] : photosInOrder(product?.photo_path, extraPhotos),
  );
  const photoPath = photos[0] ?? null;
  const [description, setDescription] = useState(product?.description ?? prefill?.description ?? "");

  // `parseTypedAmount` Y NO `parseAmount` en todo lo que lee un campo de
  // DINERO de esta pantalla, desde el 2026-10-24, que es cuando el costo y los
  // precios pasaron a agruparse mientras se teclean.
  //
  // `parseAmount` tiene que adivinar porque lee texto libre, y su regla es «un
  // separador solo con tres dígitos detrás son miles». En un campo agrupado la
  // convención ya está decidida —los puntos son nuestros, la coma es el
  // decimal— y esa adivinanza lee «1,234» como MIL DOSCIENTOS TREINTA Y
  // CUATRO. Un precio con tres decimales es raro; un precio mil veces mayor
  // puesto en el catálogo sin que nada chille, no se descubre mirando.
  const toNum = (v: string) => {
    const n = parseTypedAmount(v);
    return n != null && n > 0 ? n : null;
  };
  const costNumber = toNum(cost);
  const costUsable = costNumber != null && costCurrency !== "OTHER";
  // A COST IN A CURRENCY THIS BUSINESS CANNOT CONVERT: a Colombian shop with an invoice in dollars has
  // no rate to pesos, so no margin applies and none is saved. The screen does not say why: the owner
  // was offered that text on 2026-12-27 and answered «en la versión colombiana sería solo la bandera de
  // pesos tanto para costo, como para precio al mayor y detal».
  const costHasNoRate =
    costCurrency === "OTHER" || (!rates && costCurrency !== baseDe("retail") && !mismoNumero(costCurrency, baseDe("retail")));

  // EL MARGEN SE MIDE DENTRO DE UNA MONEDA, y por eso hay que decirle cuál.
  // Cada escalón tiene su propia base desde la `114`, así que el precio que
  // se le pasa está en la moneda de SU escalón y no en una común.
  //
  // Since 2026-11-16 the price is the last TYPED one of the tier, not always the base:
  // `precioDelMargen`, the same rule step 2/4 shows.
  const marginOf = (price: string, tier: PriceTier): number | null => {
    const del = precioDelMargen(
      ultimaTecleada[tier],
      currencies[tier],
      fixed[tier],
      toNum(price),
      costCurrency,
    );
    if (del == null) return null;
    return marginFromPrice(costNumber, costCurrency, del.precio, del.moneda, rates);
  };

  // ELEGIR UN MARGEN SIN COSTO NO SE IGNORA: SE EXPLICA.
  //
  // Decisión del dueño el 2026-10-10. Lo alternativo era dejar el desplegable
  // apagado, y es peor: un control apagado no dice qué falta ni dónde está lo
  // que falta. Pintar el costo en rojo señala el sitio exacto.
  // Lo que pasa cuando el costo está pero su moneda no convierte.
  function pedirMonedaConTasa() {
    setMonedaSinTasa(true);
  }

  function pedirCosto() {
    setCostoFaltante(true);
    // SIN `focus()`, y se probó: Radix devuelve el foco a su propio
    // desplegable cuando se cierra, DESPUES de que este manejador corra, así
    // que la llamada no hacía nada. Una línea que aparenta funcionar y no
    // funciona es peor que no tenerla.
    //
    // No hace falta: el campo está justo encima, se pinta en rojo y el
    // mensaje dice qué poner. Robarle el foco a un control que el tendero
    // acaba de tocar tampoco sería mejor.
  }

  // LOS MILES, MIENTRAS SE TECLEA — pedido por el dueño el 2026-10-24 para
  // toda la app. Va sobre `handleCost` y no sobre `setCost` porque teclear el
  // costo recalcula los dos precios: el formateo tiene que ocurrir ANTES de
  // que `recalcularDesdeCosto` lea el texto, o leería lo que el navegador puso
  // y no lo que queda en pantalla.
  // The cap follows the currency being typed: the business's two or three decimals in dollars and euros,
  // four in bolívares, two in pesos. A fourth decimal typed in dollars was rounded away on save.
  const { ref: refCosto, onChange: alTeclearCosto } = useGroupedAmount(cost, handleCost, moneyDecimals(costCurrency, usdEur));

  function handleCost(next: string) {
    setCost(next);
    if (next.trim() !== "") setCostoFaltante(false);
    recalcularDesdeCosto(next, costCurrency);
  }

  // The price a cost gives at a margin, as the field writes it. Null when it cannot be worked out: no
  // cost, or a currency without a rate when the price is in another. One function for the cost that is
  // typed and the one that arrives written (`initialPrice`), so the two cannot disagree.
  function priceTextFromCost(
    texto: string,
    moneda: CostCurrency,
    margen: string,
    base: PriceCurrency,
  ): string | null {
    const c = parseTypedAmount(texto);
    if (c == null || c <= 0 || moneda === "OTHER") return null;
    const p = priceFromCost(c, moneda, Number(margen), base, rates, usdEur);
    return p != null ? formatAmountForInput(p, { miles: true }) : null;
  }

  function recalcularDesdeCosto(texto: string, moneda: CostCurrency) {
    // RECALCULA SIEMPRE, no solo los precios vacíos. Lo pidió el dueño el
    // 2026-10-10 tras ver la pantalla: con el costo en 50 y un 6,5 viejo en el
    // precio, el margen salía como «Otro» y la cifra se quedaba ahí sin que
    // nada la explicara.
    //
    // Antes esto solo rellenaba los huecos, para no reescribir un precio
    // puesto a mano. La contrapartida de cambiarlo, y conviene saberla:
    // corregir el costo de un producto que ya existe le recalcula los dos
    // precios. Se recalculan CON SU MARGEN GUARDADO, no con el 30/15 por
    // defecto, así que un producto al 20 % se queda al 20 % — eso es lo que
    // hace que esto sea aceptable y no una sorpresa.
    //
    // Un escalón con precios fijados a mano por moneda se queda fuera.
    // Since 2026-11-16 the margin select is no longer switched off for it, but this stays: a
    // pinned price is a figure the owner typed, and a cost change must not rewrite the base
    // under it while the pinned ones stay put.
    //
    // CADA ESCALÓN RECALCULA CON SU PROPIA BASE (114). Con una base compartida
    // esto funcionaba por casualidad; con dos, calcular el precio del mayor
    // partiendo de la moneda del detal le pondría al tendero un número en la
    // moneda equivocada sin decírselo.
    const recalcular = (
      tier: PriceTier,
      margen: string,
      fijos: Partial<Record<PriceCurrency, string>>,
      set: (v: string) => void,
    ) => {
      const suBase = baseDe(tier);
      const hayFijos = currencies[tier].some(
        (x) => x !== suBase && estaDesvinculada(fijos, x),
      );
      if (hayFijos) return;
      const p = priceTextFromCost(texto, moneda, margen, suBase);
      if (p != null) set(p);
    };
    recalcular("retail", marginRetail, fixed.retail, setPriceRetail);
    recalcular("wholesale", marginWholesale, fixed.wholesale, setPriceWholesale);
  }

  // APAGAR LAS DOS DEJARIA UN PRODUCTO SIN NINGUN PRECIO, y la tabla exige
  // uno (`products_at_least_one_price`). Se impide aquí, con una frase, en vez
  // de dejar que el guardado falle: cuando falla, los dos campos que harían
  // falta para arreglarlo están escondidos detrás de los interruptores que el
  // tendero acaba de apagar.
  function pedirVenta(tier: PriceTier, activa: boolean) {
    if (!activa) {
      const otra = tier === "retail" ? ventaWholesale : ventaRetail;
      if (!otra) {
        toast.error("Un producto tiene que venderse de alguna forma: al detal, al mayor o las dos.");
        return;
      }
    }
    if (tier === "retail") setVentaRetail(activa);
    else setVentaWholesale(activa);
  }

  // AGREGAR Y QUITAR SON DE UN ESCALÓN, NO DEL PRODUCTO (114).
  //
  // Hasta el 2026-10-15 había una sola lista y las dos secciones compartían
  // estas dos funciones, así que las papeleras estaban conectadas: quitar el
  // euro al mayor lo quitaba del detal. El dueño lo reportó dos veces, y la
  // segunda dejó claro lo que quería — «un producto puede tener los tres
  // precios al detal pero solo uno al mayor».
  function agregarMoneda(tier: PriceTier, c: PriceCurrency) {
    if (currencies[tier].includes(c)) return;
    setCurrencies((prev) =>
      prev[tier].includes(c) ? prev : { ...prev, [tier]: [...prev[tier], c] },
    );
    // Same number as the base, not converted: see `espejo`.
    setEspejo((e) => (e[tier].includes(c) ? e : { ...e, [tier]: [...e[tier], c] }));
  }

  // What the save and the review read as typed: the pinned prices plus every mirror, written
  // with the base's own text.
  const fijosParaGuardar = (tier: PriceTier): Partial<Record<PriceCurrency, string>> => {
    const precio = tier === "retail" ? priceRetail : priceWholesale;
    const base = baseDe(tier);
    const espejos = espejo[tier].filter(
      (c) => c !== base && currencies[tier].includes(c) && !estaDesvinculada(fixed[tier], c),
    );
    return { ...fixed[tier], ...Object.fromEntries(espejos.map((c) => [c, precio])) };
  };

  // QUITAR LA BASE NO PUEDE DEJAR EL NUMERO QUIETO, y esto es dinero.
  //
  // `price_retail` guarda «el precio en la moneda base de SU escalón». Si se
  // quita el dólar y pasa a mandar el euro, un 65 guardado dejaría de
  // significar $65 y pasaría a significar 65 € sin que nadie lo tocara — el
  // producto se encarecería un 12 % en silencio.
  //
  // Y DESDE LA 114 SOLO SE MUEVE EL PRECIO DE SU ESCALÓN, que es lo que esto
  // tenía de retorcido antes: con una base compartida había que mover LOS DOS
  // precios a la vez, porque los dos estaban escritos en la misma moneda.
  // Separar las bases no complicó esta función, la simplificó.
  function quitarMoneda(tier: PriceTier, c: PriceCurrency) {
    const lista = currencies[tier];
    if (lista.length <= 1) return;
    const siguientes = lista.filter((x) => x !== c);
    const nuevaBase = siguientes[0];
    const baseActual = baseDe(tier);

    if (c === baseActual) {
      const precio = tier === "retail" ? priceRetail : priceWholesale;
      const fijado = (fixed[tier][nuevaBase] ?? "").trim();
      // A mirror already holds the base's number, so it is carried over as it is.
      const esEspejo = espejo[tier].includes(nuevaBase) && !estaDesvinculada(fixed[tier], nuevaBase);
      let trasladado = esEspejo ? precio : fijado;
      if (trasladado === "" && !esEspejo) {
        const n = parseTypedAmount(precio);
        const conv =
          n == null || !rates
            ? null
            : priceIn(nuevaBase, { amount: n, currency: baseActual }, rates, usdEur).amount;
        trasladado = conv == null ? "" : formatAmountForInput(conv, { miles: true });
      }
      if (tier === "retail") setPriceRetail(trasladado);
      else setPriceWholesale(trasladado);
    }

    setFixed((f) => {
      const next = { ...f[tier] };
      delete next[c];
      if (c === baseActual) delete next[nuevaBase];
      return { ...f, [tier]: next };
    });
    setEspejo((e) => ({
      ...e,
      [tier]: e[tier].filter((x) => x !== c && !(c === baseActual && x === nuevaBase)),
    }));
    setCurrencies((prev) => ({ ...prev, [tier]: siguientes }));
  }

  const input: ProductInput = {
    name,
    // El campo «Unidad» salió del formulario el 2026-10-10. La columna se
    // queda: los productos que ya la tienen la conservan y el catálogo público
    // la sigue enseñando, pero no se vuelve a pedir.
    unit: product?.unit ?? null,
    // LAS DOS LISTAS. `rowFrom` saca de cada una su base, que es la primera.
    activeCurrenciesRetail: currencies.retail,
    activeCurrenciesWholesale: currencies.wholesale,
    // Un escalón apagado no manda precio, ni precios por moneda, ni queda
    // publicado. Si no, un producto que «ya no se vende al mayor» seguiría
    // saliendo en el catálogo de mayorista con su precio de siempre.
    priceRetail: ventaRetail ? priceRetail || null : null,
    priceWholesale: ventaWholesale ? priceWholesale || null : null,
    fixedRetail: ventaRetail ? fijosParaGuardar("retail") : {},
    fixedWholesale: ventaWholesale ? fijosParaGuardar("wholesale") : {},
    cost: cost || null,
    costCurrency: cost.trim() === "" ? null : costCurrency,
    // Nada lo escribe desde el 2026-10-10. Ver la migración 089.
    costCurrencyOther: null,
    // ESTOS DOS SE GUARDAN EN LA BASE, así que el fallo de monedas cruzadas
    // del 2026-10-22 no solo se veía: se escribía. Un producto con el costo en
    // dólares y el precio al detal en euros quedaba con un `margin_retail_pct`
    // que no era su margen, y de ahí sale el informe de ganancia.
    marginRetailPct: ventaRetail ? (marginOf(priceRetail, "retail")?.toString() ?? null) : null,
    marginWholesalePct: ventaWholesale
      ? (marginOf(priceWholesale, "wholesale")?.toString() ?? null)
      : null,
    stockOpening: stock || null,
    supplier: supplier || null,
    categoryId,
    // The minimum belongs to the wholesale price: with that tier off there is no price for it
    // to gate, and a new product would otherwise be saved with the default «6» for a price it
    // does not have.
    wholesaleMinQuantity: ventaWholesale ? minQty || null : null,
    publishedRetail,
    publishedWholesale,
    photoPath,
    extraPhotoPaths: photos.slice(1),
    description: description || null,
    barcodes: conCodigos && codigosListos ? codigos : undefined,
    // Editing sends only the campaigns whose box changed (`changedChoices`), so an untouched
    // campaign is never rewritten by a product save.
    promociones: product == null ? promoChoices : changedChoices(promos, promoChoices),
  };

  // A REPEATED NAME IS WARNED ABOUT, NEVER REFUSED (owner's request of 2026-11-15): on
  // «Crear producto» the name is checked against the catalogue, and if it is already there
  // `DuplicateProductNameDialog` asks. «Crear igual» saves exactly what was typed. Only
  // when creating: the owner asked for «cuando se crea un producto repetido».
  const [repetido, setRepetido] = useState(false);

  // THE CONNECTION DROPPED WHILE TALKING TO THE SERVER (2026-12-19). Without this the error screen
  // replaced the form and what he had typed was gone. A page older than the server is left to that
  // screen, which reloads it.
  function conexionCaida(e: unknown, message: string) {
    if (isFixedByReload(e)) throw e;
    console.error("[ProductoFlujo] save:", e);
    setError(message);
  }

  function save() {
    if (editing) {
      revisarCostoYGuardar();
      return;
    }
    setError(null);
    startTransition(async () => {
      let taken: boolean;
      try {
        taken = await productNameTaken(name);
      } catch (e) {
        conexionCaida(e, "No se guardó: revisa tu conexión e intenta de nuevo.");
        return;
      }
      if (taken) {
        setRepetido(true);
        return;
      }
      revisarCostoYGuardar();
    });
  }

  // A PRICE BELOW COST ASKS BEFORE SAVING (owner's request of 2026-12-11, «Hoja rápida y
  // catálogo», `lib/products/below-cost.ts`). Until that day this screen only painted the
  // «pierdes» line of step 2/4 red and saved without asking; that line stays.
  //
  // THE PRICES CHECKED ARE THE ONES STEP 2/4 MEASURES, by the same rule as its margin line: each
  // tier that is on, its base, a mirror (which carries the base's number) and a currency typed by
  // hand. A currency following the rate is left out, as it is there, so the dialog never warns
  // about a price the margin line says gains. Both tiers, wholesale with its own campaign %.
  // Asked when editing too (the owner named «Editar producto»), after the repeated-name dialog.
  const [perdidas, setPerdidas] = useState<BelowCostPrice[] | null>(null);

  function preciosParaRevisar(): PriceToCheck[] {
    const out: PriceToCheck[] = [];
    for (const tier of ["retail", "wholesale"] as const) {
      if (tier === "retail" ? !ventaRetail : !ventaWholesale) continue;
      const base = currencies[tier][0];
      const precioBase = toNum(tier === "retail" ? priceRetail : priceWholesale);
      for (const c of currencies[tier]) {
        const precio =
          c === base || (!estaDesvinculada(fixed[tier], c) && espejo[tier].includes(c))
            ? precioBase
            : estaDesvinculada(fixed[tier], c)
              ? parseTypedAmount(fixed[tier][c] ?? "")
              : null;
        if (precio != null && precio > 0) out.push({ tier, currency: c, price: precio });
      }
    }
    return out;
  }

  function revisarCostoYGuardar() {
    const losses = pricesBelowCost({
      cost: costUsable ? costNumber : null,
      costCurrency: costUsable ? costCurrency : null,
      prices: preciosParaRevisar(),
      promos: promos.flatMap((p) => {
        const g = groupOf(p, promoChoices.find((c) => c.promotionId === p.id));
        return g ? [{ name: p.name, percent: g.percent, wholesalePercent: g.wholesalePercent, startsOn: p.startsOn }] : [];
      }),
      rates,
    }, usdEur);
    if (losses.length > 0) {
      setPerdidas(losses);
      return;
    }
    guardar();
  }

  function guardar() {
    setError(null);
    startTransition(async () => {
      const conFlujo = { ...input, analitica: { flowId: flujo, source } };
      let result: Awaited<ReturnType<typeof createProduct>>;
      try {
        result = editing ? await updateProduct(product!.id, conFlujo) : await createProduct(conFlujo);
      } catch (e) {
        // THE ANSWER WAS LOST, NOT NECESSARILY THE SAVE. Trying again does not duplicate in silence:
        // `save` checks the name first and asks.
        conexionCaida(
          e,
          editing
            ? "No pudimos confirmar que se guardó. Revisa tu conexión y guarda de nuevo."
            : "No pudimos confirmar que se guardó. Revisa tu conexión e intenta de nuevo: si ya está en tu catálogo, te lo decimos antes de repetirlo.",
        );
        return;
      }

      // AN ERROR WITH AN ID IS A PRODUCT THAT EXISTS: it was saved and only its currencies, prices per
      // currency or codes failed («Guardamos el producto, pero…»). Staying on the form left «Crear
      // producto» ready to duplicate it, and the list it came from still offering to create it. Out,
      // like any save, with what failed said (2026-12-19).
      const incomplete = !editing && result.id ? result.error : null;
      if (result.error && !incomplete) {
        if (avisarCuentaPausada(result.error)) return;
        setError(result.error);
        return;
      }

      // GUARDADO: se sale al catálogo. Era `onOpenChange(false)` más un
      // `onSaved?.()` para que quien montaba el diálogo supiera distinguir
      // «guardó» de «se arrepintió» y limpiara el formulario solo en el
      // primer caso. Con una pantalla propia ese problema desaparece: salir
      // la desmonta, y volver a entrar la monta vacía.
      if (!editing) {
        try {
          await onCreated?.(result.id ?? null);
        } catch (e) {
          // The product is saved: what the caller does with it never keeps the form from leaving.
          console.error("[ProductoFlujo] onCreated:", e);
        }
      }
      finishFlow("product", exitHref);
      salir();
      router.refresh();
      if (incomplete) toast.warning(incomplete, { description: "Ya está en tu catálogo: ábrelo para corregirlo.", duration: 10000 });
      else toast.success(editing ? "Producto actualizado." : "Producto creado.");
    });
  }

  const tierProps = {
    cost: costNumber,
    costCurrency,
    costUsable: costUsable && !costHasNoRate,
    onNeedCost: pedirCosto,
    onNeedRateCurrency: pedirMonedaConTasa,
    // `currencies`, `onAddCurrency` y `onRemoveCurrency` YA NO VIVEN AQUÍ: son
    // lo único que las dos secciones no pueden compartir, y compartirlas era
    // exactamente el fallo. Cada `TierSection` recibe las suyas abajo.
    rates,
    disabled: saving,
  };

  // ESTE ARCHIVO ERA UN DIÁLOGO HASTA EL 2026-10-20. El historial guarda esa
  // versión, con su comentario sobre la columna `auto` de un grid a 375px que
  // costó medir. Lo que cambió es el envoltorio: el estado, las validaciones,
  // el vínculo entre monedas, la foto y el borrado son los mismos.
  return (
    // CENTERED ON THE WEB, a 560 px column (owner's adjustment of frame 37 on 2026-11-28: «ajusté
    // el layout para que quede todo alineado al centro»). All four steps, creating and editing,
    // so the flow does not jump from one width to another between steps.
    <div className="flex flex-1 flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]">
      {/* ── LA CABECERA DEL FLUJO ──────────────────────────────────────
          Misma forma que el asistente de venta (`nueva-venta.tsx`): rótulo,
          «N/4» con el nombre del paso, y una barra que se llena. No se copia
          por parecido — es lo que el frame `1465:18582` dibuja en los cuatro,
          y lo que el tendero ya aprendió registrando una venta. */}
      <ScreenBackRow
        onClick={() => (paso === 1 ? salir() : setPaso((p) => (p - 1) as 1 | 2 | 3))}
        label={paso === 1 ? exitLabel : "Volver al paso anterior"}
        soloEnTelefono={false}
        acciones={
          <Button
            type="button"
            variant="ghost"
            className="-my-1 -mr-2 h-10"
            disabled={saving}
            onClick={() => setCancelando(true)}
          >
            Cancelar
          </Button>
        }
      />
      <AlertDialog open={cancelando} onOpenChange={setCancelando}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{editing ? "¿Cancelar los cambios?" : "¿Cancelar este producto?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {editing
                ? "Se pierde lo que cambiaste. El producto queda como estaba."
                : "Se pierde lo que escribiste. El producto no se guarda."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{editing ? "Seguir editando" : "Seguir creando"}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={cancelarFlujo}>
              {editing ? "Descartar cambios" : "Cancelar producto"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="flex flex-col gap-2">
        {/* «EDITAR» LIVES IN THE HEADER ON 4/4 since 2026-11-12, owner's request with the
            frame `2119:21680`: «En "Crear producto" Cambiar editar a la parte superior
            derecha, en el header». It used to sit under «Crear producto» at the bottom.
            Creating only: when EDITING, this step shows «Guardar» alone (owner's decision
            of 2026-11-03), and that is untouched. Same action as before -- back to 1/4. */}
        <div className="flex items-center justify-between gap-3">
          <ScreenTitle>{editing ? "Editar producto" : "Crear producto"}</ScreenTitle>
          {/* «CREAR CON AI», owner's request of 2026-12-13: «Debajo del header alineado a la
              derecha del título "Crear producto" agrega botón outlined "Crear con AI"». Step 1/4
              and creating only: 4/4 holds «Editar» in this same spot, and editing has nothing to
              read. Same size as «Editar» so the row does not jump between steps. Phone and web
              alike, owner's answer of the same day («Igual que en teléfono»). */}
          {paso === 1 && !editing ? (
            <Button
              type="button"
              variant="outline"
              className="h-8 shrink-0 px-3 text-sm font-semibold"
              disabled={saving}
              onClick={() => {
                // Its back arrow returns here, not to the Catálogo's sheet, its other door.
                setAiBackHref("/productos/nuevo");
                router.push(CREATE_WITH_AI_ROUTE);
              }}
            >
              <Sparkles className="size-4" />
              {CREATE_WITH_AI_LABEL}
            </Button>
          ) : null}
          {paso === 4 && !editing ? (
            <Button
              type="button"
              variant="outline"
              className="h-8 shrink-0 px-3 text-sm font-semibold"
              disabled={saving}
              onClick={() => setPaso(1)}
            >
              Editar
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {paso}/4 {ETIQUETA_DEL_PASO[paso - 1]}
        </p>
        <div aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-foreground transition-all"
            style={{ width: `${(paso / 4) * 100}%` }}
          />
        </div>
      </div>

      {/* ── 24px ENTRE CAMPOS, EN LOS TRES PASOS DE FORMULARIO ───────────
          Decidido por el dueño el 2026-10-20 — *«incrementa el gap entonces a
          24px»*— después de medirlo: ya eran los 16 que había pedido y los
          seguía viendo apretados.

          POR QUÉ 16 SE VEÍA CORTO AQUÍ Y NO EN OTRAS PANTALLAS: un campo de
          esta app mide 32px de alto y su rótulo va pegado a 8. Así que cada
          bloque rótulo+campo ocupa 60px y los separan 16 — una proporción que
          en una lista de cuatro campos seguidos deja menos aire ENTRE dos
          campos que DENTRO de uno más su rótulo. Con 24 la separación entre
          bloques vuelve a ser mayor que la de dentro, que es lo que hace que
          se lean como cuatro cosas y no como una parrilla.

          EL 4/4 NO ENTRA: no es un formulario, son filas de lectura con el
          ritmo de 8px que dibuja el frame `1465:19856`. */}
      {paso === 1 ? (
        <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <Label htmlFor="producto_nombre">Nombre del producto</Label>
              <Input
                id="producto_nombre"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Escribe nombre"
                autoFocus={!editing}
              />
            </div>

            {/* Right under the name, as frame 13 draws it. Optional, never required. */}
            {conCodigos && codigosListos ? (
              <BarcodeField values={codigos} onChange={setCodigos} idPrefix="producto_codigo" optional />
            ) : null}

            {/* «Cantidad en inventario» since 2026-12-11, owner's request: «Cambiar nombre de
                input "Disponible en inventario" por "Cantidad en inventario"». It displaces the
                frame's rename of 2026-10-10 («Disponible en inventario», chosen because it said
                which quantity it was); «en inventario» still says it, and it now reads the same
                as the quick sheet's field. Sin sufijo de unidad, porque el campo «Unidad» ya no
                existe. */}
            <Stepper
              id="producto_cantidad"
              label="Cantidad en inventario"
              value={stock}
              onChange={cambiarStock}
              /* EL TECHO SE DICE ANTES DE CHOCAR CON ÉL. Pedido por el dueño el
                 2026-10-14, después de que su 1000000000000000 solo produjera un
                 error al pulsar guardar — con quince campos rellenos y una foto
                 ya subida detrás.

                 El aviso sale SOLO cuando el número ya se pasó, no siempre: un
                 «máximo 11 dígitos» permanente bajo un campo que el 99 % de las
                 veces lleva un 1 o un 12 es ruido que se deja de leer, y
                 entonces tampoco se lee el día que importa. */
              /* ONCE DÍGITOS, Y LA TECLA DOCE NO ENTRA. Pedido por el dueño
                 el 2026-10-15. La versión anterior dejaba teclear
                 1000000000000000 entero y avisaba debajo en gris: el aviso
                 llegaba tarde y parecía una nota, no un rechazo.

                 El tope son once ENTEROS y no once caracteres, porque el límite
                 real es `numeric(14,3)` en la base. */
              maxDigitos={11}
              onTope={() => setStockTopado(true)}
              hintError={stockTopado || excedeTecho(stock, 1e11)}
              /* ONLY THE CEILING WARNING LEFT HERE. The standing note —«Por
                 ahora esta cantidad no baja sola: cuando fíes o vendas,
                 tendrás que ajustarla tú»— was removed at the owner's request
                 on 2026-10-20, reviewing step 1/4 with the three hints
                 circled in red.

                 It is the same reasoning the ceiling warning's own comment
                 states right above: a permanent grey line under a field that
                 almost always holds a 1 or a 12 is noise, and noise is read
                 once and then never again. The ceiling warning stays because
                 it only appears once the number is already past the limit. */
              hint={
                stockTopado || excedeTecho(stock, 1e11)
                  ? "Esa cantidad es demasiado grande: como mucho 11 dígitos (99.999.999.999)."
                  : null
              }
              disabled={saving}
            />

            {/* EL PROVEEDOR CIERRA EL PASO 1, y ya no va detrás del costo:
                el costo se mudó al 2/4 el 2026-10-20 (ver su comentario allí).
                Lo que queda aquí es qué es el producto y cuánto hay. */}
            <SupplierField
              value={supplier}
              onChange={setSupplier}
              suggestions={supplierSuggestions}
              disabled={saving}
            />

            {/* UNDER «PROVEEDOR», where the owner drew the arrow on
                2026-11-03. Creating, editing and deleting categories all
                happen from its sheet. */}
            <CategoryField
              value={categoryId}
              onChange={setCategoryId}
              categorias={categorias}
              onCategoriasChange={setCategorias}
              disabled={saving}
            />
        </div>
      ) : null}

      {paso === 2 ? (
        <div className="flex flex-col gap-6">
            {/* ── EL COSTO ABRE ESTA PANTALLA ──────────────────────────────
                Instrucción del dueño el 2026-10-20: *«cambiar el campo de
                "Costo unitario" a la pantalla de "Precio", ponlo de primero,
                ya que el margen depende de que ese campo está seteado,
                entonces para no hacer regresar al usuario a pantallas
                anteriores»*.

                Vivía en el 1/4, junto al nombre y el inventario, porque las
                dos preguntas de la compra —cuánto te costó y dónde lo
                compraste— iban juntas. Esa agrupación es defendible y pierde
                contra lo que el flujo hace de verdad: el margen NO SE PUEDE
                ELEGIR sin costo, y el desplegable del margen está aquí. Un
                tendero que llega al 2/4 y toca «Margen al detal» se topaba con
                «Primero pon el costo» y un campo que está dos pantallas atrás
                — un error que no se puede arreglar donde sale, que es lo mismo
                que ya costó mover la validación del nombre ese mismo día.

                DE PRIMERO Y NO AL FINAL, porque es de lo que dependen los dos
                bloques siguientes: se lee en el orden en que se usa. */}
                        <div className="flex flex-col gap-2">
              {/* «Costo unitario» y no «Costo», a petición del dueño el
                  2026-10-10: el campo de arriba pregunta cuántas unidades hay,
                  así que «Costo» a secas se lee como el costo de todas ellas.
                  Lo que Sevenz necesita para calcular un precio es el de UNA. */}
              {/* «(opcional)» desde el 2026-10-14, a petición del dueño, y
                  describe lo que el formulario ya hacía: sin costo se puede
                  guardar perfectamente, escribiendo el precio a mano. Lo único
                  que el costo desbloquea es calcularlo desde el margen.

                  «Costo unitario» y no «Costo» a secas se queda: lo pidió el
                  dueño el 2026-10-10 porque el campo de arriba pregunta cuántas
                  unidades hay, así que «Costo» se lee como el de todas ellas. El
                  frame 1192:4185 dice «Costo (opcional)» y de las dos mitades se
                  toma la que añade —lo opcional— sin perder la que ya se había
                  razonado. */}
              <Label htmlFor="producto_costo">Costo unitario (opcional)</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="producto_costo"
                  inputMode="decimal"
                  value={cost}
                  ref={refCosto}
                  onChange={alTeclearCosto}
                  placeholder="00"
                  aria-invalid={costoFaltante}
                  className={costoFaltante ? "border-destructive" : undefined}
                />
                <CostCurrencySelect
                  value={costCurrency}
                  onChange={(v) => {
                    setCostCurrency(v);
                    setCostoFaltante(false);
                    // El error se apaga en cuanto se toca la moneda, sea cual
                    // sea la elegida: lo que se pedía era volver a mirar este
                    // control, y eso ya lo hizo. Si vuelve a elegir «Otro» y a
                    // intentar un margen, vuelve a salir.
                    setMonedaSinTasa(false);
                    // Cambiar a una moneda que SI convierte recalcula los
                    // precios: el costo es el mismo número pero ya no significa
                    // lo mismo, así que dejar los precios quietos los dejaría
                    // describiendo una conversión que nadie hizo.
                    recalcularDesdeCosto(cost, v);
                  }}
                  hasRates={Boolean(rates)}
                  businessCurrency={defaultCurrency}
                  disabled={saving}
                />
              </div>

              {/* WHAT THE COST IS WORTH IN BOLIVARS TODAY (owner's request of 2026-11-28, «agrégalo
                  también en el catálogo y debajo del costo»), the same line the prices below and
                  the sale's quick sheet carry. «Otro» has no rate, so it draws nothing there and
                  the note under it stays alone. */}
              {costCurrency !== "OTHER" ? (
                <BolivarHint amount={costNumber} currency={costCurrency} rates={rates} />
              ) : null}

              {costoFaltante ? (
                <p className="text-xs leading-relaxed text-destructive">
                  Primero pon el costo: sin él no podemos calcular el precio desde el margen.
                </p>
              ) : monedaSinTasa && costCurrency === "OTHER" ? (
                /* EN ROJO Y SOLO DESPUÉS DE INTENTARLO. La misma frase vive dos
                   líneas más abajo en gris, como aviso; esto es lo que se enseña
                   cuando el tendero YA intentó elegir un margen. La diferencia no
                   es de tono: un aviso describe el estado y un error contesta a
                   algo que acabas de hacer, y el dueño pidió lo segundo el
                   2026-10-14 porque el desplegable aceptaba la elección y luego
                   no cambiaba nada. */
                <p className="text-xs leading-relaxed text-destructive">
                  Para calcular el margen, elige Dólares o Euros: de «Otro» no tenemos la
                  tasa. Puedes dejarla en «Otro» y escribir tú los precios abajo — el producto se
                  guarda igual.
                </p>
              ) : costCurrency === "OTHER" ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  De esa moneda no tenemos la tasa, así que no podemos calcular los precios desde
                  el margen. Escríbelos tú abajo.
                </p>
              ) : (
                /* FOUR WORDS, down from a sentence and a half. The owner cut
                   «Con esto calculamos los precios desde el margen y te
                   decimos tu ganancia» on 2026-10-20: the margin selector sits
                   right below and explains itself, so the line was describing
                   the next control rather than this field.

                   The other two branches keep their full text, and that is the
                   distinction: they fire only when the chosen currency has no
                   rate, where the line is not a description but the reason a
                   calculation the owner expected is not going to happen. */
                <p className="text-xs leading-relaxed text-muted-foreground">Lo que te costó a ti.</p>
              )}
            </div>


            {/* AL DETAL PRIMERO, que es el orden del frame y el del día a día. */}
            <TierSection
              {...tierProps}
              tier="retail"
              currencies={currencies.retail}
              onAddCurrency={(c) => agregarMoneda("retail", c)}
              onRemoveCurrency={(c) => quitarMoneda("retail", c)}
              label="Margen al detal"
              ventaLabel="Venta al detal"
              activa={ventaRetail}
              onActivaChange={(v) => pedirVenta("retail", v)}
              price={priceRetail}
              onPriceChange={setPriceRetail}
              margin={marginRetail}
              onMarginChange={setMarginRetail}
              fixed={fixed.retail}
              onFixedChange={(next) => setFixed((f) => ({ ...f, retail: next }))}
              espejo={espejo.retail}
              onEspejo={(c) =>
                setEspejo((e) => (e.retail.includes(c) ? e : { ...e, retail: [...e.retail, c] }))
              }
              ultimaTecleada={ultimaTecleada.retail}
              onTyped={(c) => setUltimaTecleada((u) => (u.retail === c ? u : { ...u, retail: c }))}
              sinPrecio={faltaPrecio === "retail" && ventaRetail && !tienePrecio("retail")}
            />

            <TierSection
              {...tierProps}
              tier="wholesale"
              currencies={currencies.wholesale}
              onAddCurrency={(c) => agregarMoneda("wholesale", c)}
              onRemoveCurrency={(c) => quitarMoneda("wholesale", c)}
              label="Margen al mayor"
              ventaLabel="Venta al mayor"
              activa={ventaWholesale}
              onActivaChange={(v) => pedirVenta("wholesale", v)}
              price={priceWholesale}
              onPriceChange={setPriceWholesale}
              margin={marginWholesale}
              onMarginChange={setMarginWholesale}
              fixed={fixed.wholesale}
              onFixedChange={(next) => setFixed((f) => ({ ...f, wholesale: next }))}
              espejo={espejo.wholesale}
              onEspejo={(c) =>
                setEspejo((e) => (e.wholesale.includes(c) ? e : { ...e, wholesale: [...e.wholesale, c] }))
              }
              ultimaTecleada={ultimaTecleada.wholesale}
              onTyped={(c) =>
                setUltimaTecleada((u) => (u.wholesale === c ? u : { ...u, wholesale: c }))
              }
              sinPrecio={faltaPrecio === "wholesale" && ventaWholesale && !tienePrecio("wholesale")}
              extra={
                <Stepper
                  id="producto_min_mayor"
                  label="Precio al mayor a partir de cantidad"
                  value={minQty}
                  onChange={setMinQty}
                  // El botón «−» no baja de 1. Pedido por el dueño el
                  // 2026-10-14, y coincide con el `check` de la 088, que ya
                  // rechaza cualquier valor que no sea mayor que cero.
                  min={1}
                  hint={
                    // Solo cuando de verdad hay un cero escrito. Un aviso
                    // permanente bajo un campo que siempre lleva un 6 es ruido,
                    // y el ruido se deja de leer antes del día que importa.
                    minQty.trim() !== "" && (parseAmount(minQty) ?? 1) < 1
                      ? "Tiene que ser 1 o más: por debajo de eso, el precio al mayor aplicaría siempre."
                      : null
                  }
                  disabled={saving}
                />
              }
            />
          {/* CT-184: the campaign block, under the prices (frames 35 and 37; editing, 38 to 40b and 43). */}
          {promos.length > 0 ? (
            <PromoNewProductField
              promos={promos}
              choices={promoChoices}
              onChange={setPromoChoices}
              withWholesale={ventaWholesale}
              disabled={saving}
            />
          ) : null}
        </div>
      ) : null}

      {paso === 3 ? (
        <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3 rounded-lg border p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor="producto_publicar">Publicar producto en catálogo</Label>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Lo ve cualquiera que abra el enlace de tu catálogo, con su foto y su precio.
                  </p>
                </div>
                <Switch
                  id="producto_publicar"
                  checked={publishOn}
                  disabled={saving}
                  onCheckedChange={(next) => {
                    setPubRetail(next);
                    setPubWholesale(next);
                  }}
                />
              </div>

              {publishOn ? (
                <div className="flex flex-col gap-3 border-t pt-3">
                  {/* One box per tier that is SOLD: see `publishedWholesale` above. */}
                  {ventaWholesale ? (
                    <PublishCheck
                      id="pub_mayor"
                      label="Mostrar precio al mayor"
                      checked={pubWholesale}
                      disabled={saving}
                      onChange={setPubWholesale}
                    />
                  ) : null}
                  {ventaRetail ? (
                    <PublishCheck
                      id="pub_detal"
                      label="Mostrar precio al detal"
                      checked={pubRetail}
                      disabled={saving}
                      onChange={setPubRetail}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="flex flex-col gap-2">
              <ProductPhotosInput
                ownerId={ownerId}
                value={photos}
                onChange={setPhotos}
                cap={photoCap}
                disabled={saving}
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="producto_descripcion">Descripción (opcional)</Label>
              <DescriptionField
                id="producto_descripcion"
                value={description}
                onChange={setDescription}
                disabled={saving}
              />
            </div>
        </div>
      ) : null}

      {paso === 4 ? (
        <Verifica
          nombre={name}
          stock={stock}
          cost={cost}
          costCurrency={costCurrency}
          supplier={supplier}
          categoria={categorias.find((c) => c.id === categoryId)?.name ?? null}
          description={description}
          photos={photos}
          photoCap={photoCap}
          pubRetail={publishedRetail}
          pubWholesale={publishedWholesale}
          ventaRetail={ventaRetail}
          ventaWholesale={ventaWholesale}
          currencies={currencies}
          fixed={{ retail: fijosParaGuardar("retail"), wholesale: fijosParaGuardar("wholesale") }}
          priceRetail={priceRetail}
          priceWholesale={priceWholesale}
          // THE MARGIN COMES DOWN COMPUTED, not as the select's own value.
          // They are not the same thing: the dropdown can say «Otro» while the
          // typed price still implies a real margin against the cost, and it
          // is that one the review has to show — it is what the owner will be
          // earning, not what he picked from a list.
          margenRetail={ventaRetail ? marginOf(priceRetail, "retail") : null}
          margenWholesale={ventaWholesale ? marginOf(priceWholesale, "wholesale") : null}
          minQty={minQty}
          rates={rates}
          promoLines={promos.length === 0 ? null : promos.map((p) => verifyLine(p, promoChoices.find((c) => c.promotionId === p.id), ventaWholesale))}
        />
      ) : null}

      {/* The missing-price notice goes with its red fields: once that tier has a price, neither
          shows (2026-12-17). Every other notice stays until the next step, as before. */}
      {error && !(faltaPrecio && tienePrecio(faltaPrecio)) ? (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      ) : null}

      {/* ── LOS BOTONES ──────────────────────────────────────────────────
          `StickyActions` y no un pie suelto: es la barra del flujo de
          registrar, y lo que trae de más sobre un `sticky` es esconderse con
          el teclado — que en un formulario de cuatro pantallas es lo único
          que importa.

          EN EL 4/4 ERAN DOS, del frame `1465:19879`: «Crear producto» relleno
          y «Editar» con borde. Since 2026-11-12 «Editar» is in the header (see
          the title above), so this bar holds «Crear producto» alone.

          EDITING SHOWS «Guardar» ALONE, owner's request of 2026-11-03, with a
          screenshot circling the other two: *«los botones editar y eliminar no
          deben verse en esta pantalla, solo el botón "Guardar"»*. The back
          arrow still walks to any step. Deleting stays on the product's page
          (`product-detail.tsx`), the door that leads here; this screen had its
          own «Eliminar producto» and confirmation until that day. */}
      <StickyActions>
        {paso < 4 ? (
          <Button type="button" className="h-10 w-full text-base font-semibold" onClick={continuar}>
            Continuar
          </Button>
        ) : (
          <>
            <Button
              type="button"
              className="h-10 w-full text-base font-semibold"
              disabled={saving}
              onClick={save}
            >
              {saving ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Guardando...
                </>
              ) : editing ? (
                "Guardar"
              ) : (
                "Crear producto"
              )}
            </Button>
          </>
        )}
      </StickyActions>

      <DuplicateProductNameDialog
        open={repetido}
        name={name}
        onCancel={() => {
          setRepetido(false);
          setPaso(1);
        }}
        nameInputId="producto_nombre"
        onCreateAnyway={() => {
          setRepetido(false);
          revisarCostoYGuardar();
        }}
      />

      <BelowCostDialog
        open={perdidas != null}
        losses={perdidas ?? []}
        cost={costUsable ? costNumber : null}
        costCurrency={costUsable ? costCurrency : null}
        confirmLabel={editing ? "Guardar así" : "Crear así"}
        bothTiers={ventaRetail && ventaWholesale}
        // «Cambiar precio» takes him to the prices: the dialog comes on 4/4, they live on 2/4.
        onCancel={() => {
          setPerdidas(null);
          setPaso(2);
        }}
        onConfirm={() => {
          setPerdidas(null);
          guardar();
        }}
      />
    </div>
  );
}

// EL DESPLEGABLE DE LA MONEDA DEL COSTO, con su bandera.
//
// Solo las monedas de las que SABEMOS la tasa, más «Otro». Un elemento de una
// moneda que no podemos convertir sería una promesa que la pantalla no puede
// cumplir — y «Otro» ya cubre ese caso diciendo lo que pasa.
//
// Sin bolívar, que es lo que dibuja el menú del frame: un costo en bolívares
// envejece con la tasa igual que un precio, y el margen que saliera de él
// cambiaría solo de un día para otro.
function CostCurrencySelect({
  value,
  onChange,
  hasRates,
  businessCurrency,
  disabled,
}: {
  value: CostCurrency;
  onChange: (v: CostCurrency) => void;
  hasRates: boolean;
  businessCurrency: PriceCurrency;
  disabled: boolean;
}) {
  // ═══════════════════════════════════════════════════════════════════════
  // «OTRO» SALIÓ DE LA LISTA EL 2026-10-14. DECISIÓN DEL DUEÑO.
  //
  // Existió entre el 2026-10-10 (migración 087) y hoy. Se retira porque tenía
  // un fallo real, y se deja escrito entero porque la idea volverá — un
  // tendero que compra en pesos colombianos para vender en Venezuela es un
  // caso corriente, y el día que se retome conviene saber con qué se chocó.
  //
  // EL FALLO, medido el 2026-10-14 reproduciéndolo: elegir «Otro» y guardar
  // SIN COSTO perdía la moneda en silencio. Al reabrir el producto decía
  // «Dólares».
  //
  // La causa no está en el selector sino en cómo se guarda el par, en
  // `rowFrom()` del server action:
  //
  //     cost_currency: cost == null ? null : (input.costCurrency ?? null)
  //
  // Es decir: SIN COSTO NO HAY MONEDA. Y eso es correcto para las otras tres
  // —una moneda sin importe no significa nada y la 087 exige el par con un
  // `check`— pero con «Otro» el tendero cree estar diciendo algo más: «mi
  // costo está en una moneda rara». Si además deja el importe vacío, lo único
  // que había dicho se tira.
  //
  // LO QUE HACE EL CASO ESPECIALMENTE MALO es que el costo es OPCIONAL. Así
  // que la combinación que lo rompe —moneda «Otro» + costo vacío— no es un
  // error del tendero: es exactamente lo que la pantalla le invita a hacer.
  //
  // QUÉ HARÍA FALTA PARA DEVOLVERLA, y por qué no se hizo hoy:
  //
  //   1. Decidir qué significa «Otro» sin importe. Hoy la 087 y la 089 dicen
  //      que la moneda acompaña al costo; si «Otro» puede existir sola, eso
  //      es otro dato —«en qué moneda compro»— y probablemente va en `owners`
  //      y no en cada producto.
  //   2. Resolver qué enseña el selector al reabrir cuando el par está a
  //      medias, en vez de caer al valor por defecto sin avisar.
  //   3. Lo de siempre: de «Otro» no tenemos tasa, así que el margen no puede
  //      calcular nada y el precio hay que escribirlo a mano. Eso no es un
  //      fallo, es el precio de la función, y ya estaba dicho en pantalla.
  //
  // Mientras tanto, un tendero que compra en otra moneda apunta el costo en
  // dólares, que es lo que hacía antes del 2026-10-10.
  // ═══════════════════════════════════════════════════════════════════════
  // USDT LEFT ON 2026-11-12 (CT-171). A product that still carried it was converted to
  // dollars by migration 203, so no saved value falls outside this list through USDT.
  const base: CostCurrency[] = hasRates ? ["USD", "EUR"] : [businessCurrency];
  // UNA FICHA QUE YA TENÍA «Otro» SIGUE ENSEÑÁNDOLO, aunque ya no se pueda
  // elegir. Sin esto, abrir uno de esos productos dejaría el selector en
  // blanco: Radix no pinta un valor que no está entre sus opciones, y el
  // tendero vería un hueco donde antes había una palabra.
  //
  // Se puede salir de ahí —eligiendo cualquiera de las otras— pero no volver,
  // que es justo lo que se busca mientras la opción esté retirada.
  const opciones: CostCurrency[] = base.includes(value) ? base : [...base, value];

  return (
    <Select value={value} disabled={disabled} onValueChange={(v) => onChange(v as CostCurrency)}>
      <SelectTrigger className="h-10 w-36 shrink-0" aria-label="Moneda del costo">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {opciones.map((c) => (
          <SelectItem key={c} value={c}>
            <span className="flex items-center gap-1.5">
              {c === "OTHER" ? null : (
                <CurrencyFlagIcon currency={c} />
              )}
              {COST_LABEL[c] ?? c}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PublishCheck({
  id,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <Label htmlFor={id} className="text-sm font-normal">
        {label}
      </Label>
    </div>
  );
}

// UN CONTADOR CON SUS DOS BOTONES. Lo usan «Cantidad en inventario» y
// «Precio al mayor a partir de cantidad», que son el mismo control.
// SI EL TENDERO ROMPIO LA CADENA DE ESTA MONEDA.
//
// Lo dice que la CLAVE exista en `fixed`, no que tenga texto dentro. Son dos
// cosas distintas y atarlas fue el fallo que el dueno reporto el 2026-10-14:
// con la regla vieja, borrar el campo para escribir otro numero contaba como
// volver a vincularlo, asi que el valor saltaba a la equivalencia calculada y
// el campo se quedaba en solo lectura. Vaciar es el primer gesto de escribir.
//
// Una funcion y no tres copias de la condicion: estaba escrita tres veces
// --la fila, el recalculo desde el costo y el desplegable del margen-- y tres
// copias de un predicado acaban discrepando. Aqui la discrepancia seria que la
// fila se cree desvinculada mientras el margen le pisa el precio.
// Moved to `lib/products/margin-price.ts` with `precioDelMargen` on 2026-11-26.

// SI UN NUMERO SE PASA DEL TECHO DE SU COLUMNA.
//
// Vive junto al formulario y no en `lib/`: aqui solo decide si enseñar un
// aviso. Quien de verdad rechaza es `validate()` en el server action, con los
// mismos números y por la razón de siempre -- la restricción de la base es la
// garantía, y esto y aquello son la cortesía.
function excedeTecho(valor: string, techo: number): boolean {
  // The grouped field's own reader (a comma is the decimal): `parseAmount` read a price of
  // «1,125» as 1125 and warned about a ceiling nobody was near.
  const n = parseMoneyInput(valor);
  return n != null && n >= techo;
}

function Stepper({
  id,
  label,
  value,
  onChange,
  hint,
  hintError = false,
  maxDigitos,
  onTope,
  min = 0,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  // El `Dispatch` del `useState` del padre, no una función cualquiera: hace
  // falta para el `step` de abajo.
  onChange: Dispatch<SetStateAction<string>>;
  hint: string | null;
  // EL SUELO DEL BOTÓN «−», configurable desde el 2026-10-14.
  //
  // Estaba fijo en 0, que es correcto para el inventario —un producto puede
  // tener cero unidades— y no lo es para la cantidad mínima del precio al
  // mayor: un umbral de 0 significa «el precio de mayor aplica siempre», que
  // es justo lo que ese campo existe para no decir. El dueño lo pidió con el
  // mínimo en 1.
  //
  // Solo frena al BOTÓN. Teclear sigue permitido, y si se escribe un 0 lo
  // dice el `hint` — bloquear el teclado impediría borrar el contenido para
  // escribir otro número, que es como se corrige un campo en un teléfono.
  min?: number;
  // EL AVISO EN ROJO. Un `hint` normal es gris y se lee como una nota al pie;
  // esto es el campo diciendo que no acepta lo que se le esta dando, y tiene
  // que distinguirse de un consejo.
  hintError?: boolean;
  // CUANTOS DIGITOS ENTEROS CABEN. Cuando se pasa, la pulsacion NO ENTRA --
  // pedido por el dueno el 2026-10-15, despues de ver que teclear un numero
  // imposible te dejaba seguir escribiendo y solo te avisaba debajo.
  //
  // Se cuentan los digitos del lado entero y no los caracteres del campo: con
  // `1234567890,5` son once digitos y doce caracteres, y el limite de verdad
  // --`numeric(14,3)` en la base-- es de once ENTEROS. Contar caracteres
  // rechazaria un numero valido por llevar coma.
  maxDigitos?: number;
  // Se llama cuando una pulsacion se rechaza, para que el padre pueda
  // explicar por que no pasa nada. Sin esto, el campo simplemente ignoraria
  // al dedo, que es la peor forma de decir que no.
  onTope?: () => void;
  disabled: boolean;
}) {
  // ACTUALIZACION FUNCIONAL, Y NO ES PREFERENCIA DE ESTILO. Antes esto leía
  // `value` de la prop, y tres toques seguidos al «+» dejaban la cantidad en
  // 1: React agrupa el lote y los tres manejadores leían el mismo render
  // viejo. Encontrado probando la ficha el 2026-10-10.
  const step = (delta: number) =>
    onChange((prev) => {
      const n = Number(String(prev).replace(",", ".")) || 0;
      return String(Math.max(min, n + delta));
    });

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {/* 32px AND NOT 40, so the row is exactly as tall as its own field.
          The owner reported on 2026-10-20 that the fields of step 1/4 looked
          «muy cercanos unos de otros». Measured: the column's gap is already
          the 16px he asked for, and the two rows that read as tighter were
          this one — its buttons were `size-10`, 8px taller than the 32px
          `Input` between them, so the row grew 4px above and 4px below and
          ate the air on both sides. Label-to-field came out 12 instead of 8,
          and field-to-next-label 20 instead of 16.

          This is the rule `DESIGN-SYSTEM.md` already settled after the same
          mismatch on `CountryCodeSelect`: the 40px rule is about LABELLED
          buttons, which line up with each other; a control that is half of a
          field lines up with its field. A `−`/`+` beside a number is half of
          a field. And the fix goes on the control, never on the `Input` —
          raising the base input would move signup, client creation and
          movements all at once, which is its own pass with its own tests. */}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-8 shrink-0"
          aria-label={`Restar uno en ${label}`}
          disabled={disabled}
          onClick={() => step(-1)}
        >
          <Minus className="size-4" />
        </Button>
        <Input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(e) => {
            const nuevo = e.target.value;
            // SE DEJA BORRAR SIEMPRE. Un tope que tambien bloquea la tecla de
            // retroceso deja el campo atascado en un numero que no se puede
            // corregir -- y en un telefono, corregir es borrar y reescribir.
            if (maxDigitos != null && nuevo.length > value.length) {
              const parteEntera = nuevo.split(/[.,]/)[0].replace(/[^0-9]/g, "");
              if (parteEntera.length > maxDigitos) {
                onTope?.();
                return;
              }
            }
            onChange(nuevo);
          }}
          placeholder="0"
          aria-invalid={hintError}
          disabled={disabled}
          className={`text-center tabular-nums ${hintError ? "border-destructive" : ""}`}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-8 shrink-0"
          aria-label={`Sumar uno en ${label}`}
          disabled={disabled}
          onClick={() => step(1)}
        >
          <Plus className="size-4" />
        </Button>
      </div>
      {hint ? (
        <p
          className={`text-xs leading-relaxed ${hintError ? "text-destructive" : "text-muted-foreground"}`}
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function TierSection({
  tier,
  label,
  ventaLabel,
  activa,
  onActivaChange,
  price,
  onPriceChange,
  margin,
  onMarginChange,
  cost,
  costCurrency,
  costUsable,
  onNeedCost,
  onNeedRateCurrency,
  currencies,
  onAddCurrency,
  onRemoveCurrency,
  rates,
  fixed,
  onFixedChange,
  espejo,
  onEspejo,
  ultimaTecleada,
  onTyped,
  disabled,
  extra,
  sinPrecio = false,
}: {
  tier: PriceTier;
  label: string;
  ventaLabel: string;
  activa: boolean;
  onActivaChange: (v: boolean) => void;
  price: string;
  onPriceChange: (next: string) => void;
  margin: string;
  onMarginChange: (next: string) => void;
  cost: number | null;
  costCurrency: CostCurrency;
  costUsable: boolean;
  onNeedCost: () => void;
  onNeedRateCurrency: () => void;
  currencies: PriceCurrency[];
  onAddCurrency: (c: PriceCurrency) => void;
  onRemoveCurrency: (c: PriceCurrency) => void;
  rates: BolivarRates | null;
  fixed: Partial<Record<PriceCurrency, string>>;
  onFixedChange: (next: Partial<Record<PriceCurrency, string>>) => void;
  // Currencies that carry the base's number (see `espejo` in the editor).
  espejo: PriceCurrency[];
  onEspejo: (c: PriceCurrency) => void;
  // Held by the parent so the review and the save read the same currency after this step
  // unmounts. `null` means none typed yet in this visit.
  ultimaTecleada: PriceCurrency | null;
  onTyped: (c: PriceCurrency) => void;
  disabled: boolean;
  extra?: React.ReactNode;
  // «Continuar» found no price in this tier: its fields are drawn red.
  sinPrecio?: boolean;
}) {
  const usdEur = useUsdEurDecimals();
  const base = currencies[0];
  const priceNumber = (() => {
    const n = parseTypedAmount(price);
    return n != null && n > 0 ? n : null;
  })();

  // EL COSTO SE CONVIERTE A LA BASE DE ESTE ESCALÓN ANTES DE DIVIDIR.
  //
  // Es el fallo que reportó el dueño el 2026-10-22: con el costo en dólares y
  // la base del escalón en euros, esto restaba euros menos dólares. El
  // porcentaje que salía no coincidía con ningún preajuste, así que el
  // desplegable se quedaba donde estaba mientras el precio SÍ cambiaba --que
  // es justo lo que él vio--. La conversión vive dentro de `marginFromPrice`,
  // que desde entonces exige las monedas en su firma.
  // THE MARGIN IS THE ONE OF THE LAST PRICE TYPED, owner's decision of 2026-11-16: «El precio
  // por defecto de Dólar no tiene ícono de cadena, simplemente al tipear cambia el porcentaje
  // del margen, aplíca ese comportamiento también para Euro», with «Cada moneda su precio».
  //
  // This DISPLACES «O HAY MARGEN, O HAY PRECIOS FIJOS POR MONEDA» (2026-10-20): one typed
  // non-base price used to switch the margin off, and the way back was relinking it with the
  // chain. The chain is gone, so every price is typed the same way and the margin simply reads
  // whichever one was typed last. A currency that was never typed follows the rate, and the
  // last typed one falls back to the base when it is emptied and relinked (or removed).
  //
  // The rule itself lives in `precioDelMargen`, shared with the review and the save.
  const delMargen = precioDelMargen(ultimaTecleada, currencies, fixed, priceNumber, costCurrency);
  const deLaUltima = delMargen?.moneda ?? base;
  const precioDeLaUltima = delMargen?.precio ?? null;
  const derived =
    precioDeLaUltima != null
      ? marginFromPrice(cost, costCurrency, precioDeLaUltima, deLaUltima, rates)
      : null;

  // ONE MARGIN PER TYPED PRICE (owner's request of 2026-12-10, see `margenesPorMoneda`). The
  // base and a mirror carry the base's number; a pinned currency its own; one following the rate
  // gives none. With a single figure the line below stays the sentence it always was.
  const margenes = margenesPorMoneda(
    cost,
    costCurrency,
    Object.fromEntries(
      currencies.map((c) => [
        c,
        c === base || (!estaDesvinculada(fixed, c) && espejo.includes(c))
          ? priceNumber
          : estaDesvinculada(fixed, c)
            ? parseTypedAmount(fixed[c] ?? "")
            : null,
      ]),
    ),
    rates,
  );

  // EL DESPLEGABLE NO ENSEÑA UN PORCENTAJE SI DE AHI NO SALE NINGUN NUMERO.
  //
  // Reportado por el dueño el 2026-10-10: con la moneda del costo en «Otro»
  // —de la que no tenemos tasa— la ficha seguía diciendo «30 %». Ese 30 % no
  // calculaba nada, pero se leía como si el precio de abajo saliera de él.
  //
  // Sin costo pasa lo mismo, así que las dos situaciones comparten respuesta:
  // «Otro (escribe el precio)», que es exactamente lo que está ocurriendo.
  //
  // El desplegable sigue sin apagarse por falta de costo: el dueño pidió que
  // al intentar elegir se señale el costo en rojo, y un control apagado no
  // dice qué falta.
  // ── QUÉ PREAJUSTE SE ENSEÑA: EL QUE REPRODUCE ESTE PRECIO ───────────
  //
  // Se preguntaba al revés --calcular el margen del precio y buscarlo en la
  // lista-- y eso no sobrevive al redondeo. El precio se guarda a dos
  // decimales, así que un 30 % sobre un costo convertido vuelve como 30,03 y
  // `includes(30.03)` es falso: el desplegable decía «Otro» sobre un precio
  // que ÉL mismo acababa de calcular.
  //
  // SE VIO AL ESCRIBIR LA PRUEBA del fallo de monedas cruzadas el 2026-10-22,
  // no en la pantalla: con un costo de $10 al 30 % en euros, la ida da 11,56
  // y la vuelta 30,03. Arreglar solo la conversión habría dejado el
  // desplegable igual de quieto por otro motivo.
  //
  // PREGUNTANDO AL REVÉS NO HAY TOLERANCIA QUE INVENTAR: se compara el precio
  // con el que cada preajuste ESCRIBIRÍA, con la misma función y el mismo
  // redondeo, así que o cuadra al céntimo o no es ese.
  const presetQueCuadra =
    precioDeLaUltima != null && costUsable && cost != null
      ? (MARGIN_PRESETS as readonly number[]).find((m) => {
          const p = priceFromCost(cost, costCurrency, m, deLaUltima, rates, usdEur);
          return p != null && Math.abs(p - precioDeLaUltima) < moneyTolerance(deLaUltima);
        })
      : undefined;

  const selectValue = !costUsable
    ? "otro"
    : presetQueCuadra != null
      ? String(presetQueCuadra)
      : derived != null
        ? "otro"
        : margin;

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      {/* EL INTERRUPTOR VA ARRIBA Y MANDA SOBRE TODA LA TARJETA. Apagado, la
          sección se pliega hasta esta fila — es la tarjeta cerrada del
          mockup— y lo que hay debajo deja de existir para el guardado. */}
      <div className="flex items-center justify-between gap-4">
        <Label htmlFor={`venta_${tier}`} className="text-base">
          {ventaLabel}
        </Label>
        <Switch
          id={`venta_${tier}`}
          checked={activa}
          disabled={disabled}
          onCheckedChange={onActivaChange}
        />
      </div>

      {!activa ? null : (
      <>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`margen_${tier}`}>{label}</Label>
        <Select
          value={selectValue}
          disabled={disabled}
          onValueChange={(v) => {
            if (v === "otro") {
              document
                .getElementById(deLaUltima === base ? `precio_${tier}` : `precio_${tier}_${deLaUltima}`)
                ?.focus();
              return;
            }
            onMarginChange(v);
            if (cost == null) {
              // FALTA EL COSTO. El campo se pinta en rojo y lo dice.
              onNeedCost();
              return;
            }
            // HAY COSTO PERO SU MONEDA NO CONVIERTE («Otro»). Aquí NO se pinta
            // el costo en rojo, y esa distinción es el fallo que reportó el
            // dueño el 2026-10-10: la pantalla decía «Primero pon el costo»
            // con un 5 escrito justo encima. El costo está; lo que falta es
            // una moneda de la que sepamos la tasa.
            //
            // Hasta el 2026-10-14 esto se limitaba a NO HACER NADA y confiar en
            // el texto informativo de debajo del costo. El dueño pidió que se
            // diga: un desplegable que acepta tu elección y luego no cambia
            // nada se lee como que la pantalla está rota.
            if (!costUsable) {
              onNeedRateCurrency();
              return;
            }
            // A PRESET WRITES THE PRICE THE MARGIN IS READ FROM: the last one typed. Writing the
            // base instead would leave the margin on screen describing another figure.
            const siguiente = priceFromCost(cost, costCurrency, Number(v), deLaUltima, rates, usdEur);
            if (siguiente == null) return;
            const texto = formatAmountForInput(siguiente, { miles: true });
            if (deLaUltima === base) onPriceChange(texto);
            else onFixedChange({ ...fixed, [deLaUltima]: texto });
          }}
        >
          <SelectTrigger id={`margen_${tier}`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MARGIN_PRESETS.map((m) => (
              <SelectItem key={m} value={String(m)}>
                {formatPercent(m)}
              </SelectItem>
            ))}
            <SelectItem value="otro">Otro (escribe el precio)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <PriceRows
        tier={tier}
        price={price}
        onPriceChange={onPriceChange}
        basePrice={priceNumber}
        currencies={currencies}
        onAddCurrency={onAddCurrency}
        onRemoveCurrency={onRemoveCurrency}
        rates={rates}
        fixed={fixed}
        onFixedChange={onFixedChange}
        espejo={espejo}
        onEspejo={onEspejo}
        onTyped={onTyped}
        disabled={disabled}
        sinPrecio={sinPrecio}
      />

      {extra}

      {!costUsable ? null : margenes.length > 1 ? (
        <GananciaPorMoneda margenes={margenes} />
      ) : derived != null && derived < 0 ? (
        /* UNA PERDIDA SE LLAMA PERDIDA. «Tu ganancia es del -10 %» es una
           contradicción, y en una pantalla de dinero se lee como un fallo de
           cuentas en vez de como un aviso. No se bloquea: liquidar o mover
           mercancía por vencer son casos reales. */
        <p className="text-xs leading-relaxed text-destructive">
          A ese precio vendes <strong>por debajo de lo que te costó</strong>: pierdes{" "}
          {formatPercent(Math.abs(derived))}.
        </p>
      ) : derived != null ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          A ese precio tu ganancia es del{" "}
          <strong className="text-foreground">{formatPercent(derived)}</strong>.
        </p>
      ) : null}
      </>
      )}
    </div>
  );
}

// THE MARGIN LINE WHEN THE TIER HAS TWO TYPED PRICES, the form the owner chose on 2026-12-10:
// «A ese precio tu ganancia es del 400 % en dólares y del 450 % en euros». A loss keeps its own
// words, as in the single-currency line («UNA PERDIDA SE LLAMA PERDIDA»), and paints the line red
// even when only one currency loses: the other one gaining does not make that price safe.
const EN_MONEDA: Partial<Record<PriceCurrency, string>> = {
  USD: "dólares",
  EUR: "euros",
  COP: "pesos",
  VES: "bolívares",
};

function enLista(partes: React.ReactNode[]): React.ReactNode[] {
  return partes.flatMap((p, i) => (i === 0 ? [p] : [i === partes.length - 1 ? " y " : ", ", p]));
}

function GananciaPorMoneda({ margenes }: { margenes: MargenDeMoneda[] }) {
  const gana = margenes.filter((m) => m.pct >= 0);
  const pierde = margenes.filter((m) => m.pct < 0);
  const cifra = (m: MargenDeMoneda, conDel: boolean) => (
    <span key={m.moneda}>
      {conDel ? "del " : ""}
      <strong className={pierde.length ? undefined : "text-foreground"}>{formatPercent(Math.abs(m.pct))}</strong>{" "}
      en {EN_MONEDA[m.moneda] ?? m.moneda}
    </span>
  );
  if (!pierde.length) {
    return (
      <p className="text-xs leading-relaxed text-muted-foreground">
        A ese precio tu ganancia es {enLista(gana.map((m) => cifra(m, true)))}.
      </p>
    );
  }
  return (
    <p className="text-xs leading-relaxed text-destructive">
      {gana.length ? <>A ese precio tu ganancia es {enLista(gana.map((m) => cifra(m, true)))}, pero </> : "A ese precio "}
      vendes <strong>por debajo de lo que te costó</strong>: pierdes {enLista(pierde.map((m) => cifra(m, false)))}.
    </p>
  );
}

// `precioDelMargen` (which price the margin is read from) moved to
// `lib/products/margin-price.ts` on 2026-11-26: the quick sheet of a sale re-saves catalogue
// products and must store the same margin this editor would.

// ── WHAT A CURRENCY IS WORTH, IN ONE PLACE ─────────────────────────────────
//
// Two screens need this answer and they must not disagree: the price rows of
// step 2/4, where it is typed, and the review of 4/4, where it is read back. A
// review that computes the figure its own way is worse than no review — it
// confirms a number the save will not write.
//
// `calculadoDe` is the LINKED value: the base is itself, everything else
// follows the rate. `mostradoDe` adds the override on top, because a currency
// whose chain is broken is worth what the owner typed and nothing else.
function calculadoDe(
  currency: PriceCurrency,
  base: PriceCurrency,
  precioBase: number | null,
  rates: BolivarRates | null, usdEur: UsdEurDecimals,
): number | null {
  if (currency === base) return precioBase;
  if (precioBase == null || !rates) return null;
  return priceIn(currency, { amount: precioBase, currency: base }, rates, usdEur).amount;
}

function mostradoDe(
  currency: PriceCurrency,
  base: PriceCurrency,
  precioBase: number | null,
  fijos: Partial<Record<PriceCurrency, string>>,
  rates: BolivarRates | null, usdEur: UsdEurDecimals,
): number | null {
  return estaDesvinculada(fijos, currency)
    ? parseTypedAmount(fijos[currency] ?? "")
    : calculadoDe(currency, base, precioBase, rates, usdEur);
}

function PriceRows({
  tier,
  price,
  onPriceChange,
  basePrice,
  currencies,
  onAddCurrency,
  onRemoveCurrency,
  rates,
  fixed,
  onFixedChange,
  espejo,
  onEspejo,
  onTyped,
  disabled,
  sinPrecio = false,
}: {
  tier: PriceTier;
  price: string;
  onPriceChange: (next: string) => void;
  basePrice: number | null;
  currencies: PriceCurrency[];
  onAddCurrency: (c: PriceCurrency) => void;
  onRemoveCurrency: (c: PriceCurrency) => void;
  rates: BolivarRates | null;
  fixed: Partial<Record<PriceCurrency, string>>;
  onFixedChange: (next: Partial<Record<PriceCurrency, string>>) => void;
  espejo: PriceCurrency[];
  onEspejo: (c: PriceCurrency) => void;
  // Which currency was typed last, so the margin above can read its price.
  onTyped: (c: PriceCurrency) => void;
  disabled: boolean;
  sinPrecio?: boolean;
}) {
  const usdEur = useUsdEurDecimals();
  const base = currencies[0];

  // COLOMBIA: UNA SOLA FILA, y eso no es un hueco. Un negocio colombiano cobra
  // en pesos y no tiene tasa de ninguna clase.
  if (!rates) {
    return (
      <PriceRow
        currency={base}
        label={`Precio en ${CURRENCY_LABEL[base]?.toLowerCase() ?? base}`}
        value={price}
        onChange={onPriceChange}
        disabled={disabled}
        inputId={`precio_${tier}`}
        invalido={sinPrecio}
      />
    );
  }

  // Lo que todavia se puede anadir.
  const inactivas = SELLABLE.filter((c) => !currencies.includes(c));
  const enBolivares = (amount: number | null, currency: PriceCurrency) =>
    amount == null ? null : priceIn("VES", { amount, currency }, rates, usdEur).amount;

  return (
    <div className="flex flex-col gap-3">
      {currencies.map((currency) => {
        const esBase = currency === base;
        // DESVINCULADO LO DICE LA CLAVE, NO EL TEXTO. Reportado por el dueño
        // el 2026-10-14: al romper la cadena y borrar el campo para escribir
        // otro número, el valor volvía solo a la equivalencia calculada y el
        // campo se quedaba en solo lectura.
        //
        // La causa era esta línea, que decía `(fixed[currency] ?? "").trim()
        // !== ""`: el estado «este precio lo pongo yo» y el contenido del
        // campo eran el MISMO dato, así que vaciar el campo equivalía a volver
        // a vincularlo. Y vaciarlo es el primer gesto de escribir otro número.
        //
        // Ahora el estado vive en si la clave EXISTE en `fixed`. Romper la
        // cadena la crea, volver a vincular la borra, y lo que haya escrito
        // dentro —incluido nada— es asunto del tendero mientras escribe.
        //
        // El servidor ya lo soportaba: al construir los `product_price_overrides`
        // descarta los importes nulos o no positivos, así que una clave con el
        // texto vacío no guarda ninguna fila. No hacía falta tocarlo.
        const manual = estaDesvinculada(fixed, currency);
        // A MIRROR SHOWS THE BASE'S OWN TEXT, the same number and not the base converted.
        // Owner's request of 2026-12-10; see `espejo` in the editor.
        const enEspejo = !esBase && !manual && espejo.includes(currency);
        const calculado = enEspejo ? basePrice : calculadoDe(currency, base, basePrice, rates, usdEur);
        const mostrado = manual ? parseTypedAmount(fixed[currency] ?? "") : calculado;
        const bs = enBolivares(mostrado, currency);

        return (
          <PriceRow
            key={currency}
            currency={currency}
            label={
              esBase
                ? `Precio ${CURRENCY_LABEL[currency] ?? currency}`
                : manual
                  ? `Precio fijado en ${CURRENCY_LABEL[currency] ?? currency}`
                  : `Precio ${CURRENCY_LABEL[currency] ?? currency}`
            }
            // LA FILA CALCULADA SE ESCRIBE COMO LA QUE SE TECLEA.
            //
            // Reportado por el dueño el 2026-10-24: la fila del euro decía
            // «€2,230,987.52» mientras la de al lado, editable, decía
            // «2.500.000». Dos formas de escribir dinero en dos campos
            // pegados, dentro del mismo control.
            //
            // Y lo que lo delataba estaba aquí mismo: romper el vínculo de esa
            // fila la pasa a `formatAmountForInput(calculado, { miles: true })`
            // —ver el `onToggle` de más abajo—, o sea que pulsar el candado
            // cambiaba el formato del MISMO número. Usar el mismo escritor en
            // los dos estados quita la diferencia de raíz.
            //
            // La moneda no se pierde al quitar el símbolo: la fila la nombra
            // en su rótulo («Precio Euro») y la repite su bandera.
            //
            // NO CHAIN SINCE 2026-11-16 (owner's request, quoted in TierSection): a row that
            // follows the rate is an ordinary field showing the calculated figure, and typing in
            // it pins it, exactly as the base is typed. The pinned state still lives in whether
            // the KEY exists, so emptying the field to retype keeps it pinned (the 2026-10-14
            // fix); only LEAVING it empty relinks it, and it shows the rate again.
            value={
              esBase
                ? price
                : manual
                  ? (fixed[currency] ?? "")
                  : enEspejo
                    ? price
                    : calculado == null
                    ? ""
                    : formatAmountForInput(calculado, { miles: true })
            }
            disabled={disabled}
            invalido={sinPrecio}
            inputId={esBase ? `precio_${tier}` : `precio_${tier}_${currency}`}
            onChange={(next) => {
              onTyped(currency);
              if (esBase) onPriceChange(next);
              else onFixedChange({ ...fixed, [currency]: next });
            }}
            onBlur={
              esBase
                ? undefined
                : () => {
                    if (!manual || (fixed[currency] ?? "").trim() !== "") return;
                    const next = { ...fixed };
                    delete next[currency];
                    onFixedChange(next);
                    // EMPTIED, IT GOES BACK TO THE BASE'S NUMBER, not to the rate (2026-12-10):
                    // relinking to the rate is what wrote the €4,59 the owner asked to stop.
                    onEspejo(currency);
                  }
            }
            // LA EQUIVALENCIA VA DEBAJO DE CADA MONEDA, del frame 1192:4185.
            // Antes era una fila suelta al final, que decía lo que vale el
            // precio base y nada de las demás. Así cada línea dice lo que de
            // verdad le van a pagar por ESA.
            bolivares={bs == null ? null : conHoy(formatPriceAmount(bs, "VES", usdEur))}
            onRemove={currencies.length <= 1 ? null : () => onRemoveCurrency(currency)}
          />
        );
      })}

      {inactivas.map((currency) => (
        <div key={currency} className="flex items-center justify-between gap-2">
          <Label className="flex min-w-0 shrink items-center gap-1.5 text-xs font-normal text-muted-foreground">
            <CurrencyFlagIcon currency={currency} />
            <span className="truncate">Precio {CURRENCY_LABEL[currency] ?? currency}</span>
          </Label>
          {/* EL MISMO ENVOLTORIO QUE UNA FILA ACTIVA, y esto no es cosmética:
              la fila activa agrupa su campo y el hueco de la papelera con
              `gap-1`, y esta los tenía sueltos dentro del `gap-2` de la fila.
              Cuatro píxeles de diferencia, suficientes para que el botón
              «Agregar» no cuadrara con el campo de arriba. Reportado por el
              dueño el 2026-10-10 como «alineados a la derecha». */}
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 w-32 shrink-0"
              disabled={disabled}
              onClick={() => onAddCurrency(currency)}
            >
              <Plus className="size-4" /> Agregar
            </Button>
            <span className="inline-block size-6" aria-hidden="true" />
          </div>
        </div>
      ))}

      {/* WHERE THE RATE COMES FROM, AND HOW TO OPT OUT OF IT.
          Text written by the owner on 2026-10-20, replacing «"Hoy" es lo que
          vale ese precio en bolívares con la tasa de hoy, y se mueve con ella.
          Puedes romper la cadena de una moneda para escribir tú su precio».

          The old line explained the mechanism — what «Hoy» means and that it
          moves. The new one answers the question a shopkeeper actually brings
          to a rate he did not type: where does this number come from. The
          mechanism was never the doubt; the provenance was.

          THE ICON IS DRAWN, NOT NAMED, because the owner wrote it as an icon
          in the sentence. `Link2` and not `Unlink`: it is what the button
          shows while the price IS linked, which is the only state in which
          someone would go looking for this instruction. Showing the other one
          would send them hunting for a control that is not on screen yet. */}
      {/* FIRST SENTENCE ONLY since 2026-11-16, owner's choice: the second one told how to use
          the chain, which no longer exists. */}
      <p className="text-xs leading-relaxed text-muted-foreground">
        Las tasas de Sevenz provienen de fuentes públicas.
      </p>
    </div>
  );
}

function PriceRow({
  currency,
  label,
  value,
  onChange,
  readOnly,
  disabled,
  inputId,
  onBlur,
  onRemove,
  bolivares,
  invalido = false,
}: {
  currency: PriceCurrency;
  label: string;
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  disabled: boolean;
  inputId: string;
  onBlur?: () => void;
  onRemove?: (() => void) | null;
  bolivares?: string | null;
  // Red like any required field left empty (DESIGN-SYSTEM.md, required inputs).
  invalido?: boolean;
}) {
  const usdEur = useUsdEurDecimals();
  // LOS MILES, MIENTRAS SE TECLEA. Una fila, un componente, un hook: este
  // componente se pinta dentro de un `.map` sobre las monedas del escalón, y
  // un hook no puede vivir dentro de ese `.map` —React exige el mismo orden de
  // hooks en cada pintado y quitar una moneda lo rompería—. Por eso la fila ya
  // era un componente y aquí solo se le añade el hook.
  //
  // En una fila CALCULADA (`readOnly`) el `onChange` no se dispara nunca, así
  // que el hook no hace nada: lo que la deja agrupada es que quien calcula su
  // valor ya lo escribe con `formatAmountForInput(..., { miles: true })`.
  // The cap follows the currency being typed: the business's two or three decimals in dollars and euros,
  // four in bolívares, two in pesos. A fourth decimal typed in dollars was rounded away on save.
  const { ref: refPrecio, onChange: alTeclearPrecio } = useGroupedAmount(value, (t) => onChange?.(t), moneyDecimals(currency, usdEur));

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <Label
          htmlFor={inputId}
          className="flex min-w-0 shrink items-center gap-1.5 text-xs font-normal text-muted-foreground"
        >
          <CurrencyFlagIcon currency={currency} />
          <span className="truncate">{label}</span>
        </Label>

        <div className="flex shrink-0 items-center gap-1">
          <Input
            id={inputId}
            inputMode="decimal"
            value={value}
            readOnly={readOnly}
            disabled={disabled}
            ref={refPrecio}
            onChange={alTeclearPrecio}
            onBlur={onBlur}
            aria-invalid={invalido || undefined}
            placeholder="00.00"
            className={`h-10 w-32 text-right tabular-nums ${readOnly ? "bg-muted/50" : ""}`}
          />

          {onRemove ? (
            <button
              type="button"
              disabled={disabled}
              onClick={onRemove}
              aria-label={`Quitar ${currency} de este producto`}
              className="rounded p-1 text-destructive outline-none transition-colors hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
            >
              <Trash2 className="size-4" />
            </button>
          ) : (
            // Hueco del mismo ancho: sin él la columna de importes queda
            // torcida entre una fila con papelera y otra sin ella.
            <span className="inline-block size-6" aria-hidden="true" />
          )}
        </div>
      </div>

      {bolivares ? (
        <span className="pl-[21px] text-xs text-muted-foreground tabular-nums">{bolivares}</span>
      ) : null}
    </div>
  );
}

// ============================================================================
// THE PIECES OF THE REVIEW SCREEN — frame `1465:19856`
//
// The frame draws two shapes and only two, so there are two row components
// here and no third one invented to tidy something up.

// ── ONE FIELD, READ BACK ───────────────────────────────────────────────────
//
// Label on the left in 12px muted, value on the right in 14px primary, 8px of
// air above and below. The optional flag sits OUTSIDE the value, which is how
// the frame nests it (`1465:19912`): the currency belongs to the row, not to
// the number, so it stays put while the figure grows.
//
// NO SEPARATOR LINE. The earlier version drew a `border-b` under every row;
// the frame has none, and with rows this short the rules were doing the work
// the 8px of padding already does, turning a list of six facts into six boxes.
function FilaDeRepaso({
  nombre,
  valor,
  moneda,
}: {
  nombre: string;
  valor: React.ReactNode;
  moneda?: PriceCurrency | string | null;
}) {
  return (
    <div className="flex items-center gap-1 py-2">
      <span className="min-w-0 flex-1 text-xs leading-4 text-muted-foreground">{nombre}</span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 text-right text-sm leading-5 tabular-nums">
        {valor}
      </span>
      {moneda ? (
        <CurrencyFlagIcon currency={moneda as PriceCurrency} className="size-4 shrink-0" />
      ) : null}
    </div>
  );
}

// ── A FIELD WHOSE VALUE NEEDS THE WHOLE WIDTH ──────────────────────────────
//
// The frame gives Description its own shape (`1465:19916`): label on its own
// line, text underneath at full width, still inside the same 8px rhythm. A
// paragraph squeezed into the right-hand half of a two-column row wraps after
// four words, which is why this is drawn differently rather than reusing the
// row above.
function FilaAncha({ nombre, children }: { nombre: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col justify-center gap-1 py-2">
      <span className="text-xs leading-4 text-muted-foreground">{nombre}</span>
      <div className="flex items-center text-sm leading-5">{children}</div>
    </div>
  );
}

// WHAT A FIELD LEFT EMPTY SAYS. The frame spells this out once, on Proveedor:
// «No registrado». It is the only empty state the design draws, so it is the
// one every optional field uses here instead of a dash invented on the spot.
//
// AND EVERY ROW IS DRAWN, filled or not — which reverses what this screen did
// until 2026-10-20. Hiding the empty ones seemed kinder («what matters is what
// you DID fill in») and it is wrong for the job this screen has: the owner is
// checking a product before creating it, and the most expensive mistake is the
// field he believes he filled and did not. A row that is simply absent cannot
// be noticed; one that says «No registrado» can.
const SIN_DATO = "No registrado";

// UN BLOQUE POR FORMA DE VENTA, as the frame draws them: «Venta al detal» and
// «Venta al mayor», each with its margin and its prices. Only the tier that is
// switched on appears — a block titled «Venta al mayor» with nothing under it
// would claim the product sells wholesale without a price, the opposite of
// what is true.
function BloqueDeVenta({
  titulo,
  etiquetaDelMargen,
  margen,
  monedas,
  base,
  precioBase,
  fijos,
  rates,
  minimo,
  costo,
  monedaDelCosto,
}: {
  titulo: string;
  etiquetaDelMargen: string;
  margen: number | null;
  monedas: PriceCurrency[];
  base: PriceCurrency;
  precioBase: number | null;
  fijos: Partial<Record<PriceCurrency, string>>;
  rates: BolivarRates | null;
  minimo?: string;
  costo: number | null;
  monedaDelCosto: CostCurrency | null;
}) {
  const usdEur = useUsdEurDecimals();
  // ONE MARGIN PER TYPED PRICE when there are two or more: «400 % en $ · 450 % en €», owner's
  // request of 2026-12-10. With a single price the row is the stored margin, as before.
  const margenes = margenesPorMoneda(
    costo,
    monedaDelCosto,
    preciosDelBloque(
      precioBase == null ? null : { amount: precioBase, currency: base },
      Object.fromEntries(
        (Object.keys(fijos) as PriceCurrency[]).map((c) => [c, parseTypedAmount(fijos[c])]),
      ),
      monedas,
    ),
    rates,
  );
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm leading-5">{titulo}</p>
      <div className="flex flex-col">
        {/* THE MARGIN IS THE ONE ROW THAT DISAPPEARS WHEN EMPTY, and it is not
            an exception to the rule above — it is outside it. Every other row
            here holds something the owner TYPED, so an absent one could be a
            field he believes he filled, and «No registrado» is what lets him
            catch that. The margin is not typed: it is derived from the cost.
            With no cost there is no margin to report, and «Margen: No
            registrado» would accuse him of skipping a field that does not
            exist. Cost itself is already on this screen saying so. */}
        {margen == null ? null : (
          <FilaDeRepaso
            nombre={etiquetaDelMargen}
            valor={margenes.length > 1 ? textoDeMargenes(margenes, formatPercent) : formatPercent(margen)}
          />
        )}
        {/* EVERY CURRENCY THE TIER CARRIES, with the price actually in force —
            which is the bug the owner reported on 2026-10-20: *«el frame para
            verificar el producto antes de crearlo no está mostrando los
            precios seteados»*.

            It was reading `fixed`, the hand-pinned overrides, and nothing
            else. Those are the EXCEPTION: the ordinary way to price a product
            is to type the base and let the rest follow the rate, and that
            leaves `fixed` empty. So the screen said «Sin precio todavía» to
            someone who had typed a price two screens earlier — and said it
            directly above the button that creates the product. */}
        {monedas.map((c) => {
          const importe = mostradoDe(c, base, precioBase, fijos, rates, usdEur);
          return (
            <FilaDeRepaso
              key={c}
              nombre={`Precio ${CURRENCY_LABEL[c] ?? c}`}
              valor={importe == null ? SIN_DATO : formatPriceAmount(importe, c, usdEur)}
              moneda={c}
            />
          );
        })}
        {minimo ? <FilaDeRepaso nombre="A partir de" valor={`${minimo} unidades`} /> : null}
      </div>
    </div>
  );
}

// A CHECKED BOX, READ-ONLY. `PublishCheck` is the editable one from step 3/4
// and takes an `onChange`; this is the same shape with nothing behind it.
// ============================================================================
// 4/4 VERIFICA — frame `1465:19856`
//
// Everything typed, read back, before saving. The step did not exist in the
// old dialog and adds no field: it shows the same ones as the three before it.
//
// WHY A WHOLE SCREEN TO RE-READ. In the dialog the owner reached «Crear
// producto» with the form in front of him and could check it at a glance.
// Split into four, the save button lands on a screen showing three fields out
// of nine, so the last thing he saw before deciding was a third of what he was
// deciding about. This screen gives that glance back.
function valorDelCosto(cost: string, costCurrency: string, usdEur: UsdEurDecimals): string {
  const n = parseTypedAmount(cost);
  if (n == null) return SIN_DATO;
  return costCurrency === "OTHER"
    ? cost.trim()
    : formatPriceAmount(n, costCurrency as PriceCurrency, usdEur);
}

function Verifica({
  nombre,
  stock,
  cost,
  costCurrency,
  supplier,
  categoria,
  description,
  photos,
  photoCap,
  pubRetail,
  pubWholesale,
  ventaRetail,
  ventaWholesale,
  currencies,
  fixed,
  priceRetail,
  priceWholesale,
  margenRetail,
  margenWholesale,
  minQty,
  rates,
  promoLines = null,
}: {
  nombre: string;
  stock: string;
  cost: string;
  costCurrency: string;
  supplier: string;
  categoria: string | null;
  description: string;
  photos: string[];
  // The plan's cap: the photos over it are drawn blurred, as in the photos step.
  photoCap: number;
  pubRetail: boolean;
  pubWholesale: boolean;
  ventaRetail: boolean;
  ventaWholesale: boolean;
  currencies: Record<PriceTier, PriceCurrency[]>;
  fixed: Record<PriceTier, Partial<Record<PriceCurrency, string>>>;
  priceRetail: string;
  priceWholesale: string;
  margenRetail: number | null;
  margenWholesale: number | null;
  minQty: string;
  rates: BolivarRates | null;
  // CT-184 (frame 36): one line per campaign, «30% al detal y 25% al mayor de Black Friday» or
  // «No entra en Black Friday». Null: no row.
  promoLines?: string[] | null;
}) {
  const usdEur = useUsdEurDecimals();
  const publicando = pubRetail || pubWholesale;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col">
        <FilaDeRepaso nombre="Nombre del producto" valor={nombre.trim() || SIN_DATO} />
        <FilaDeRepaso nombre="Cantidad en inventario" valor={stock.trim() || SIN_DATO} />
        <FilaDeRepaso
          nombre="Costo"
          // FORMATTED AS MONEY, as the frame writes it (`$000.00`) and as
          // every other amount on this screen already is. Echoing the raw
          // «1.20» back puts the one figure the owner is checking in a
          // different shape from the prices right below it.
          //
          // «Otro» has no format to apply — that is the point of that option
          // — so its text is shown exactly as typed.
          valor={valorDelCosto(cost, costCurrency, usdEur)}
          // THE FLAG ONLY WHERE THERE IS A FIGURE TO QUALIFY. A currency icon
          // beside «No registrado» states the currency of an amount that does
          // not exist.
          moneda={cost.trim() ? costCurrency : null}
        />
        <FilaDeRepaso nombre="Proveedor" valor={supplier.trim() || SIN_DATO} />
        <FilaDeRepaso nombre="Categoría" valor={categoria ?? SIN_DATO} />
        <FilaAncha nombre="Descripción">
          {description.trim() ? (
            <DescriptionText text={description} className="min-w-0 flex-1" />
          ) : (
            <p className="min-w-0 flex-1 break-words">{SIN_DATO}</p>
          )}
        </FilaAncha>

        {/* FOTO: the frame draws the label and then the image across the full
            width underneath (`1465:20094`), not a 64px thumbnail inside the
            row. This screen is for looking at what is about to be published,
            and the photo is the one field whose mistake — the wrong shot, a
            blurry one — is invisible at thumbnail size. */}
        {/* FOTOS since CT-171 (frame `2119:21680`): the cover across the full width
            with its «Portada» mark, the other photos as thumbnails underneath. */}
        {photos.length ? (
          <div className="flex flex-col gap-2 pb-4">
            <FilaDeRepaso nombre={photos.length > 1 ? "Fotos" : "Foto"} valor="" />
            <div className={`relative ${PRODUCT_PHOTO_BOX}`}>
              <ProductPhoto
                path={photos[0]}
                alt="Portada del producto"
                width={640}
                height={640}
                className="size-full rounded-[10px] border"
              />
              {photos.length > 1 ? (
                <span className="absolute bottom-2 left-2 rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
                  Portada
                </span>
              ) : null}
            </div>
            {photos.length > 1 ? (
              <div className="flex gap-1.5">
                {/* Since 2026-12-09 the ones the customer does not see are blurred, with
                    a lock, as in the photos step (`HiddenProductPhoto`). */}
                {photos.slice(1).map((path, i) =>
                  isPhotoHiddenFromCustomer(i + 1, photoCap) ? (
                    <HiddenProductPhoto key={path} label={`Foto ${i + 2}: tu cliente no la ve. Ver el plan Max`}>
                      <ProductPhoto path={path} alt="" width={64} height={64} className="size-16" />
                    </HiddenProductPhoto>
                  ) : (
                    <ProductPhoto
                      key={path}
                      path={path}
                      alt={`Foto ${i + 2} del producto`}
                      width={64}
                      height={64}
                      className="size-16 rounded-lg border"
                    />
                  ),
                )}
              </div>
            ) : null}
          </div>
        ) : (
          <FilaDeRepaso nombre="Foto" valor={SIN_DATO} />
        )}
      </div>

      {/* ── THE PUBLISHING CARD ────────────────────────────────────────────
          The only bordered box the frame draws on this screen (`1465:20077`),
          and it earns the border: it is the one block whose state is not a
          number but a decision, and the only one with consequences outside the
          shop — what a stranger opening the catalogue link will see.

          READ-ONLY, not interactive. Editing it here would make this a fifth
          editing screen instead of the re-read it exists to be; «Editar» goes
          back to the step that owns it.

          EL COMPONENTE VIVE FUERA desde el 2026-10-26, porque la ficha del
          producto (frame `1730:14329`) dibuja esta misma tarjeta con el mismo
          razonamiento. Lo que había aquí era su original; se movió en vez de
          copiarse, que es la regla que `StickyActions` dejó escrita. */}
      <TarjetaDePublicacion
        publicando={publicando}
        alMayor={pubWholesale}
        alDetal={pubRetail}
      />

      {ventaRetail ? (
        <BloqueDeVenta
          titulo="Venta al detal"
          etiquetaDelMargen="Margen al detal"
          margen={margenRetail}
          monedas={currencies.retail}
          base={currencies.retail[0]}
          precioBase={parseTypedAmount(priceRetail)}
          fijos={fixed.retail}
          rates={rates}
          costo={parseTypedAmount(cost)}
          monedaDelCosto={(costCurrency || null) as CostCurrency | null}
        />
      ) : null}
      {ventaWholesale ? (
        <BloqueDeVenta
          titulo="Venta al mayor"
          // THE FRAME SAYS «Margen al detal» HERE TOO, and that is a slip in
          // the design, not a decision: this is the wholesale block. Copying it
          // literally would put a label in front of the owner naming the wrong
          // tier, on the screen he opens to catch exactly that kind of mistake.
          // Flagged to the owner on delivery.
          etiquetaDelMargen="Margen al mayor"
          margen={margenWholesale}
          monedas={currencies.wholesale}
          base={currencies.wholesale[0]}
          precioBase={parseTypedAmount(priceWholesale)}
          fijos={fixed.wholesale}
          rates={rates}
          minimo={minQty.trim() || undefined}
          costo={parseTypedAmount(cost)}
          monedaDelCosto={(costCurrency || null) as CostCurrency | null}
        />
      ) : null}
      {promoLines && promoLines.length > 0 ? (
        <FilaAncha nombre="Promoción">
          <div className="flex min-w-0 flex-1 flex-col">
            {promoLines.map((l) => (
              <p key={l} className="break-words">{l}</p>
            ))}
          </div>
        </FilaAncha>
      ) : null}
    </div>
  );
}
