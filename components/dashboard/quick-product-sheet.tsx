"use client";

import { moneyDecimals, roundMoney } from "@/lib/money/decimals";
import { useUsdEurDecimals } from "@/components/money-decimals";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { DescriptionField } from "@/components/dashboard/description-field";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { avisarCuentaPausada } from "@/lib/cuenta-pausada";
import { ProductPhotoInput } from "@/components/dashboard/product-photo-input";
import {
  createProduct,
  editarProductoDesdeVenta,
  productNameTaken,
  promocionesParaProductoNuevo,
  updateProduct,
  type BloqueosDeEdicion,
} from "@/app/(app)/productos/actions";
import { contextoParaMonto } from "@/app/(app)/ventas/actions";
import { DuplicateProductNameDialog } from "@/components/dashboard/duplicate-product-name-dialog";
import { BelowCostDialog } from "@/components/dashboard/below-cost-dialog";
import { pricesBelowCost, type BelowCostPrice } from "@/lib/products/below-cost";
import { BolivarHint } from "@/components/dashboard/bolivar-hint";
import type { BolivarRates } from "@/lib/products/price";
import {
  currencyName,
  formatAmountForInput,
  formatPriceAmount,
  marginFromPrice,
  parseTypedAmount,
  type PriceCurrency,
} from "@/lib/products/price";
import { useGroupedAmount } from "@/hooks/use-grouped-amount";
import { BarcodeField } from "@/components/barcode/barcode-field";
import { PromoNewProductField } from "@/components/dashboard/promo-new-product-field";
import { changedChoices, groupOf, initialChoices, type NewProductPromo, type NewProductPromoChoice } from "@/lib/promotions/new-product";
import { applyPromotion } from "@/lib/promotions/pricing";

// REGISTRAR UN PRODUCTO SIN SALIR DE LA VENTA — frame `1389:9169`, 2026-10-18.
//
// ===========================================================================
// ES UN FORMULARIO SINTETIZADO, Y ESO ES LA DECISIÓN, NO UN ATAJO
//
// La ficha completa del catálogo (`ProductoFlujo`) pide escalón al
// detal y al mayor, monedas activas por escalón, precios fijados a mano, costo
// con su moneda, margen, proveedor, stock inicial y mínimo de mayoreo. Todo
// eso existe porque el catálogo lo necesita.
//
// Aquí el tendero tiene un cliente delante y un producto en la mano que no
// está apuntado. Pedirle veinte campos en ese momento es garantizar que no lo
// apunte. El frame pide seis —nombre, precio, moneda, cuántas, publicar,
// foto— y una descripción opcional.
//
// LO QUE NO SE PREGUNTA SE GUARDA VACÍO, NO INVENTADO: sin costo no hay
// margen, sin mayoreo no hay mínimo. El producto queda a medias a propósito y
// se puede completar después desde el catálogo, que es donde esos campos
// tienen sentido.
//
// ===========================================================================
// Y CREA **Y** AGREGA, en un solo botón
//
// «Agregar $00.00» es lo que dice el frame, y describe las dos cosas: el
// producto nace en el catálogo y entra en el carrito con la cantidad elegida.
// Separarlo en «Guardar» y luego buscarlo en la cuadrícula sería devolverle al
// tendero el trabajo que esta hoja existe para quitarle.
// What the sheet typed beyond name, price and currency, which the product row does not carry
// back to the cart. Kept on the cart line so «Editar» reopens the sheet as it was left.
export type DatosRapidos = {
  publicar: boolean;
  descripcion: string | null;
  // The unit cost as typed (CT-182, owner's decision of 2026-11-23). Optional so a line
  // created before this field existed still reopens.
  costo?: string | null;
  // The currency of that cost, its own since 2026-11-25. Absent on a line created before: that
  // cost was saved in the price's currency.
  costoMoneda?: PriceCurrency;
  // «Cantidad en inventario» as typed (owner's request of 2026-12-11). Absent on a line created
  // before the field existed: that product was saved with no quantity, and stays so.
  inventario?: string | null;
};

// What a NEW product opens with, when the door already knows it (the sales chat's «Crear producto»,
// 2026-12-30). Unlike `editando` it changes nothing about the sheet's mode: saving still creates.
export type ProductoInicial = Omit<ProductoRapido, "productId" | "precio"> & { precio: number | null };

// A product this sheet created, as «Editar» reopens it.
export type ProductoRapido = DatosRapidos & {
  productId: string;
  nombre: string;
  precio: number;
  moneda: PriceCurrency;
  cantidad: number;
  photoPath: string | null;
};

