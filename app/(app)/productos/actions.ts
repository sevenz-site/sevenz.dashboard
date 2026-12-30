"use server";

import { trackServer } from "@/lib/mixpanel-server";
import { flowContext, type FlowInput } from "@/lib/analytics/amounts";
import type { ProductRejectionReason, ProductSource, ProductUpdateSource, SheetFailReason } from "@/lib/analytics/events";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { formatAmountForInput, marginFromPrice, parseMoneyInput, parseTypedAmount } from "@/lib/products/price";
import { precioDelMargen } from "@/lib/products/margin-price";
import { cargarProductoParaEditar } from "@/lib/products/datos-del-flujo";
import type { ProductRow } from "@/lib/products/catalog";
import { contextoParaMonto } from "@/app/(app)/ventas/actions";
import { MAX_DESCRIPTION_LENGTH } from "@/lib/products/description";
import { photoRowsToRemove, photosWithinCap } from "@/lib/products/photos";
import { readProductPhotoCap } from "@/lib/products/photo-cap";
import type { BolivarRates, CostCurrency, PriceCurrency, PriceTier } from "@/lib/products/price";
import { IMPORT_CHUNK, type SheetProduct } from "@/lib/products/spreadsheet-import";
import { MAX_SHEET_ROWS } from "@/lib/products/spreadsheet-read";
import { foldForSearch } from "@/lib/search/fold";
import { normalizeBarcodeList } from "@/lib/barcodes/normalize";
import { storageFileExists } from "@/lib/storage-file-exists";
import { businessToday, lastDay } from "@/lib/promotions/rules";
import type { NewProductPromo, NewProductPromoChoice } from "@/lib/promotions/new-product";
import {
  errorDeNombreDeCategoria,
  limpiarNombreDeCategoria,
  type Categoria,
} from "@/lib/products/categories";

export type ProductResult = { error: string | null; id?: string };

// The shopkeeper's catalogue. First screen of stage 1 of inventory.
//
// ─────────────────────────────────────────────────────────────────────────
// EVERY ACTION CHECKS OWNERSHIP EXPLICITLY
//
// CLAUDE.md's rule: any action reading or writing a row whose id comes from
// the browser verifies in code that the row belongs to the caller, not just
// through RLS. RLS is the backstop, not the only line — the 2026-08-28 audit
// found two functions leaning on it alone.
//
// `products` carries `owner_id`, so `.eq("owner_id", user.id)` is enough.
// `product_price_overrides` and `product_currencies` do NOT, so both are
// checked against `products` first, the same way `getOrCreateShareLink` checks
// against `clients`.
//
// A STORAGE PATH IS ALSO AN ID FROM THE BROWSER. `photoPath` arrives as a
// string the client assembled, so it is checked against the caller's own
// folder before it is written — see `ownPhotoPath`.

const MAX_NAME_LENGTH = 120;
const MAX_CURRENCY_LABEL = 24;
// Un proveedor es un nombre de comercio, no una direccion. 120 es el mismo
// techo que el nombre del producto, y recortar en el servidor es lo que impide
// que un campo de texto libre se convierta en una fila de kilobytes.
const MAX_SUPPLIER_LENGTH = 120;

function cleanName(value: string): string {
  return value.trim().slice(0, MAX_NAME_LENGTH);
}

function cleanDescription(value: string | null | undefined): string | null {
  const text = (value ?? "").trim().slice(0, MAX_DESCRIPTION_LENGTH);
  return text === "" ? null : text;
}

// EL PROVEEDOR SE GUARDA TAL CUAL LO ESCRIBIO, solo recortado por los bordes.
//
// No se normaliza la caja ni se busca un nombre parecido ya guardado para
// reutilizarlo, y es deliberado: es un dato suyo y «Makro» frente a «MAKRO» no
// le hace dano a nadie. Lo que evita que el mismo proveedor se escriba de tres
// formas es el AUTOCOMPLETADO del formulario, que sugiere lo que ya existe
// ignorando la caja -- arreglarlo aqui, reescribiendole el texto, seria
// corregirle algo que el no pidio corregir.
function cleanSupplier(value: string | null | undefined): string | null {
  const text = (value ?? "").trim().slice(0, MAX_SUPPLIER_LENGTH);
  return text === "" ? null : text;
}

// ONE PARSER, SHARED WITH THE FORM. The copy that used to live here read a
// dot as a thousands separator, so "11.5" — which is what a JS number
// stringifies to, and therefore what comes back out of the database and
// straight into a form field — parsed as 115. The next save would have written
// 115 into the row: an $11.50 product turned into a $115 one by being opened
// and saved. Found on 2026-10-10; see `parseAmount` for the rule and the cases.
//
// AND SINCE 2026-12-17 IT IS `parseMoneyInput`, not `parseAmount`: the form's fields are grouped
// («1.250,50»), and with dollars and euros at three decimals (owner's decision that day) a typed
// price of «1,125» is a dollar and twelve and a half cents. `parseAmount` reads a lone separator
// with three digits as thousands and saved it as 1125. `parseMoneyInput` takes a comma as the
// decimal, as the field itself shows it, and still reads «11.5» and «1.000.000» as before.
const toNumber = parseMoneyInput;

// Rejects a path that is not inside the caller's own folder.
function ownPhotoPath(photoPath: string | null | undefined, userId: string): string | null {
  if (!photoPath) return null;
  const path = photoPath.trim();
  if (!path.startsWith(`${userId}/`)) {
    console.error("[products] photo path outside the owner's folder was discarded");
    return null;
  }
  return path;
}

// THE EXTRA PHOTOS, CLEANED THE SAME WAY AS THE COVER. Each path goes through
// `ownPhotoPath` (a path is an id from the browser, CLAUDE.md's ownership rule); empty,
// repeated or cover-equal paths are dropped. `undefined` stays `undefined`: see
// `ProductInput.extraPhotoPaths`.
//
// THIS ONLY CLEANS; IT NEVER CUTS. The cap is `photosWithinCap`, checked by each action,
// and it refuses anything over five. This used to slice to four extras, which with Max's
// cap of five turned a sixth photo into a silent drop instead of a refusal: qa:fotos 7d
// saved five of six on 2026-12-03. Cutting to the plan's cap would be worse still: it would
// drop photos 2 to 5 of a product kept over its cap on its next save.
function cleanExtraPhotos(
  extras: string[] | undefined,
  cover: string | null,
  userId: string,
): string[] | undefined {
  if (extras === undefined) return undefined;
  const out: string[] = [];
  for (const raw of extras) {
    const path = ownPhotoPath(raw, userId);
    if (path && path !== cover && !out.includes(path)) out.push(path);
  }
  return out;
}

// What a save answers when it carries more photos than the cap. Refused, not cut, same as
// the description over 500 characters: cutting would save a product without the photos
// the shopkeeper believes he attached. What reaches this is a tab still holding the
// bundle from before a lower cap, or a request written by hand: the form itself shows the
// Max notice instead of letting a photo over the cap in. The cap is the plan's (migration
// 235), so the sentence is built per save.
function tooManyPhotos(cap: number): string {
  return `Un producto puede llevar hasta ${cap} ${cap === 1 ? "foto" : "fotos"}. Quita las que sobran y guarda de nuevo.`;
}

// What a save answers when the photo it points at no longer exists: a draft
// older than the nightly cleanup's 7 days (`DM-12`, migration 182). See
// `lib/storage-file-exists.ts` for why the check runs only on a new path.
const PHOTO_GONE = "La foto de este producto ya no está disponible. Vuelve a subirla y guarda de nuevo.";

async function ownsProduct(productId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, ok: false as const };

  const { data } = await supabase
    .from("products")
    .select("id, photo_path")
    .eq("id", productId)
    .eq("owner_id", user.id)
    .maybeSingle();

  // `photoPath` is the one already saved, so `updateProduct` can tell a new
  // photo (checked against Storage) from the one it keeps (never checked).
  return { supabase, user, ok: Boolean(data), photoPath: (data?.photo_path as string | null) ?? null };
}

// Las monedas en las que un producto puede llevar precio. VES no está: es la
// moneda en la que el cliente paga, se enseña siempre calculada y no se
// agrega ni se quita (migración 087).
// USDT left on 2026-11-12 (CT-171, migration 203), owner's decision.
const SELLABLE: PriceCurrency[] = ["USD", "EUR", "COP"];

// The cost currencies the form offers, plus the ones old products may still carry
// (VES, and «Otro», retired in CT-66 but still saved). USDT is not here since CT-171;
// the database refuses it too, and this is what turns that refusal into a sentence.
const COST_CURRENCIES: string[] = ["USD", "EUR", "COP", "VES", "OTHER"];

export type FixedPrices = Partial<Record<PriceCurrency, string>>;

export type ProductInput = {
  // Which attempt this is and who called. Only for the funnels: this action has two
  // doors, the wizard and the quick sheet inside a sale.
  // `sale_edit` only means something to `updateProduct`; `createProduct` reads anything
  // it does not know as the wizard.
  analitica?: FlowInput & { source?: ProductUpdateSource };
  name: string;
  unit: string | null;
  // Las monedas que maneja CADA ESCALÓN, y la PRIMERA de cada lista es su
  // moneda base: la que va en `price_retail` o en `price_wholesale`.
  //
  // DOS LISTAS DESDE LA MIGRACIÓN 114. Antes era una sola para el producto
  // entero, y por eso quitar una moneda en un bloque de la ficha la quitaba
  // del otro — lo reportó el dueño el 2026-10-15. Las dos pueden tener bases
  // distintas: el detal en dólares y el mayor en euros es el caso que él
  // pidió expresamente.
  activeCurrenciesRetail: PriceCurrency[];
  activeCurrenciesWholesale: PriceCurrency[];
  // El precio en la moneda base, por escalón.
  priceRetail: string | null;
  priceWholesale: string | null;
  // Lo que el tendero fijó a mano en las OTRAS monedas, por escalón.
  fixedRetail: FixedPrices;
  fixedWholesale: FixedPrices;
  cost: string | null;
  costCurrency: CostCurrency | null;
  costCurrencyOther: string | null;
  marginRetailPct: string | null;
  marginWholesalePct: string | null;
  stockOpening: string | null;
  // Donde compro el tendero este producto (migracion 103). Texto libre.
  supplier: string | null;
  // La cantidad a partir de la cual aplica el precio de mayor (migracion 088).
  wholesaleMinQuantity: string | null;
  publishedRetail: boolean;
  publishedWholesale: boolean;
  photoPath: string | null;
  // PHOTOS 2 TO 5, in order (CT-171, migration 204). `undefined` means "this caller does
  // not manage extra photos -- leave them as they are": the quick product sheet inside a
  // sale only has one photo field, and it must not wipe a product's gallery by saving.
  extraPhotoPaths?: string[];
  description: string | null;
  // Migration 184. OPTIONAL ON PURPOSE: the quick-create sheet inside a sale
  // (`quick-product-sheet.tsx`) does not ask for it. Absent means «leave the
  // category as it is» on an update and «no category» on a create, so a form
  // that does not know about categories can never wipe one by saving.
  categoryId?: string | null;
  // BARCODES (CT-182, migration 219), several per product. Same rule as the two above:
  // `undefined` means «this form does not manage codes -- leave them as they are», so a
  // form that never shows the field (the switch is off, or an older screen) can never
  // wipe a product's codes by saving. An empty list removes them all.
  barcodes?: string[];
  // CT-184: what the owner chose for each campaign that is on or scheduled (frames 32 to 37).
  // Absent: the database decides as before (a «Todos los productos» group takes the product).
  // Editing (frames 38 to 43), only the campaigns whose checkbox changed; absent or empty
  // leaves every campaign as it is.
  promociones?: NewProductPromoChoice[];
};

type Checked = {
  name: string;
  currencies: Record<PriceTier, PriceCurrency[]>;
  base: Record<PriceTier, PriceCurrency>;
};

// THE RULES THE TABLE ALSO ENFORCES, repeated here so the shopkeeper gets a
// sentence instead of error 23514. The constraints stay in the database
// because this is the convenience and those are the guarantee.
function validate(input: ProductInput): { error: string } | Checked {
  const name = cleanName(input.name);
  if (!name) return { error: "Escribe el nombre del producto." };

  // A DESCRIPTION OVER THE LIMIT IS REFUSED, NOT CUT (CT-171). Until 2026-11-12 the
  // server sliced it to 500 in silence, so a shopkeeper who typed 600 lost the end and
  // never knew. The field now stops at 500; what still reaches this is a tab holding
  // the old bundle, and it gets a sentence instead of a truncated description.
  if ((input.description ?? "").trim().length > MAX_DESCRIPTION_LENGTH) {
    return {
      error: `La descripción pasa de ${MAX_DESCRIPTION_LENGTH} caracteres. Acórtala y guarda de nuevo.`,
    };
  }

  // CADA LISTA SE LIMPIA Y SE VALIDA POR SEPARADO. Un escalón sin ninguna
  // moneda no tiene en qué escribir su precio, así que la frase habla del
  // escalón y no del producto: «deja al menos una moneda» a secas mandaría al
  // tendero a mirar el bloque equivocado.
  // A CURRENCY OUTSIDE THE LIST IS REFUSED, NOT FILTERED. Filtering a list whose FIRST
  // entry is foreign would move the base to the next currency and leave the stored number
  // meaning something else -- the product silently repriced. The form never sends one;
  // what does is a request built by hand, or a tab still holding the pre-CT-171 bundle
  // with USDT in its menu. Kept from the CT-79 lock it replaces, which reasoned the same.
  for (const [tier, list] of [
    ["retail", input.activeCurrenciesRetail],
    ["wholesale", input.activeCurrenciesWholesale],
  ] as const) {
    if (list.some((c) => !SELLABLE.includes(c))) {
      return {
        error:
          tier === "retail"
            ? "Esa moneda ya no se puede usar en el precio al detal. Quítala y guarda de nuevo."
            : "Esa moneda ya no se puede usar en el precio al mayor. Quítala y guarda de nuevo.",
      };
    }
  }
  if (input.costCurrency && !COST_CURRENCIES.includes(input.costCurrency)) {
    return { error: "Esa moneda ya no se puede usar en el costo. Elige otra y guarda de nuevo." };
  }

  const currencies: Record<PriceTier, PriceCurrency[]> = {
    retail: input.activeCurrenciesRetail.filter((c) => SELLABLE.includes(c)),
    wholesale: input.activeCurrenciesWholesale.filter((c) => SELLABLE.includes(c)),
  };
  if (currencies.retail.length === 0) {
    return { error: "Deja al menos una moneda en el precio al detal." };
  }
  if (currencies.wholesale.length === 0) {
    return { error: "Deja al menos una moneda en el precio al mayor." };
  }

  const base: Record<PriceTier, PriceCurrency> = {
    retail: currencies.retail[0],
    wholesale: currencies.wholesale[0],
  };

  const retail = toNumber(input.priceRetail);
  const wholesale = toNumber(input.priceWholesale);
  if (retail == null && wholesale == null) {
    return { error: "Pon al menos un precio, al detal o al mayor." };
  }
  if ((retail != null && retail <= 0) || (wholesale != null && wholesale <= 0)) {
    return { error: "Un precio tiene que ser mayor que cero." };
  }

  const cost = toNumber(input.cost);
  if (cost != null && cost <= 0) return { error: "El costo tiene que ser mayor que cero." };
  if (cost != null && !input.costCurrency) {
    return { error: "Dinos en qué moneda está ese costo." };
  }
  // «OTRO» NO PIDE NOMBRE, y aquí había una regla que decía lo contrario.
  //
  // Era código muerto desde la 089 (2026-10-10), que relajó el check de la
  // base porque el dueño decidió que «Otro» se queda en «Otro»: lo que se
  // escribía ahí no servía para nada —no tenemos la tasa de esa moneda la
  // llame como la llame— y en dev acabó guardando un «Gjrj». La pantalla dejó
  // de preguntarlo ese mismo día; esta línea se quedó y bloqueaba el guardado
  // con la única moneda para la que el formulario ya no tiene qué preguntar.
  // Confirmado por el dueño el 2026-10-14: con «Otro» SE PUEDE guardar; lo
  // único que no se puede es calcular el precio desde el margen.

  const stock = toNumber(input.stockOpening);
  if (stock != null && stock < 0) return { error: "La cantidad no puede ser negativa." };

  const minQty = toNumber(input.wholesaleMinQuantity);
  if (minQty != null && minQty <= 0) {
    return { error: "La cantidad mínima para el precio al mayor tiene que ser mayor que cero." };
  }

  // LOS TECHOS DE LAS COLUMNAS, DICHOS EN CASTELLANO ANTES DE QUE POSTGRES LOS
  // DIGA EN `22003`.
  //
  // Encontrado el 2026-10-14 por el dueño: tecleó 1000000000000000 en el
  // inventario y la pantalla contestó «No pudimos guardar el producto. Intenta
  // de nuevo» — un mensaje que no dice qué campo ni qué hacer, delante de un
  // formulario de quince campos con una foto ya subida.
  //
  // Es el mismo trato que el resto de este `validate`: la restricción de la
  // base es la garantía y esto es la cortesía. Sin esta, el único camino era
  // borrar campos al azar hasta acertar.
  //
  // LOS LÍMITES SON LOS DE LAS COLUMNAS, no un tope de producto inventado por
  // mí. `numeric(14,3)` admite once dígitos enteros y `numeric(14,4)` diez, así
  // que estos números salen del esquema (083, 084, 088) y no de una opinión
  // sobre cuánto puede costar algo. Un tope más estrecho —«ningún producto
  // vale más de X»— sería una decisión del dueño, y no la ha tomado.
  const demasiadoGrande: Array<[number | null, number, string]> = [
    [stock, 1e11, "La cantidad en inventario es demasiado grande."],
    [minQty, 1e11, "La cantidad mínima para el precio al mayor es demasiado grande."],
    [cost, 1e10, "Ese costo es demasiado grande."],
    [retail, 1e10, "El precio al detal es demasiado grande."],
    [wholesale, 1e10, "El precio al mayor es demasiado grande."],
  ];
  for (const [valor, techo, mensaje] of demasiadoGrande) {
    if (valor != null && valor >= techo) return { error: mensaje };
  }

  return { name, currencies, base };
}

function rowFrom(input: ProductInput, checked: Checked, userId: string) {
  const stock = toNumber(input.stockOpening);
  const cost = toNumber(input.cost);
  return {
    name: checked.name,
    unit: input.unit?.trim() || null,
    // `base_currency` ES EL VALOR POR DEFECTO DEL PRODUCTO y desde la 114 no
    // es la unidad de ningún precio. Se escribe con la del detal porque es la
    // que la rejilla y los filtros enseñan como «la moneda del producto», y
    // porque el detal es el escalón que casi todos los productos tienen.
    base_currency: checked.base.retail,
    // LAS QUE SÍ FIJAN UN PRECIO. Se escriben siempre, también al crear: la
    // columna es NOT NULL y un producto nuevo no tiene nada que rellenar, así
    // que omitirlas aquí solo funcionaría al editar. El trigger de la 115 es
    // la red para quien escriba sin saber de escalones, no una excusa para
    // que este sitio no las ponga.
    base_currency_retail: checked.base.retail,
    base_currency_wholesale: checked.base.wholesale,
    price_retail: toNumber(input.priceRetail),
    price_wholesale: toNumber(input.priceWholesale),
    cost,
    // El par va junto o no va: la 087 lo exige con un check, y aquí se
    // construye entero para no depender de que el formulario acierte.
    cost_currency: cost == null ? null : (input.costCurrency ?? null),
    // `|| null` al final, y no la cadena tal cual: desde la 089 el formulario
    // ya no pregunta QUÉ moneda es «Otro», así que esto llegaba vacío y se
    // guardaba como `""`. Una cadena vacía y un null significan lo mismo aquí
    // —no hay nombre— pero solo uno de los dos lo dice, y el otro obliga a
    // quien consulte la tabla a acordarse de comprobar las dos cosas.
    cost_currency_other:
      (cost != null && input.costCurrency === "OTHER"
        ? (input.costCurrencyOther ?? "").trim().slice(0, MAX_CURRENCY_LABEL)
        : "") || null,
    margin_retail_pct: toNumber(input.marginRetailPct),
    margin_wholesale_pct: toNumber(input.marginWholesalePct),
    stock_opening: stock,
    stock_opening_at: stock == null ? null : new Date().toISOString(),
    supplier: cleanSupplier(input.supplier),
    // `|| null` y no el número tal cual: un 0 significa «sin mínimo», y eso ya
    // lo dice el null. La 088 lo rechaza con un check por la misma razón.
    wholesale_min_quantity: toNumber(input.wholesaleMinQuantity) || null,
    published_retail: input.publishedRetail,
    published_wholesale: input.publishedWholesale,
    photo_path: ownPhotoPath(input.photoPath, userId),
    description: cleanDescription(input.description),
  };
}