export function QuickProductSheet({
  open,
  onOpenChange,
  ownerId,
  monedas,
  onCreado,
  editando = null,
  onEditado,
  codigos,
  textoBoton,
  delCatalogo,
  sinCantidad = false,
  inicial = null,
  fuente = "quick_sheet",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ownerId: string;
  // Las monedas en las que este negocio puede cobrar. La primera viene puesta.
  // Vienen del catálogo ya cargado — las mismas que ofrece el carrito.
  monedas: PriceCurrency[];
  // El producto recién creado y cuántas unidades van al carrito. La pantalla
  // de venta se encarga de recargar la cuadrícula y de meterlo.
  // What was typed rides along so the cart can reopen this same sheet to edit it.
  onCreado: (productId: string, cantidad: number, datos: DatosRapidos) => void;
  // EDIT MODE: the product this sheet created earlier in the same sale, opened from its cart
  // line's «Editar» (owner's request of 2026-11-16). Same fields, prefilled; saving updates
  // the product instead of creating one. Without it the sheet is exactly what it was.
  editando?: ProductoRapido | null;
  onEditado?: (productId: string, cantidad: number, datos: DatosRapidos) => void;
  // BARCODES (CT-182). Undefined -- the business does not work with codes -- hides the field
  // and sends nothing, so the product's codes are never touched. A list shows the field with
  // those codes already in it (a scan that found no product).
  codigos?: string[];
  // The button's words when the scanner opened the sheet: «Guardar y vender» from Home,
  // «Guardar y agregar» inside a sale (frames 8 and 12). Without it, the total as before.
  textoBoton?: string;
  // A CATALOGUE PRODUCT, not one this sheet created (owner's request of 2026-11-26). Present
  // only together with `editando`. The save goes through `editarProductoDesdeVenta`, which
  // keeps every field this sheet does not show; these are the fields it cannot edit without
  // losing data, decided on the server, shown here locked with «edítalo en el catálogo».
  delCatalogo?: BloqueosDeEdicion;
  // Opened from the product's detail, where nothing is being added: no «¿Cuántas unidades
  // compra?» and a plain «Guardar». The cart's «Editar» keeps the quantity, as before.
  sinCantidad?: boolean;
  // The fields a new product starts with (see `ProductoInicial`). Ignored when editing.
  inicial?: ProductoInicial | null;
  // The door, for `Product Created`: the sales chat files its products as "assistant", like its
  // full form did (2026-12-29), so the sheet does not inflate «quick_sheet».
  fuente?: "quick_sheet" | "assistant";
}) {
  const usdEur = useUsdEurDecimals();
  const bloqueo = delCatalogo ?? { precio: false, moneda: false, foto: false, costo: false };
  const [listaDeCodigos, setListaDeCodigos] = useState<string[]>(codigos ?? []);
  // Editing reopens the product; a new one may start from what its door already knows.
  const base = editando ?? (inicial ? { ...inicial, productId: null } : null);
  const [nombre, setNombre] = useState(base?.nombre ?? "");
  const [precio, setPrecio] = useState(base?.precio != null ? String(base.precio).replace(".", ",") : "");
  const [moneda, setMoneda] = useState<PriceCurrency>(base?.moneda ?? monedas[0] ?? "USD");
  // LA CANTIDAD ES UNA CADENA, NO UN NÚMERO, y por eso el campo se puede
  // escribir. Era `useState(1)` pintado en un `<span>` hasta el 2026-10-19:
  // solo se podía mover con los botones «−» y «+», así que poner 24 eran
  // veintitrés toques. Lo pidió el dueño con una captura del campo.
  //
  // CON UN `number` EN EL ESTADO NO SE PUEDE TECLEAR: para escribir «10» hay
  // que pasar por el instante en que el campo está vacío, y un estado numérico
  // no sabe representar «vacío» — o lo convierte en 0 y el cursor salta, o
  // rechaza la pulsación. Guardar el texto y parsearlo al leerlo es el mismo
  // patrón que ya usa `components/public/product-detail.tsx`, que es la otra
  // pantalla donde se elige una cantidad.
  const [cantidad, setCantidad] = useState(base ? String(base.cantidad) : "1");
  const [publicar, setPublicar] = useState(base?.publicar ?? true);
  const [photoPath, setPhotoPath] = useState<string | null>(base?.photoPath ?? null);
  const [descripcion, setDescripcion] = useState(base?.descripcion ?? "");
  // «COSTO UNITARIO (OPCIONAL)», THE ONE CATALOGUE FIELD ADDED HERE. Owner's decision of
  // 2026-11-23, asked whether this sheet should carry every field of the catalogue's
  // «Crear producto»: «agreguemos solo el input de costo». It displaces, by one field, the
  // decision written at the top of this file (six fields, because twenty with a customer
  // waiting means the product never gets written down); the rest of that reasoning stands.
  //
  // WITH ITS OWN CURRENCY, since 2026-11-25: «el campo de "Costo unitario" la moneda debe ser un
  // dropdown para que el usuario pueda seleccionar entre "Dólares" y "Euros", Dólares como
  // default». It displaces «in the price's currency, with no selector of its own» of 2026-11-23.
  // Dollars whatever the price is in, as he asked. A Colombian business has one currency, so
  // there is nothing to choose and it stays in pesos.
  const monedasDeCosto: PriceCurrency[] = monedas.includes("COP") ? ["COP"] : ["USD", "EUR"];
  const [costoMoneda, setCostoMoneda] = useState<PriceCurrency>(
    (base?.costo ? (base.costoMoneda ?? base.moneda) : base?.costoMoneda) ?? monedasDeCosto[0],
  );
  const [costo, setCosto] = useState(base?.costo ?? "");
  // «CANTIDAD EN INVENTARIO», OPTIONAL, 1 BY DEFAULT. Owner's request of 2026-12-11: Reportes'
  // «dinero en inventario» only counted products created in the catalogue, because this sheet
  // saved every product with NO quantity (`stockOpening: null`), and a product nobody counted
  // has no money to count. His words: «un campo opcional "Cantidad en inventario" en la hoja
  // rápida. por defecto 1 que se descuenta con la venta del momento y quedaría en 0».
  //
  // It is the quantity BEFORE this sale: the sale takes its units off it (trigger of migration
  // 163, clamped at zero), so 10 here and 2 sold leave 8, as in the full form. Emptied, the
  // product is saved uncounted, exactly as before.
  //
  // WHAT THE DEFAULT COSTS, said to the owner: 1 here and 1 sold leave 0, and a product at 0
  // reads «Agotado» wherever stock is shown (the catalogue the client sees included) until he
  // writes a quantity. Before, it was «uncounted» and never read as sold out.
  //
  // Editing a product of this same sale reopens what was typed; a line from before the field
  // reopens empty and is saved uncounted, so an edit never invents a 1 for it.
  // A new product from the chat starts at the line's units, so the sale leaves it at 0 as the 1 does.
  const [inventario, setInventario] = useState(editando ? (editando.inventario ?? "") : (inicial?.inventario ?? "1"));
  // The cap follows the currency being typed: the business's two or three decimals in dollars and euros,
  // four in bolívares, two in pesos. A fourth decimal typed in dollars was rounded away on save.
  const { ref: refCosto, onChange: alTeclearCosto } = useGroupedAmount(costo, setCosto, moneyDecimals(costoMoneda, usdEur));
  const [error, setError] = useState<string | null>(null);
  // «VER MÁS»: THE SHEET OPENS WITH CODE, NAME AND PRICE ONLY. Owner's request of 2026-12-27, with
  // a capture of the sheet at full length: «está muy extenso, debe mostrar solo código de barras,
  // nombre y precio de venta. El resto de la información debe desplegarse al seleccionar botón
  // text "Ver más" en la parte inferior del sheet (...) el botón debe quedar pegado en la parte
  // inferior del sheet con el label "Ver menos" y cerrar el resto de las opciones».
  //
  // CLOSED IN EVERY OPENING, EDITING INCLUDED: he chose «Corta en los 5, también al editar» over
  // opening an edit at full length, told that a shopkeeper editing to fix the cost would have to
  // touch «Ver más» to see it.
  //
  // THE CAMPAIGN BOX STAYS IN THE SHORT SHEET, under the price, whenever a campaign is on (his
  // choice the same day, «Visible bajo el precio si hay campaña»): a campaign «para todos» puts a
  // new product in it by default, so hidden it would change the price charged with nothing on
  // screen saying so.
  //
  // Hidden fields keep their values and are still saved. What can block the save from down there
  // -- the quantity emptied, the inventory mistyped -- is said over the button (`ocultoMal`).
  const [verMas, setVerMas] = useState(false);
  const [guardando, startTransition] = useTransition();
  // TODAY'S RATES, for the «Bs. … hoy» line under the cost and the price (owner's request of
  // 2026-11-28). Asked for when the sheet opens, not awaited: on slow data the line appears a
  // moment later, and the sheet never waits for it. A failed read leaves `null`, which hides
  // the line; it never blocks the save, which asks for its own rates as before.
  const [ratesHoy, setRatesHoy] = useState<BolivarRates | null>(null);
  // CT-184 (frames 32 to 34b, approved 2026-11-28): the campaigns on or scheduled, and what the
  // owner chooses for each. Asked for when the sheet opens, like the rates; until it answers the
  // block is not drawn, and a save sent before it goes without choices (the database's default).
  // EDITING too since 2026-11-29 (frame 42, «También la hoja»): the box starts from what the
  // product is in each campaign today, and only a changed box is sent.
  const [promos, setPromos] = useState<NewProductPromo[]>([]);
  const [promoChoices, setPromoChoices] = useState<NewProductPromoChoice[]>([]);
  useEffect(() => {
    if (!open) return;
    let vivo = true;
    promocionesParaProductoNuevo(editando?.productId)
      .then((p) => {
        if (!vivo) return;
        setPromos(p);
        setPromoChoices(initialChoices(p));
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
    // Keyed on the id, not on `editando`: the parents build that object inline, so it is new on
    // every render, and depending on it cancelled each answer before it landed (found in the
    // browser on 2026-11-29: the sheet opened with no checkbox and the total without discount).
  }, [open, editando?.productId]);
  useEffect(() => {
    if (!open) return;
    let vivo = true;
    contextoParaMonto()
      .then((c) => {
        if (vivo) setRatesHoy(c?.rates ?? null);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [open]);

  // `parseTypedAmount` y no `parseAmount` desde el 2026-10-24, que es cuando
  // este campo pasó a agrupar los miles: en un campo agrupado la convención
  // ya está decidida, y la adivinanza de `parseAmount` lee «1,234» como mil
  // doscientos treinta y cuatro. De este número sale el total que el tendero
  // confirma, así que el que manda es el que él escribió.
  const unitario = parseTypedAmount(precio) ?? 0;
  // Null when empty or not a positive number: then no cost is saved at all.
  const costoParsed = parseTypedAmount(costo);
  const costoNumero = costoParsed != null && costoParsed > 0 ? costoParsed : null;
  // Null when emptied: no quantity is saved. A catalogue product (`delCatalogo`) sends it only when
  // the owner changed the figure (`inventarioCambiado`), since 2026-12-30: untouched, the server
  // keeps the stock it reads at save time (`CambiosRapidos.inventario`).
  //
  // DIGITS AND A COMMA, read as the full form reads its own quantity: the comma is the
  // decimal («2,5» kilos). It travels to the server through `formatAmountForInput`, as the
  // catalogue editor sends it, because the server's reader takes a lone separator with three
  // digits behind it for thousands: «1,125» kilos sent as typed would be saved as 1125.
  const inventarioEscrito = inventario.trim();
  const inventarioCambiado = inventarioEscrito !== (editando?.inventario ?? "").trim();
  const inventarioParsed = inventarioEscrito === "" ? null : parseTypedAmount(inventarioEscrito);
  const inventarioMal = inventarioEscrito !== "" && (inventarioParsed == null || inventarioParsed < 0);
  // LOS MILES, MIENTRAS SE TECLEA.
  const { ref: refPrecio, onChange: alTeclearPrecio } = useGroupedAmount(precio, setPrecio, moneyDecimals(moneda, usdEur));
  // La coma como separador decimal, igual que en la ficha pública: un tendero
  // venezolano escribe «2,5» antes que «2.5».
  const unidades = Number(cantidad.replace(",", ".")) || 0;
  // CT-184: the button's total carries the campaign the product joins, when it is on now and
  // reaches the owner's sale -- the price the cart will then charge.
  const pctHoy = promos.reduce<number | null>((acc, p) => {
    const g = !p.startsOn && p.saleApplies ? groupOf(p, promoChoices.find((c) => c.promotionId === p.id)) : null;
    return acc ?? (g ? g.percent : null);
  }, null);
  // At the price currency's precision (two or three in $ and €, as the business chose).
  const total = roundMoney(applyPromotion(unitario, pctHoy, moneda, usdEur) * unidades, moneda, usdEur);
  // `unidades > 0` ENTRA EN EL GUARDIA desde que el campo se puede escribir.
  // Antes el estado era un número que nunca bajaba de 1, así que no hacía
  // falta; ahora el tendero puede dejarlo vacío o en 0 mientras teclea, y sin
  // esto el botón ofrecería guardar un producto de cero unidades.
  // A locked price (a product sold only wholesale) is not the sheet's to fill: the server
  // keeps the stored one, so an empty field there must not stop the save.
  const listo = nombre.trim() !== "" && (unitario > 0 || bloqueo.precio) && unidades > 0;
  // A reason the button is off or the save refused that lives under «Ver más» (see `verMas`).
  const ocultoMal =
    !sinCantidad && unidades <= 0
      ? "Revisa «¿Cuántas unidades compra?» en Ver más."
      : inventarioMal
        ? "Revisa «Cantidad en inventario» en Ver más."
        : null;

  // Los botones «−» y «+» siguen funcionando igual y respetan lo tecleado:
  // leen lo que hay, suman o restan uno, y no bajan de 1.
  const paso = (delta: number) =>
    setCantidad((prev) => {
      const actual = Number(String(prev).replace(",", ".")) || 0;
      return String(Math.max(1, actual + delta));
    });

  // The inventory's «−» and «+» (see the field). Reads what is typed with the same parser as the
  // save, so «1.250» kilos is 1250 and «2,5» is two and a half, and writes it back with the comma.
  const pasoInventario = (delta: number) =>
    setInventario((prev) => {
      const actual = prev.trim() === "" ? null : parseTypedAmount(prev.trim());
      if (actual == null) return delta > 0 ? "1" : prev;
      return formatAmountForInput(Math.max(0, Math.round((actual + delta) * 1000) / 1000));
    });

  // A REPEATED NAME IS WARNED ABOUT, NEVER REFUSED (owner's request of 2026-11-15), the
  // same dialog as the product wizard. Here it also catches the case the comment below
  // describes: a save whose answer was lost, retried, would have made a second copy.
  const [repetido, setRepetido] = useState(false);
  // A PRICE BELOW COST ASKS BEFORE SAVING (owner's request of 2026-12-11, `lib/products/below-cost.ts`).
  // Non-null while the dialog is open: the prices that lose, as the dialog lists them.
  const [perdidas, setPerdidas] = useState<BelowCostPrice[] | null>(null);

  function intentarGuardar() {
    // EDITING DOES NOT ASK ABOUT A REPEATED NAME: the product wizard only asks when creating,
    // which is what the owner asked for («cuando se crea un producto repetido»), and this
    // product already exists under this name.
    if (editando) {
      revisarCostoYGuardar();
      return;
    }
    setError(null);
    startTransition(async () => {
      if (await productNameTaken(nombre)) {
        setRepetido(true);
        return;
      }
      revisarCostoYGuardar();
    });
  }

  // AFTER THE NAME, BEFORE THE SAVE: the second question, so a repeated name and a loss are asked
  // one after the other and «Crear igual» does not skip this one. Asked when editing too: the
  // owner chose «Crear producto / Editar producto». The price compared is the one typed here, and
  // the campaigns ticked in the sheet's own block (he chose «También con la promoción»).
  function revisarCostoYGuardar() {
    setError(null);
    startTransition(async () => {
      // A cost in another currency than the price needs the rate (dollar and euro excepted, read
      // as the same number). The sheet asks for it on opening; if that answer is not in yet, it
      // is asked for here. With no rate the margin is unknown and nothing is said.
      const rates =
        ratesHoy ??
        (costoNumero != null && costoMoneda !== moneda ? ((await contextoParaMonto())?.rates ?? null) : null);
      const losses = pricesBelowCost({
        cost: costoNumero,
        costCurrency: costoNumero != null ? costoMoneda : null,
        prices: unitario > 0 ? [{ tier: "retail", currency: moneda, price: unitario }] : [],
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
    });
  }

  function guardar() {
    setError(null);
    if (inventarioMal) {
      setVerMas(true);
      setError("Escribe la cantidad en inventario con números, o deja el campo vacío.");
      return;
    }
    startTransition(async () => {
      // A DROPPED REQUEST THROWS instead of returning `{ error }`, and an error
      // thrown inside a transition reaches the page's error boundary: the whole
      // sale, cart included, was replaced by the error screen. Caught here, the
      // sheet stays open with what was typed. The product MAY have been saved
      // before the answer was lost, and `createProduct` does not refuse a
      // repeated name, so the message asks to look before saving again.
      let r: Awaited<ReturnType<typeof createProduct>>;
      if (editando && delCatalogo) {
        try {
          r = await editarProductoDesdeVenta(editando.productId, {
            nombre: nombre.trim(),
            precio,
            moneda,
            publicar,
            photoPath,
            descripcion: descripcion.trim() || null,
            costo: costoNumero != null ? costo : null,
            costoMoneda,
            promociones: changedChoices(promos, promoChoices),
            ...(inventarioCambiado
              ? { inventario: inventarioParsed != null ? formatAmountForInput(inventarioParsed) : null }
              : {}),
          });
        } catch (e) {
          console.error("[QuickProductSheet] save catalogue product:", e);
          setError("No pudimos confirmar que se guardó, revisa tu conexión e intenta de nuevo.");
          return;
        }
        if (avisarCuentaPausada(r.error)) return;
        if (r.error) {
          setError(r.error);
          return;
        }
        onEditado?.(editando.productId, unidades, {
          publicar,
          descripcion: descripcion.trim() || null,
          costo: costoNumero != null ? costo : null,
          costoMoneda,
          inventario: inventarioParsed != null ? inventarioEscrito : null,
        });
        onOpenChange(false);
        return;
      }
      try {
        // THE MARGIN OF A COST IN ANOTHER CURRENCY NEEDS THE RATE, which this sheet does not
        // carry: asked for here, only then. Without a rate the margin is left empty and the
        // product is saved, like in the catalogue's form; a margin computed as if both
        // currencies were worth the same would be a believable, false figure in Reportes.
        const rates =
          costoNumero != null && costoMoneda !== moneda ? ((await contextoParaMonto())?.rates ?? null) : null;
        const datos = {
          name: nombre.trim(),
          unit: null,
          // UNA SOLA MONEDA, Y LA MISMA EN LOS DOS ESCALONES.
          //
          // ESTO ESTABA ROTO Y NO FUNCIONÓ NI UNA VEZ. La primera versión mandaba
          // el mayoreo VACÍO, razonando que no se había preguntado y que un
          // escalón inventado haría que el carrito cobrara otro precio al subir
          // la cantidad. El razonamiento era bueno y la consecuencia no se
          // comprobó: `createProduct` exige al menos una moneda POR ESCALÓN, así
          // que toda alta desde esta hoja moría con «Deja al menos una moneda en
          // el precio al mayor» — un mensaje sobre un campo que esta pantalla ni
          // siquiera enseña. Lo reportó el dueño el 2026-10-18 con una captura.
          //
          // LA MONEDA NO ES UN PRECIO. `priceWholesale` sigue siendo `null`, y
          // `armarProductos` devuelve bloque nulo para todo escalón sin precio
          // — así que el carrito nunca puede elegir el mayoreo y el temor de la
          // primera versión no se cumple. Lo único que esto rellena es
          // `base_currency_wholesale`, que la tabla exige NOT NULL desde la
          // migración 114.
          //
          // Y NO ES UN ESTADO NUEVO: en dev hay cinco productos así —moneda de
          // mayoreo puesta, precio nulo— creados desde el diálogo del catálogo,
          // que es como se comprobó que esta forma ya vive y funciona.
          activeCurrenciesRetail: [moneda],
          activeCurrenciesWholesale: [moneda],
          priceRetail: precio,
          priceWholesale: null,
          fixedRetail: {},
          fixedWholesale: {},
          // THE COST AND ITS MARGIN, like the catalogue: the margin is stored, and Reportes
          // reads it, so it is computed here.
          cost: costoNumero != null ? costo : null,
          costCurrency: costoNumero != null ? costoMoneda : null,
          costCurrencyOther: null,
          marginRetailPct:
            costoNumero != null
              ? (marginFromPrice(costoNumero, costoMoneda, unitario, moneda, rates)?.toString() ?? null)
              : null,
          marginWholesalePct: null,
          stockOpening: inventarioParsed != null ? formatAmountForInput(inventarioParsed) : null,
          supplier: null,
          wholesaleMinQuantity: null,
          publishedRetail: publicar,
          // PUBLICAR ES UNA SOLA CASILLA EN EL FRAME, y se aplica al detal. El
          // mayor no se publica porque no se creó: publicar un escalón sin
          // precio dejaría al cliente viendo un producto que no puede pedir.
          publishedWholesale: false,
          photoPath,
          description: descripcion.trim() || null,
          barcodes: codigos === undefined ? undefined : listaDeCodigos,
          promociones: editando ? changedChoices(promos, promoChoices) : promoChoices,
        };
        // THE SAME FIELDS EITHER WAY. The product was created from this sheet with no cost,
        // stock or wholesale price, so writing them back as null changes nothing the owner
        // set; what changes is only what he can see and edit here.
        r = editando
          ? await updateProduct(editando.productId, { analitica: { source: "quick_sheet" }, ...datos })
          : await createProduct({ analitica: { source: fuente }, ...datos });
      } catch (e) {
        console.error("[QuickProductSheet] save:", e);
        setError(
          "No pudimos confirmar que se guardó, revisa tu conexión. Antes de intentar de nuevo, búscalo en la venta: puede que ya esté guardado.",
        );
        return;
      }
      if (avisarCuentaPausada(r.error)) return;
      // `updateProduct` answers without an id (it already has one), so only a create needs it.
      if (r.error || (!editando && !r.id)) {
        setError(r.error ?? "No pudimos guardar el producto. Intenta de nuevo.");
        return;
      }
      const escrito = {
        publicar,
        descripcion: descripcion.trim() || null,
        costo: costoNumero != null ? costo : null,
        costoMoneda,
        inventario: inventarioParsed != null ? inventarioEscrito : null,
      };
      if (editando) onEditado?.(editando.productId, unidades, escrito);
      else if (r.id) onCreado(r.id, unidades, escrito);
      onOpenChange(false);
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* `dvh` y no `vh`: en un teléfono con la barra del navegador a la vista,
          `vh` mide el viewport grande. Y `overflow-y-auto` porque esta hoja
          tiene siete campos y a 375px no caben sin desplazar. */}
      <SheetContent
        side="bottom"
        // THE BODY SCROLLS AND THE FOOTER STAYS: «Ver más» / «Ver menos» and the save button are
        // pinned to the sheet's bottom (owner, 2026-12-27). The whole sheet scrolled until then.
        className="max-h-[90dvh] gap-0 rounded-t-xl"
        // THE FIRST FIELD GETS THE FOCUS, AND IT IS NEVER THE CODE. Radix focuses the first
        // focusable element, and since the scanner put «Código de barras» first that was the
        // code just read, selected: one key and it was gone (owner's report of 2026-11-23,
        // «se puede editar por error el código y registrar mal»). The name is what the
        // shopkeeper types next, so it gets it, as before the code field existed.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          document.getElementById("qp-nombre")?.focus();
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="text-xl font-medium">
            {/* «Crear producto» when the scanner opened it (frames 8 and 12 of the scanner
                flow, approved 2026-11-23; owner's request of the same day to align the
                title). The ordinary sheet of a sale keeps «Registrar producto», its own
                frame `1389:9169`. `textoBoton` is only ever set by the scanner. */}
            {editando ? "Editar producto" : textoBoton ? "Crear producto" : "Registrar producto"}
          </SheetTitle>
        </SheetHeader>

        <div className="flex flex-col gap-5 p-4">
          {delCatalogo ? (
            <p className="text-sm text-muted-foreground">
              Aquí cambias lo básico. El precio al mayor y el resto de los datos se editan en el catálogo.
            </p>
          ) : null}
          {/* First, as frame 8 draws it: the code is what brought the shopkeeper here. */}
          {codigos !== undefined ? (
            <BarcodeField values={listaDeCodigos} onChange={setListaDeCodigos} idPrefix="qp-codigo" />
          ) : null}
          <div className="flex flex-col gap-1">
            <Label htmlFor="qp-nombre">Nombre del producto</Label>
            <Input
              id="qp-nombre"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Escribe nombre"
              autoComplete="off"
            />
          </div>

          {/* The cost is folded away too, and when open it goes back ABOVE the price, where the
              owner put it on 2026-11-25 (below). */}
          {verMas ? (
            <>
          {/* THE COST COMES FIRST, and the price says «de venta» (owner's request of 2026-11-25:
              «el input de costo va arriba de precio unitario (ajustar label a "Precio de venta
              unitario")»). It is the catalogue form's order, and beside a cost «Precio unitario»
              alone could be read as what the product cost. */}
          <div className="flex flex-col gap-1">
            <Label htmlFor="qp-costo">Costo unitario (opcional)</Label>
            <div className="flex items-start gap-1">
              <Input
                id="qp-costo"
                className="min-w-0 flex-1"
                inputMode="decimal"
                value={costo}
                ref={refCosto}
                onChange={alTeclearCosto}
                placeholder="00"
                disabled={bloqueo.costo}
              />
              {/* One currency only (Colombia): said, not offered. Locked too: said. */}
              {monedasDeCosto.length > 1 && !bloqueo.costo ? (
                <MonedaMenu
                  label="Moneda del costo"
                  value={costoMoneda}
                  opciones={monedasDeCosto}
                  onSelect={setCostoMoneda}
                />
              ) : (
                <span className="flex h-9 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <CurrencyFlagIcon currency={costoMoneda} className="size-4 shrink-0" />
                  {nombreDeMoneda(costoMoneda)}
                </span>
              )}
            </div>
            {bloqueo.costo ? (
              <EnElCatalogo>Su costo está en otra moneda. Para cambiarlo,</EnElCatalogo>
            ) : (
              <BolivarHint amount={costoNumero} currency={costoMoneda} rates={ratesHoy} />
            )}
          </div>

            </>
          ) : null}

          <div className="flex flex-col gap-1">
            <Label htmlFor="qp-precio">Precio de venta unitario</Label>
            <div className="flex items-start gap-1">
              <Input
                id="qp-precio"
                className="min-w-0 flex-1"
                inputMode="decimal"
                value={precio}
                ref={refPrecio}
                onChange={alTeclearPrecio}
                placeholder="00"
                disabled={bloqueo.precio}
              />
              {/* EL DESPLEGABLE DE LA APP, NO EL DEL SISTEMA.
                  Instrucción del dueño el 2026-10-23.

                  AQUÍ HUBO UN `select` NATIVO Y NO ERA UN DESCUIDO: se eligió
                  porque en un teléfono abre la rueda del sistema, que se usa
                  con una mano y no hay que construirla, y porque —decía el
                  comentario— «es lo mismo que hace el carrito con su
                  “Cambiar”». Esa razón se quedó sin la mitad que la sostenía
                  el día anterior, cuando el desplegable de la pantalla de
                  pago pasó a ser el de la app: desde entonces el mismo flujo
                  de venta preguntaba la misma cosa de dos formas distintas en
                  dos pasos seguidos, que es peor que cualquiera de las dos
                  opciones coherentes.

                  La razón vieja queda escrita porque sigue siendo verdad: se
                  pierde la rueda de una mano. Lo que se gana es que la app se
                  vea como una sola app.

                  MISMO MONTAJE QUE `abono-monto.tsx` Y `nueva-venta.tsx`: si
                  a uno hay que cambiarle algo, a los tres. */}
              {bloqueo.moneda ? (
                <span className="flex h-9 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <CurrencyFlagIcon currency={moneda} className="size-4 shrink-0" />
                  {nombreDeMoneda(moneda)}
                </span>
              ) : (
                <MonedaMenu label="Moneda del precio" value={moneda} opciones={monedas} onSelect={setMoneda} />
              )}
            </div>
            {bloqueo.precio ? (
              <EnElCatalogo>Este producto solo se vende al mayor. Para cambiar su precio,</EnElCatalogo>
            ) : (
              <>
                <BolivarHint amount={unitario > 0 ? unitario : null} currency={moneda} rates={ratesHoy} />
                {bloqueo.moneda ? (
                  <EnElCatalogo>Tiene precios en varias monedas. Para cambiarlas,</EnElCatalogo>
                ) : null}
              </>
            )}
          </div>

          {/* CT-184: the campaign block, under the price (frames 32 to 34b; editing, 42). */}
          {promos.length > 0 ? (
            <PromoNewProductField
              promos={promos}
              choices={promoChoices}
              onChange={setPromoChoices}
              withWholesale={false}
              disabled={guardando}
            />
          ) : null}

          {/* EVERYTHING ELSE BELOW «VER MÁS», in the order it had. Mounted only while open: the
              values live in this component's state, so closing loses nothing. */}
          {verMas ? (
            <>
          {sinCantidad ? null : (
          <div className="flex flex-col gap-1">
            <Label>¿Cuántas unidades compra?</Label>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-10 shrink-0"
                aria-label="Quitar una unidad"
                disabled={unidades <= 1}
                onClick={() => paso(-1)}
              >
                <Minus className="size-4" aria-hidden="true" />
              </Button>
              {/* `inputMode="decimal"` Y NO `type="number"`: el teclado del
                  teléfono sale numérico igual, y se evitan las dos cosas que
                  `number` trae de serie y aquí estorban — la rueda del ratón
                  cambiando la cifra sin querer, y un navegador que rechaza la
                  coma decimal que el tendero sí escribe. */}
              <input
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                inputMode="decimal"
                aria-label="Cantidad"
                className="flex h-10 min-w-0 flex-1 items-center justify-center rounded-md border bg-transparent text-center text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-10 shrink-0"
                aria-label="Agregar una unidad"
                onClick={() => paso(1)}
              >
                <Plus className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
          )}

          {/* ON EVERY OPENING, a catalogue product's included, since 2026-12-30 (owner: «debe verse
              siempre», after editing a sold-out product from the cart and finding no field). Until then
              a catalogue product left it out and the note at the top sent him to the catalogue. It
              opens with the stock of that moment, 0 for a sold-out one, and empty («Sin contar») for
              one nobody counted. 16px text on a phone so iOS does not zoom on focus. */}
          {(
            <div className="flex flex-col gap-1">
              <Label htmlFor="qp-inventario">Cantidad en inventario (opcional)</Label>
              {/* THE SAME CONTROL AS «¿Cuántas unidades compra?» right above it: «−», the typed
                  field, «+». Owner's request of 2026-12-11: «debe ser igual que "¿Cuántas
                  unidades compra?", es decir con botón "-" y "+" a los lados del input, el input
                  también debe permitir tipearse». What differs, and why:
                  - «−» stops at 0, not at 1: a product can be counted with none left.
                  - It never empties the field: empty means «sin contar», and only typing does
                    that, so a tap cannot turn a counted product into an uncounted one.
                  - From empty, «+» writes 1 and «−» is off: there is nothing to take one from.
                  - Decimals survive a tap (2,5 kilos + 1 = 3,5), written with the comma. */}
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-10 shrink-0"
                  aria-label="Quitar una del inventario"
                  disabled={inventarioParsed == null || inventarioParsed <= 0}
                  onClick={() => pasoInventario(-1)}
                >
                  <Minus className="size-4" aria-hidden="true" />
                </Button>
                <input
                  id="qp-inventario"
                  value={inventario}
                  onChange={(e) => setInventario(e.target.value.replace(/[^0-9,]/g, "").slice(0, 12))}
                  inputMode="decimal"
                  placeholder="Sin contar"
                  aria-invalid={inventarioMal}
                  className="flex h-10 min-w-0 flex-1 items-center justify-center rounded-md border bg-transparent text-center text-base tabular-nums outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-10 shrink-0"
                  aria-label="Agregar una al inventario"
                  onClick={() => pasoInventario(1)}
                >
                  <Plus className="size-4" aria-hidden="true" />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Cuántas tienes antes de esta venta. Lo que vendas se descuenta de aquí.
              </p>
            </div>
          )}

          <label className="flex items-center justify-between gap-2 rounded-xl border px-3 py-3.5">
            <span className="text-sm">Publicar producto en catálogo</span>
            <Switch checked={publicar} onCheckedChange={setPublicar} />
          </label>

          <div className="flex flex-col gap-2">
            <Label>Foto (opcional)</Label>
            {bloqueo.foto ? (
              <EnElCatalogo>Tiene varias fotos. Para cambiarlas,</EnElCatalogo>
            ) : (
              <ProductPhotoInput ownerId={ownerId} value={photoPath} onChange={setPhotoPath} />
            )}
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="qp-desc">Descripción (opcional)</Label>
            {/* THE SAME FIELD AS THE WIZARD (CT-171): this sheet sends to the same
                `createProduct` action, so it gets the same 500 limit and the same
                format buttons. A second plain textarea here would be the door through
                which a 600-character description reaches a server that now refuses it. */}
            <DescriptionField id="qp-desc" value={descripcion} onChange={setDescripcion} />
          </div>

            </>
          ) : null}

          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        </div>

        <div className="flex flex-col gap-2 border-t p-4">
          {/* WHY THE BUTTON IS OFF, when the reason is folded away under «Ver más». */}
          {!verMas && ocultoMal ? (
            <p className="text-xs text-destructive">{ocultoMal}</p>
          ) : null}
          <button
            type="button"
            className="flex h-10 items-center justify-center gap-1 self-center px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
            aria-expanded={verMas}
            onClick={() => setVerMas((v) => !v)}
          >
            {verMas ? "Ver menos" : "Ver más"}
            {verMas ? <ChevronUp className="size-4" aria-hidden="true" /> : <ChevronDown className="size-4" aria-hidden="true" />}
          </button>
          {/* EL TOTAL EN EL BOTÓN, como el frame. Dice lo que va a entrar en el
              carrito —precio por cantidad— y no solo «Agregar»: es la última
              cifra que el tendero ve antes de que la venta la dé por buena. */}
          <Button type="button" className="h-10 w-full" disabled={!listo || guardando} onClick={intentarGuardar}>
            {guardando
              ? "Guardando…"
              : textoBoton ??
                (sinCantidad || bloqueo.precio
                  ? "Guardar"
                  : `${editando ? "Guardar" : "Agregar"} ${formatPriceAmount(total, moneda, usdEur)}`)}
          </Button>
        </div>
      </SheetContent>
      <DuplicateProductNameDialog
        open={repetido}
        name={nombre}
        onCancel={() => setRepetido(false)}
        nameInputId="qp-nombre"
        onCreateAnyway={() => {
          setRepetido(false);
          revisarCostoYGuardar();
        }}
      />
      <BelowCostDialog
        open={perdidas != null}
        losses={perdidas ?? []}
        cost={costoNumero}
        costCurrency={costoMoneda}
        confirmLabel={editando ? "Guardar así" : "Agregar así"}
        onCancel={() => setPerdidas(null)}
        onConfirm={() => {
          setPerdidas(null);
          guardar();
        }}
      />
    </Sheet>
  );
}

// «Dólares», as the frame writes it: `currencyName` is lowercase, for the middle of a sentence.
function nombreDeMoneda(c: PriceCurrency): string {
  const n = currencyName(c);
  return n.charAt(0).toUpperCase() + n.slice(1);
}

// THE CURRENCY MENU of the two amounts of this sheet, one drawing for both.
function MonedaMenu({
  label,
  value,
  opciones,
  onSelect,
}: {
  label: string;
  value: PriceCurrency;
  opciones: PriceCurrency[];
  onSelect: (c: PriceCurrency) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-9 shrink-0 gap-2" aria-label={label}>
          <CurrencyFlagIcon currency={value} className="size-4 shrink-0" />
          <span className="text-xs">{nombreDeMoneda(value)}</span>
          <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {opciones.map((c) => (
          <DropdownMenuItem key={c} onSelect={() => onSelect(c)}>
            <CurrencyFlagIcon currency={c} className="size-4 shrink-0" />
            {nombreDeMoneda(c)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// THE ONE SENTENCE OF A LOCKED FIELD (2026-11-26): why it is locked, then where it is edited.
// Every caller ends its sentence with «Para cambiarlo,» or similar, and this finishes it.
function EnElCatalogo({ children }: { children: ReactNode }) {
  return (
    <p className="text-xs leading-[17px] text-muted-foreground">
      {children} edítalo en el catálogo.
    </p>
  );
}