// LAS DOS TABLAS SATÉLITE SE REESCRIBEN ENTERAS: borrar y volver a insertar.
//
// No es pereza. La alternativa —calcular qué filas sobran y cuáles faltan—
// tiene que acertar en tres operaciones distintas y deja basura callada en
// cuanto una falla. Son como mucho cuatro monedas y ocho precios fijos por
// producto, así que reescribirlas cuesta dos consultas y no puede quedar a
// medias de una forma rara.
//
// LO QUE SÍ PUEDE QUEDAR A MEDIAS, y se dice: `supabase-js` no abre una
// transacción entre llamadas. Si el producto se guarda y estas fallan, el
// producto queda con sus monedas viejas. Por eso el error que devuelve lo
// dice con esas palabras en vez de «no se pudo guardar», que haría pensar que
// no se guardó nada.
async function writeSatellites(
  supabase: Awaited<ReturnType<typeof createClient>>,
  productId: string,
  checked: Checked,
  input: ProductInput,
  extras: string[] | undefined,
  photoCap: number,
): Promise<string | null> {
  const { error: eDelCur } = await supabase
    .from("product_currencies")
    .delete()
    .eq("product_id", productId);
  if (eDelCur) {
    console.error("[writeSatellites] delete currencies:", eDelCur.message);
    return "Guardamos el producto, pero no pudimos actualizar sus monedas.";
  }

  // CADA LISTA EN SU ESCALÓN (migración 114). Entre el 2026-10-15 y este
  // cambio esto duplicaba una sola lista a los dos, que era lo que conservaba
  // el comportamiento de entonces; ahora escribe lo que el tendero eligió en
  // cada bloque, que es lo que pidió.
  const { error: eInsCur } = await supabase.from("product_currencies").insert([
    ...checked.currencies.retail.map((currency) => ({
      product_id: productId,
      tier: "retail" as const,
      currency,
    })),
    ...checked.currencies.wholesale.map((currency) => ({
      product_id: productId,
      tier: "wholesale" as const,
      currency,
    })),
  ]);
  if (eInsCur) {
    console.error("[writeSatellites] insert currencies:", eInsCur.message);
    return "Guardamos el producto, pero no pudimos actualizar sus monedas.";
  }

  const { error: eDelPrice } = await supabase
    .from("product_price_overrides")
    .delete()
    .eq("product_id", productId);
  if (eDelPrice) {
    console.error("[writeSatellites] delete overrides:", eDelPrice.message);
    return "Guardamos el producto, pero no pudimos actualizar sus precios por moneda.";
  }

  // Solo las monedas ACTIVAS y distintas de la base: la base ya vive en
  // `price_retail` / `price_wholesale`, y una moneda que el tendero quitó no
  // puede dejar su precio escondido detrás.
  const filas: { product_id: string; tier: PriceTier; currency: PriceCurrency; amount: number }[] =
    [];
  for (const [tier, fixed] of [
    ["retail", input.fixedRetail],
    ["wholesale", input.fixedWholesale],
  ] as [PriceTier, FixedPrices][]) {
    // LA LISTA Y LA BASE DE ESTE ESCALÓN, no las del producto (114). Con una
    // sola lista compartida esto recorría las mismas monedas en los dos; con
    // dos, recorrer la del detal al guardar el mayor escribiría precios
    // fijados para monedas que ese escalón ya no ofrece.
    for (const currency of checked.currencies[tier]) {
      if (currency === checked.base[tier]) continue;
      const amount = toNumber(fixed[currency]);
      if (amount == null || amount <= 0) continue;
      filas.push({ product_id: productId, tier, currency, amount });
    }
  }

  if (filas.length > 0) {
    const { error } = await supabase.from("product_price_overrides").insert(filas);
    if (error) {
      console.error("[writeSatellites] insert overrides:", error.message);
      return "Guardamos el producto, pero no pudimos actualizar sus precios por moneda.";
    }
  }

  // THE EXTRA PHOTOS (CT-171), and only when the caller manages them.
  //
  // WITHIN THE PLAN'S CAP (migration 235: Max 5, everyone else 1) the extras are rewritten
  // whole like the two tables above: delete, then insert at positions 1 onwards. Under a cap
  // of 1 that writes nothing here. If the insert fails after the delete, the extra photos
  // are gone from the product but their files stay in Storage for a week (the nightly
  // cleanup's `min_age`), so saving again restores them; the message says exactly that.
  //
  // OVER THE CAP -- a product that kept more photos than its plan takes today, from the
  // cap of five before 2026-11-15 or from Max before going down to Pro -- NOTHING IS
  // REWRITTEN. Migration 235 refuses new rows at or above the cap, so re-inserting them
  // would be refused AFTER the delete had already taken them: every extra photo lost on a
  // save that only changed a price. So only the rows the shopkeeper removed are deleted,
  // and the ones he kept are never touched. `photosWithinCap` has already made sure each
  // kept extra is a row that exists.
  //
  // `photoCap` is the one the action checked the list against, so the two branches and
  // that check cannot disagree within a save.
  if (extras !== undefined) {
    if (extras.length > photoCap - 1) {
      const { data: rows, error: eRows } = await supabase
        .from("product_photos")
        .select("path, position")
        .eq("product_id", productId);
      if (eRows) {
        console.error("[writeSatellites] read photos:", eRows.message);
        return "Guardamos el producto, pero no pudimos actualizar sus fotos.";
      }
      const removed = photoRowsToRemove((rows ?? []) as { path: string; position: number }[], extras);
      if (removed.length > 0) {
        const { error: eDelPh } = await supabase
          .from("product_photos")
          .delete()
          .eq("product_id", productId)
          .in("position", removed);
        if (eDelPh) {
          console.error("[writeSatellites] delete removed photos:", eDelPh.message);
          return "Guardamos el producto, pero no pudimos actualizar sus fotos.";
        }
      }
      return null;
    }

    const { error: eDelPh } = await supabase.from("product_photos").delete().eq("product_id", productId);
    if (eDelPh) {
      console.error("[writeSatellites] delete photos:", eDelPh.message);
      return "Guardamos el producto, pero no pudimos actualizar sus fotos.";
    }
    if (extras.length > 0) {
      const { error } = await supabase
        .from("product_photos")
        .insert(extras.map((path, i) => ({ product_id: productId, position: i + 1, path })));
      if (error) {
        console.error("[writeSatellites] insert photos:", error.message);
        return "Guardamos el producto, pero no pudimos guardar todas sus fotos. Vuelve a guardar.";
      }
    }
  }

  return null;
}

// THE CATEGORY MUST BE THE SAME OWNER'S. The id comes from the browser, so it
// is checked here explicitly (CLAUDE.md's ownership rule) before it is written;
// the composite foreign key of migration 184 refuses it again underneath.
// `undefined` = not sent (leave as is), `null` = no category.
async function categoriaPermitida(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  categoryId: string | null | undefined,
): Promise<{ ok: true; value: string | null | undefined } | { ok: false }> {
  if (categoryId === undefined || categoryId === null) return { ok: true, value: categoryId };
  const { data } = await supabase
    .from("product_categories")
    .select("id")
    .eq("id", categoryId)
    .eq("owner_id", userId)
    .maybeSingle();
  return data ? { ok: true, value: categoryId } : { ok: false };
}

const CATEGORIA_AJENA = "No encontramos esa categoría. Elige otra o créala de nuevo.";

// ── BARCODES (CT-182) ───────────────────────────────────────────────────────
//
// A CODE BELONGS TO ONE PRODUCT OF A BUSINESS, trashed products included (migration 219).
// Checked BEFORE the product row is written, so a taken code refuses the whole save with a
// sentence that names the other product -- instead of saving the product and then failing
// on its codes. The unique index underneath still refuses a race between two devices;
// `writeBarcodes` turns that into a message too.
//
// THE OWNER COMES FROM THE SESSION, never from the browser, and every read filters by it.
const MAX_BARCODES_PER_PRODUCT = 20;

async function checkBarcodes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownerId: string,
  raw: string[] | undefined,
  productId: string | null,
): Promise<{ codes: string[] | undefined } | { error: string }> {
  if (raw === undefined) return { codes: undefined };
  const { codes, invalid } = normalizeBarcodeList(raw);
  if (invalid.length > 0) {
    return { error: `El código ${invalid[0]} no es válido. Revísalo o escanéalo de nuevo.` };
  }
  if (codes.length > MAX_BARCODES_PER_PRODUCT) {
    return { error: `Un producto puede tener hasta ${MAX_BARCODES_PER_PRODUCT} códigos.` };
  }
  if (codes.length === 0) return { codes };

  const { data, error } = await supabase
    .from("product_barcodes")
    .select("code, product_id, products(name, trashed_at)")
    .eq("owner_id", ownerId)
    // bounded: the codes of ONE product, at most MAX_BARCODES_PER_PRODUCT.
    .in("code", codes);
  // A FAILED READ REFUSES THE SAVE. Letting it through would let the unique index decide,
  // after the product row is already written, and the shopkeeper would see half a save.
  if (error) {
    console.error("[checkBarcodes]", error.message);
    return { error: "No pudimos revisar los códigos de barras. Intenta de nuevo." };
  }
  for (const row of data ?? []) {
    if (row.product_id === productId) continue;
    const other = (Array.isArray(row.products) ? row.products[0] : row.products) as
      | { name: string; trashed_at: string | null }
      | null;
    const name = other?.name ?? "otro producto";
    return {
      error: other?.trashed_at
        ? `El código ${row.code} ya es de «${name}», que está en la papelera. Restáuralo desde la papelera.`
        : `El código ${row.code} ya es de «${name}».`,
    };
  }
  return { codes };
}

// WHAT A SCANNED CODE IS, for the scanner on Home and inside a sale (CT-182).
//
// Four answers, and the trashed one is not a detail: without it a code of a product in the
// bin would read «código nuevo», the shopkeeper would create a duplicate, and the unique
// index would refuse it with a message he could not connect to anything.
export type CodeLookup =
  | { status: "invalid" }
  | { status: "not_found"; code: string }
  | { status: "trashed"; code: string; productId: string; name: string }
  | { status: "found"; code: string; productId: string; name: string }
  | { status: "error" };

export async function productoPorCodigo(raw: string): Promise<CodeLookup> {
  const { codes } = normalizeBarcodeList([raw]);
  const code = codes[0];
  if (!code) return { status: "invalid" };
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { status: "error" };
    const { data, error } = await supabase
      .from("product_barcodes")
      .select("product_id, products(name, trashed_at)")
      // The owner from the session: a code only ever answers this shop's products.
      .eq("owner_id", user.id)
      .eq("code", code)
      .maybeSingle();
    if (error) {
      console.error("[productoPorCodigo]", error.message);
      return { status: "error" };
    }
    if (!data) return { status: "not_found", code };
    const product = (Array.isArray(data.products) ? data.products[0] : data.products) as
      | { name: string; trashed_at: string | null }
      | null;
    if (!product) return { status: "not_found", code };
    return product.trashed_at
      ? { status: "trashed", code, productId: data.product_id as string, name: product.name }
      : { status: "found", code, productId: data.product_id as string, name: product.name };
  } catch (e) {
    console.error("[productoPorCodigo] threw", e instanceof Error ? e.message : e);
    return { status: "error" };
  }
}

// THE CODES OF ONE PRODUCT, for its edit form. Ownership through the product, explicitly.
//
// NULL ON ANY FAILURE, NEVER AN EMPTY LIST. The form saves what it shows: if a failed read
// came back as «no codes», the next save would send an empty list and delete every code
// the product had. With null the form sends `undefined`, which leaves them untouched.
export async function codigosDelProducto(productId: string): Promise<string[] | null> {
  const { supabase, user, ok } = await ownsProduct(productId);
  if (!user || !ok) return null;
  const { data, error } = await supabase
    .from("product_barcodes")
    .select("code")
    .eq("product_id", productId)
    .eq("owner_id", user.id)
    .order("created_at");
  if (error) {
    console.error("[codigosDelProducto]", error.message);
    return null;
  }
  return (data ?? []).map((r) => r.code as string);
}

// Rewrites a product's codes whole (delete, insert), like its photos. Returns a sentence
// for the shopkeeper when it fails, or null. The product itself is already saved by then.
async function writeBarcodes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownerId: string,
  productId: string,
  codes: string[] | undefined,
): Promise<string | null> {
  if (codes === undefined) return null;
  const { error: eDel } = await supabase
    .from("product_barcodes")
    .delete()
    .eq("product_id", productId)
    .eq("owner_id", ownerId);
  if (eDel) {
    console.error("[writeBarcodes] delete:", eDel.message);
    return "Guardamos el producto, pero no pudimos actualizar sus códigos de barras.";
  }
  if (codes.length === 0) return null;
  const { error } = await supabase
    .from("product_barcodes")
    .insert(codes.map((code) => ({ owner_id: ownerId, product_id: productId, code })));
  if (error) {
    console.error("[writeBarcodes] insert:", error.message);
    // 23505: another device gave one of these codes to another product between the check
    // and this insert. The product is saved without its codes, and the sentence says so.
    return error.code === "23505"
      ? "Guardamos el producto, pero uno de sus códigos ya es de otro producto. Revisa sus códigos."
      : "Guardamos el producto, pero no pudimos guardar sus códigos de barras. Vuelve a guardar.";
  }
  return null;
}

// ── IS THIS NAME ALREADY IN THE OWNER'S CATALOGUE? ─────────────────────────
//
// Owner's request of 2026-11-15: «El app debe mostrar modal de alerta cuando se crea un
// producto repetido (nombre), la modal debe alertar pero no limitar la creación del
// producto». So this only ANSWERS; `createProduct` still accepts a repeated name, on
// purpose. Two «Queso blanco» can be two real products (two brands, two sizes written the
// same way), and the owner decides.
//
// THE SAME NAME means equal once accents, case and spaces are folded (`foldForSearch`):
// «Café molido» and «cafe  molido» are the same name to a shopkeeper reading a list.
// Products in the bin do not count -- they are not in the catalogue -- and neither does
// the product being edited (`exceptId`).
//
// IT NEVER STOPS A SAVE: no session, a failed read or anything unexpected answers «not
// taken», and the save goes on as it did before this check existed. Only the owner's
// own products are read (`owner_id` from the session, never from the browser).
export async function productNameTaken(name: string, exceptId?: string | null): Promise<boolean> {
  try {
    const wanted = foldForSearch(String(name ?? "")).replace(/\s+/g, " ").trim();
    if (!wanted) return false;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;
    const { data, error } = await supabase
      .from("products")
      .select("id, name")
      .eq("owner_id", user.id)
      .is("trashed_at", null)
      // bounded: the owner's catalogue, a few hundred rows at most.
      .limit(5000);
    if (error) {
      console.error("[productNameTaken]", error.message);
      return false;
    }
    return (data ?? []).some(
      (p) => p.id !== exceptId && foldForSearch(String(p.name ?? "")).replace(/\s+/g, " ").trim() === wanted,
    );
  } catch (error) {
    console.error("[productNameTaken] threw", error instanceof Error ? error.message : error);
    return false;
  }
}

export async function createProduct(input: ProductInput): Promise<ProductResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };

  const flujo = flowContext(input.analitica);
  const door = input.analitica?.source;
  const source: ProductSource =
    door === "quick_sheet" || door === "photo" || door === "excel" || door === "assistant" ? door : "wizard";
  // WHAT STOPS A PRODUCT FROM SAVING. A refusal left no trace before. Filed under
  // the owner.
  const rechazar = (reason: ProductRejectionReason, error: string): ProductResult => {
    trackServer("Product Creation Rejected", user.id, { ...flujo, source, reason }, user.email);
    return { error };
  };
  // A BLOCKED ACCOUNT DOES NOT WRITE PRODUCTS (migration 170, plan of
  // 2026-10-31). The policy is the lock; this is the sign: asking first makes
  // the answer the paused-account message, not «No pudimos guardar».
  if (!(await puedeEscribir(supabase, user.id))) return rechazar("paused_account", MENSAJE_CUENTA_PAUSADA);

  const checked = validate(input);
  if ("error" in checked) return rechazar("validation", checked.error);

  const photo = ownPhotoPath(input.photoPath, user.id);
  if (photo && !(await storageFileExists("product-photos", photo))) return rechazar("photo_gone", PHOTO_GONE);
  const extras = cleanExtraPhotos(input.extraPhotoPaths, photo, user.id);
  // THE CAP, ON THE SERVER: the plan's (migration 235). A new product has nothing saved, so
  // it can never carry more than the cap. Checked before Storage: no point asking whether
  // five files exist to then refuse them.
  const photoCap = await readProductPhotoCap(supabase);
  const todas = [photo, ...(extras ?? [])].filter((p): p is string => Boolean(p));
  if (!photosWithinCap(todas, [], photoCap)) return rechazar("validation", tooManyPhotos(photoCap));
  for (const path of extras ?? []) {
    if (!(await storageFileExists("product-photos", path))) return rechazar("photo_gone", PHOTO_GONE);
  }

  const categoria = await categoriaPermitida(supabase, user.id, input.categoryId);
  if (!categoria.ok) return rechazar("foreign_category", CATEGORIA_AJENA);

  const codigos = await checkBarcodes(supabase, user.id, input.barcodes, null);
  if ("error" in codigos) return rechazar("validation", codigos.error);

  const { data, error } = await supabase
    .from("products")
    .insert({ owner_id: user.id, ...rowFrom(input, checked, user.id), category_id: categoria.value ?? null })
    .select("id")
    .single();

  if (error) {
    console.error("[createProduct]", error.message);
    return rechazar("db_error", "No pudimos guardar el producto. Intenta de nuevo.");
  }

  // ── THE CAMPAIGNS, WITH THE PRODUCT OR NOT AT ALL (CT-184, 2026-11-28) ──
  //
  // Applied before anything else hangs off the product, so that on a failure the product row
  // can be deleted whole and the owner reads «No pudimos guardar el producto». The worst case
  // this prevents: the product saved and its choice lost, so it is sold with a discount the
  // owner unticked -- or without the one he ticked -- and nothing says so.
  const promoFallo = await aplicarPromociones(supabase, user.id, data.id, input.promociones);
  if (promoFallo) {
    console.error("[createProduct] promociones:", promoFallo);
    await supabase.from("products").delete().eq("id", data.id).eq("owner_id", user.id);
    return rechazar("db_error", "No pudimos guardar el producto. Intenta de nuevo.");
  }

  // Both run whatever the other says: a failed price write must not leave the codes unsaved.
  const avisoSatelites = await writeSatellites(supabase, data.id, checked, input, extras, photoCap);
  const avisoCodigos = await writeBarcodes(supabase, user.id, data.id, codigos.codes);
  const aviso = avisoSatelites ?? avisoCodigos;
  revalidatePath("/productos");
  const photoCount = await savedPhotoCount(supabase, data.id, photo);

  // HOW MANY PRODUCTS EACH BUSINESS CREATES, AND HOW COMPLETE. Owner's request of
  // 2026-11-04: *«productos creados y sus eventos para funnel de creación de un
  // producto»*. Decides whether a thin catalogue is a lack of products or of details.
  // Only yes or no per field: a product's name or supplier never travels. Filed under
  // the owner.
  trackServer(
    "Product Created",
    user.id,
    {
      ...flujo,
      product_id: data.id,
      source,
      has_cost: Boolean(input.cost?.trim()),
      has_wholesale: Boolean(input.priceWholesale?.trim()),
      has_photo: Boolean(photo),
      has_description: Boolean(input.description?.trim()),
      has_category: Boolean(categoria.value),
      has_supplier: Boolean(input.supplier?.trim()),
      published: input.publishedRetail || input.publishedWholesale,
      satellites_failed: aviso != null,
      photo_count: photoCount,
    },
    user.email,
  );
  return { error: aviso, id: data.id };
}

// ═══════════════════════════════════════════════════════════════════════
// «IMPORTAR EXCEL»: MANY PRODUCTS IN ONE SAVE (owner's request of 2026-12-18, «poder subir 1 a
// uno o el lote completo»)
//
// Here and not in a file of its own, because it must obey the same `validate` and write the same
// `rowFrom` as «Crear producto»: a second copy of those rules is how an imported product ends up
// different from a typed one.
//
// NOT `createProduct` IN A LOOP: that is eight queries per product, and 200 products would take
// minutes with the owner looking at a spinner. This makes the same writes in a handful of queries
// per chunk.
//
// SAFE TO SEND TWICE. Each row brings the id its product will have, made when the file was read.
// If the connection drops after the save and he taps again, the ids are already there and those
// rows answer «created» instead of being duplicated.
//
// ALL OR NOTHING PER CHUNK for what hangs off a product (its currencies and codes): if one fails,
// the products of that chunk are deleted and the chunk says it failed. A product left without its
// currency rows would look saved and sell wrong.
//
// NO «Product Created» PER PRODUCT: 200 of them in a minute would bury the ones that measure
// creating by hand. «Product Excel Used» counts them instead, in `products_created`.
//
// «PRODUCT EXCEL USED». BUSINESS QUESTION: does the Excel get a business's whole catalogue in, or do
// owners load a file and leave? And does the app guess the columns right? Many files read and few
// saved: the list is too much work and that is the screen to fix. Files rejected with `old_format`:
// reading .xls is worth building. `columns_corrected` above zero in most files: the guessing needs
// more names, and the owner is doing the app's work.
//
// Four `action`s: `file_read` and `file_rejected` from `/api/read-spreadsheet`, `products_saved` and
// `save_rejected` from here. A file of 200 products saves in chunks of IMPORT_CHUNK and sends one
// `products_saved` per chunk, so FILES are counted by distinct `flow_id` and PRODUCTS by the sum of
// `products_created`. Filed under the owner. The file's name, its headers and its products never
// travel. A floor in one case: a file over 4 MB is refused on the phone and never gets here.
//
// PL-52 phase 2 (employees): this maps to `catalog.create` (and `catalog.costs` for the cost), and
// `updateProductFromSheet` to `catalog.stock` plus the price permission. Today only the owner
// writes, which the policies of 262 enforce.
export type SheetSaveResult = { error: string } | { created: string[]; failed: { id: string; error: string }[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createProductsFromSheet(
  rows: SheetProduct[],
  publish: boolean,
  analitica?: FlowInput & { productsFound?: unknown; columnsCorrected?: unknown },
): Promise<SheetSaveResult> {
  const { supabase, user, error: sesion } = await sesionQuePuedeEscribir();
  if (!user) return { error: sesion ?? "Sesión expirada, vuelve a entrar." };
  const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_SHEET_ROWS ? v : undefined);
  const about = { ...flowContext(analitica), products_found: count(analitica?.productsFound), columns_corrected: count(analitica?.columnsCorrected) };
  const refuse = (reason: SheetFailReason, error: string): SheetSaveResult => {
    trackServer("Product Excel Used", user.id, { ...about, action: "save_rejected", reason }, user.email);
    return { error };
  };
  const report = (products_created: number, products_refused: number) =>
    trackServer("Product Excel Used", user.id, { ...about, action: "products_saved", products_created, products_refused, published: publish }, user.email);
  if (sesion) return refuse("paused_account", sesion);
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > IMPORT_CHUNK || rows.some((r) => !UUID.test(String(r?.id)))) {
    return refuse("invalid_rows", "No pudimos leer esos productos. Vuelve a cargar el archivo.");
  }
  const GENERIC = "No pudimos guardar estos productos. Intenta de nuevo.";

  // The ones a previous try already saved. The owner filter is what makes an id from the browser
  // mean nothing outside his own catalogue.
  // bounded: at most IMPORT_CHUNK ids, refused above when the chunk is larger.
  const { data: saved, error: eSaved } = await supabase
    .from("products")
    .select("id")
    .eq("owner_id", user.id)
    .in("id", rows.map((r) => r.id));
  if (eSaved) {
    console.error("[createProductsFromSheet] read:", eSaved.message);
    return refuse("db_error", GENERIC);
  }
  const created = (saved ?? []).map((r) => r.id as string);
  const failed: { id: string; error: string }[] = [];
  const pending = rows.filter((r) => !created.includes(r.id));
  if (pending.length === 0) return { created, failed };

  const codesWanted = pending.flatMap((r) => (r.barcode ? [r.barcode] : []));
  const [categoryIds, taken, rates] = await Promise.all([
    categoriesByName(supabase, user.id, pending.flatMap((r) => (r.category ? [r.category] : []))),
    codesWanted.length === 0
      ? Promise.resolve({ data: [] as { code: string }[], error: null })
      : // bounded: at most one code per row, IMPORT_CHUNK rows.
        supabase.from("product_barcodes").select("code, products(name, trashed_at)").eq("owner_id", user.id).in("code", codesWanted),
    contextoParaMonto().then((c) => c?.rates ?? null),
  ]);
  if (!categoryIds) return refuse("db_error", "No pudimos guardar las categorías. Intenta de nuevo.");
  if (taken.error) {
    console.error("[createProductsFromSheet] codes:", taken.error.message);
    return refuse("db_error", "No pudimos revisar los códigos de barras. Intenta de nuevo.");
  }
  const ownerOfCode = new Map(
    (taken.data as { code: string; products?: unknown }[]).map((r) => {
      const p = (Array.isArray(r.products) ? r.products[0] : r.products) as { name: string; trashed_at: string | null } | null;
      return [r.code, p?.trashed_at ? `«${p.name}», que está en la papelera` : `«${p?.name ?? "otro producto"}»`];
    }),
  );

  const ready: { row: SheetProduct; checked: Checked; values: ReturnType<typeof rowFrom>; barcode: string | null }[] = [];
  for (const r of pending) {
    const input = inputFromSheet(r, publish, rates);
    const checked = validate(input);
    if ("error" in checked) {
      failed.push({ id: r.id, error: checked.error });
      continue;
    }
    const { codes, invalid } = normalizeBarcodeList(r.barcode ? [r.barcode] : []);
    if (invalid.length > 0) {
      failed.push({ id: r.id, error: `El código ${invalid[0]} no es válido.` });
      continue;
    }
    const other = codes[0] ? ownerOfCode.get(codes[0]) : undefined;
    if (other) {
      failed.push({ id: r.id, error: `El código ${codes[0]} ya es de ${other}.` });
      continue;
    }
    ready.push({ row: r, checked, values: rowFrom(input, checked, user.id), barcode: codes[0] ?? null });
  }
  if (ready.length === 0) {
    report(0, failed.length);
    return { created, failed };
  }

  const { error } = await supabase.from("products").insert(
    ready.map(({ row, values }) => ({
      ...values,
      id: row.id,
      owner_id: user.id,
      category_id: row.category ? (categoryIds.get(row.category.toLocaleLowerCase("es")) ?? null) : null,
    })),
  );
  if (error) {
    console.error("[createProductsFromSheet] insert:", error.message);
    return refuse("db_error", GENERIC);
  }

  const ids = ready.map((x) => x.row.id);
  const [eCurrencies, eCodes] = await Promise.all([
    supabase
      .from("product_currencies")
      .insert(
        ready.flatMap(({ row, checked }) =>
          (["retail", "wholesale"] as const).flatMap((tier) => checked.currencies[tier].map((currency) => ({ product_id: row.id, tier, currency }))),
        ),
      )
      .then((r) => r.error),
    ready.some((x) => x.barcode)
      ? supabase
          .from("product_barcodes")
          .insert(ready.flatMap((x) => (x.barcode ? [{ owner_id: user.id, product_id: x.row.id, code: x.barcode }] : [])))
          .then((r) => r.error)
      : null,
  ]);
  if (eCurrencies || eCodes) {
    console.error("[createProductsFromSheet] satellites:", eCurrencies?.message ?? eCodes?.message);
    const { error: eUndo } = await supabase.from("products").delete().eq("owner_id", user.id).in("id", ids);
    if (eUndo) console.error("[createProductsFromSheet] undo:", eUndo.message);
    return refuse("db_error", GENERIC);
  }
  revalidatePath("/productos");
  // Only what THIS call created: `created` also holds the ones an earlier try already counted.
  report(ids.length, failed.length);
  return { created: [...created, ...ids], failed };
}

// A row as the form would send it. Amounts go through `formatAmountForInput`, the writer whose
// output `toNumber` is tested to read back unchanged.
function inputFromSheet(r: SheetProduct, publish: boolean, rates: BolivarRates | null): ProductInput {
  const money = (v: number | null) => (v == null ? null : formatAmountForInput(v, { miles: true }));
  const margin = (price: number | null, currency: PriceCurrency) =>
    price == null ? null : (marginFromPrice(r.cost, r.costCurrency, price, currency, rates)?.toString() ?? null);
  return {
    name: r.name,
    unit: null,
    activeCurrenciesRetail: [r.priceCurrency],
    activeCurrenciesWholesale: [r.wholesaleCurrency],
    priceRetail: money(r.price),
    priceWholesale: money(r.wholesale),
    fixedRetail: {},
    fixedWholesale: {},
    cost: money(r.cost),
    costCurrency: r.cost == null ? null : r.costCurrency,
    costCurrencyOther: null,
    marginRetailPct: margin(r.price, r.priceCurrency),
    marginWholesalePct: margin(r.wholesale, r.wholesaleCurrency),
    stockOpening: r.stock == null ? null : formatAmountForInput(r.stock),
    supplier: r.supplier,
    // The form's own default for a new product sold wholesale (frame 1192:4185): without a minimum
    // the wholesale price would apply from the first unit.
    wholesaleMinQuantity: r.wholesale == null ? null : "6",
    publishedRetail: publish && r.price != null,
    publishedWholesale: publish && r.wholesale != null,
    photoPath: null,
    description: r.description,
  };
}

// Name (lower case) → id, creating the ones he does not have. Null when they could not be written.
async function categoriesByName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownerId: string,
  names: string[],
): Promise<Map<string, string> | null> {
  const wanted = new Map(names.map((n) => limpiarNombreDeCategoria(String(n))).map((n) => [n.toLocaleLowerCase("es"), n]));
  if (wanted.size === 0) return new Map();
  const read = async () => new Map((await categoriasDe(supabase, ownerId)).map((c) => [c.name.toLocaleLowerCase("es"), c.id]));
  let have = await read();
  const missing = [...wanted].filter(([key, name]) => !have.has(key) && !errorDeNombreDeCategoria(name, []));
  if (missing.length === 0) return have;
  const { error } = await supabase.from("product_categories").insert(missing.map(([, name]) => ({ owner_id: ownerId, name })));
  // 23505: another tab created one of them in between. Reading again settles it.
  if (error && error.code !== "23505") {
    console.error("[categoriesByName]", error.message);
    return null;
  }
  have = await read();
  return missing.every(([key]) => have.has(key)) ? have : null;
}

// «ACTUALIZAR» ON A ROW HE ALREADY HAS (his answer of 2026-12-18, «Preguntar en cada una»). Writes
// only the price and the quantity he saw on the card; the rest of the product stays.
//
// THE PRICE ONLY IN THE PRODUCT'S OWN CURRENCY: the file's €5 written over a price in dollars would
// change the price without changing its sign. The screen does not offer it, and this refuses it.
export async function updateProductFromSheet(
  productId: string,
  change: { price: number | null; priceCurrency: PriceCurrency; stock: number | null },
): Promise<{ error: string | null }> {
  const { supabase, user, error: sesion } = await sesionQuePuedeEscribir();
  if (!user || sesion) return { error: sesion ?? "Sesión expirada, vuelve a entrar." };
  const inRange = (v: number | null, min: number, max: number) => v == null || (Number.isFinite(v) && v >= min && v < max);
  if ((change.price == null && change.stock == null) || !inRange(change.price, 0.001, 1e10) || !inRange(change.stock, 0, 1e11)) {
    return { error: "Esos datos no son válidos. Edita el producto a mano." };
  }
  const { data: product } = await supabase
    .from("products")
    .select("id, price_retail, base_currency_retail, cost, cost_currency")
    .eq("id", productId)
    .eq("owner_id", user.id)
    .is("trashed_at", null)
    .maybeSingle();
  if (!product) return { error: "Ese producto ya no está en tu catálogo." };

  const values: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (change.price != null) {
    if (product.price_retail == null || product.base_currency_retail !== change.priceCurrency) {
      return { error: "Ese producto tiene su precio en otra moneda. Cámbialo en el producto." };
    }
    const rates = (await contextoParaMonto())?.rates ?? null;
    values.price_retail = change.price;
    values.margin_retail_pct = marginFromPrice(product.cost == null ? null : Number(product.cost), product.cost_currency, change.price, change.priceCurrency, rates);
  }
  if (change.stock != null) {
    values.stock_opening = change.stock;
    values.stock_opening_at = new Date().toISOString();
  }
  const { error } = await supabase.from("products").update(values).eq("id", productId).eq("owner_id", user.id);
  if (error) {
    console.error("[updateProductFromSheet]", error.message);
    return { error: "No pudimos actualizar el producto. Intenta de nuevo." };
  }
  revalidatePath("/productos");
  // `excel` answers: is the file used to load a catalogue once, or to keep prices and stock up to
  // date? The second is a reason to come back every week and worth a shortcut of its own.
  trackServer(
    "Product Updated",
    user.id,
    {
      source: "excel",
      product_id: productId,
      fields_changed: [...(change.price != null ? ["price_retail"] : []), ...(change.stock != null ? ["stock_opening"] : [])],
    },
    user.email,
  );
  return { error: null };
}

// ── THE CAMPAIGNS A NEW PRODUCT CAN JOIN OR LEAVE (CT-184, frames 32 to 37) ──
//
// Every promotion of the owner that is on (active or extended) or scheduled, with its «Todos
// los productos» group and its chosen groups. Read by the quick sheet and «Crear producto» when
// they open. Owner-checked explicitly (CLAUDE.md). Empty on any error: the forms then show no
// checkbox and the product behaves as it always did.
//
// With `productId` (editing, frames 38 to 43, approved 2026-11-29) each campaign also says what
// that product is in it today (`current`). The id only selects among the owner's own rows read
// below; nothing is written here.
export async function promocionesParaProductoNuevo(productId?: string): Promise<NewProductPromo[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  try {
    const [{ data: owner }, { data: promos, error }] = await Promise.all([
      supabase.from("owners").select("country").eq("id", user.id).single(),
      supabase
        .from("promotions")
        .select("*, promotion_groups(id, percent, wholesale_percent, all_products, position, promotion_group_items(kind, product_id, products(name)))")
        .eq("owner_id", user.id),
    ]);
    if (error) throw new Error(error.message);
    const country = (owner?.country as string | null) ?? null;
    const today = businessToday(country);
    type G = { id: string; percent: number; wholesale_percent: number | null; all_products: boolean; position: number; promotion_group_items: { kind: string; product_id: string; products: { name: string } | null }[] };
    return (promos ?? [])
      .filter((p) => {
        const endedOn = p.ended_at ? businessToday(country, new Date(p.ended_at as string)) : null;
        const last = lastDay({ endsOn: p.ends_on as string, extendedUntil: (p.extended_until as string | null) ?? null, endedOn });
        return last >= today && last >= (p.starts_on as string);
      })
      .sort((a, b) => String(a.starts_on).localeCompare(String(b.starts_on)))
      .map((p) => {
        const groups = ((p.promotion_groups ?? []) as G[]).sort((a, b) => a.position - b.position);
        const toGroup = (g: G) => {
          const included = g.promotion_group_items.filter((i) => i.kind === "include");
          return {
            groupId: g.id,
            percent: Number(g.percent),
            wholesalePercent: g.wholesale_percent == null ? null : Number(g.wholesale_percent),
            names: included.map((i) => i.products?.name ?? "").filter(Boolean).slice(0, 2),
            count: included.length,
          };
        };
        const all = groups.find((g) => g.all_products);
        const chosen = groups.filter((g) => !g.all_products);
        // What the product is in this campaign today: a chosen group that includes it wins
        // over «Todos» (`promotion_percent`, migration 228); otherwise «Todos» unless excluded.
        const ownRow = productId ? chosen.find((g) => g.promotion_group_items.some((i) => i.kind === "include" && i.product_id === productId)) : undefined;
        const excluded = productId && all ? all.promotion_group_items.some((i) => i.kind === "exclude" && i.product_id === productId) : false;
        const current = productId
          ? {
              apply: ownRow != null || (all != null && !excluded),
              groupId: ownRow?.id ?? all?.id ?? chosen[0]?.id ?? null,
              own: ownRow ? toGroup(ownRow) : null,
              soleIn: ownRow && ownRow.promotion_group_items.filter((i) => i.kind === "include").length === 1 ? ownRow.id : null,
            }
          : undefined;
        return {
          id: p.id as string,
          name: p.name as string,
          startsOn: (p.starts_on as string) > today ? (p.starts_on as string) : null,
          all: all ? toGroup(all) : null,
          chosen: chosen.map(toGroup),
          saleApplies: "channel_sale_cash" in p ? p.channel_sale_cash !== false || p.channel_sale_credit !== false : true,
          ...(current ? { current } : {}),
        };
      });
  } catch (e) {
    console.error("[promocionesParaProductoNuevo]", e instanceof Error ? e.message : e);
    return [];
  }
}

// What `createProduct` writes for the owner's choices. Each campaign and group is checked
// against the owner and against each other, never trusted from the browser: an unticked
// «Todos» adds an exclusion to THAT promotion's «all» group; a ticked chosen group adds an
// inclusion to a group of THAT promotion. Returns the error text, or null.
async function aplicarPromociones(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownerId: string,
  productId: string,
  choices: NewProductPromoChoice[] | undefined,
): Promise<string | null> {
  const list = (choices ?? []).filter((c) => c && typeof c.promotionId === "string");
  if (list.length === 0) return null;
  const { data: groups, error } = await supabase
    .from("promotion_groups")
    .select("id, promotion_id, all_products")
    .eq("owner_id", ownerId)
    .in("promotion_id", list.map((c) => c.promotionId));
  if (error) return error.message;
  const rows: { owner_id: string; promotion_id: string; group_id: string; product_id: string; kind: "include" | "exclude" }[] = [];
  for (const c of list) {
    const ofPromo = (groups ?? []).filter((g) => g.promotion_id === c.promotionId);
    const all = ofPromo.find((g) => g.all_products);
    // Frames 44 and 45 (2026-11-29): a campaign with «Todos» AND chosen groups lets the owner
    // pick a chosen group instead; «Todos» needs no row, a chosen group an inclusion.
    const picked = all && c.apply === true ? ofPromo.find((g) => g.id === c.groupId && !g.all_products) : undefined;
    if (all && c.apply === false) {
      rows.push({ owner_id: ownerId, promotion_id: c.promotionId, group_id: all.id, product_id: productId, kind: "exclude" });
    } else if (picked) {
      rows.push({ owner_id: ownerId, promotion_id: c.promotionId, group_id: picked.id, product_id: productId, kind: "include" });
    } else if (!all && c.apply === true) {
      const g = ofPromo.find((x) => x.id === c.groupId && !x.all_products) ?? (ofPromo.length === 1 ? ofPromo[0] : undefined);
      if (!g) return `grupo ajeno o ambiguo en ${c.promotionId}`;
      rows.push({ owner_id: ownerId, promotion_id: c.promotionId, group_id: g.id, product_id: productId, kind: "include" });
    }
  }
  if (rows.length === 0) return null;
  const { error: insError } = await supabase.from("promotion_group_items").insert(rows);
  return insError ? insError.message : null;
}

// WHAT `updateProduct` WRITES when the owner changed a campaign's checkbox while EDITING a
// product (frames 38 to 43, approved 2026-11-29). Only changed campaigns arrive
// (`changedChoices`). Each one is re-read here, owner-checked, and turned into the product's
// rows of THAT promotion:
//   · unticked: out of its chosen group, and excluded from «Todos» when there is one -- out of
//     the campaign. Leaving a chosen group empty is allowed (owner's choice, «Dejar el grupo
//     vacío»); the promotion wizard then asks for products or removal on its next save.
//   · ticked on «Todos»: back from the exclusions, out of any chosen group.
//   · ticked on a chosen group (with or without «Todos», frames 44 to 49): into that group, out
//     of any other; chosen groups only and a single one, into it.
// Returns the error text, or null. The product itself is already saved by then.
async function cambiarPromocionesDelProducto(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownerId: string,
  productId: string,
  choices: NewProductPromoChoice[] | undefined,
): Promise<string | null> {
  const list = (choices ?? []).filter((c) => c && typeof c.promotionId === "string");
  if (list.length === 0) return null;
  const { data: groups, error } = await supabase
    .from("promotion_groups")
    .select("id, promotion_id, all_products")
    .eq("owner_id", ownerId)
    .in("promotion_id", list.map((c) => c.promotionId));
  if (error) return error.message;
  for (const c of list) {
    const ofPromo = (groups ?? []).filter((g) => g.promotion_id === c.promotionId);
    if (ofPromo.length === 0) return `promoción ajena o sin grupos: ${c.promotionId}`;
    const all = ofPromo.find((g) => g.all_products);
    const chosen = ofPromo.filter((g) => !g.all_products);
    // With «Todos», a picked chosen group is honoured (frames 46 to 49); anything else is «Todos».
    const target = c.apply
      ? (chosen.find((g) => g.id === c.groupId) ?? (!all && chosen.length === 1 ? chosen[0] : undefined))
      : undefined;
    if (c.apply && !all && !target) return `grupo ajeno o ambiguo en ${c.promotionId}`;
    // A group that no longer exists (the promotion was edited meanwhile) is refused, not read as
    // «Todos»: that would give the product a % the owner did not pick.
    if (c.apply && all && c.groupId && c.groupId !== all.id && !target) return `grupo que ya no existe en ${c.promotionId}`;

    // Start from nothing of this product in this promotion, then write the one row it needs.
    const { error: eDel } = await supabase
      .from("promotion_group_items")
      .delete()
      .eq("owner_id", ownerId)
      .eq("promotion_id", c.promotionId)
      .eq("product_id", productId);
    if (eDel) return eDel.message;
    const row = !c.apply
      ? all
        ? { group_id: all.id, kind: "exclude" as const }
        : null
      : target
        ? { group_id: target.id, kind: "include" as const }
        : null;
    if (row) {
      const { error: eIns } = await supabase
        .from("promotion_group_items")
        .insert({ owner_id: ownerId, promotion_id: c.promotionId, product_id: productId, ...row });
      if (eIns) return eIns.message;
    }
  }
  return null;
}

// HOW MANY PHOTOS THE PRODUCT ENDED UP WITH, read back after saving: the cover plus the rows
// of `product_photos` (migration 204). Owner's request of 2026-11-14, asked whether the
// product events should say how many photos each product carries: «Sí». What it decides:
// whether the 5-photo gallery of v0.6.0 (CT-171) gets used or most products stay at one,
// which says if the next effort on the catalogue goes to photos or elsewhere.
//
// Read from the database and not from the request, so a save whose extra photos failed
// (`satellites_failed`) is not counted as having them. Never throws: an event must not cost
// a save, so a failed read counts the cover alone.
async function savedPhotoCount(
  supabase: Awaited<ReturnType<typeof createClient>>,
  productId: string,
  cover: string | null | undefined,
): Promise<number> {
  try {
    const { count } = await supabase
      .from("product_photos")
      .select("product_id", { count: "exact", head: true })
      .eq("product_id", productId);
    return (cover ? 1 : 0) + (count ?? 0);
  } catch {
    return cover ? 1 : 0;
  }
}

export async function updateProduct(
  productId: string,
  input: ProductInput,
): Promise<ProductResult> {
  const { supabase, user, ok, photoPath: savedPhoto } = await ownsProduct(productId);
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (!ok) return { error: "No encontramos ese producto." };
  if (!(await puedeEscribir(supabase, user.id))) return { error: MENSAJE_CUENTA_PAUSADA };

  const checked = validate(input);
  if ("error" in checked) return { error: checked.error };

  const photo = ownPhotoPath(input.photoPath, user.id);
  if (photo && photo !== savedPhoto && !(await storageFileExists("product-photos", photo))) {
    return { error: PHOTO_GONE };
  }
  const extras = cleanExtraPhotos(input.extraPhotoPaths, photo, user.id);
  // Read even when the photos are not being managed: `writeSatellites` takes it either way,
  // and one RPC is cheaper than a second code path.
  const photoCap = await readProductPhotoCap(supabase);
  if (extras !== undefined) {
    const { data: guardadas, error: eGuardadas } = await supabase
      .from("product_photos")
      .select("path, position")
      .eq("product_id", productId)
      .order("position");
    // A FAILED READ REFUSES THE SAVE. Carrying on with an empty list would make a product
    // that kept five photos look like one adding three new ones -- or, worse, let the
    // save through and have the photo rows rewritten from a wrong picture of them.
    if (eGuardadas) {
      console.error("[updateProduct] read photos:", eGuardadas.message);
      return { error: "No pudimos guardar los cambios. Intenta de nuevo." };
    }
    const guardadasEnOrden = [savedPhoto, ...(guardadas ?? []).map((r) => r.path as string)];
    // THE CAP, ON THE SERVER: up to the plan's cap (migration 235), or what the product
    // already had with nothing new. See `photosWithinCap`.
    const todas = [photo, ...extras].filter((p): p is string => Boolean(p));
    if (!photosWithinCap(todas, guardadasEnOrden, photoCap)) return { error: tooManyPhotos(photoCap) };
    const ya = new Set(guardadasEnOrden);
    for (const path of extras) {
      if (!ya.has(path) && !(await storageFileExists("product-photos", path))) return { error: PHOTO_GONE };
    }
  }

  // WHAT WAS THERE BEFORE, only to name which columns changed.
  const { data: antes } = await supabase.from("products").select("*").eq("id", productId).maybeSingle();
  const fila = rowFrom(input, checked, user.id);

  const categoria = await categoriaPermitida(supabase, user.id, input.categoryId);
  if (!categoria.ok) return { error: CATEGORIA_AJENA };

  const codigos = await checkBarcodes(supabase, user.id, input.barcodes, productId);
  if ("error" in codigos) return { error: codigos.error };

  const { error } = await supabase
    .from("products")
    .update({
      ...fila,
      ...(categoria.value === undefined ? {} : { category_id: categoria.value }),
      updated_at: new Date().toISOString(),
    })
    .eq("id", productId)
    .eq("owner_id", user.id);

  if (error) {
    console.error("[updateProduct]", error.message);
    return { error: "No pudimos guardar los cambios. Intenta de nuevo." };
  }

  // Both run whatever the other says: a failed price write must not leave the codes unsaved.
  const avisoSatelites = await writeSatellites(supabase, productId, checked, input, extras, photoCap);
  const avisoCodigos = await writeBarcodes(supabase, user.id, productId, codigos.codes);
  // THE CAMPAIGNS, when the owner changed a checkbox (CT-184, frames 38 to 43). Unlike
  // creating, the product cannot be undone here, so a failure is said instead: the worst case
  // is a product sold with a discount the owner just unticked, and the sentence is what keeps
  // that from going unnoticed.
  const promoFallo = await cambiarPromocionesDelProducto(supabase, user.id, productId, input.promociones);
  if (promoFallo) console.error("[updateProduct] promociones:", promoFallo);
  const avisoPromo = promoFallo ? "Guardamos el producto, pero no pudimos cambiar su promoción. Vuelve a guardar." : null;
  const aviso = avisoSatelites ?? avisoCodigos ?? avisoPromo;
  revalidatePath("/productos");
  const photoCount = await savedPhotoCount(supabase, productId, fila.photo_path);

  // WHAT GETS EDITED MOST. If it is the price, a shortcut would save the whole
  // wizard. Column names only, never their values. Filed under the owner.
  //
  // `source`, SINCE v0.14.0: THAT SHORTCUT NOW EXISTS, and this says whether it is used.
  // v0.14.0 lets the shopkeeper edit a catalogue product from inside a sale. Business
  // question: of the edits a business makes, how many are made from the sale, and of which
  // fields? If the price edits move to `sale_edit`, the shortcut earned its place and the
  // same sheet is worth offering from the product list; if they stay in `wizard`, nobody
  // finds it there and that is the thing to fix before building a second one.
  //   wizard      the product editor.
  //   quick_sheet the sale's quick sheet, reopening a product it has just created.
  //   sale_edit   a catalogue product edited from the sale (`editarProductoDesdeVenta`).
  // Owner's decision of 2026-11-27, «un valor propio "sale_edit"»: until then the event had
  // no `source` at all, so the two sale paths could not be told from the wizard. Any other
  // value from the browser reads as `wizard`.
  const desde = input.analitica?.source;
  const source: ProductUpdateSource = desde === "sale_edit" || desde === "quick_sheet" ? desde : "wizard";
  const igual = (x: unknown, y: unknown) =>
    x === y || (x == null && y == null) || (x != null && y != null && Number(x) === Number(y)) || String(x ?? "") === String(y ?? "");
  trackServer(
    "Product Updated",
    user.id,
    {
      ...flowContext(input.analitica),
      source,
      product_id: productId,
      fields_changed: Object.entries(fila)
        .filter(([columna, valor]) => !igual((antes as Record<string, unknown> | null)?.[columna], valor))
        .map(([columna]) => columna),
      photo_count: photoCount,
    },
    user.email,
  );
  return { error: aviso };
}

// ═══════════════════════════════════════════════════════════════════════
// EDITING A CATALOGUE PRODUCT FROM INSIDE A SALE (owner's request of 2026-11-26)
//
// «Editar» on a cart line and in the product's detail opens the sale's quick sheet, and
// «si desea editar más información debe ir al catálogo». That sheet shows six fields; a
// catalogue product has many more (stock, supplier, category, wholesale price and minimum,
// prices pinned per currency, more photos, codes). The sheet's own save writes the ones it
// does not show as EMPTY, which is right for a product it created and would WIPE them on any
// other: the water with 40 units, a wholesale price and a pinned bolívar price would come
// back with no stock, no wholesale and one currency, and nothing would say so.
//
// So this does what the catalogue editor does on save, and nothing of its own: it loads the
// product exactly as the editor does (`cargarProductoParaEditar`), rebuilds the same
// `ProductInput` the editor would send untouched (`producto-flujo.tsx`, field by field),
// lays the sheet's fields over it, and saves through the same `updateProduct`. Barcodes,
// category and photos 2 to 5 travel as `undefined`, which `updateProduct` reads as «leave
// them». The margins are recomputed as the editor recomputes them on any save, with the
// same rule (`precioDelMargen`, moved to `lib/` for this).
//
// WHAT THE SHEET CANNOT EDIT WITHOUT LOSING DATA IS LOCKED, decided here and NOT trusted
// from the browser: the save re-reads the locks and keeps the stored value of a locked
// field whatever was sent.
//   · the price, when the product has no retail price (sold only wholesale);
//   · its currency, when it sells in more than one, has a pinned price, or is priced in a
//     currency this business does not charge in;
//   · the photo, when it has more than one;
//   · the cost, when its currency is not one the sheet offers («Otra», bolívares).
// ═══════════════════════════════════════════════════════════════════════

export type BloqueosDeEdicion = { precio: boolean; moneda: boolean; foto: boolean; costo: boolean };

export type EdicionRapida = {
  productId: string;
  nombre: string;
  precio: number;
  moneda: PriceCurrency;
  photoPath: string | null;
  publicar: boolean;
  descripcion: string | null;
  costo: string | null;
  costoMoneda: PriceCurrency | null;
  // «Cantidad en inventario» as the catalogue keeps it (`stock_opening`, which sales discount):
  // "" when nobody counted it. Shown in the sheet since 2026-12-30; see `CambiosRapidos.inventario`.
  inventario: string;
  bloqueos: BloqueosDeEdicion;
};

export type CambiosRapidos = {
  nombre: string;
  precio: string;
  moneda: PriceCurrency;
  publicar: boolean;
  photoPath: string | null;
  descripcion: string | null;
  costo: string | null;
  costoMoneda: PriceCurrency;
  // The campaigns whose checkbox the owner changed in the sheet (frame 42, approved
  // 2026-11-29). Only the changed ones; `updateProduct` re-checks each against the owner.
  promociones?: NewProductPromoChoice[];
  // «CANTIDAD EN INVENTARIO», EDITABLE FROM THE SALE SINCE 2026-12-30. Owner's report that day: in
  // the cart (step 2/4), «more» → edit on a sold-out product showed no field for its stock, «debe
  // verse siempre». It had been left out on purpose on 2026-11-26 («El inventario … se editan en el
  // catálogo»); that note now leaves stock out.
  //
  // ABSENT (undefined) = UNTOUCHED, and then the stock is the one read HERE, at save time, not the
  // one the sheet opened with. Otherwise: the sheet shows 10, an employee sells 2 on the tablet, the
  // owner saves a price change and the stock jumps back to 10 with nothing to say so. The sheet sends
  // it only when the owner changed the figure. `null` = he emptied it: «sin contar», as in the
  // catalogue's own form. A string = the count he typed, already in `formatAmountForInput`.
  inventario?: string | null;
};

function bloqueosDe(
  product: ProductRow,
  currencies: Record<PriceTier, PriceCurrency[]>,
  overrides: Record<PriceTier, Partial<Record<PriceCurrency, number>>>,
  extraPhotos: string[],
  monedasDelLibro: PriceCurrency[],
): BloqueosDeEdicion {
  // The quick sheet's own cost options (`quick-product-sheet.tsx`, `monedasDeCosto`).
  const opcionesDeCosto: string[] = monedasDelLibro.includes("COP") ? ["COP"] : ["USD", "EUR"];
  return {
    precio: product.price_retail == null,
    moneda:
      product.price_retail == null ||
      currencies.retail.length > 1 ||
      Object.keys(overrides.retail).length > 0 ||
      !monedasDelLibro.includes(product.base_currency_retail),
    foto: extraPhotos.length > 0,
    costo: product.cost != null && !opcionesDeCosto.includes(product.cost_currency ?? ""),
  };
}

/** What the quick sheet opens with, and what it may change. Read with the owner's session. */
export async function productoParaEdicionRapida(productId: string): Promise<EdicionRapida | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };

  const [delProducto, contexto] = await Promise.all([
    cargarProductoParaEditar(supabase, user.id, productId),
    contextoParaMonto(),
  ]);
  if (!delProducto) return { error: "No encontramos ese producto." };
  if (!contexto) return { error: "No pudimos abrir el producto. Intenta de nuevo." };

  const { product, overrides, initialCurrencies, extraPhotos } = delProducto;
  return {
    productId,
    nombre: product.name,
    precio: product.price_retail ?? 0,
    moneda: product.base_currency_retail,
    photoPath: product.photo_path,
    publicar: product.published_retail,
    descripcion: product.description,
    costo: product.cost != null ? formatAmountForInput(product.cost, { miles: true }) : null,
    costoMoneda: (product.cost_currency as PriceCurrency | null) ?? null,
    inventario: formatAmountForInput(product.stock_opening),
    bloqueos: bloqueosDe(product, initialCurrencies, overrides, extraPhotos, contexto.monedasDelLibro),
  };
}

/** Saves the quick sheet over a catalogue product, keeping everything the sheet does not show. */
export async function editarProductoDesdeVenta(productId: string, cambios: CambiosRapidos): Promise<ProductResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };

  // OWNERSHIP IS CHECKED IN THE QUERY (`.eq("owner_id", …)` inside), and again by
  // `updateProduct`. CLAUDE.md: never RLS alone for an id that comes from the browser.
  const [delProducto, contexto] = await Promise.all([
    cargarProductoParaEditar(supabase, user.id, productId),
    contextoParaMonto(),
  ]);
  if (!delProducto) return { error: "No encontramos ese producto." };
  if (!contexto) return { error: "No pudimos guardar los cambios. Intenta de nuevo." };

  const { product, overrides, initialCurrencies, extraPhotos } = delProducto;
  const b = bloqueosDe(product, initialCurrencies, overrides, extraPhotos, contexto.monedasDelLibro);
  const conMiles = (v: number | null | undefined) => formatAmountForInput(v ?? null, { miles: true });

  // THE EDITOR'S OWN SEEDING (`producto-flujo.tsx`): a tier is «on» when it has a price, and
  // pinned prices are written with the thousands separator, as its fields hold them.
  const ventaRetail = product.price_retail != null;
  const ventaWholesale = product.price_wholesale != null;
  const fijos: Record<PriceTier, Partial<Record<PriceCurrency, string>>> = {
    retail: Object.fromEntries(Object.entries(overrides.retail).map(([c, v]) => [c, conMiles(v)])),
    wholesale: Object.fromEntries(Object.entries(overrides.wholesale).map(([c, v]) => [c, conMiles(v)])),
  };
  const monedas: Record<PriceTier, PriceCurrency[]> = {
    retail: b.moneda ? initialCurrencies.retail : [cambios.moneda],
    wholesale: initialCurrencies.wholesale,
  };
  const precioDetal = b.precio ? conMiles(product.price_retail) : cambios.precio;
  const precioMayor = conMiles(product.price_wholesale);

  const costoTecleado = cambios.costo?.trim() ? cambios.costo : null;
  const costo = b.costo ? (product.cost != null ? conMiles(product.cost) : null) : costoTecleado;
  const monedaDelCosto: CostCurrency | null = b.costo
    ? ((product.cost_currency as CostCurrency | null) ?? null)
    : costo != null
      ? cambios.costoMoneda
      : null;

  // The editor's `marginOf`, with no currency «typed last»: a reopened product starts from the
  // base, the accepted edge written on `precioDelMargen`.
  const costoNumero = costo != null ? parseTypedAmount(costo) : null;
  const margenDe = (precio: string, tier: PriceTier): string | null => {
    if (monedaDelCosto == null) return null;
    const del = precioDelMargen(null, monedas[tier], fijos[tier], parseTypedAmount(precio), monedaDelCosto);
    if (del == null) return null;
    return marginFromPrice(costoNumero, monedaDelCosto, del.precio, del.moneda, contexto.rates)?.toString() ?? null;
  };

  const input: ProductInput = {
    analitica: { source: "sale_edit" },
    name: cambios.nombre,
    unit: product.unit,
    activeCurrenciesRetail: monedas.retail,
    activeCurrenciesWholesale: monedas.wholesale,
    priceRetail: ventaRetail ? precioDetal || null : null,
    priceWholesale: ventaWholesale ? precioMayor || null : null,
    fixedRetail: ventaRetail ? fijos.retail : {},
    fixedWholesale: ventaWholesale ? fijos.wholesale : {},
    cost: costo,
    costCurrency: monedaDelCosto,
    // KEPT, not nulled as the editor does since 2026-10-10: a cost in «Otra» is locked here,
    // and its label is the one thing about it this sheet must not lose.
    costCurrencyOther: product.cost_currency_other,
    marginRetailPct: ventaRetail ? margenDe(precioDetal, "retail") : null,
    marginWholesalePct: ventaWholesale ? margenDe(precioMayor, "wholesale") : null,
    stockOpening: cambios.inventario === undefined ? formatAmountForInput(product.stock_opening) || null : cambios.inventario,
    supplier: product.supplier,
    wholesaleMinQuantity: formatAmountForInput(product.wholesale_min_quantity) || null,
    publishedRetail: ventaRetail && cambios.publicar,
    publishedWholesale: ventaWholesale && product.published_wholesale,
    photoPath: b.foto ? product.photo_path : cambios.photoPath,
    extraPhotoPaths: undefined,
    description: cambios.descripcion,
    categoryId: undefined,
    barcodes: undefined,
    promociones: cambios.promociones,
  };
  return updateProduct(productId, input);
}

// PUBLICAR DESDE LA TARJETA.
//
// Su propia acción y no un viaje por `updateProduct`, porque esa valida y
// reescribe la fila entera. Mover un booleano por ahí significaría que un
// producto con, pongamos, el nombre en blanco no se podría despublicar nunca:
// la validación que no tiene nada que ver rechazaría el guardado.
export async function setProductPublished(
  productId: string,
  tiers: { retail: boolean; wholesale: boolean },
): Promise<ProductResult> {
  const { supabase, user, ok } = await ownsProduct(productId);
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (!ok) return { error: "No encontramos ese producto." };
  if (!(await puedeEscribir(supabase, user.id))) return { error: MENSAJE_CUENTA_PAUSADA };

  const { error } = await supabase
    .from("products")
    .update({
      published_retail: tiers.retail,
      published_wholesale: tiers.wholesale,
      updated_at: new Date().toISOString(),
    })
    .eq("id", productId)
    .eq("owner_id", user.id);

  if (error) {
    console.error("[setProductPublished]", error.message);
    return { error: "No pudimos cambiar eso. Intenta de nuevo." };
  }

  revalidatePath("/productos");

  // DO THEY PUBLISH WHAT THEY CREATE? A catalogue with nothing published sells nothing,
  // and this is the only way to tell that from one nobody shares. Filed under the owner.
  trackServer(
    "Product Publication Changed",
    user.id,
    { product_id: productId, published_retail: tiers.retail, published_wholesale: tiers.wholesale },
    user.email,
  );
  return { error: null };
}

// THE SUPPLIER, FROM THE ASSISTANT'S SALE (MS-58, D84). Owner's decision of 2026-12-28, «Campo en
// el paso 2»: step 2 carries a «Proveedor» field per product, prefilled with the one the photo
// names («pago móvil Leonardo»), and a change there changes the catalogue product. It runs BEFORE
// the sale is saved, so `sale_lines.supplier`, frozen from the product at save, already carries it.
// Its own action and not `updateProduct`, for `setProductPublished`'s reason: one column, without
// revalidating the whole row. An empty supplier is refused here: clearing it is the editor's job,
// and the sale's field never wipes a supplier by being left empty.
export async function cambiarProveedorDesdeVenta(productId: string, supplier: string): Promise<ProductResult> {
  const { supabase, user, ok } = await ownsProduct(productId);
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (!ok) return { error: "No encontramos ese producto." };
  if (!(await puedeEscribir(supabase, user.id))) return { error: MENSAJE_CUENTA_PAUSADA };
  const limpio = cleanSupplier(typeof supplier === "string" ? supplier : null);
  if (!limpio) return { error: "Escribe el proveedor." };

  const { error } = await supabase
    .from("products")
    .update({ supplier: limpio, updated_at: new Date().toISOString() })
    .eq("id", productId)
    .eq("owner_id", user.id);
  if (error) {
    console.error("[cambiarProveedorDesdeVenta]", error.message);
    return { error: "No pudimos cambiar el proveedor. Intenta de nuevo." };
  }
  revalidatePath("/productos");
  revalidatePath("/proveedores");
  return { error: null };
}

// A LA PAPELERA, NO BORRADO. Misma forma que un cliente: `trashed_at` en vez
// de un `delete`. El dato sobrevive porque un producto borrado explica por qué
// un movimiento viejo menciona algo que ya no está en el catálogo.
//
// Y DEJA RASTRO EN NOTIFICACIONES (migración 090), decisión del dueño el
// 2026-10-10. Es el camino de vuelta: sin él, borrar es una puerta de un solo
// sentido que el tendero descubre cuando ya no hay nada que hacer.
//
// El rastro NO hace fallar el borrado si no se escribe. Es la misma elección
// que `trashClient`: perder una notificación es perder el atajo para
// deshacer; hacer fallar el borrado por eso sería perder la acción que el
// tendero sí pidió.
export async function trashProduct(productId: string): Promise<ProductResult> {
  const { supabase, user, ok } = await ownsProduct(productId);
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (!ok) return { error: "No encontramos ese producto." };
  if (!(await puedeEscribir(supabase, user.id))) return { error: MENSAJE_CUENTA_PAUSADA };

  const { error } = await supabase
    .from("products")
    .update({ trashed_at: new Date().toISOString() })
    .eq("id", productId)
    .eq("owner_id", user.id);

  if (error) {
    console.error("[trashProduct]", error.message);
    return { error: "No pudimos eliminar el producto. Intenta de nuevo." };
  }

  const { error: hideError } = await supabase.from("product_hides").insert({
    product_id: productId,
    owner_id: user.id,
    action: "trashed",
  });
  if (hideError) console.error("[trashProduct] product_hides insert failed", hideError.message);

  // How many products get deleted, against those created. Filed under the owner.
  trackServer("Product Deleted", user.id, { product_id: productId }, user.email);

  revalidatePath("/productos");
  revalidatePath("/notificaciones");
  return { error: null };
}

/**
 * Devuelve un producto de la papelera al catálogo.
 *
 * Se llama desde la notificación, que es el único sitio donde hoy se puede:
 * la papelera todavía no sabe pintar productos (ver CT-44). Esa es justo la
 * razón por la que la notificación tiene que llevar el botón — si no, un
 * producto borrado no tendría ninguna vuelta.
 */
export async function restoreProduct(productId: string): Promise<ProductResult> {
  const { supabase, user, ok } = await ownsProduct(productId);
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };
  if (!ok) return { error: "No encontramos ese producto." };
  if (!(await puedeEscribir(supabase, user.id))) return { error: MENSAJE_CUENTA_PAUSADA };

  const { error } = await supabase
    .from("products")
    .update({ trashed_at: null })
    .eq("id", productId)
    .eq("owner_id", user.id);

  if (error) {
    console.error("[restoreProduct]", error.message);
    return { error: "No pudimos restaurar el producto. Intenta de nuevo." };
  }

  const { error: hideError } = await supabase.from("product_hides").insert({
    product_id: productId,
    owner_id: user.id,
    action: "restored",
  });
  if (hideError) console.error("[restoreProduct] product_hides insert failed", hideError.message);

  // The notification is a deleted product's only way back (`CT-44`): this says whether
  // that is enough. Filed under the owner.
  trackServer("Product Restored", user.id, { product_id: productId }, user.email);

  revalidatePath("/productos");
  revalidatePath("/notificaciones");
  return { error: null };
}

// THE SHAREABLE CATALOGUE LINKS — ONE PER TIER.
//
// No browser-supplied id to check: a link belongs to the session's own owner,
// so `owner_id` comes from `auth.getUser()` and nowhere else.
//
// TWO LINKS, NOT ONE, and that is CT-55 and the owner's decision 11 of
// 2026-10-09. Created on first use, exactly like `getOrCreateShareLink`: a
// token minted at signup would put every one of the 24 businesses one URL
// guess away from a catalogue they never chose to publish.
// UN SOLO ENLACE POR NEGOCIO desde el 2026-10-15 (migración 106). Antes
// recibía el escalón y había uno de detal y otro de mayor; la razón de aquello
// y la de esto están escritas en la cabecera de la migración.
//
// Sigue sin acuñarse en el alta: un token creado al registrarse pondría a los
// 24 negocios a una URL de distancia de un catálogo que nunca decidieron
// publicar. Se crea la primera vez que el tendero abre «Compartir».
export async function getOrCreateCatalogLink(): Promise<{ token: string } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sesión expirada, vuelve a entrar." };

  // `owner_id` sale de `auth.getUser()` y nunca del navegador — la regla de
  // las comprobaciones de propiedad explícitas de CLAUDE.md. La RLS es el
  // respaldo, no la única línea.
  const { data: existing } = await supabase
    .from("catalog_share_links")
    .select("token")
    .eq("owner_id", user.id)
    .maybeSingle();

  if (existing) return { token: existing.token };

  const { data: created, error } = await supabase
    .from("catalog_share_links")
    .insert({ owner_id: user.id })
    .select("token")
    .single();

  if (error || !created) {
    console.error("[getOrCreateCatalogLink]", error?.message);
    return { error: "No pudimos generar el enlace. Intenta de nuevo." };
  }

  return { token: created.token };
}

// ===========================================================================
// EL BUSCADOR DEL SELECTOR DE PRODUCTOS — paso 8, entregable `E` / `CT-51`
//
// WHY A SEARCH ACTION AND NOT A PROP. The movement dialog is mounted on the
// most used screens in the product, and loading every product of the business
// on each of those page loads would make the fiado form slower to pay for a
// field that most movements will not use -- 43% of movements in dev carry a
// description at all, and the plan measured 56% without one in production.
// The list is fetched the first time the picker opens, and never before.
//
// `limit(12)` IS A PRODUCT DECISION, not a performance one: a list longer than
// a phone screen stops being a list and becomes a scroll. If what the
// shopkeeper wants is not in the first twelve, typing two more letters is
// faster than scrolling, and the quick-create is right underneath.
export type ProductoBuscado = {
  id: string;
  name: string;
  unit: string | null;
  priceRetail: number | null;
  baseCurrencyRetail: string | null;
};

export async function buscarProductos(query: string): Promise<ProductoBuscado[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const q = query.trim();

  let builder = supabase
    .from("products")
    .select("id, name, unit, price_retail, base_currency_retail")
    .eq("owner_id", user.id)
    // La papelera no se ofrece: un producto en la papelera no se puede fiar.
    .is("trashed_at", null)
    .order("name", { ascending: true })
    .limit(12);

  // Sin texto se devuelven los primeros por nombre, que es lo que hace util
  // abrir el selector sin saber todavia que se busca.
  // ACCENT-INSENSITIVE since migration 172 (2026-10-31): `name_search` is
  // lower(unaccent(name)), generated by the database, and the typed text is
  // folded the same way here. Comparing against `name` made «azucar» miss
  // «Azúcar».
  if (q !== "") builder = builder.ilike("name_search", `%${foldForSearch(q)}%`);

  const { data, error } = await builder;
  if (error) {
    console.error("buscarProductos:", error.message);
    return [];
  }

  return (data ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    priceRetail: p.price_retail == null ? null : Number(p.price_retail),
    baseCurrencyRetail: p.base_currency_retail,
  }));
}

// ── CATEGORIES (migration 184) ───────────────────────────────────────────
//
// Owner's request of 2026-11-03: create, edit and delete them from the
// create-product flow. Every action checks the owner in code before touching a
// row (CLAUDE.md), and a blocked account cannot write them, like products.

export type CategoriaResult = { error: string } | { categoria: Categoria };

async function sesionQuePuedeEscribir() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, error: "Sesión expirada, vuelve a entrar." };
  if (!(await puedeEscribir(supabase, user.id))) return { supabase, user, error: MENSAJE_CUENTA_PAUSADA };
  return { supabase, user, error: null };
}

async function categoriasDe(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const { data } = await supabase.from("product_categories").select("id, name").eq("owner_id", userId);
  return (data ?? []) as Categoria[];
}

export async function crearCategoria(nombre: string): Promise<CategoriaResult> {
  const { supabase, user, error: sesion } = await sesionQuePuedeEscribir();
  if (!user || sesion) return { error: sesion ?? "Sesión expirada, vuelve a entrar." };

  const limpio = limpiarNombreDeCategoria(String(nombre ?? ""));
  const invalido = errorDeNombreDeCategoria(limpio, await categoriasDe(supabase, user.id));
  if (invalido) return { error: invalido };

  const { data, error } = await supabase
    .from("product_categories")
    .insert({ owner_id: user.id, name: limpio })
    .select("id, name")
    .single();
  if (error) {
    // 23505: the unique index on lower(name) won a race the check above lost.
    if (error.code === "23505") return { error: `Ya tienes la categoría «${limpio}».` };
    console.error("[crearCategoria]", error.message);
    return { error: "No pudimos crear la categoría. Intenta de nuevo." };
  }
  revalidatePath("/productos");
  // DO BUSINESSES USE CATEGORIES? They launched in v0.2.0, and this decides whether
  // they get more work. The name never travels. Filed under the owner.
  trackServer("Category Changed", user.id, { action: "create" }, user.email);
  return { categoria: data as Categoria };
}

export async function renombrarCategoria(categoryId: string, nombre: string): Promise<CategoriaResult> {
  const { supabase, user, error: sesion } = await sesionQuePuedeEscribir();
  if (!user || sesion) return { error: sesion ?? "Sesión expirada, vuelve a entrar." };

  const propias = await categoriasDe(supabase, user.id);
  if (!propias.some((c) => c.id === categoryId)) return { error: "No encontramos esa categoría." };

  const limpio = limpiarNombreDeCategoria(String(nombre ?? ""));
  const invalido = errorDeNombreDeCategoria(limpio, propias, categoryId);
  if (invalido) return { error: invalido };

  const { data, error } = await supabase
    .from("product_categories")
    .update({ name: limpio, updated_at: new Date().toISOString() })
    .eq("id", categoryId)
    .eq("owner_id", user.id)
    .select("id, name")
    .single();
  if (error) {
    if (error.code === "23505") return { error: `Ya tienes la categoría «${limpio}».` };
    console.error("[renombrarCategoria]", error.message);
    return { error: "No pudimos guardar el nombre. Intenta de nuevo." };
  }
  revalidatePath("/productos");
  trackServer("Category Changed", user.id, { action: "rename" }, user.email);
  return { categoria: data as Categoria };
}

// DELETING LEAVES THE PRODUCTS WITHOUT A CATEGORY, the owner's decision of
// 2026-11-03. The database does it (`on delete set null (category_id)`), so
// it cannot half-happen; the confirmation dialog names how many products lose
// it before he presses.
export async function eliminarCategoria(categoryId: string): Promise<{ error: string | null }> {
  const { supabase, user, error: sesion } = await sesionQuePuedeEscribir();
  if (!user || sesion) return { error: sesion ?? "Sesión expirada, vuelve a entrar." };

  const { data: propia } = await supabase
    .from("product_categories")
    .select("id")
    .eq("id", categoryId)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!propia) return { error: "No encontramos esa categoría." };

  const { error } = await supabase
    .from("product_categories")
    .delete()
    .eq("id", categoryId)
    .eq("owner_id", user.id);
  if (error) {
    console.error("[eliminarCategoria]", error.message);
    return { error: "No pudimos eliminar la categoría. Intenta de nuevo." };
  }
  revalidatePath("/productos");
  trackServer("Category Changed", user.id, { action: "delete" }, user.email);
  return { error: null };
}
