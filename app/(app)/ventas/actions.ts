"use server";

import { roundMoney, tidyMoney, moneyTolerance, floorMoney, asUsdEurDecimals, recordDecimals, type UsdEurDecimals } from "@/lib/money/decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { actionContext, NOT_ALLOWED_BY_DB, notAllowed, trackAs } from "@/lib/auth/action-context";
import { can } from "@/lib/auth/session-context";
import type { PermissionKey } from "@/lib/permissions/catalog";
import { createServiceClient } from "@/lib/supabase/service";
import { flowContext, moneyProps, paymentForm, type FlowInput } from "@/lib/analytics/amounts";
import type {
  DeleteRejectionReason,
  LayawayRejectionReason,
  RestoreRejectionReason,
  SaleRejectionReason,
} from "@/lib/analytics/events";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { sendLayawayCreated } from "@/lib/whatsapp/layaway-notices";
import { createClient } from "@/lib/supabase/server";
import { recalcularSelloDelPedido, ventaChocaConElPedido } from "@/lib/orders/monedas-pendientes";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { guardarPermisoDeclarado } from "@/lib/whatsapp/declared-consent";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { getOwnerRateContext, getOwnerRateContextResult } from "@/lib/exchange-rate/owner-rate";
import { combinedBalanceUsd } from "@/lib/exchange-rate/convert";
import { bolivaresEnLibro } from "@/lib/exchange-rate/monto-en-bolivares";
import { roundBs } from "@/lib/exchange-rate/format";
import { computeCreditScore, type CreditScoreResult } from "@/lib/credit-score";
import { resolveMovementRateSnapshot } from "@/lib/exchange-rate/resolve-movement-rate";
import { getBolivarRates } from "@/lib/products/catalog";
import type { BloqueCrudo, ProductoPublico } from "@/lib/products/public-pricing";
import { bloqueDesdeRpc, escalonParaCantidad, precioEnMoneda } from "@/lib/products/public-pricing";
import type { BolivarRates, PriceCurrency } from "@/lib/products/price";
import { isMethodForBook, type PaymentMethod } from "@/lib/payments/methods";
import { costoParaCongelar } from "@/lib/reports/ganancia";
import { applyPromotion } from "@/lib/promotions/pricing";
import { addDays, businessToday } from "@/lib/promotions/rules";
import { layawayInstallments } from "@/lib/layaways/installments";
import { isRetentionPercent, percentOfTotal, retentionAmountOfPercent } from "@/lib/layaways/percent";
import {
  EVERY_CHANNEL,
  channelsFromDb,
  channelsFromRow,
  creditLeavesNothing,
  holds,
  lineUnitPrice,
  modeOf,
  reaches,
  totalsByMode,
  type PaymentMode,
  type PromotionChannels,
} from "@/lib/promotions/channels";
import { formatDocumentId, formatReceiptDateTime } from "@/lib/format";
import { claveDeFila, filasDeContado, type VentaDeContado } from "@/lib/ventas-de-contado";
import {
  estadoDeCliente,
  estadoDelFiado,
  estadoPorLibro,
  type EstadoDelPlazo,
  type LibroJuzgado,
} from "@/lib/estado-del-plazo";
import { cuotaDaysError } from "@/lib/cuotas-dates";
import { telefonoLegible } from "@/lib/phone";
import { mensajeDeError } from "@/lib/errores-legibles";
import type { ClientSummary, LedgerCurrency, Movement } from "@/lib/types";
import type { CategoriaConProductos } from "@/components/category-chips";
import { readAllByIds, readAllPages } from "@/lib/supabase/read-all";
import { supplierKey } from "@/lib/products/ai-reading";

// LOS PRODUCTOS QUE EL TENDERO PUEDE VENDER, con sus precios ya resueltos.
//
// ===========================================================================
// POR QUÉ NO SIRVE `buscarProductos`, QUE YA EXISTE
//
// Esa devuelve `priceRetail` y `baseCurrencyRetail` y nada más, que es lo que
// el selector de un fiado necesita: una cifra en el libro del movimiento. La
// venta necesita otra cosa — **en qué monedas se puede cobrar cada línea y a
// qué precio en cada una**, porque el carrito del sitemap deja cambiarla con
// su «Cambiar».
//
// ===========================================================================
// Y DEVUELVE EL PRODUCTO EN LA MISMA FORMA QUE VE EL CLIENTE
//
// `ProductoPublico` es el tipo que `/c/[token]` usa, y eso no es comodidad:
// el precio que el tendero cobra y el que su cliente vio en el catálogo
// tienen que salir de la MISMA función. Con dos caminos, el día que uno
// cambie —un escalón, un precio fijado a mano, una moneda desactivada— el
// mostrador y el catálogo empiezan a decir cifras distintas por el mismo
// producto, y nadie se entera hasta que un cliente lo reclama.
//
// Por eso la pantalla llama a `escalonParaCantidad`, `monedasDelBloque` y
// `precioEnMoneda` con lo que esto devuelve: son las tres que el catálogo
// público ya usa.
export type ProductoParaVenta = {
  id: string;
  name: string;
  unit: string | null;
  photoPath: string | null;
  description: string | null;
  stock: number | null;
  // For the category chips, which the phone now filters by itself (`catalogoParaVenta`).
  categoryId?: string | null;
  producto: ProductoPublico;
};

export type ProductosParaVenta = {
  productos: ProductoParaVenta[];
  // LAS TASAS VIAJAN UNA VEZ, con la lista. Sin ellas el navegador no puede
  // convertir y tendría que preguntar por cada línea que cambie de moneda.
  rates: BolivarRates | null;
  // LAS MONEDAS QUE EL LIBRO SABE GUARDAR, y es la decisión del dueño del
  // 2026-10-17 hecha dato: un negocio venezolano cobra en dólares o euros, y
  // uno colombiano en pesos. NI BOLÍVARES NI USDT.
  //
  // Los bolívares no porque `movements.currency` no los admite: se paga en
  // bolívares y se guarda convertido, que es para lo que existe
  // `entry_currency` desde la migración `022`. El USDT no porque vuelve con
  // el paso 11 (`CT-79`).
  monedasDelLibro: PriceCurrency[];
  // La tasa prevista, si la hay, for the payment sheet's checkbox. Its figures travel TO the
  // browser so the sheet can show the equivalence it will produce; they never travel back: the
  // server looks the prevista up again when it saves (see `registrarVenta`).
  prevista: { fecha: string; usd: number; eur: number } | null;
  // How many products match the search and category, across every page. Set by the
  // paged search; absent on the one-product reads.
  total?: number;
  // The page actually returned, after clamping (a filter can leave fewer pages).
  page?: number;
  // The category chips with how many live products each holds, and «Todas». Sent only
  // when asked for (`withCategories`), because they do not change while typing.
  categorias?: CategoriaConProductos[];
  totalProductos?: number;
  // THE WHOLE LIVE CATALOGUE, read by `catalogoParaVenta`: the phone searches, filters and pages
  // it by itself. Absent on the one-product reads.
  completo?: true;
  // When the server read it (ms). The phone keeps the newest copy.
  leidoEn?: number;
};

// LA MISMA LISTA DE COLUMNAS PARA LAS DOS CONSULTAS, y no por ahorrar letras:
// la búsqueda de la pantalla y la relectura del servidor tienen que leer
// exactamente los mismos campos de precio. Con dos listas, añadir una columna
// a una sola hace que el servidor cobre con datos distintos de los que el
// tendero vio, y la diferencia no se nota hasta que un precio no cuadra.
const COLUMNAS_PRODUCTO =
  "id, name, unit, photo_path, description, category_id, stock_opening, price_retail, price_wholesale, base_currency, base_currency_retail, base_currency_wholesale, wholesale_min_quantity";

type FilaDeProducto = {
  id: string;
  name: string;
  unit: string | null;
  photo_path: string | null;
  description: string | null;
  category_id: string | null;
  // `stock_opening` y no `stock`, y el nombre dice por qué: es el asiento de
  // APERTURA que el tendero escribió al crear el producto. Nadie lo mueve —
  // fiar no descuenta— hasta que exista la máquina de eventos (migración 084).
  // La hoja lo enseña como «Disponible: N» porque es lo único que hay, y es
  // mejor que el dato que el tendero puso que ningún dato.
  stock_opening: number | string | null;
  price_retail: number | string | null;
  price_wholesale: number | string | null;
  base_currency: string | null;
  base_currency_retail: string | null;
  base_currency_wholesale: string | null;
  wholesale_min_quantity: number | null;
};

// ===========================================================================
// EL LIBRO DEL NEGOCIO, Y POR QUÉ NO SE DEDUCE DE QUE HAYA TASA O NO
//
// La versión anterior de esta pantalla hacía `rates ? ["USD","EUR"] : ["COP"]`,
// que acierta en los dos casos corrientes y falla en el tercero: un negocio
// VENEZOLANO al que no se le ha podido leer la tasa del BCV tiene `rates`
// nulo, y esa línea lo mandaba a cobrar en PESOS.
//
// Es exactamente el fallo que `resolveMovementRateSnapshot` existe para
// prevenir y que `CLAUDE.md` cuenta en su apartado 3: `getOwnerRateContext`
// devuelve el mismo `null` para «el dueño es colombiano» y para «el dueño es
// venezolano y ahora mismo no hay tasa guardada». Por eso aquí se pregunta por
// el PAÍS, que es el dato que de verdad decide el libro, y la tasa solo sirve
// para convertir.
type ContextoDeVenta =
  | {
      ok: true;
      rates: BolivarRates | null;
      monedasDelLibro: PriceCurrency[];
      // LA TASA QUE EL BCV YA PUBLICÓ PERO QUE AÚN NO RIGE. La hoja de cobro
      // ofrece aplicarla —«Aplicar tasa BCV prevista para el lunes…»— y para
      // eso necesita su FECHA, que es lo que el tendero lee. La cifra no viaja
      // al servidor: allí se vuelve a buscar, porque un número que llega del
      // navegador podría sellar cualquier cosa en el respaldo de un fiado.
      //
      // ITS FIGURES DO GO TO THE BROWSER since 2026-11-29, one way only. With just the date, the
      // sheet converted the bolívares with today's rate while the box said «prevista», so the
      // box changed nothing the shopkeeper could see (owner's report of that day, with a
      // screenshot). The screen needs the number to show the right equivalence; the server
      // still ignores any number from the browser and re-reads its own.
      prevista: { fecha: string; usd: number; eur: number } | null;
    }
  | { ok: false; error: string };

async function contextoDeVenta(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownerId: string,
): Promise<ContextoDeVenta> {
  const resultado = await getOwnerRateContextResult(supabase, ownerId);

  if (resultado.kind === "pais_desconocido") {
    return { ok: false, error: "No pudimos leer los datos de tu negocio. Vuelve a intentarlo en un momento." };
  }
  if (resultado.kind === "co") return { ok: true, rates: null, monedasDelLibro: ["COP"], prevista: null };

  // Venezolano sin tasa: el libro sigue siendo dólares y euros. Lo que no se
  // puede es convertir, así que `precioEnMoneda` dejará fuera las monedas
  // derivadas y ofrecerá solo la base y las fijadas a mano. Una caja que vende
  // menos monedas es un problema; una que archiva el fiado en el libro
  // equivocado es otro mucho peor.
  if (resultado.kind === "ve_sin_tasa") {
    return { ok: true, rates: null, monedasDelLibro: ["USD", "EUR"], prevista: null };
  }

  const rates = await getBolivarRates(resultado.context.effectiveRate);
  return {
    ok: true,
    rates,
    monedasDelLibro: ["USD", "EUR"],
    prevista: resultado.context.prevista
      ? { fecha: resultado.context.prevista.fecha, usd: resultado.context.prevista.usd, eur: resultado.context.prevista.eur }
      : null,
  };
}

// LOS PRECIOS FIJADOS A MANO Y LAS MONEDAS ACTIVAS, en dos consultas para toda
// la lista y no dos por producto.
async function armarProductos(
  supabase: Awaited<ReturnType<typeof createClient>>,
  filas: FilaDeProducto[],
): Promise<ProductoParaVenta[]> {
  const ids = filas.map((p) => p.id);
  if (ids.length === 0) return [];

  // IN BATCHES OF IDS, EACH READ TO ITS END: since 2026-12-22 this also builds the whole
  // catalogue (`catalogoParaVenta`), thousands of ids, past what one `.in()` and one page hold.
  const [overrides, activas] = await Promise.all([
    readAllByIds<{ product_id: string; tier: string; currency: string; amount: number | string }>(ids, (batch, from, to) =>
      supabase.from("product_price_overrides").select("product_id, tier, currency, amount").in("product_id", batch).range(from, to),
    ),
    readAllByIds<{ product_id: string; tier: string; currency: string }>(ids, (batch, from, to) =>
      supabase.from("product_currencies").select("product_id, tier, currency").in("product_id", batch).range(from, to),
    ),
  ]);

  const fijados = new Map<string, Partial<Record<PriceCurrency, number>>>();
  for (const o of overrides ?? []) {
    const clave = `${o.product_id}:${o.tier}`;
    const actual = fijados.get(clave) ?? {};
    actual[o.currency as PriceCurrency] = Number(o.amount);
    fijados.set(clave, actual);
  }
  const monedas = new Map<string, PriceCurrency[]>();
  for (const c of activas ?? []) {
    const clave = `${c.product_id}:${c.tier}`;
    monedas.set(clave, [...(monedas.get(clave) ?? []), c.currency as PriceCurrency]);
  }

  const bloque = (p: FilaDeProducto, tier: "retail" | "wholesale"): BloqueCrudo | null => {
    const price = tier === "retail" ? p.price_retail : p.price_wholesale;
    if (price == null) return null;
    const base = tier === "retail" ? p.base_currency_retail : p.base_currency_wholesale;
    return {
      price: Number(price),
      pinned: fijados.get(`${p.id}:${tier}`) ?? {},
      base_currency: (base ?? p.base_currency) as PriceCurrency | null,
      currencies: monedas.get(`${p.id}:${tier}`) ?? null,
    };
  };

  return filas.map((p) => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    photoPath: p.photo_path,
    description: p.description,
    categoryId: p.category_id,
    stock: p.stock_opening == null ? null : Number(p.stock_opening),
    producto: {
      // `bloqueDesdeRpc` es la misma traducción que hace el catálogo público,
      // incluido su respaldo para la ventana en la que el código está
      // desplegado y la migración `114` todavía no ha corrido.
      retail: bloqueDesdeRpc(bloque(p, "retail"), (p.base_currency ?? "USD") as PriceCurrency),
      wholesale: bloqueDesdeRpc(bloque(p, "wholesale"), (p.base_currency ?? "USD") as PriceCurrency),
      wholesale_min_quantity: p.wholesale_min_quantity,
    },
  }));
}

// THE WHOLE CATALOGUE, ONCE, FOR THE PHONE TO SEARCH BY ITSELF — owner's rule of 2026-12-22:
// «La búsqueda de productos en el search bar en todo el flujo de ventas tanto dueño de negocio
// como cliente del negocio no debe ser en el servidor sino del lado del cliente/fronted», and the
// list «se deben guardar en caché». Until then every letter typed and every page of the sale was
// one round trip, and that round trip read every name of the shop anyway to rank them.
//
// The phone keeps this in `lib/products/sale-catalog.ts`, asks for it in the background when
// the app opens, and asks again on entering a sale, so a price changed on another device arrives
// while the cached copy is already on screen. The price is still never taken from the phone:
// `registrarVenta` reads it again from the database when the sale is saved.
export async function catalogoParaVenta(): Promise<ProductosParaVenta> {
  const a = await actionContext("catalog.view");
  if (!a.ok) return { productos: [], rates: null, monedasDelLibro: [], prevista: null };
  const { supabase, ctx } = a;
  const leidoEn = Date.now();
  const [contexto, filas, categorias] = await Promise.all([
    contextoDeVenta(supabase, ctx.ownerId),
    // One shop's live catalogue, read to its end.
    readAllPages<FilaDeProducto>((from, to) =>
      supabase
        .from("products")
        .select(COLUMNAS_PRODUCTO, { count: "exact" })
        .eq("owner_id", ctx.ownerId)
        .is("trashed_at", null)
        .order("name", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    // bounded: one shop's categories, a handful (each one is a chip on a phone).
    supabase.from("product_categories").select("id, name").eq("owner_id", ctx.ownerId),
  ]);
  if (!contexto.ok) throw new Error(contexto.error);
  if (categorias.error) throw new Error(categorias.error.message);
  const productos = await armarProductos(supabase, filas);
  const conteo = new Map<string, number>();
  for (const p of productos) if (p.categoryId) conteo.set(p.categoryId, (conteo.get(p.categoryId) ?? 0) + 1);
  return {
    rates: contexto.rates,
    monedasDelLibro: contexto.monedasDelLibro,
    prevista: contexto.prevista,
    productos,
    total: productos.length,
    categorias: (categorias.data ?? [])
      .map((c) => ({ id: c.id as string, name: c.name as string, productos: conteo.get(c.id as string) ?? 0 }))
      .filter((c) => c.productos > 0),
    totalProductos: productos.length,
    completo: true,
    leidoEn,
  };
}

// THE SEARCH ON THE SERVER IS GONE (2026-12-22). `buscarProductosParaVenta` searched, paged and
// counted the chips here, one round trip per letter; the phone does all three now with
// `catalogoParaVenta` (owner's rule, CLAUDE.md «LA BÚSQUEDA DE PRODUCTOS SE HACE EN EL TELÉFONO»).
// Do not bring a product search back to the server.

// ONE PRODUCT, BY ITS ID, IN THE SHAPE THE CUSTOMER SEES.
//
// The catalogue order's «1/2 Edita producto» (frame `1566:13300`) opens the
// product behind ONE order line, so it knows the id and has nothing to search
// for. It goes through `armarProductos` exactly like the search above, which
// is the point: the price the shopkeeper charges and the price his customer
// saw in the catalogue have to come out of the same function, or the counter
// and the catalogue start quoting different figures for the same product and
// nobody finds out until a customer complains.
//
// `.eq("owner_id", user.id)` EXPLICITLY, because here the id DOES come from
// the browser — it is in the URL of that screen.
export async function productoParaVentaPorId(
  id: string,
  // CT-182: the scanner's «Está en la papelera» sheet draws the trashed product's card
  // (frame 9), so it may read one in the bin. Every other caller keeps the default and
  // never gets a trashed product into a sale.
  options: { incluirPapelera?: boolean } = {},
): Promise<ProductosParaVenta> {
  const a = await actionContext("catalog.view");
  if (!a.ok) return { productos: [], rates: null, monedasDelLibro: [], prevista: null };
  const { supabase, ctx } = a;

  const contexto = await contextoDeVenta(supabase, ctx.ownerId);
  if (!contexto.ok) return { productos: [], rates: null, monedasDelLibro: [], prevista: null };
  const { rates, monedasDelLibro, prevista } = contexto;

  let consulta = supabase.from("products").select(COLUMNAS_PRODUCTO).eq("id", id).eq("owner_id", ctx.ownerId);
  if (!options.incluirPapelera) consulta = consulta.is("trashed_at", null);
  const { data, error } = await consulta.limit(1);

  if (error) {
    console.error("productoParaVentaPorId:", error.message);
    return { productos: [], rates, monedasDelLibro, prevista };
  }

  return {
    rates,
    monedasDelLibro,
    prevista,
    productos: await armarProductos(supabase, (data ?? []) as FilaDeProducto[]),
  };
}

// WHAT THE AMOUNT STEP OF A SALE NEEDS when nothing else has brought it yet: «Omitir» can be
// touched before the product grid finishes loading (2026-11-25). The same context every other
// read of this file starts from. `null` when the business cannot be read.
export async function contextoParaMonto(): Promise<Pick<
  ProductosParaVenta,
  "rates" | "monedasDelLibro" | "prevista"
> | null> {
  const a = await actionContext("member");
  if (!a.ok) return null;
  const { supabase, ctx } = a;
  const contexto = await contextoDeVenta(supabase, ctx.ownerId);
  if (!contexto.ok) return null;
  return { rates: contexto.rates, monedasDelLibro: contexto.monedasDelLibro, prevista: contexto.prevista };
}

// THE CURRENCIES A QUICK PRODUCT CAN BE PRICED IN, for the scanner's «Crear producto» on
// Home (CT-182): the same list the sale's quick sheet gets, from the same function, so a
// product created from a scan can always be sold. Empty when the business cannot be read.
export async function monedasDelNegocio(): Promise<PriceCurrency[]> {
  const a = await actionContext("member");
  if (!a.ok) return [];
  const { supabase, ctx } = a;
  const contexto = await contextoDeVenta(supabase, ctx.ownerId);
  return contexto.ok ? contexto.monedasDelLibro : [];
}

// ===========================================================================
// EL CLIENTE MOSTRADOR, resuelto cuando el tendero lo pide
// ===========================================================================
//
// EL NOMBRE DEL CLIENTE COMODÍN vive aquí y no en la base por una razón: es
// texto que el tendero lee, así que cambiarlo es cambiar una palabra en un
// archivo, no una migración sobre filas de 24 negocios.
const NOMBRE_MOSTRADOR = "Mostrador";

// SE CREA AL ELEGIRLO, NO AL ABRIR LA PANTALLA. Hasta el 2026-10-18 esto
// pasaba en la propia página, así que entrar en `/ventas/nueva` creaba la fila
// aunque la venta fuera para un cliente con nombre — y desde que «Agregar» de
// Inicio abre aquí, eso le habría pasado a TODOS los dueños al primer toque,
// con `CT-99` todavía abierto: un cliente llamado «Mostrador» en su lista sin
// haber hecho una sola venta de mostrador.
//
// Y tampoco se crea en la migración `124`: 24 filas para negocios que quizá
// nunca vendan al mostrador son 24 filas que alguien tiene que explicar
// después. Nace la primera vez que hace falta.
export async function resolverMostrador(): Promise<{ id: string; name: string } | { error: string }> {
  const a = await actionContext(["sales.cash", "sales.credit"]);
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;

  // CREAR EL MOSTRADOR ES CREAR UN CLIENTE, así que pasa por la misma puerta
  // que el resto de las escrituras. Ver el comentario de `registrarVenta`.
  if (!(await puedeEscribir(supabase, ctx.ownerId))) return { error: MENSAJE_CUENTA_PAUSADA };

  // AN EMPLOYEE GOES THROUGH THE DATABASE'S OWN DOOR (migration 280). The walk-in is a row of
  // `clients`, and a cashier who may only sell de contado may not create clients nor take one out
  // of the Papelera: without this the first counter sale of a shop would fail for him and work
  // for the owner. The function does those two things for the walk-in and for nobody else.
  if (!ctx.isOwner) {
    const { data, error } = await supabase.rpc("ensure_walk_in_client");
    const fila = (Array.isArray(data) ? data[0] : data) as { id: string; name: string } | undefined;
    if (error || !fila) {
      console.error("resolverMostrador (employee):", error?.message);
      return { error: "No pudimos abrir la venta de mostrador. Vuelve a intentarlo." };
    }
    return { id: fila.id, name: fila.name };
  }

  // EL ÍNDICE ÚNICO PARCIAL ES QUIEN DE VERDAD GARANTIZA QUE HAYA UNO SOLO.
  // Dos pestañas pidiéndolo a la vez pasarían las dos por esta lectura sin
  // encontrar nada y las dos intentarían crearlo; la segunda falla en la base,
  // y entonces se vuelve a leer. Sin ese segundo intento, una de las dos se
  // quedaría sin mostrador por una carrera que dura milisegundos.
  const existente = await supabase
    .from("clients")
    .select("id, name, trashed_at, deleted_at")
    .eq("owner_id", ctx.ownerId)
    .eq("is_walk_in", true)
    .maybeSingle();
  if (existente.data) {
    // A WALK-IN IN THE BIN COMES BACK OUT, here and silently. Until 2026-12-06
    // this returned the trashed row as is, and `registrarVenta` -- which only
    // accepts clients with `trashed_at is null` -- refused every counter sale
    // with «No encontramos ese cliente.» from then on, with no way out short of
    // finding «Mostrador» in the Papelera and restoring it by hand. Reported by
    // the owner the same day.
    //
    // Restoring, and not creating a second one: the unique index
    // `clients_one_walk_in_per_owner` (migration 124) allows one walk-in per
    // business whether trashed or not, and a second one would split the counter
    // sales across two clients. Both hide states are cleared, the same as
    // `restoreClient`, because «Ocultar definitivamente» blocks the sale just
    // the same. No `client_hides` row is written: it would surface as a
    // notification about a client the owner never sees in any list.
    const { id, name, trashed_at, deleted_at } = existente.data;
    if (trashed_at || deleted_at) {
      const { error: restoreError } = await supabase
        .from("clients")
        .update({
          trashed_at: null,
          deleted_at: null,
          trashed_balance: null,
          trashed_balance_usd: null,
          trashed_balance_eur: null,
        })
        .eq("id", id)
        .eq("owner_id", ctx.ownerId);
      if (restoreError) {
        console.error("resolverMostrador: restore failed", restoreError.message);
        return { error: "No pudimos abrir la venta de mostrador. Vuelve a intentarlo." };
      }
      revalidatePath("/papelera");
    }
    return { id, name };
  }

  const creado = await supabase
    .from("clients")
    .insert({ owner_id: ctx.ownerId, name: NOMBRE_MOSTRADOR, is_walk_in: true })
    .select("id, name")
    .maybeSingle();
  if (creado.data) return creado.data;

  const segunda = await supabase
    .from("clients")
    .select("id, name")
    .eq("owner_id", ctx.ownerId)
    .eq("is_walk_in", true)
    .maybeSingle();
  if (segunda.data) return segunda.data;

  // Ni con las dos: aquí ya no es una carrera, es que algo falla de verdad. El
  // detalle real al log y una frase que no cuenta la forma de la base.
  console.error("resolverMostrador:", creado.error?.message);
  return { error: "No pudimos abrir la venta de mostrador. Vuelve a intentarlo." };
}

// ===========================================================================
// LO QUE ESTE CLIENTE YA DEBÍA
// ===========================================================================
//
// «Deuda antigua» en la tarjeta del paso 3 (frame `1389:8504`): lo que el
// cliente arrastra de ANTES de esta venta, para que «Deuda total» diga lo que
// de verdad va a deber al terminar.
//
// POR MONEDA Y SIN SUMAR NADA. `client_summary` lleva `balance_usd` y
// `balance_eur` separados porque son dos deudas independientes que se cobran
// por separado — sumarlas aquí sería inventar una cifra que el tendero no
// puede cobrar. Un negocio colombiano lleva una sola, en `balance`.
//
// DEVUELVE TAMBIÉN SI ACEPTA AVISOS, y no en una llamada aparte: el paso 4
// necesita las dos cosas del mismo cliente en el mismo momento, y dos
// consultas separadas pueden volver en distinto orden y dejar la tarjeta
// contando una mezcla de dos personas.
export type DatosDelCliente = {
  saldo: Partial<Record<PriceCurrency, number>>;
  // `client_accepts_whatsapp`, la MISMA función que usa la puerta de envío.
  // Preguntarlo con una consulta propia aquí sería tener dos definiciones de
  // «acepta», y la que decide si sale un mensaje es la suya.
  aceptaAvisos: boolean;
  // What can be spent in this sale, per currency (`get_client_credit`, migration
  // 185). Not `-saldo`: only what came from a return can be spent.
  saldoAFavor: Partial<Record<PriceCurrency, number>>;
};

export async function datosDelCliente(clientId: string): Promise<DatosDelCliente> {
  const vacio: DatosDelCliente = { saldo: {}, aceptaAvisos: false, saldoAFavor: {} };
  const a = await actionContext("clients.view");
  if (!a.ok) return vacio;
  const { supabase, ctx } = a;

  // EL CLIENTE SE COMPRUEBA CONTRA EL DUEÑO DE LA SESIÓN, explícitamente. Es
  // la regla de `CLAUDE.md` para toda fila que se lee por un id que llega del
  // navegador, y aquí se leería el saldo de otro negocio.
  const [{ data }, acepta] = await Promise.all([
    supabase
      .from("client_summary")
      .select("balance, balance_usd, balance_eur")
      .eq("client_id", clientId)
      .eq("owner_id", ctx.ownerId)
      .maybeSingle(),
    supabase.rpc("client_accepts_whatsapp", { p_client_id: clientId }),
  ]);
  if (!data) return vacio;

  // The balance and the saldo a favor are figures of «Ver saldo de clientes»: without it they do
  // not leave the server, and the card says nothing about an old debt.
  if (!can(ctx, "clients.balance")) return { ...vacio, aceptaAvisos: acepta.data === true };

  return {
    saldo: {
      USD: Number(data.balance_usd ?? 0),
      EUR: Number(data.balance_eur ?? 0),
      COP: Number(data.balance ?? 0),
    },
    aceptaAvisos: acepta.data === true,
    saldoAFavor: await saldoUsable(supabase, clientId),
  };
}

// `currency` null is the Colombian book, spelled 'COP' on this side.
async function saldoUsable(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clientId: string,
): Promise<Partial<Record<PriceCurrency, number>>> {
  const { data } = await supabase.rpc("get_client_credit", { p_client_id: clientId });
  const out: Partial<Record<PriceCurrency, number>> = {};
  for (const r of (data ?? []) as { currency: string | null; credit: number }[]) {
    if (Number(r.credit) > 0) out[(r.currency ?? "COP") as PriceCurrency] = Number(r.credit);
  }
  return out;
}

// ===========================================================================
// EL PERMISO DE WHATSAPP DE UN CLIENTE QUE YA EXISTE
// ===========================================================================
//
// La casilla del paso 4 cuando el tendero eligió a alguien de su lista (frame
// `1411:12272`). El alta de un cliente nuevo lo manda dentro de su `FormData`;
// aquí no hay formulario que enviar, así que va por su cuenta.
//
// SOLO ESCRIBE UN SÍ. Desmarcarla no retira un permiso: la casilla solo se
// pinta cuando el cliente NO los tiene activados, así que lo único que puede
// decir es «hoy me autorizó». Retirar un permiso es otra acción, vive en la
// ficha del cliente y tiene su propia pantalla.
export async function guardarPermisoDeVenta(
  clientId: string,
  clientName: string,
  acepta: boolean,
): Promise<void> {
  if (!acepta) return;
  const a = await actionContext("clients.whatsapp_on");
  if (!a.ok) return;
  const { supabase, ctx } = a;

  // EL CLIENTE SE COMPRUEBA CONTRA EL DUEÑO DE LA SESIÓN. Es la regla de
  // `CLAUDE.md` para toda fila que se toca por un id que llega del navegador,
  // y aquí se escribiría un permiso en la ficha de otro negocio.
  const { data: cliente } = await supabase
    .from("clients")
    .select("id")
    .eq("id", clientId)
    .eq("owner_id", ctx.ownerId)
    .maybeSingle();
  if (!cliente) return;

  await guardarPermisoDeclarado(supabase, {
    clientId,
    ownerId: ctx.ownerId,
    clientName,
    source: "owner_movement_form",
        flow: "sale",
    seMostro: true,
    acepta: true,
  });
}

// ===========================================================================
// LA CUENTA DE UN CLIENTE, PARA MIRARLA SIN SALIR DE LA VENTA
// ===========================================================================
//
// Lo que enseña la hoja de «Ver cuenta de…» cuando la cédula tecleada ya
// pertenece a alguien (frame del 2026-10-18). Sirve para una sola decisión:
// ¿es la misma persona que ya tengo apuntada, o de verdad hace falta una
// cuenta aparte?
//
// Por eso trae su ficha Y sus movimientos: el nombre solo no basta —dos
// hermanos comparten apellido y a veces hasta el apodo— y lo que de verdad
// distingue es qué le fiaron y cuándo.
export type CuentaDelCliente = {
  fila: ClientSummary | null;
  movimientos: Movement[];
  // Las ventas pagadas enteras, que no son movimientos. Ver el comentario
  // dentro de la función.
  ventasDeContado: VentaDeContado[];
  // El estado del plazo de cada fiado, por el id de su movimiento. Ver el
  // comentario de `estadosDeFiado` al final de `cuentaDelCliente`.
  estadosDeFiado: Record<string, EstadoDelPlazo | null>;
  // Lo que cada fiado todavía debe, por el id de su movimiento.
  pendientePorFiado: Record<string, number>;
  // ── LO QUE LA HOJA TENÍA QUE ENSEÑAR Y NO ENSEÑABA ─────────────────
  //
  // Encargo del dueño el 2026-10-25, mirando la hoja dentro del flujo de
  // registrar un pedido: *«se debe mostrar en el sheet cuánto debe en total
  // por moneda y el puntaje de crédito, solo se está viendo el historial»*.
  //
  // LAS DOS COSAS SE CALCULAN AQUÍ Y NO EN EL NAVEGADOR, y no es una
  // preferencia: el puntaje necesita TODOS los movimientos del cliente, no
  // los cincuenta que la hoja pinta. Mandarlos al navegador para sumarlos
  // allí sería bajar un historial entero por una cifra de tres dígitos.
  //
  // El estado POR LIBRO, para que cada tarjeta lleve su propio chip igual que
  // en la ficha del cliente. La clave es `libroDe(moneda)`: `USD`, `EUR` o
  // `COP` para un negocio colombiano.
  estadosDeLibro: Record<string, LibroJuzgado>;
  // ── LO QUE `client_summary` NO TRAE ────────────────────────────────
  //
  // La vista da nombre, documento y teléfono, pero no la DIRECCIÓN ni la
  // foto. La tarjeta de esta hoja --frame `1713:18347`, encargo del dueño el
  // 2026-10-26-- las dibuja las dos, así que se leen de `clients` aparte.
  //
  // Ampliar la vista habría sido la otra salida y es peor: `client_summary`
  // la consultan la Cartera, las malas pagas y la papelera, y engordarla para
  // dos campos que solo pide una hoja hace más caro todo lo demás.
  ficha: { address: string | null; picturePath: string | null } | null;
  // `null` cuando no se pudo leer la ficha. Un cliente sin historial SÍ tiene
  // puntaje --«Sin historial»--, que es una respuesta y no un hueco.
  puntaje: CreditScoreResult | null;
};

// El vacío que devuelven las dos salidas tempranas. Escrito una vez: cada
// campo que se añada arriba y se olvide en una de ellas es un `undefined` que
// revienta en el navegador, y han sido dos salidas desde el primer día.
const CUENTA_VACIA: CuentaDelCliente = {
  fila: null,
  movimientos: [],
  ventasDeContado: [],
  estadosDeFiado: {},
  pendientePorFiado: {},
  estadosDeLibro: {},
  puntaje: null,
  ficha: null,
};

// «VER TRANSACCIONES DE UN CLIENTE» FOR THE WHOLE SHEET (PL-52): it is his balance and his
// history in one look, and that permission already brings the balance with it. The score has its
// own checkbox, so it is left out on its own.
export async function cuentaDelCliente(clientId: string): Promise<CuentaDelCliente> {
  const a = await actionContext("clients.transactions");
  if (!a.ok) return CUENTA_VACIA;
  const { supabase, ctx } = a;

  // EL CLIENTE SE COMPRUEBA CONTRA EL DUEÑO DE LA SESIÓN. Es la regla de
  // `CLAUDE.md` para toda fila leída por un id que llega del navegador, y aquí
  // se leería el historial de un cliente de otro negocio.
  const { data: fila } = await supabase
    .from("client_summary")
    .select("*")
    .eq("client_id", clientId)
    .eq("owner_id", ctx.ownerId)
    .maybeSingle();
  if (!fila) return CUENTA_VACIA;

  // LOS ÚLTIMOS CINCUENTA. Es una mirada para decidir, no la ficha: quien
  // necesite el historial entero lo tiene en la pantalla del cliente, y traer
  // mil filas dentro de una venta cuesta espera en el momento de cobrar.
  const { data: movimientos } = await supabase
    .from("movements")
    .select("*")
    .eq("client_id", clientId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(50);

  // ── Y LAS VENTAS PAGADAS ENTERAS ────────────────────────────────
  //
  // NO SALÍAN. Esta hoja leía solo `movements`, y una venta pagada no escribe
  // nada ahí (migración `124`), así que enseñaba los fiados y los abonos de un
  // cliente y se callaba sus compras al contado. Lo reportó el dueño el
  // 2026-10-18 abriendo «Ver cuenta de …»: la ficha del cliente ya las
  // mezclaba desde esa mañana y esta hoja no, que es exactamente la clase de
  // diferencia que aparece cuando una pantalla se arregla y su hermana no.
  //
  // MISMA FUNCIÓN QUE LA FICHA, `filasDeContado`, para que las dos cuenten lo
  // mismo. Sin límite de 50 aquí: son las ventas de un solo cliente y la
  // consulta ya está acotada por él.
  const movementRows = (movimientos ?? []) as Movement[];
  // POR (VENTA, LIBRO) Y NO POR VENTA, igual que en la ficha del cliente y
  // por la misma razón: una venta mixta deja cargo en una moneda y está
  // cobrada en la otra, y descartarla entera escondía lo cobrado. Las dos
  // pantallas tienen que construir esta clave igual, por eso `claveDeFila`
  // se exporta en vez de escribir la cadena aquí.
  const clavesConCargo = new Set<string>();
  for (const m of movementRows) {
    if (m.sale_id && m.type === "charge") {
      clavesConCargo.add(claveDeFila(m.sale_id, m.currency));
    }
  }

  const { data: ventasCrudas } = await supabase
    .from("sales")
    .select("id, created_at")
    .eq("client_id", clientId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  let ventasDeContado: VentaDeContado[] = [];
  const idsDeVenta = (ventasCrudas ?? []).map((v) => v.id as string);
  if (idsDeVenta.length > 0) {
    const [{ data: pagos }, { data: lineasDeVenta }] = await Promise.all([
      // bounded: the payments of ONE client's sales (PL-34 accepts the per-client bound).
      supabase.from("sale_payments").select("sale_id, currency, amount").in("sale_id", idsDeVenta),
      // bounded: the lines of ONE client's sales (PL-34 accepts the per-client bound).
      supabase
        .from("sale_lines")
        .select("sale_id, name, quantity, unit_price, currency")
        .in("sale_id", idsDeVenta),
    ]);
    ventasDeContado = filasDeContado(
      (ventasCrudas ?? []).map((v) => ({ id: v.id as string, created_at: v.created_at as string })),
      pagos ?? [],
      lineasDeVenta ?? [],
      clavesConCargo,
    );
  }

  // LOS MISMOS CHIPS DE ESTADO QUE LA FICHA DEL CLIENTE. Esta hoja pinta la
  // misma lista con el mismo componente, y una de las dos sin chips no se lee
  // como «aquí no caben»: se lee como que a estos fiados no les pasa nada.
  //
  // Es el fallo del 2026-10-18 otra vez, dicho arriba en esta misma función:
  // la ficha enseñaba las ventas de contado y esta hoja no. Misma lista, dos
  // puertas, y solo se arregló una.
  // LA LLAMADA SALIÓ DEL `if` EL 2026-10-25, y la diferencia importa: antes
  // solo se pedían los fiados abiertos cuando alguno de los CINCUENTA
  // movimientos traídos era un cargo. Con el estado por libro colgando de
  // aquí, un cliente con mucha actividad reciente y un fiado viejo abierto se
  // habría quedado sin chips — y «sin chip» se lee como «a este no le pasa
  // nada», que es justo lo contrario.
  const { data: abiertosCrudos } = await supabase.rpc("get_open_charges_for_client", {
    p_client_id: clientId,
  });
  const abiertos = (abiertosCrudos ?? []) as {
    movement_id: string;
    charge_at: string;
    currency: string | null;
    amount: number;
    pending: number;
    plazo_dias: number | null;
    cuotas: number | null;
    cuota_days?: number[] | null;
  }[];

  const estadosDeFiado: Record<string, EstadoDelPlazo | null> = {};
  const pendientePorFiadoMapa: Record<string, number> = {};
  const pendientePorFiado = new Map<string, number>();
  for (const c of abiertos) pendientePorFiado.set(c.movement_id, Number(c.pending));
  for (const m of movementRows) {
    if (m.type !== "charge") continue;
    const pendiente = pendientePorFiado.get(m.id) ?? 0;
    pendientePorFiadoMapa[m.id] = pendiente;
    estadosDeFiado[m.id] = estadoDelFiado({
      createdAt: m.created_at,
      plazoDias: m.plazo_dias,
      cuotas: m.cuotas,
      cuotaDays: m.cuota_days ?? null,
      amount: Number(m.amount),
      pendiente,
      currency: m.currency,
    });
  }

  // ── UN ESTADO POR LIBRO Y UN PUNTAJE, COMO EN LA FICHA ──────────────
  //
  // Las dos cosas se calculan EXACTAMENTE como `app/(app)/clients/[id]`, y
  // eso no es copiar por comodidad: es la misma clienta en dos pantallas. Si
  // la hoja juzgara con otra fórmula, el tendero vería «Bueno» aquí y
  // «Regular» a dos toques de distancia, sobre la misma persona y el mismo
  // día. Cualquier cambio en una va en la otra; el precedente de que eso se
  // olvida está escrito dentro de esta misma función, con fecha.
  const resumen = fila as ClientSummary;
  const ownerRate = await getOwnerRateContext(supabase, ctx.ownerId);

  const estadosDeLibro = estadoPorLibro({
    saldos: ownerRate
      ? { USD: resumen.balance_usd ?? 0, EUR: resumen.balance_eur ?? 0 }
      : { COP: resumen.balance ?? 0 },
    abiertos: abiertos.map((c) => ({
      createdAt: c.charge_at,
      currency: c.currency,
      amount: Number(c.amount),
      pendiente: Number(c.pending),
      plazoDias: c.plazo_dias,
      cuotas: c.cuotas,
      cuotaDays: c.cuota_days ?? null,
    })),
    daysSincePayment: resumen.days_since_payment ?? 0,
  });

  // TODOS LOS MOVIMIENTOS, no los cincuenta de arriba. El puntaje mide la
  // puntualidad histórica del cliente: calcularlo sobre una ventana lo
  // convertiría en «qué tal se ha portado últimamente», que es otra pregunta
  // y no la que la tarjeta rotula.
  const { data: todosLosMovimientos } = await supabase
    .from("movements")
    .select("id, type, amount, currency, created_at, plazo_dias, applies_to_movement_id")
    .eq("client_id", clientId)
    .is("deleted_at", null);

  const { data: fichaCruda } = await supabase
    .from("clients")
    .select("address, profile_picture_path")
    .eq("id", clientId)
    .eq("owner_id", ctx.ownerId)
    .maybeSingle();

  const { data: ultimoDesmarcado } = await supabase
    .from("client_flags")
    .select("unflagged_at")
    .eq("client_id", clientId)
    .not("unflagged_at", "is", null)
    .order("unflagged_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { status: estadoCombinado } = estadoDeCliente({
    fila: resumen,
    saldos: {
      cop: resumen.balance ?? 0,
      usd: resumen.balance_usd ?? 0,
      eur: resumen.balance_eur ?? 0,
    },
    saldoCombinado: ownerRate
      ? combinedBalanceUsd(
          resumen.balance_usd ?? 0,
          resumen.balance_eur ?? 0,
          ownerRate.effectiveRate,
        )
      : (resumen.balance ?? 0),
    dosLibros: ownerRate != null,
  });

  const puntaje = computeCreditScore({
    movements: (todosLosMovimientos ?? []) as Pick<
      Movement,
      "id" | "type" | "amount" | "currency" | "created_at" | "plazo_dias" | "applies_to_movement_id"
    >[],
    statusParaMostrar: estadoCombinado,
    // EL SALDO COMBINADO, igual que la ficha. El puntaje es un juicio único
    // por cliente a propósito; el que va por libro es el chip.
    balance: ownerRate
      ? combinedBalanceUsd(
          resumen.balance_usd ?? 0,
          resumen.balance_eur ?? 0,
          ownerRate.effectiveRate,
        )
      : (resumen.balance ?? 0),
    daysSincePayment: resumen.days_since_payment ?? 0,
    worstChargeAt: resumen.worst_unpaid_charge_at ?? null,
    worstChargePlazoDias: resumen.worst_unpaid_charge_plazo_dias ?? null,
    worstChargeDueAt: resumen.worst_unpaid_charge_due_at ?? null,
    isFlagged: resumen.is_flagged,
    mostRecentUnflaggedAt: (ultimoDesmarcado?.unflagged_at as string | null) ?? null,
  });

  return {
    fila: resumen,
    movimientos: movementRows,
    ventasDeContado,
    estadosDeFiado,
    pendientePorFiado: pendientePorFiadoMapa,
    estadosDeLibro,
    puntaje: can(ctx, "clients.credit_score") ? puntaje : null,
    ficha: fichaCruda
      ? {
          address: (fichaCruda.address as string | null) ?? null,
          picturePath: (fichaCruda.profile_picture_path as string | null) ?? null,
        }
      : null,
  };
}

// ===========================================================================
// GUARDAR LA VENTA
// ===========================================================================

// LO QUE EL NAVEGADOR MANDA DE UNA LÍNEA: qué producto, cuánto y en qué
// moneda. **EL PRECIO NO VIAJA.** Es la misma regla que ya sigue
// `create_catalog_order` —«el PRECIO lo calcula esta función, nunca viaja en la
// petición»— y aquí importa igual aunque quien llame sea el dueño: un precio
// que llega de fuera convierte cualquier pantalla en un sitio donde escribir la
// cifra que se quiera, y el historial del cliente queda diciendo que el acuerdo
// fue ese.
export type LineaDeVentaEntrada = {
  productId: string;
  quantity: number;
  currency: PriceCurrency;
  // THE ORDER LINE THIS CAME FROM, when the sale is a catalogue order being
  // registered. See `pedidoId` below: it is how the SERVER finds the sealed
  // price, and the browser never sends a price of its own.
  orderItemId?: string;
  /**
   * The assistant's short form only (MS-58, migration 303), and only with `VentaEntrada.canal`
   * set to "assistant" by the owner: a price and a cost for THIS sale (D74, D75), and the line's
   * «Comisiones e impuestos» (D66, D76), all in `currency`. It is the one place a price travels
   * from the browser, by the owner's decision of 2026-12-28; the catalogue's is kept next to it in
   * `sale_lines.catalog_price`. Refused on any other sale.
   *
   * V9 (D86, migration 311): `deOtroLado`, brought from a colleague, so the line does not discount
   * the inventory (`sale_lines.from_elsewhere`); `proveedor`, who it came from, frozen on the line
   * without touching the product's own supplier; and `deuda`, «Le debo»: `costo` × quantity is
   * saved as what he owes `proveedor` (`supplier_payables`). The debt needs all three.
   */
  canal?: { precio?: number | null; costo?: number | null; comision?: number | null; deOtroLado?: boolean; proveedor?: string | null; deuda?: boolean };
};

// UN PAGO, Y AQUÍ SÍ MANDA EL NAVEGADOR LA CIFRA — porque es otra clase de
// dato. El precio es un hecho del negocio que el servidor tiene guardado; el
// pago es lo que el tendero DICE que recibió, y de eso no hay versión en la
// base que contrastar. Lo que el servidor sí defiende es el techo: no se puede
// cobrar más de lo que suma la venta.
//
// `entryCurrency: "VES"` dice «me pagó en bolívares» y obliga a traer
// `entryAmount`. La TASA la pone el servidor, nunca esto — ver el comentario
// largo dentro de `registrarVenta`, que cuenta por qué sella la tasa y no
// recalcula el monto.
export type PagoDeVentaEntrada = {
  currency: PriceCurrency;
  amount: number;
  entryCurrency?: "VES" | PriceCurrency | null;
  entryAmount?: number | null;
  photoPath?: string | null;
  description?: string | null;
  // How the money arrived (migration 214, owner's request of 2026-11-17). Optional: a browser
  // still on the code from before it sends none, and the payment is stored without one, which
  // the Reportes chart counts as «Sin registrar». A value outside the book's list is refused.
  paymentMethod?: PaymentMethod | null;
  // «Aplicar tasa BCV prevista» for THIS payment (owner's report of 2026-11-29). A flag, not a
  // figure, exactly like `CreditoDeVentaEntrada.usarPrevista`: the rate is sealed from the
  // server's own prevista, through `resolveMovementRateSnapshot`, the abono's door. Until that
  // day the flag reached only the fiado left over, so a sale paid in bolívares with the box
  // ticked sealed (and showed) today's rate.
  usarPrevista?: boolean;
  // THE RATE HE SAYS HE CHARGED AT (MS-58 V10c, owner's adjustment of 2026-12-29 behind frame
  // `2875:43818`): «Cobré a otra tasa», typed in the assistant's card. Only for a payment in
  // bolívares, and only from the assistant: the form still seals the BCV's, as below. It is the
  // shopkeeper's own figure about his own sale, like `entryAmount`, so it is stored as typed and
  // the amount in the book is still the one sent (never bolívares divided by it).
  tasaEscrita?: number | null;
};

// EL PLAZO DEL RESTO QUE QUEDA FIADO, por moneda. Va por moneda porque una
// venta puede quedar a medias en dos libros a la vez —cinco dólares y tres
// euros— y cada deuda es independiente: el `recalc` del saldo nunca suma un
// libro con el otro.
//
// `plazoDias` PUEDE SER NULL, y no es una concesión: «Sin especificar» es una
// de las cinco opciones de `PLAZO_PAGO_OPTIONS` y el fiado manual la admite
// desde siempre. La primera versión de esto pedía un número obligatorio, así
// que elegir esa opción perfectamente normal devolvía «El plazo tiene que
// estar entre 1 y 365 días» — un error sobre algo que el tendero no había
// hecho mal y no podía arreglar sin adivinar.
export type CreditoDeVentaEntrada = {
  currency: PriceCurrency;
  plazoDias: number | null;
  cuotas: number | null;
  // The cuotas' due days typed by hand (owner's request of 2026-12-11, `lib/cuotas-dates.ts`):
  // one per cuota, whole days after the fiado, ascending, the last one equal to `plazoDias`.
  // Absent or null: the automatic dates, as before.
  cuotaDays?: number[] | null;
  // LA CASILLA «Aplicar tasa BCV prevista», y es una MARCA, no una cifra: el
  // navegador no manda ningún número, solo pide que se use la tasa que el
  // servidor ya tiene guardada. Si mandara el número, una petición hecha a
  // mano podría sellar cualquier cosa en el respaldo de un fiado.
  //
  // Se ignora sin ruido si no hay prevista o si ya entró en vigor: ahí la
  // tasa correcta es la vigente, que es lo que se sella.
  usarPrevista?: boolean;
  // EL COMPROBANTE Y LA NOTA DEL FIADO, que van al movimiento del cargo:
  // `movements.photo_path` y `movements.description`, los mismos campos que
  // usa el fiado manual.
  //
  // ESTABAN LLEGÁNDOLE Y SE CAÍAN EN SILENCIO. La pantalla ya los mandaba y
  // este tipo no los declaraba, y `tsc` no dijo nada porque un `.map()` no
  // dispara la comprobación de propiedades de más — el array ya viene con su
  // tipo inferido, así que no hay literal «fresco» que revisar. Es exactamente
  // el fallo que `CLAUDE.md` describe el 2026-10-16: el formulario envía, el
  // servidor acepta, la fila se guarda sin el campo, y nadie se entera hasta
  // semanas después.
  photoPath?: string | null;
  description?: string | null;
};

// A SALE WITH NO PRODUCT (owner's request of 2026-11-25): «Omitir» in step 1 of the sale and an
// amount typed instead. One entry per currency, at most the two of the business' ledger.
//
// THE ONLY PRICE THAT TRAVELS FROM THE BROWSER, and it has to: there is no product whose price
// the server could read instead. It is the shopkeeper's own figure, like the amount of an abono.
// It is why it goes in its own field and never as a `lineas` entry with an optional price: a
// price next to a product id is exactly the hole this action exists not to have.
export type MontoSinProducto = {
  currency: PriceCurrency;
  amount: number;
  /**
   * The bolívares the shopkeeper typed, when the amount was typed in them (2026-12-17). `amount`
   * is then the screen's conversion, checked here against this action's own, and the figure is
   * kept on the line (`sale_lines.entry_amount`, migration 271).
   */
  entryBs?: number;
};

/** The name of a sale with no product when the shopkeeper wrote no description. */
const NOMBRE_SIN_PRODUCTO = "Venta sin producto registrado";

export type VentaEntrada = {
  clientId: string;
  lineas: LineaDeVentaEntrada[];
  /** Only with `lineas` empty and no `pedidoId`. See `MontoSinProducto`. */
  sinProducto?: { montos: MontoSinProducto[]; descripcion?: string | null };
  pagos: PagoDeVentaEntrada[];
  credito: CreditoDeVentaEntrada[];
  // WHAT THE SHOPKEEPER CHOSE TO PAY WITH SALDO A FAVOR, per currency. Owner's
  // decision of 2026-11-03: the exchange (a product comes back, another one
  // goes out) has to work in a cash sale too.
  //
  // IT NEEDS NOTHING NEW IN THE LEDGER: that part stays as the charge this sale
  // leaves anyway, and the queue settles it with the saldo (migration 185). All
  // this adds is that the charge needs no plazo when the saldo covers it whole.
  saldoAFavor?: { currency: PriceCurrency; amount: number }[];
  nota?: string | null;
  // ── REGISTRAR UN PEDIDO DEL CATÁLOGO ────────────────────────────────
  //
  // Cuando viene, esta venta ES ese pedido, y los precios salen de
  // `catalog_order_items` y no del catálogo de hoy. Decisión del dueño el
  // 2026-10-24, preguntado cuál de los dos se cobra: «al congelado».
  //
  // EL PRECIO SIGUE SIN VIAJAR DESDE EL NAVEGADOR, y es toda la razón de que
  // esto sea el id de un pedido y no un número: el servidor lee la cifra
  // sellada del pedido que ya tiene, igual que si no la leyera del catálogo.
  // Un campo `precioSellado` habría sido un hueco por el que cobrar
  // cualquier cosa.
  //
  // También sella `sale_id` y `registered_at` en el pedido cuando la venta
  // queda escrita, que es lo que impide registrarlo dos veces.
  pedidoId?: string;
  /**
   * "assistant": registered from the assistant's short form (MS-58). Opens `LineaDeVentaEntrada.
   * canal` and `fotos`, owner only. Stored in `sales.channel` (migration 303).
   */
  canal?: "assistant";
  /** The sale's photos with their label (D71), assistant only: at most 5, in the owner's chat folder. */
  fotos?: { path: string; kind: "pago" | "producto" }[];
  // Which attempt this is and where it started. Only for the funnels: see
  // `flowContext`, which drops anything that is not the expected shape.
  analitica?: FlowInput;
};

export type ResultadoVenta =
  | {
      ok: true;
      saleId: string;
      cobrado: { currency: PriceCurrency; amount: number }[];
      fiado: { currency: PriceCurrency; amount: number; movementId: string }[];
    }
  | { ok: false; error: string };

// Dos decimales, redondeo corriente: el mismo que usa el resto del código de
// precios, para que el total de la pantalla y el del servidor no se separen por
// un escalón de redondeo.
//
// PER CURRENCY since the owner's decision of 2026-12-17: dollars and euros keep three decimals,
// pesos two (`roundMoney`). The screen rounds with the same helper, so a $13,120 sale is not cut
// to $13,12 here and then refused against what the screen showed.
const redondear = (n: number, currency: string | null | undefined, usdEur: UsdEurDecimals) => roundMoney(n, currency, usdEur);

// Medio céntimo de holgura al comparar pagado contra total. Sin ella, una venta
// pagada completa con tres líneas convertidas puede quedar con un resto de
// 0,004 y nacer con un fiado de cero que nadie entiende.
//
// Half a unit of the currency, the same tolerance the screen uses: $0,0005 for dollars and euros
// since 2026-12-17. A fixed 0,005 would call a $0,004 rest «nothing owed».
const HOLGURA = (currency: string | null | undefined) => moneyTolerance(currency);

// La moneda del catálogo traducida al libro de `movements`: un negocio
// colombiano guarda `currency` nulo, que es la respuesta y no una ausencia.
const libroDeMoneda = (c: PriceCurrency): LedgerCurrency | null => (c === "USD" || c === "EUR" ? c : null);

// THE PRICES OF A SALE'S LINES, AS THE SERVER CHARGES THEM. Taken out of `registrarVenta` on
// 2026-12-03 (CT-186) so that a layaway set aside from the same cart is priced by the SAME code:
// the sealed price of a catalogue order, the tier for the quantity, today's promotion. Two copies
// would drift the way `CLAUDE.md` warns about («calcularla en SQL para una cara y en TypeScript
// para la otra es la trampa de CT-124»). Nothing in it changed when it moved; it only learned the
// layaway channel (`promoLayaway`), which `registrarVenta` ignores.
//
// It refuses with a reason and a message instead of calling `rechazar`, so each caller files the
// refusal under its own event.
export type LineaResuelta = {
  // null: a sale with no product. `sale_lines.product_id` has always been nullable.
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  currency: PriceCurrency;
  // null: no product, so no price tier was chosen.
  tier: "retail" | "wholesale" | null;
  // CT-184 (migration 231): the price before the promotion and its %, null without one.
  listPrice?: number | null;
  promoPercent?: number | null;
  // Migration 232: whether that discount holds if this currency is paid de contado, and if it
  // is left a fiado. Decided below, per currency, once the payments are known.
  promoCash?: boolean;
  promoCredit?: boolean;
  // Migration 238 (CT-186): whether it holds if the sale is set aside as a layaway instead.
  promoLayaway?: boolean;
  // CT-186, frame 14: the order line this one comes from, only when the order really has it
  // (`selladas` is read filtered by the order and its owner). A layaway stores it in
  // `layaway_lines.catalog_order_item_id`; a sale has no such column and ignores it. A line that
  // split in two (the units ordered and the units added) carries it on both halves: both came
  // from that card of the order.
  orderItemId?: string | null;
  // A sale with no product typed in bolívares: the figure as typed (migration 271).
  entryBs?: number | null;
  // The assistant's short form (migration 303): what the browser asked for this line, applied in
  // `registrarVenta` once the catalogue's price is known, and what the catalogue said.
  canal?: LineaDeVentaEntrada["canal"];
  catalogPrice?: number | null;
};

type LineasResueltas =
  | { ok: true; lineas: LineaResuelta[]; ids: string[] }
  | { ok: false; reason: SaleRejectionReason; error: string };

async function resolverLineasDeVenta(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownerId: string,
  args: {
    lineas: LineaDeVentaEntrada[];
    montosSinProducto: MontoSinProducto[];
    descripcionSinProducto: string | null | undefined;
    pedidoId: string | undefined;
    rates: BolivarRates | null;
    monedasDelLibro: PriceCurrency[];
  }, usdEur: UsdEurDecimals,
): Promise<LineasResueltas> {
  const fallo = (reason: SaleRejectionReason, error: string): LineasResueltas => ({ ok: false, reason, error });
  const { rates, monedasDelLibro } = args;

  // ── LOS PRECIOS SE VUELVEN A CALCULAR AQUÍ ──────────────────────────
  const ids = [...new Set(args.lineas.map((l) => l.productId))];
  // bounded: the products on the lines of ONE sale.
  const { data: filas, error: errorProductos } = await supabase
    .from("products")
    .select(COLUMNAS_PRODUCTO)
    .eq("owner_id", ownerId)
    .is("trashed_at", null)
    .in("id", ids);
  if (errorProductos) {
    console.error("registrarVenta productos:", errorProductos.message);
    return fallo("products_unreadable", "No pudimos leer tus productos. Vuelve a intentarlo.");
  }

  const productos = await armarProductos(supabase, (filas ?? []) as FilaDeProducto[]);
  const porId = new Map(productos.map((p) => [p.id, p]));

  // ── LOS PRECIOS SELLADOS DEL PEDIDO ─────────────────────────────────
  //
  // Filtrados por el pedido Y por su dueño, para que un `orderItemId` de otro
  // negocio pegado en la petición no traiga su precio.
  let canalesDelPedido: PromotionChannels = EVERY_CHANNEL;
  const selladas = new Map<
    string,
    {
      unit_price: number;
      currency: PriceCurrency;
      tier: "retail" | "wholesale";
      // LA CANTIDAD QUE PIDIÓ EL CLIENTE. Es lo que dice si el sello sigue
      // siendo suyo: ver `usaSellado` más abajo.
      quantity: number;
      // CT-184: the order line carried a promotion (migration 228).
      promo: boolean;
      // CT-184 (migration 231): what the sale line keeps of it, for the struck-through price.
      listPrice: number | null;
      promoPercent: number | null;
    }
  >();
  if (args.pedidoId) {
    const { data: pedido } = await supabase
      .from("catalog_orders")
      .select("id, promotion_id")
      .eq("id", args.pedidoId)
      .eq("owner_id", ownerId)
      .maybeSingle();
    if (!pedido) return fallo("order_not_found", "No encontramos ese pedido.");
    // WHERE THE ORDER'S PROMOTION HOLDS (migration 232): whether its sealed discount survives
    // depends on how the order is registered -- de contado or a fiado -- and the owner decides
    // that per promotion (answer of 2026-11-28: «debe seleccionar también si a fiado o de contado
    // y ahí se decide»). Read at registration, so a change of mind on the promotion applies to
    // orders not yet registered. `select("*")` so this still runs where 232 has not: everywhere.
    // A promotion deleted since (promotion_id set null) keeps the discount the order sealed.
    if (pedido.promotion_id) {
      const { data: pr } = await supabase
        .from("promotions")
        .select("*")
        .eq("id", pedido.promotion_id)
        .eq("owner_id", ownerId)
        .maybeSingle();
      if (pr && "channel_catalog_cash" in pr) canalesDelPedido = channelsFromRow(pr);
    }
    // ── LA PARADA DURA, AHORA POR MONEDA Y NO POR PEDIDO ──────────────
    //
    // Sigue siendo la que vale: las pantallas ya tienen la suya, pero una
    // petición repetida --un doble toque, una pestaña vieja-- llega aquí sin
    // pasar por ninguna, y lo que está en juego es que el cliente deba el
    // doble.
    //
    // LO QUE CAMBIÓ ES QUÉ CUENTA COMO REPETIDA. Hasta la migración `158` un
    // pedido daba UNA venta, así que `sale_id != null` bastaba. Desde la
    // decisión del dueño del 2026-10-25 --dos monedas son dos ventas-- esa
    // condición rechazaría la SEGUNDA moneda, que es trabajo legítimo. Lo
    // repetido es volver a registrar una moneda que este pedido ya tiene
    // vendida.
    //
    // SE PREGUNTA POR `sales.catalog_order_id` Y NO POR `catalog_orders.
    // sale_id`: el segundo solo guarda la PRIMERA venta, así que con él la
    // tercera moneda pasaría dos veces.
    const { data: ventasDelPedido } = await supabase
      .from("sales")
      .select("id, sale_lines(currency)")
      .eq("catalog_order_id", pedido.id)
      .is("deleted_at", null);
    const monedasVendidas = new Set<string>();
    for (const v of ventasDelPedido ?? []) {
      for (const l of (v.sale_lines ?? []) as { currency: string | null }[]) {
        if (l.currency != null) monedasVendidas.add(String(l.currency));
      }
    }
    // A CURRENCY SET ASIDE AS A LAYAWAY IS REGISTERED TOO (CT-186, frame 14). Owner's decision
    // of 2026-12-04: «cada moneda es una operación independiente», so the dollars of an order can
    // be a layaway and its euros a sale. A second door for the same dollars -- a double tap, an
    // old tab -- would set the goods aside twice or sell what is already set aside. Every layaway
    // out of the trash counts, a cancelled one included: it answered for that currency, and
    // registering it again is a decision the shopkeeper takes by sending it to the trash first.
    const { data: apartadosDelPedido } = await supabase
      .from("layaways")
      .select("id, layaway_lines(currency)")
      .eq("catalog_order_id", pedido.id)
      .eq("owner_id", ownerId)
      .is("deleted_at", null);
    for (const a of apartadosDelPedido ?? []) {
      for (const l of (a.layaway_lines ?? []) as { currency: string | null }[]) {
        if (l.currency != null) monedasVendidas.add(String(l.currency));
      }
    }
    const repetida = args.lineas.find((l) => monedasVendidas.has(String(l.currency)));
    if (repetida) {
      return fallo("order_part_registered", "Esa parte del pedido ya se registró.");
    }
    const { data: lineasDelPedido } = await supabase
      .from("catalog_order_items")
      .select("id, unit_price, currency, tier, quantity, promo_percent, list_price")
      // SOLO LAS VIVAS -- migración `161`. Son los precios sellados, y una
      // línea quitada no tiene precio que sellar.
      .is("deleted_at", null)
      .eq("order_id", args.pedidoId);
    for (const l of lineasDelPedido ?? []) {
      selladas.set(l.id, {
        unit_price: Number(l.unit_price),
        currency: l.currency as PriceCurrency,
        tier: l.tier === "wholesale" ? "wholesale" : "retail",
        quantity: Number(l.quantity),
        // CT-184 (migration 228): the line carried a promotion. Absent before 228 runs.
        promo: (l as { promo_percent?: number | null }).promo_percent != null,
        listPrice: (l as { list_price?: number | null }).list_price == null ? null : Number((l as { list_price?: number | null }).list_price),
        promoPercent: (l as { promo_percent?: number | null }).promo_percent == null ? null : Number((l as { promo_percent?: number | null }).promo_percent),
      });
    }
  }

  const lineasResueltas: LineaResuelta[] = [];

  // ── TODAY'S PROMOTION (CT-184, migrations 231 and 232) ──
  //
  // Owner's request of 2026-11-28: «En la venta directa los productos también deben reflejar el
  // descuento de la promoción a la que pertenezcan». It displaces «Sí, solo catálogo»
  // (2026-11-27). Read once, on the server, at the moment of saving (owner's decision that day:
  // a cart built before the promotion ended is charged at the price of the moment it is saved).
  //
  // IT ALSO PRICES WHAT IS ADDED WHILE REGISTERING AN ORDER: a product the customer did not
  // order, or units beyond what he ordered, go at «su precio de hoy», and today's price carries
  // the promotion while it is on and the product belongs to it (CLAUDE.md, «UN DESCUENTO VA CON
  // SU PRODUCTO», settled with the owner on 2026-11-28). Through the CATALOGUE channels, since
  // the sale is that order; a direct sale goes through the SALE channels.
  // Fails soft: without 231, or on an error, the sale goes at list price.
  let promoHoy: { retail: Record<string, number>; wholesale: Record<string, number>; channels: PromotionChannels } | null = null;
  {
    const { data: pp, error: ppError } = await supabase.rpc("owner_promotion_percents");
    if (ppError) console.error("registrarVenta promotion:", ppError.message);
    else if (pp) {
      const raw = pp as { retail?: Record<string, number>; wholesale?: Record<string, number>; channels?: unknown };
      promoHoy = { retail: raw.retail ?? {}, wholesale: raw.wholesale ?? {}, channels: channelsFromDb(raw.channels) };
    }
  }
  const origenDeHoy = args.pedidoId ? ("catalog" as const) : ("sale" as const);
  // Today's % for a product and tier through this sale's channel, or null.
  const pctDeHoy = (productId: string, tier: "retail" | "wholesale"): number | null => {
    if (!promoHoy || !reaches(promoHoy.channels, origenDeHoy)) return null;
    const pct = promoHoy[tier][productId];
    return typeof pct === "number" && pct > 0 ? pct : null;
  };
  const conPromoDeHoy = (precio: number, currency: PriceCurrency, productId: string, tier: "retail" | "wholesale") => {
    const pct = pctDeHoy(productId, tier);
    if (!pct || !promoHoy) return { unitPrice: precio };
    return {
      unitPrice: applyPromotion(precio, pct, currency, usdEur),
      listPrice: precio,
      promoPercent: pct,
      promoCash: holds(promoHoy.channels, origenDeHoy, "cash"),
      promoCredit: holds(promoHoy.channels, origenDeHoy, "credit"),
      promoLayaway: holds(promoHoy.channels, origenDeHoy, "layaway"),
    };
  };

  // ── A SALE WITH NO PRODUCT: one line per currency, named by the shopkeeper ──
  for (const m of args.montosSinProducto) {
    if (!monedasDelLibro.includes(m.currency)) {
      return fallo("currency_not_allowed", "Tu negocio no maneja esa moneda.");
    }
    // Two amounts in one currency would read as two sales added up: the screen has one field
    // per currency, so a second one is not something a person typed.
    if (lineasResueltas.some((l) => l.currency === m.currency)) {
      return fallo("invalid_amount", "Hay dos montos en la misma moneda.");
    }
    const monto = Number.isFinite(m.amount) ? redondear(m.amount, m.currency, usdEur) : 0;
    // The ceiling is the one of `sale_lines.unit_price` (migration 124).
    if (monto <= 0 || monto > 1e11) return fallo("invalid_amount", "Revisa el monto de la venta.");
    // TYPED IN BOLÍVARES (2026-12-17): converted again here, with the screen's own formula and
    // this business's rate. The screen showed «Guardar en dólares · $10,63» and charged against
    // it; if the rate moved while the sale was being written, the two disagree, and saving either
    // one silently would keep a figure the shopkeeper did not see. Refused, so the screen is read
    // again.
    let entryBs: number | null = null;
    if (m.entryBs != null) {
      // Four decimals, as typed (owner's rule of 2026-11-17, `BS_DECIMALS`).
      const bs = Number.isFinite(m.entryBs) ? roundBs(m.entryBs) : 0;
      if (bs <= 0 || bs > 1e13) return fallo("invalid_amount", "Revisa el monto en bolívares.");
      if (!rates || (m.currency !== "USD" && m.currency !== "EUR")) {
        return fallo("context_unavailable", "No pudimos leer la tasa del día para convertir los bolívares.");
      }
      if (bolivaresEnLibro(bs, m.currency, rates, usdEur) !== monto) {
        return fallo(
          "invalid_amount",
          "La tasa cambió mientras registrabas la venta. Vuelve al monto y revisa la equivalencia.",
        );
      }
      entryBs = bs;
    }
    lineasResueltas.push({
      entryBs,
      productId: null,
      name: args.descripcionSinProducto?.trim().slice(0, 120) || NOMBRE_SIN_PRODUCTO,
      quantity: 1,
      unitPrice: monto,
      currency: m.currency,
      tier: null,
    });
  }

  for (const linea of args.lineas) {
    const producto = porId.get(linea.productId);
    // Un producto que no es suyo, o que está en la papelera, ni siquiera llegó
    // en `filas`: el filtro por `owner_id` es el que lo dejó fuera. No se
    // distingue de «no existe», que es lo mismo que hace la vista previa del
    // catálogo con un id al azar.
    if (!producto) return fallo("product_gone", "Uno de los productos ya no está disponible.");

    if (!Number.isFinite(linea.quantity) || linea.quantity <= 0) {
      return fallo("invalid_quantity", `Revisa la cantidad de ${producto.name}.`);
    }
    if (!monedasDelLibro.includes(linea.currency)) {
      return fallo("currency_not_allowed", `No puedes cobrar ${producto.name} en esa moneda.`);
    }

    const tier = escalonParaCantidad(producto.producto, linea.quantity);
    if (!tier) return fallo("below_minimum", `La cantidad de ${producto.name} es menor que el mínimo que vendes.`);

    // ── EL PRECIO SELLADO MANDA MIENTRAS NADIE TOQUE LA LÍNEA ───────
    //
    // Un precio sellado es lo que el CLIENTE vio y aceptó, así que vale
    // mientras la línea siga siendo la suya. Deja de valer en dos casos, y
    // los dos son el tendero cambiándola con «Editar pedido»:
    //
    //   · LA MONEDA. Un precio sellado existe en UNA moneda --la que el
    //     cliente vio--, así que movida a otra no hay nada sellado que
    //     cobrar y el precio sale del catálogo.
    //
    //   · LA CANTIDAD. Decisión del dueño el 2026-10-26, preguntada con las
    //     dos salidas delante: *«B) Manda la edición»*. Subir de 1 a 5
    //     unidades cobra al MAYOR.
    //
    // ESTO DESPLAZA LO QUE ESTE MISMO COMENTARIO DECÍA, y la razón vieja
    // queda escrita porque era buena: *«recalcularlo por la cantidad nueva
    // podría saltar a mayoreo y cambiar el precio por detrás»*. Lo que la
    // desmontó es que ya no era «por detrás»: la hoja «Editar pedido»
    // recalcula el escalón y enseña el precio nuevo en su propio botón desde
    // que existe. Medido en dev el 2026-10-26 con el Alicate --al detal
    // $57,00, al mayor desde 5 a $5,75--: la hoja prometía «Agregar $28,75»
    // y la venta se escribía por $285,00. No había un precio estable; había
    // dos pantallas diciendo cosas distintas.
    //
    // SE COMPARA CONTRA LA CANTIDAD DEL PEDIDO, no contra una bandera que
    // mande la pantalla. Una bandera habría que acordarse de ponerla; esto
    // lo decide la base comparando lo que el cliente pidió con lo que se va
    // a cobrar, y no se puede olvidar.
    const sellada = linea.orderItemId ? selladas.get(linea.orderItemId) : undefined;

    // ── A LINE THAT CARRIED A PROMOTION KEEPS IT FOR WHAT THE CUSTOMER ORDERED (CT-184) ──
    //
    // Owner's decision of 2026-11-27, asked with the case in front of him (2 oils ordered at
    // $2,28 in Black Friday, the owner raising them to 3 on Monday with the promotion over):
    // «2 rebajados y 1 normal». What the customer ordered keeps the price the order sealed;
    // the units added go at today's price, as a second line of the same product. Fewer units
    // than ordered: all at the sealed price.
    //
    // ONLY FOR PROMOTION LINES, and that is the limit of the decision: it NUANCES the one of
    // 2026-10-26 («B) Manda la edición», below), which keeps applying to every line without a
    // promotion. There, recalculating the whole line at today's price costs nobody a discount.
    if (sellada?.promo && sellada.currency === linea.currency && linea.quantity !== sellada.quantity) {
      const selladas_ = Math.min(linea.quantity, sellada.quantity);
      lineasResueltas.push({
        productId: producto.id,
        name: producto.name,
        quantity: selladas_,
        unitPrice: sellada.unit_price,
        currency: linea.currency,
        tier: sellada.tier,
        listPrice: sellada.listPrice,
        promoPercent: sellada.promoPercent,
        promoCash: canalesDelPedido.catalogCash,
        promoCredit: canalesDelPedido.catalogCredit,
        promoLayaway: canalesDelPedido.catalogLayaway,
        orderItemId: linea.orderItemId,
      });
      const extra = linea.quantity - selladas_;
      if (extra > 0) {
        const bloqueHoy = tier === "retail" ? producto.producto.retail : producto.producto.wholesale;
        const precioHoy = precioEnMoneda(bloqueHoy, linea.currency, rates, usdEur);
        if (precioHoy == null) {
          return fallo("price_missing", `No tenemos precio de ${producto.name} en esa moneda.`);
        }
        lineasResueltas.push({
          productId: producto.id,
          name: producto.name,
          quantity: extra,
          currency: linea.currency,
          tier,
          // «2 rebajados y 1 normal» held while the promotion was over; with it still on, the
          // added unit carries it too (2026-11-28, see `promoHoy`).
          ...conPromoDeHoy(precioHoy, linea.currency, producto.id, tier),
          orderItemId: linea.orderItemId,
        });
      }
      continue;
    }

    const usaSellado =
      sellada != null &&
      sellada.currency === linea.currency &&
      sellada.quantity === linea.quantity;
    const tierFinal = usaSellado ? sellada.tier : tier;
    const bloque = tierFinal === "retail" ? producto.producto.retail : producto.producto.wholesale;
    const precioLista = usaSellado ? sellada.unit_price : precioEnMoneda(bloque, linea.currency, rates, usdEur);
    // `null` significa «no hay número», nunca cero: un producto sin precio en
    // esa moneda no se cobra a cero, se rechaza. Pasa de verdad cuando el
    // negocio es venezolano y ahora mismo no hay tasa para convertir.
    if (precioLista == null) {
      return fallo("price_missing", `No tenemos precio de ${producto.name} en esa moneda.`);
    }

    lineasResueltas.push({
      productId: producto.id,
      name: producto.name,
      quantity: linea.quantity,
      currency: linea.currency,
      tier: tierFinal,
      // A sealed line keeps what the order sealed (its price already discounted) and holds it
      // through the order's catalogue channels; any other line is priced today, with today's
      // promotion -- the same rounding as the catalogue (`applyPromotion`).
      ...(usaSellado
        ? {
            unitPrice: precioLista,
            listPrice: sellada.listPrice,
            promoPercent: sellada.promoPercent,
            promoCash: canalesDelPedido.catalogCash,
            promoCredit: canalesDelPedido.catalogCredit,
            promoLayaway: canalesDelPedido.catalogLayaway,
          }
        : conPromoDeHoy(precioLista, linea.currency, producto.id, tierFinal)),
      // Only an id the order really has: `selladas` holds this order's live lines, read with
      // its owner, so an id pasted from another business's order stores nothing.
      orderItemId: linea.orderItemId && selladas.has(linea.orderItemId) ? linea.orderItemId : null,
      ...(linea.canal ? { canal: linea.canal } : {}),
    });
  }

  return { ok: true, lineas: lineasResueltas, ids };
}

// THE ASSISTANT'S FORM ASKS WHAT EACH LINE COSTS AND IS CHARGED (MS-58, frames B2 and B5). The
// price is the one `registrarVenta` would charge, from the same `resolverLineasDeVenta` (tier,
// today's promotion), so «unchanged» in the form means exactly «what the catalogue charges», and
// the cost is the one it would freeze (`costoParaCongelar`). Read-only, owner only (D1).
// `supplier`: the catalogue's, so step 2's «Proveedor» field can tell a change from the same one (D84).
export type PrecioDelAsistente = { unitPrice: number | null; unitCost: number | null; stock: number | null; supplier: string | null };

export async function preciosParaElAsistente(
  lineas: { productId: string; quantity: number; currency: PriceCurrency }[],
): Promise<PrecioDelAsistente[] | { error: string }> {
  const a = await actionContext(null);
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;
  if (!Array.isArray(lineas) || lineas.length === 0 || lineas.length > 60) return { error: "Revisa los productos." };
  const usdEur = await ownerUsdEurDecimals(supabase, ctx.ownerId);
  const contexto = await contextoDeVenta(supabase, ctx.ownerId);
  if (!contexto.ok) return { error: contexto.error };
  const out: PrecioDelAsistente[] = [];
  // One line at a time: a line whose price cannot be resolved (no price in that currency, below
  // the wholesale minimum) leaves its price empty for the shopkeeper instead of failing the rest.
  for (const l of lineas) {
    const r = await resolverLineasDeVenta(
      supabase,
      ctx.ownerId,
      {
        lineas: [{ productId: String(l.productId), quantity: Number(l.quantity), currency: l.currency }],
        montosSinProducto: [],
        descripcionSinProducto: null,
        pedidoId: undefined,
        rates: contexto.rates,
        monedasDelLibro: contexto.monedasDelLibro,
      },
      usdEur,
    );
    const linea = r.ok ? r.lineas[0] : null;
    out.push({ unitPrice: linea?.unitPrice ?? null, unitCost: null, stock: null, supplier: null });
  }
  // The costs and stock, read once for every product, owner-filtered.
  const ids = [...new Set(lineas.map((l) => String(l.productId)))];
  // bounded: the products on the lines of ONE sale (at most 60, checked above).
  const { data: filas } = await supabase
    .from("products")
    .select("id, cost, cost_currency, stock_opening, supplier")
    .eq("owner_id", ctx.ownerId)
    .in("id", ids);
  const porId = new Map((filas ?? []).map((f) => [f.id as string, f]));
  lineas.forEach((l, i) => {
    const f = porId.get(String(l.productId));
    if (!f) return;
    out[i].unitCost = costoParaCongelar(
      { costo: f.cost == null ? null : Number(f.cost), monedaCosto: (f.cost_currency as string | null) ?? null },
      l.currency,
      contexto.rates,
      usdEur,
    );
    out[i].stock = f.stock_opening == null ? null : Number(f.stock_opening);
    out[i].supplier = ((f.supplier as string | null) ?? "").trim() || null;
  });
  return out;
}

export async function registrarVenta(entrada: VentaEntrada): Promise<ResultadoVenta> {
  const a = await actionContext(["sales.cash", "sales.credit"]);
  if (!a.ok) return { ok: false, error: a.error };
  const { supabase, ctx } = a;
  const usdEur = await ownerUsdEurDecimals(supabase, ctx.ownerId);

  const flujo = flowContext(entrada.analitica);
  // "assistant" since MS-58: the short form of the Sevenz assistant. What it decides: «¿cuántas
  // ventas entran por el chat y cuántas por el flujo de siempre?» — if the chat takes over, the
  // long flow is the one to simplify; if almost none do, the chat is not saving the time it
  // promised. A refused sale says "assistant" only when the form sent the channel.
  const origin = entrada.pedidoId ? "catalog_order" : entrada.canal === "assistant" ? "assistant" : "wizard";
  // WHY A SALE DID NOT SAVE. Until now a refusal left no trace: the shopkeeper
  // read the red message and the attempt never happened, as far as anyone could
  // tell. Owner's request of 2026-11-04: *«entender dónde ocurren los drop-off de
  // cada flujo»*.
  //
  // What it decides: a reason that keeps coming back is a rule or a screen to
  // change. Without it a funnel cannot tell «se fue» from «no lo dejamos». Filed
  // under the owner. It runs on the server, so it does not depend on the browser.
  const rechazar = (reason: SaleRejectionReason, error: string): ResultadoVenta => {
    trackAs(a, "Sale Rejected", { ...flujo, origin, reason });
    return { ok: false, error };
  };

  // ── LA CUENTA PAUSADA NO ESCRIBE ────────────────────────────────────
  //
  // FALTABA, y es un hueco que entró con esta acción el 2026-10-17: todas las
  // demás que escriben —las ocho de la ficha del cliente, las cuatro del
  // panel, la del import— preguntan esto antes de tocar nada, y ésta nació sin
  // preguntarlo.
  //
  // NO BASTA CON ESCONDER EL BOTÓN. La guardia de la pantalla vive en el botón
  // flotante y en el disparador del diálogo; una venta se guarda con una
  // petición al servidor, que un formulario a medio enviar o una pestaña
  // abierta desde antes de la pausa puede disparar igual.
  //
  // Y SE PREGUNTA ANTES en vez de dejar que falle la RLS, por el mismo motivo
  // que explica `createClientWithMovement`: un insert rechazado vuelve como
  // «new row violates row-level security policy», y un update rechazado no
  // vuelve como error en absoluto —afecta a cero filas y la pantalla diría que
  // se guardó—. Preguntando antes, los dos casos dicen lo mismo y en
  // castellano.
  if (!(await puedeEscribir(supabase, ctx.ownerId))) {
    return rechazar("paused_account", MENSAJE_CUENTA_PAUSADA);
  }

  // ── WHAT AN EMPLOYEE MAY SELL (PL-52) ───────────────────────────────
  //
  // These answers are not sent as «Sale Rejected»: that event asks which RULE stops a sale, and
  // a box Marta left unticked is not one. De contado or a fiado is asked further down, where the
  // arithmetic knows which of the two this is.
  const sinPermiso = (key: PermissionKey): ResultadoVenta => ({ ok: false, error: notAllowed(key) });
  if (entrada.pedidoId && !can(ctx, "orders.register")) return sinPermiso("orders.register");
  // Undoing a half-written sale erases rows, and no employee holds that right in the database:
  // with it, whoever charged $30 could erase the sale without leaving the notice. The order's
  // seal is another table he does not write. Both are this action's own housekeeping, so for him
  // they go through two functions that only the server may call (migration 280).
  const undoAsServer = async (saleId: string) => {
    const { data, error } = await createServiceClient().rpc("undo_half_saved_sale", { p_sale: saleId, p_by: ctx.userId });
    return { error: error ?? (data === true ? null : { message: "undo_half_saved_sale: nothing was undone" }) };
  };
  // ONLY A PHOTO OF THIS BUSINESS, as the abono already asks (`abonos/actions.ts`): the path comes
  // from the browser, and the client opens it from his link. Only a hand-made request gets here.
  const fotos = [...entrada.pagos, ...entrada.credito].map((p) => p.photoPath?.trim()).filter(Boolean) as string[];
  if (fotos.some((f) => !f.startsWith(`${ctx.ownerId}/`))) return { ok: false, error: "No pudimos guardar la foto." };

  // THE ASSISTANT'S DOOR (MS-58, migration 303). A price, a cost or commissions from the browser,
  // and the sale's photos, only on a sale the OWNER registers from the assistant: an employee has
  // no assistant yet (D1), and on every other sale the price stays the server's alone.
  const delAsistente = entrada.canal === "assistant";
  const pideCanal = entrada.lineas.some((l) => l.canal != null) || (entrada.fotos?.length ?? 0) > 0;
  if ((pideCanal || delAsistente) && (!delAsistente || !ctx.isOwner || entrada.pedidoId)) {
    return rechazar("invalid_amount", "Esta venta no se puede registrar así.");
  }
  const cifraValida = (n: number | null | undefined, cero: boolean) =>
    n == null || (Number.isFinite(n) && (cero ? n >= 0 : n > 0) && n <= 1e11);
  for (const l of entrada.lineas) {
    if (!l.canal) continue;
    if (!cifraValida(l.canal.precio, false)) return rechazar("invalid_amount", "Revisa el precio de la venta.");
    if (!cifraValida(l.canal.costo, true)) return rechazar("invalid_amount", "Revisa el costo de la venta.");
    if (!cifraValida(l.canal.comision, true)) return rechazar("invalid_amount", "Revisa las comisiones e impuestos.");
    const prov = l.canal.proveedor;
    if (prov != null && (typeof prov !== "string" || !prov.trim() || prov.trim().length > 80)) return rechazar("invalid_amount", "Revisa el proveedor de la venta.");
    if (l.canal.deOtroLado != null && typeof l.canal.deOtroLado !== "boolean") return rechazar("invalid_amount", "Esta venta no se puede registrar así.");
    // V9: a debt is a cost owed to someone, for a product that came from elsewhere.
    if (l.canal.deuda != null && (l.canal.deuda !== true || l.canal.deOtroLado !== true || !prov?.trim() || !(Number(l.canal.costo) > 0))) {
      return rechazar("invalid_amount", "Revisa lo que le debes al proveedor.");
    }
  }
  const fotosDeVenta = Array.isArray(entrada.fotos) ? entrada.fotos : [];
  const rutaDeChat = new RegExp(`^${ctx.ownerId}/chat/[0-9a-f-]{36}\\.(jpg|jpeg|png|webp)$`);
  if (
    fotosDeVenta.length > 5 ||
    fotosDeVenta.some((f) => !f || typeof f.path !== "string" || !rutaDeChat.test(f.path) || (f.kind !== "pago" && f.kind !== "producto"))
  ) {
    return { ok: false, error: "No pudimos guardar las fotos." };
  }

  const montosSinProducto = entrada.sinProducto?.montos ?? [];
  if (montosSinProducto.length > 0 && !can(ctx, "sales.no_product")) return sinPermiso("sales.no_product");
  if (montosSinProducto.length > 0) {
    // ONE OR THE OTHER, refused and never merged: a cart sent together with typed amounts is a
    // screen that lost track of which sale it is, and guessing would charge for something twice.
    if (entrada.lineas.length > 0 || entrada.pedidoId) {
      return rechazar("empty_sale", "Esta venta tiene productos. Quítalos o no escribas un monto.");
    }
  } else if (entrada.lineas.length === 0) {
    return rechazar("empty_sale", "Agrega al menos un producto a la venta.");
  }
  if (entrada.lineas.length > 60) return rechazar("too_many_lines", "Son demasiados productos para una sola venta.");

  // EL CLIENTE SE COMPRUEBA CONTRA EL DUEÑO DE LA SESIÓN, explícitamente y no
  // solo por RLS -- la regla de `CLAUDE.md` para toda fila que se lee por un id
  // que llega del navegador. Aquí decide a nombre de quién queda una deuda.
  const { data: cliente } = await supabase
    .from("clients")
    .select("id, is_walk_in")
    .eq("id", entrada.clientId)
    .eq("owner_id", ctx.ownerId)
    .is("trashed_at", null)
    .maybeSingle();
  if (!cliente) return rechazar("client_not_found", "No encontramos ese cliente.");
  if (!cliente.is_walk_in && !can(ctx, "clients.view")) return sinPermiso("clients.view");

  const contexto = await contextoDeVenta(supabase, ctx.ownerId);
  if (!contexto.ok) return rechazar("context_unavailable", contexto.error);
  const { rates, monedasDelLibro } = contexto;

  // ── LOS PRECIOS SE VUELVEN A CALCULAR AQUÍ: `resolverLineasDeVenta`, above ──
  const resueltas = await resolverLineasDeVenta(supabase, ctx.ownerId, {
    lineas: entrada.lineas,
    montosSinProducto,
    descripcionSinProducto: entrada.sinProducto?.descripcion,
    pedidoId: entrada.pedidoId,
    rates,
    monedasDelLibro,
  }, usdEur);
  if (!resueltas.ok) return rechazar(resueltas.reason, resueltas.error);
  const { lineas: lineasResueltas, ids } = resueltas;

  // D74: the price typed in the assistant's form replaces the catalogue's for this sale only. A
  // promotion goes with it: the shopkeeper wrote the figure he charged, and a struck-through price
  // next to it would claim a discount nobody gave. The catalogue's figure is kept, unless equal.
  for (const l of lineasResueltas) {
    if (l.canal?.precio == null) continue;
    const precio = redondear(l.canal.precio, l.currency, usdEur);
    if (precio === l.unitPrice) continue;
    l.catalogPrice = l.unitPrice;
    l.unitPrice = precio;
    l.listPrice = null;
    l.promoPercent = null;
  }

  // ── TOTALES Y RESTO, POR MONEDA ─────────────────────────────────────
  const totales = new Map<PriceCurrency, number>();
  for (const l of lineasResueltas) {
    totales.set(l.currency, redondear((totales.get(l.currency) ?? 0) + l.quantity * l.unitPrice, l.currency, usdEur));
  }

  const pagado = new Map<PriceCurrency, number>();
  const pagosResueltos: {
    currency: PriceCurrency;
    amount: number;
    entryCurrency: string | null;
    entryAmount: number | null;
    rateUsed: number | null;
    photoPath: string | null;
    description: string | null;
    paymentMethod: PaymentMethod | null;
  }[] = [];

  for (const pago of entrada.pagos) {
    if (!monedasDelLibro.includes(pago.currency)) {
      return rechazar("payment_currency_invalid", "Ese pago está en una moneda que tu negocio no maneja.");
    }
    if (!totales.has(pago.currency)) {
      return rechazar("payment_currency_invalid", "Hay un pago en una moneda que esta venta no cobra.");
    }

    let rateUsed: number | null = null;

    // ── LOS BOLÍVARES: SE SELLA LA TASA, NO SE RECALCULA EL MONTO ─────
    //
    // La cifra en bolívares es lo que el tendero tecleó y se guarda tal cual:
    // es el registro más defendible en una disputa, que es para lo que existe
    // `entry_amount` desde la migración `022`. La tasa la pone el SERVIDOR, no
    // el navegador — igual que `usarPrevista` es una casilla y no un número.
    //
    // LO QUE NO SE HACE ES DIVIDIR UNA POR LA OTRA PARA SACAR EL MONTO DEL
    // LIBRO, y la primera versión de esto sí lo hacía. Suena a más riguroso y
    // rompe el caso corriente: una venta de 20 $ pagada completa en bolívares
    // vuelve de la división como 19,99 o 20,01, y entonces el resto da un
    // céntimo y la venta nace con un FIADO DE 0,01 $ que nadie entiende y que
    // va a quedar ahí para siempre, porque nadie cobra un céntimo.
    //
    // El monto del libro es una decisión del tendero, no una derivación: él
    // puede aceptar unos bolívares de menos y dar la cuenta por cerrada, y eso
    // es exactamente lo que pasa en una bodega. Lo que el servidor sí defiende
    // es el techo —más abajo se rechaza cobrar más de lo que suma la venta—, y
    // ese techo es la protección de verdad. Que `entry_amount / rate_used` no
    // cuadre al céntimo con `amount` no es una incoherencia: es el redondeo del
    // tendero, y conviene que quede escrito.
    if (pago.entryCurrency === "VES") {
      if (!rates) return rechazar("rate_missing", "Ahora mismo no tenemos la tasa del BCV para convertir los bolívares.");
      if (!pago.entryAmount || !Number.isFinite(pago.entryAmount) || pago.entryAmount <= 0) {
        return rechazar("invalid_amount", "Revisa el monto en bolívares.");
      }
      let tasa = pago.currency === "USD" ? rates.usd : rates.eur;
      // THE PREVISTA, WHEN THE BOX WAS TICKED: the same resolver the abono and the fiado use, so
      // the three agree on what «prevista» means and on when it stops applying (once its date is
      // today in Caracas it is simply today's rate, and the flag is ignored without noise).
      if (pago.usarPrevista === true) {
        const sello = await resolveMovementRateSnapshot(supabase, ctx.ownerId, libroDeMoneda(pago.currency), true);
        if (sello.ok && sello.snapshot.rateModeUsed === "BCV_PREVISTA" && sello.snapshot.exchangeRateUsed) {
          tasa = sello.snapshot.exchangeRateUsed;
        }
      }
      if (!tasa || tasa <= 0) {
        return rechazar("rate_missing", "Ahora mismo no tenemos la tasa del BCV para convertir los bolívares.");
      }
      rateUsed = tasa;
      if (pago.tasaEscrita != null) {
        if (entrada.canal !== "assistant" || !Number.isFinite(pago.tasaEscrita) || pago.tasaEscrita <= 0 || pago.tasaEscrita > 10_000_000) {
          return rechazar("invalid_amount", "Revisa la tasa a la que cobraste.");
        }
        rateUsed = pago.tasaEscrita;
      }
    } else if (rates && (pago.currency === "USD" || pago.currency === "EUR")) {
      // A CURRENCY PAYMENT SEALS THE SALE'S RATE TOO, since 2026-12-17. The success screen shows
      // each total «al día de la venta» (owner's choice that day), and a figure about the past
      // cannot be computed with today's rate (CLAUDE.md, «UNA CIFRA DEL PASADO…»). Before this
      // only a bolívar payment kept its rate, so a dollar sale had nothing to convert with later.
      // Every reader of `rate_used` already treats it as «the rate of that payment», so they all
      // start showing the same sealed figure.
      rateUsed = pago.currency === "USD" ? rates.usd : rates.eur;
    }

    if (!Number.isFinite(pago.amount) || pago.amount <= 0) {
      return rechazar("invalid_amount", "Revisa el monto del pago.");
    }

    // THE METHOD MUST BELONG TO THIS BOOK'S LIST: a Colombian payment cannot arrive by Zelle, nor
    // a Venezuelan one by Nequi. The database's check only knows the whole list.
    if (pago.paymentMethod != null && !isMethodForBook(pago.paymentMethod, pago.currency)) {
      return rechazar("payment_method_invalid", "Elige el método de pago otra vez.");
    }

    const enElLibro = redondear(pago.amount, pago.currency, usdEur);
    pagosResueltos.push({
      currency: pago.currency,
      amount: enElLibro,
      entryCurrency: pago.entryCurrency ?? pago.currency,
      entryAmount: pago.entryCurrency === "VES" ? pago.entryAmount! : enElLibro,
      rateUsed,
      photoPath: pago.photoPath ?? null,
      description: pago.description?.trim() ? pago.description.trim().slice(0, 500) : null,
      paymentMethod: pago.paymentMethod ?? null,
    });
    pagado.set(pago.currency, redondear((pagado.get(pago.currency) ?? 0) + enElLibro, pago.currency, usdEur));
  }

  // ── DE CONTADO O A FIADO, POR MONEDA, Y CON ELLO EL DESCUENTO (migration 232) ──
  //
  // A promotion may hold only de contado or only a fiado. Per currency -- `PagoCampos` decides
  // its chip per currency too -- it is de contado when today's money covers the de-contado
  // total, and a fiado otherwise («un fiado con abono parcial cuenta como fiado», owner's answer
  // of 2026-11-28). The rule is `modeOf` in lib/promotions/channels.ts, shared with the screen,
  // so the chip the owner saw and the price charged here cannot disagree.
  //
  // THE SALDO A FAVOR COUNTS AS MONEY PAID: it is money the customer already handed over, and
  // taking the discount away for using it would punish a return. Proposed by us and confirmed by the owner on 2026-11-28 («Sí, las 4»).
  // The amount claimed is checked against the real saldo further down, so it cannot be used to
  // fake a contado.
  const saldoPedido = new Map<PriceCurrency, number>();
  for (const uso of entrada.saldoAFavor ?? []) {
    if (Number.isFinite(uso.amount) && uso.amount > 0) saldoPedido.set(uso.currency, redondear((saldoPedido.get(uso.currency) ?? 0) + uso.amount, uso.currency, usdEur));
  }
  const modoPorMoneda = new Map<PriceCurrency, PaymentMode>();
  for (const currency of totales.keys()) {
    const delaMoneda = lineasResueltas.filter((l) => l.currency === currency);
    const comoCanal = delaMoneda.map((l) => ({
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      listPrice: l.listPrice ?? null,
      cash: l.promoCash ?? true,
      credit: l.promoCredit ?? true,
    }));
    const porModo = totalsByMode(comoCanal, usdEur, currency);
    const hoy = (pagado.get(currency) ?? 0) + (saldoPedido.get(currency) ?? 0);
    if (creditLeavesNothing(hoy, porModo, currency)) {
      // Filed as "overpayment": it is paying today all a fiado allows. Confirmed by the owner on 2026-11-28 («Sí, las 4»),
      // knowing it mixes with ordinary overpayments in Mixpanel. A reason of its own would be a
      // change to the event (analytics-event skill and its workbook), left for when this turns
      // out to happen at all.
      return rechazar(
        "overpayment",
        "Ese descuento es solo para ventas a fiado: tiene que quedar algo por pagar. Si paga todo hoy, cobra el precio de contado.",
      );
    }
    const modo = modeOf(hoy, porModo.cash, currency);
    modoPorMoneda.set(currency, modo);
    for (const l of delaMoneda) {
      if (l.listPrice == null) continue;
      const precio = lineUnitPrice({ quantity: l.quantity, unitPrice: l.unitPrice, listPrice: l.listPrice, cash: l.promoCash ?? true, credit: l.promoCredit ?? true }, modo);
      if (precio !== l.unitPrice) {
        // The discount does not hold for this payment: the line goes at its list price and
        // carries no promotion, so neither screen draws a struck price that was not given.
        l.unitPrice = precio;
        l.listPrice = null;
        l.promoPercent = null;
      }
    }
    totales.set(currency, redondear(delaMoneda.reduce((s, l) => s + l.quantity * l.unitPrice, 0), currency, usdEur));
  }

  const restos: { currency: PriceCurrency; amount: number }[] = [];
  for (const [currency, total] of totales) {
    const abonado = pagado.get(currency) ?? 0;
    if (abonado - total > HOLGURA(currency)) {
      return rechazar("overpayment", "Estás cobrando más de lo que suma la venta en esa moneda.");
    }
    const resto = redondear(total - abonado, currency, usdEur);
    if (resto > HOLGURA(currency)) restos.push({ currency, amount: resto });
  }

  // UNA VENTA DE MOSTRADOR NO PUEDE QUEDAR FIADA, y no es una restricción
  // técnica: el cliente mostrador es UNO por negocio, así que una deuda suya
  // sería la deuda de «todos los que pasaron por la caja». Nadie podría cobrar
  // eso, y el saldo de ese cliente crecería para siempre.
  if (restos.length > 0 && cliente.is_walk_in) {
    return rechazar("walk_in_debt", "Para dejar algo fiado tienes que elegir o crear un cliente.");
  }

  // SOMETHING LEFT UNPAID IS A FIADO, whoever the client is and however much he paid today; the
  // saldo a favor included, because it moves the client's ledger. Nothing left is de contado.
  // Asked before the saldo is compared, so the answer cannot be used to guess it.
  const loQuePide: PermissionKey = restos.length > 0 ? "sales.credit" : "sales.cash";
  if (!can(ctx, loQuePide)) return sinPermiso(loQuePide);

  // THE SALDO IS READ HERE, never taken from the browser's word: a figure sent
  // from outside would write a charge nobody can settle.
  const usoDeSaldo = new Map<PriceCurrency, number>();
  if ((entrada.saldoAFavor ?? []).length > 0) {
    if (cliente.is_walk_in) return rechazar("walk_in_credit", "Elige un cliente para usar su saldo a favor.");
    const disponible = await saldoUsable(supabase, cliente.id);
    for (const uso of entrada.saldoAFavor ?? []) {
      if (!Number.isFinite(uso.amount) || uso.amount <= 0) continue;
      const resto = restos.find((r) => r.currency === uso.currency)?.amount ?? 0;
      if (uso.amount - (disponible[uso.currency] ?? 0) > HOLGURA(uso.currency) || uso.amount - resto > HOLGURA(uso.currency)) {
        return rechazar("credit_changed", "El saldo a favor de este cliente cambió. Revísalo y vuelve a intentarlo.");
      }
      usoDeSaldo.set(uso.currency, redondear(uso.amount, uso.currency, usdEur));
    }
  }

  // FULLY COVERED BY THE SALDO: nothing is owed, so there is no plazo to agree.
  const cubiertoConSaldo = (r: { currency: PriceCurrency; amount: number }) =>
    (usoDeSaldo.get(r.currency) ?? 0) >= r.amount - HOLGURA(r.currency);

  const creditoPorMoneda = new Map(entrada.credito.map((c) => [c.currency, c]));
  for (const resto of restos) {
    const credito = creditoPorMoneda.get(resto.currency);
    if (!credito && cubiertoConSaldo(resto)) continue;
    if (!credito) return rechazar("term_missing", "Falta decir en cuánto tiempo te pagan lo que queda.");
    if (
      credito.plazoDias != null &&
      (!Number.isInteger(credito.plazoDias) || credito.plazoDias < 1 || credito.plazoDias > 365)
    ) {
      return rechazar("term_invalid", "El plazo tiene que estar entre 1 y 365 días.");
    }
    // Las cuotas van de 2 a 36 y NECESITAN PLAZO para dividirlo: las dos cosas
    // son el `check` de la migración `118`, comprobadas aquí para que el
    // tendero lea una frase y no un error de Postgres. Una sola cuota se guarda
    // como null, que es lo mismo y es el comportamiento de siempre.
    if (credito.cuotas != null) {
      if (!Number.isInteger(credito.cuotas) || credito.cuotas < 2 || credito.cuotas > 36) {
        return rechazar("installments_invalid", "Las cuotas van de 2 a 36.");
      }
      if (credito.plazoDias == null) {
        return rechazar("installments_invalid", "Para pactar cuotas hace falta un plazo que repartir.");
      }
    }
    // Manual dates: the same rule the screen applies, and the term is the last one. Checked here
    // and not only by the database's CHECK so the shopkeeper reads a sentence.
    if (credito.cuotaDays != null) {
      const dias = credito.cuotaDays;
      const mal =
        credito.cuotas == null
          ? "Las fechas a mano son para un fiado en cuotas."
          : (cuotaDaysError(dias, credito.cuotas) ??
            (dias[dias.length - 1] !== credito.plazoDias ? "El plazo tiene que ser el de la última cuota." : null));
      if (mal) return rechazar("installments_invalid", mal);
    }
  }

  // ── LA ESCRITURA, Y SU ORDEN ────────────────────────────────────────
  //
  // CUATRO INSERCIONES QUE NO PUEDEN SER UNA TRANSACCIÓN desde el cliente de
  // Supabase. El orden está elegido por cuál es el estado a medias menos malo:
  //
  // 1. La venta, 2. sus líneas, 3. sus pagos -- las tres cuelgan de `sales` con
  //    `on delete cascade`, así que borrar la venta las borra todas. Eso
  //    convierte el fallo de cualquiera de ellas en algo que SÍ se puede
  //    deshacer a mano.
  // 4. El fiado del resto, que es lo único que no cuelga de la venta. Va al
  //    final porque si falla, se borra la venta y no queda nada; al revés —el
  //    fiado primero— un fallo dejaría una deuda sin los productos que la
  //    explican.
  //
  // Lo que NO se puede dejar pasar es lo contrario: una venta guardada con su
  // pago y sin el cargo del resto. Ahí el tendero perdería dinero en silencio,
  // porque la pantalla diría que todo salió bien.
  const { data: venta, error: errorVenta } = await supabase
    .from("sales")
    .insert({
      owner_id: ctx.ownerId,
      client_id: cliente.id,
      created_by: ctx.userId,
      note: entrada.nota?.trim() ? entrada.nota.trim().slice(0, 500) : null,
      // EL ENLACE CON EL PEDIDO VA EN EL INSERT, no en un `update` después.
      // Migración `158`: varias ventas pueden compartir pedido, una por
      // moneda, así que esta columna es la que de verdad los une. Puesta
      // aquí, una venta nacida de un pedido no puede existir ni un instante
      // sin decir de cuál -- que es justo el hueco por el que se pierde el
      // rastro cuando el `update` de después falla.
      catalog_order_id: entrada.pedidoId ?? null,
      ...(delAsistente
        ? { channel: "assistant", photos: fotosDeVenta.length ? fotosDeVenta.map((f) => ({ path: f.path, kind: f.kind })) : null }
        : {}),
    })
    .select("id")
    .single();
  if (errorVenta || !venta) {
    console.error("registrarVenta sales:", errorVenta?.message);
    return rechazar("db_error", "No pudimos guardar la venta. Vuelve a intentarlo.");
  }

  const deshacer = async (motivo: string, detalle: string | undefined) => {
    console.error(`registrarVenta ${motivo}:`, detalle);
    const { error } = ctx.isOwner
      ? await supabase.from("sales").delete().eq("id", venta.id).eq("owner_id", ctx.ownerId)
      : await undoAsServer(venta.id as string);
    // Si la compensación falla, queda una venta a medias. Se deja constancia con
    // su id, que es lo único que permite encontrarla después.
    if (error) console.error(`registrarVenta no pudo deshacer la venta ${venta.id}:`, error.message);
  };

  // THE COST OF THE DAY, read here and never taken from the browser (migration 194, owner's
  // decision of 2026-11-06). Its own query so that `COLUMNAS_PRODUCTO`, which feeds the
  // screens, keeps not knowing what a product cost.
  //
  // A FAILURE HERE DOES NOT STOP THE SALE. The worst a missing cost does is leave that line
  // on the old behaviour in Reportes; refusing would lose a sale over a secondary figure,
  // with the client standing at the counter.
  // bounded: the products on the lines of ONE sale.
  const { data: costos, error: errorCostos } = await supabase
    .from("products")
    .select("id, cost, cost_currency, supplier")
    .eq("owner_id", ctx.ownerId)
    .in("id", ids);
  if (errorCostos) console.error("registrarVenta costos:", errorCostos.message);
  const costoPorId = new Map(
    (costos ?? []).map((c) => [
      c.id as string,
      {
        costo: c.cost == null ? null : Number(c.cost),
        monedaCosto: (c.cost_currency as string | null) ?? null,
        // As written, and null when blank: migration 195.
        proveedor: ((c.supplier as string | null) ?? "").trim() || null,
      },
    ]),
  );
  const costoDeLinea = (productId: string | null, currency: string) => {
    const costo = productId ? costoPorId.get(productId) : undefined;
    return costo ? costoParaCongelar(costo, currency, rates, usdEur) : null;
  };

  // D75 and D76 (migration 303): a cost typed in the assistant's form is THIS sale's cost, the one
  // Reportes subtracts; the catalogue's is kept beside it when it differs. Commissions as typed.
  const costosDeLinea = (l: LineaResuelta) => {
    const catalogo = costoDeLinea(l.productId, l.currency);
    const tecleado = l.canal?.costo == null ? null : redondear(l.canal.costo, l.currency, usdEur);
    const comision = l.canal?.comision ? redondear(l.canal.comision, l.currency, usdEur) : null;
    return {
      unit_cost: tecleado ?? catalogo,
      ...(tecleado != null && catalogo !== tecleado ? { catalog_cost: catalogo } : {}),
      ...(l.catalogPrice != null ? { catalog_price: l.catalogPrice } : {}),
      ...(comision ? { commission: comision } : {}),
    };
  };
  const { data: lineasGuardadas, error: errorLineas } = await supabase.from("sale_lines").insert(
    lineasResueltas.map((l) => ({
      sale_id: venta.id,
      product_id: l.productId,
      name: l.name,
      quantity: l.quantity,
      unit_price: l.unitPrice,
      currency: l.currency,
      tier: l.tier,
      ...costosDeLinea(l),
      // CT-184 (migration 231): frozen, so an old sale shows that day's discount. Only sent when
      // the line carried a promotion, so a sale without one still saves where 231 has not run.
      ...(l.listPrice != null && l.promoPercent != null ? { list_price: l.listPrice, promo_percent: l.promoPercent } : {}),
      // V9: who he brought it from, said for this sale, wins over the product's usual supplier.
      supplier: l.canal?.proveedor?.trim() || ((l.productId ? costoPorId.get(l.productId)?.proveedor : null) ?? null),
      // Migration 271: the bolívares typed for a sale with no product. Only sent when there are
      // some, so every other sale still saves where 271 has not run.
      ...(l.entryBs != null ? { entry_currency: "VES", entry_amount: l.entryBs } : {}),
      // Migration 311: only sent when true, so every other sale still saves where 311 has not run.
      ...(l.canal?.deOtroLado ? { from_elsewhere: true } : {}),
    })),
  ).select("id, product_id");
  if (errorLineas) {
    await deshacer("sale_lines", errorLineas.message);
    return rechazar("db_error", "No pudimos guardar los productos de la venta. Vuelve a intentarlo.");
  }

  // V9 (D86, migration 311): «Le debo $40,00 a Leonardo». Saved with the sale or not at all: a sale
  // saved without the debt he said he owes would leave it written nowhere, and nothing would show it.
  // `sale_line_id` by position, checked against the product: a mismatch keeps the debt and drops
  // only the link to its line.
  const deudas = lineasResueltas.flatMap((l, i) => {
    if (!l.canal?.deuda || !l.canal.proveedor?.trim() || l.canal.costo == null) return [];
    const nombre = l.canal.proveedor.trim().slice(0, 80);
    const guardada = lineasGuardadas?.[i];
    return [
      {
        owner_id: ctx.ownerId,
        created_by: ctx.userId,
        sale_id: venta.id,
        sale_line_id: guardada && guardada.product_id === l.productId ? (guardada.id as string) : null,
        supplier_name: nombre,
        supplier_key: supplierKey(nombre) || nombre.toLowerCase(),
        product_name: l.name.slice(0, 200),
        currency: l.currency,
        amount: redondear(redondear(l.canal.costo, l.currency, usdEur) * l.quantity, l.currency, usdEur),
      },
    ];
  });
  if (deudas.length) {
    const { error: errorDeudas } = await supabase.from("supplier_payables").insert(deudas);
    if (errorDeudas) {
      await deshacer("supplier_payables", errorDeudas.message);
      return rechazar("db_error", "No pudimos guardar lo que le debes al proveedor. Vuelve a intentarlo.");
    }
  }

  if (pagosResueltos.length > 0) {
    const { error: errorPagos } = await supabase.from("sale_payments").insert(
      pagosResueltos.map((p) => ({
        sale_id: venta.id,
        currency: p.currency,
        amount: p.amount,
        entry_currency: p.entryCurrency,
        entry_amount: p.entryAmount,
        rate_used: p.rateUsed,
        photo_path: p.photoPath,
        description: p.description,
        payment_method: p.paymentMethod,
      })),
    );
    if (errorPagos) {
      await deshacer("sale_payments", errorPagos.message);
      return rechazar("db_error", "No pudimos guardar el pago. Vuelve a intentarlo.");
    }
  }

  const fiado: { currency: PriceCurrency; amount: number; movementId: string }[] = [];
  for (const resto of restos) {
    const credito = creditoPorMoneda.get(resto.currency);
    const snapshot = await resolveMovementRateSnapshot(
      supabase,
      ctx.ownerId,
      libroDeMoneda(resto.currency),
      credito?.usarPrevista === true,
    );
    if (!snapshot.ok) {
      await deshacer("tasa", snapshot.reason);
      return rechazar("rate_missing", snapshot.error);
    }
    const sello = snapshot.snapshot;

    const { data: movimiento, error: errorMovimiento } = await supabase
      .from("movements")
      .insert({
        client_id: cliente.id,
        created_by: ctx.userId,
        type: "charge",
        amount: resto.amount,
        currency: sello.currency,
        // ── LA DESCRIPCIÓN ES LO QUE EL TENDERO ESCRIBIÓ. SOLO ESO ─────
        //
        // Caía en los nombres de los productos cuando él no escribía nada, y
        // el dueño lo mandó quitar el 2026-10-22: *«en la descripción estás
        // poniendo los productos; si no escribió descripción déjala vacía con
        // un "-", si escribió agrégala allí pero si no, no»*.
        //
        // POR QUÉ ESTABA: era la única forma de que la fila del historial
        // dijera «Fiado · Casco» en vez de «Fiado» a secas. Pero rellenar un
        // campo del tendero con un dato que él no puso tiene un precio: la
        // ficha enseña «Descripción: Casco» como si lo hubiera escrito, y no
        // hay forma de distinguirlo de una descripción de verdad.
        //
        // LOS NOMBRES SIGUEN SALIENDO EN LA FILA, pero de donde viven: de
        // `sale_lines`. Las dos listas los resuelven desde ahí desde el mismo
        // día.
        //
        // LO YA GUARDADO NO SE TOCA. Un fiado anterior tiene el nombre del
        // producto metido en su `description` y ahí se queda: borrarlo
        // exigiría distinguir cuál fue escrito por el tendero y cuál copiado
        // de la venta, y esa diferencia no está guardada en ningún sitio. Así
        // que durante un tiempo convivirán fichas con descripción heredada y
        // fichas con «—». Es el precio de no borrar lo que no se puede
        // distinguir.
        description: credito?.description?.trim() ? credito.description.trim().slice(0, 500) : null,
        photo_path: credito?.photoPath ?? null,
        source: "manual",
        plazo_dias: credito?.plazoDias ?? null,
        cuotas: credito?.cuotas ?? null,
        // ONLY WHEN THERE ARE MANUAL DATES: the column is migration 257's, and leaving the key out
        // otherwise keeps every automatic fiado working on a database where 257 has not run.
        ...(credito?.cuotaDays != null && credito.cuotas != null ? { cuota_days: credito.cuotaDays } : {}),
        sale_id: venta.id,
        paid_with_credit: cubiertoConSaldo(resto),
        rate_mode_used: sello.rateModeUsed,
        exchange_rate_used: sello.exchangeRateUsed,
        official_bcv_rate_at_time: sello.officialBcvRateAtTime,
        entry_currency: sello.entryCurrency,
        entry_amount: sello.entryCurrency ? resto.amount : null,
        rate_usd_at_time: sello.rateUsdAtTime,
        rate_eur_at_time: sello.rateEurAtTime,
      })
      .select("id")
      .single();
    if (errorMovimiento || !movimiento) {
      // Se borran también los cargos que ya entraron en esta misma venta: un
      // fiado en dólares sin su hermano en euros es una deuda a medias, y el
      // tendero volvería a guardar la venta entera.
      // An employee's go with the sale: `undo_half_saved_sale` takes them too.
      if (ctx.isOwner) for (const hecho of fiado) await supabase.from("movements").delete().eq("id", hecho.movementId);
      await deshacer("movements", errorMovimiento?.message);
      return rechazar("db_error", "No pudimos guardar lo que queda fiado. Vuelve a intentarlo.");
    }
    fiado.push({ currency: resto.currency, amount: resto.amount, movementId: movimiento.id });
  }

  // ── EL PEDIDO APUNTA A SU PRIMERA VENTA ─────────────────────────────
  //
  // DESPUÉS de escribir la venta y no antes, y el orden importa: si esto
  // fuera primero y la venta fallara, el pedido apuntaría a una venta que no
  // existe.
  //
  // SOLO SI ESTÁ VACÍO. Desde la `158` un pedido puede dar varias ventas y
  // `sale_id` significa «la primera»; pisarlo con la segunda moneda borraría
  // el único dato que dice por dónde empezó. El enlace completo ya viaja en
  // `sales.catalog_order_id`, puesto en el insert de arriba.
  //
  // QUIÉN LO DA POR TERMINADO NO ES ESTA FUNCIÓN, y es deliberado: un pedido
  // está registrado cuando TODAS sus monedas tienen venta, y cuáles son sus
  // monedas depende de lo que «Editar» haya movido --que esta función no sabe
  // y no tiene por qué saber--. Lo sella `registrarPedidoComoVenta`, que sí
  // tiene delante las líneas y sus ediciones.
  //
  // UN FALLO AQUÍ NO TUMBA LA VENTA, que ya está escrita y es la que lleva el
  // dinero. Se escribe en el log para que se pueda arreglar a mano, que es lo
  // único peor que esto: que no se sepa.
  if (entrada.pedidoId) {
    const { error: errorSello } = ctx.isOwner
      ? await supabase
          .from("catalog_orders")
          .update({ sale_id: venta.id })
          .eq("id", entrada.pedidoId)
          .eq("owner_id", ctx.ownerId)
          .is("sale_id", null)
      : await createServiceClient().rpc("seal_catalog_order", {
          p_owner: ctx.ownerId,
          p_order: entrada.pedidoId,
          p_sale: venta.id,
        });
    if (errorSello) {
      console.error("registrarVenta sello del pedido:", errorSello.message, {
        pedidoId: entrada.pedidoId,
        saleId: venta.id,
      });
    }
    revalidatePath(`/productos/ordenes/${entrada.pedidoId}`);
    revalidatePath("/productos/ordenes");
  }

  revalidatePath("/dashboard");
  revalidatePath(`/clients/${cliente.id}`);

  // HOW MANY SALES AND FIADOS EACH BUSINESS RECORDS, IN WHAT FORM AND FOR HOW MUCH.
  // Owner's request of 2026-11-04: *«Todas las transacciones deben tener
  // eventos»*. It replaces `Movement Added`, lost with its dialog on 2026-10-24:
  // from then until this event, no sale reached Mixpanel at all.
  //
  // What it decides: with `Payment Recorded`, whether a business collects more
  // than it lends, and which businesses have stopped recording. Fiados are read
  // as `payment_form` = fiado, partial or mixed; there is no separate event,
  // because one sale can be both.
  //
  // ONCE PER SALE, HERE AND NOT ON THE SUCCESS SCREEN, which can be reloaded. An
  // order registers through this same action, so `origin` keeps the two apart.
  // Filed under the owner. Supabase stays the source of truth for money.
  const adeudado = new Map(
    restos.map((r) => [r.currency, redondear(r.amount - (usoDeSaldo.get(r.currency) ?? 0), r.currency, usdEur)] as const),
  );
  trackAs(
    a,
    "Sale Completed",
    {
      ...flujo,
      sale_id: venta.id,
      client_id: cliente.id,
      origin,
      payment_form: paymentForm({ totals: totales, collected: pagado, owed: adeudado }),
      client_kind: cliente.is_walk_in ? "walk_in" : "named",
      lines: lineasResueltas.length,
      units: lineasResueltas.reduce((suma, l) => suma + l.quantity, 0),
      // HOW MUCH IS SOLD WITHOUT REGISTERING A PRODUCT, since 2026-11-25. What it decides: if most
      // of a business' sales skip the product, its inventory and its profit describe a small part
      // of what it sells, and what to fix is how hard registering a product is.
      without_product: montosSinProducto.length > 0,
      currencies_count: totales.size,
      ...moneyProps("total", totales),
      ...moneyProps("collected", pagado),
      ...moneyProps("owed", adeudado),
      ...moneyProps("credit_used", usoDeSaldo),
      charges_count: fiado.length,
      used_credit: usoDeSaldo.size > 0,
      has_term: entrada.credito.some((c) => c.plazoDias != null),
      installments: Math.max(0, ...entrada.credito.map((c) => c.cuotas ?? 0)),
      from_elsewhere_lines: lineasResueltas.filter((l) => l.canal?.deOtroLado === true).length,
    },
  );

  // WHAT THE SHOP OWES ITS COLLEAGUES (MS-58, V16; owner's request of 2026-12-30: «Añade los
  // eventos de analíticas para deuda y para "Marcar pagado"»).
  // The question: how many businesses sell what a colleague passed them and stay owing for it, and
  // how much. What it decides: with `Supplier Debt Paid`, whether the «Le debes» list gets cleared.
  // If debts are recorded and seldom marked paid, the list goes stale and a reminder (or a «Por
  // pagar» in Reportes) is the next thing to build; if almost nobody records one, V9's question is
  // answered «Ya le pagué» and the debt screens are not where the effort goes. Set against
  // `Sale Completed`.`from_elsewhere_lines` for how often the colleague is paid on the spot.
  // Once per sale with a debt, after it is saved. Filed under the owner; the supplier's name never
  // travels (CLAUDE.md, what never goes to Mixpanel).
  if (deudas.length) {
    const porMoneda = new Map<string, number>();
    for (const d of deudas) porMoneda.set(d.currency, redondear((porMoneda.get(d.currency) ?? 0) + d.amount, d.currency, usdEur));
    trackAs(a, "Supplier Debt Recorded", {
      sale_id: venta.id,
      debts: deudas.length,
      suppliers: new Set(deudas.map((d) => d.supplier_key)).size,
      ...moneyProps("amount", porMoneda),
    });
  }

  return {
    ok: true,
    saleId: venta.id,
    cobrado: [...pagado].map(([currency, amount]) => ({ currency, amount })),
    fiado,
  };
}

// ===========================================================================
// EL RESUMEN DE UNA VENTA YA GUARDADA
// ===========================================================================

// ===========================================================================
// SETTING A CART ASIDE AS A LAYAWAY («Apartado» / «Plan separe», CT-186, frame 1)
//
// Same cart as a sale, same prices: the lines go through `resolverLineasDeVenta`, so a layaway
// and a sale built from the same products can never be charged differently. What differs is
// that nothing is sold yet: the money paid goes to `layaway_payments`, the stock is set aside
// (and added when it was not on the shelf, owner's decision of 2026-12-03), and nothing reaches
// `movements` until the layaway is delivered or cancelled.
//
// THE BROWSER SENDS DECISIONS, NOT FIGURES, wherever the server can work the figure out:
//   · the price of each line (never sent, as in a sale);
//   · the deadline as a number of days from the BUSINESS's today, so a 9 p.m. sale in Caracas
//     (already tomorrow in UTC) gets the date the shopkeeper read on the select;
//   · the installment calendar, computed here (`layawayInstallments`);
//   · the retention as a choice: «Devolver todo», a preset % of the total, or «Otro monto» per
//     currency. The % and the amount are both stored, and the one not chosen is computed here.
// What does travel is what only the shopkeeper knows: how much was paid today, and in what.
//
// A LAYAWAY BORN FROM A CATALOGUE ORDER (frame 14, 2026-12-04) comes through here too, with
// `pedidoId`: `registrarPedidoComoVenta` calls this for a currency the shopkeeper set aside. The
// order's sealed prices then apply exactly as in a sale of it, the order's promotion holds only
// through its catalogue-layaway channel (`catalogLayaway`, migration 238), and the layaway carries
// `catalog_order_id`. Sealing the
// order is the caller's job, as it is for a sale.
//
// NOT YET HERE, said so it is not assumed:
//   · the WhatsApp notices checkbox (stage 7, needs T1);
//   · a Mixpanel event: it goes through the `analytics-event` skill and its workbook.
// ===========================================================================

export type RetencionEntrada =
  | { tipo: "ninguna" }
  | { tipo: "porcentaje"; porcentaje: number }
  | {
      tipo: "montos";
      // One per currency of the layaway, in that currency or typed in bolívares.
      montos: { currency: PriceCurrency; amount?: number | null; entryCurrency?: "VES" | null; entryAmount?: number | null }[];
    };

export type ApartadoEntrada = {
  clientId: string;
  lineas: LineaDeVentaEntrada[];
  // The deadline, as days from the business's today. Frame 1: «45 días · hasta el 15 de enero».
  plazoDias: number;
  cuotas: number;
  retencion: RetencionEntrada;
  // Frame 1: «Abono inicial (opcional)», to ONE currency («Un abono va a una sola moneda»).
  abonoInicial?: PagoDeVentaEntrada | null;
  photoPath?: string | null;
  descripcion?: string | null;
  // Frame 14: the catalogue order this currency comes from. Only `registrarPedidoComoVenta`
  // sends it, after its own guards (discarded order, owner, the lines of this currency).
  pedidoId?: string;
  // The sale wizard's or the order's flow, so «Layaway Created» closes the same funnel attempt.
  analitica?: FlowInput;
  /**
   * V17 (MS-58): set aside from the assistant's chat, by the OWNER only, as a sale from it is
   * (`VentaEntrada.canal`). Then, and only then, a line may carry `canal.precio`: the price he typed
   * (owner's decision of 2026-12-30, «lo que escribió, alerta el precio original pero manda el que
   * escribió»). Nothing else of `canal` is taken here.
   */
  canal?: "assistant";
};

export type ResultadoApartado =
  | {
      ok: true;
      layawayId: string;
      transactionCode: string | null;
      deadline: string;
      totales: { currency: PriceCurrency; amount: number }[];
    }
  | { ok: false; error: string };

// What the database answers, in the shopkeeper's words. Anything else is a bug, and says so
// without leaking the raw text (the action is authenticated, but the message is read at the
// counter, not in a console).
const ERRORES_DEL_APARTADO: Record<string, string> = {
  sin_sesion: "Tu sesión se cerró. Vuelve a entrar y repite el apartado.",
  cuenta_pausada: MENSAJE_CUENTA_PAUSADA,
  cliente_no_valido: "Para apartar tienes que elegir o crear un cliente.",
  fecha_limite_no_valida: "Revisa la fecha límite.",
  productos_no_validos: "Agrega al menos un producto para apartar.",
  producto_de_otro_negocio: "Uno de los productos ya no está disponible.",
  falta_la_retencion: "Elige qué pasa si el cliente cancela.",
  retencion_no_valida: "Revisa lo que retienes si el cliente cancela.",
  cuotas_no_cuadran: "Las cuotas no suman lo que falta. Vuelve a intentarlo.",
  moneda_sin_productos: "Ese abono está en una moneda que este apartado no tiene.",
  abono_excede_lo_que_falta: "El abono inicial es mayor que el total en esa moneda.",
};

// The database's codes above, as the English codes Mixpanel groups «Layaway Rejected» by.
const MOTIVO_DEL_APARTADO: Record<string, LayawayRejectionReason> = {
  sin_sesion: "no_session",
  cuenta_pausada: "paused_account",
  cliente_no_valido: "client_invalid",
  fecha_limite_no_valida: "term_invalid",
  productos_no_validos: "empty_layaway",
  producto_de_otro_negocio: "lines_refused",
  falta_la_retencion: "retention_missing",
  retencion_no_valida: "retention_invalid",
  cuotas_no_cuadran: "installments_invalid",
  moneda_sin_productos: "currency_not_in_layaway",
  abono_excede_lo_que_falta: "exceeds_remaining",
};

export async function crearApartado(entrada: ApartadoEntrada): Promise<ResultadoApartado> {
  const a = await actionContext("layaways.create");
  if (!a.ok) return { ok: false, error: a.error };
  const { supabase, ctx } = a;
  const usdEur = await ownerUsdEurDecimals(supabase, ctx.ownerId);
  const flujo = flowContext(entrada.analitica);
  // The order registers through this same action (frame 14), so `origin` keeps the two apart; V17
  // adds the assistant's chat.
  const origin = entrada.pedidoId ? "catalog_order" : entrada.canal === "assistant" ? "assistant" : "wizard";
  // HOW OFTEN SETTING ASIDE IS REFUSED, AND WHY: the drop-off of the layaway funnel, told apart
  // from a shopkeeper who simply left. Same shape as «Sale Rejected». Filed under the owner.
  const fallo = (error: string, reason: LayawayRejectionReason): ResultadoApartado => {
    trackAs(a, "Layaway Rejected", { ...flujo, origin, reason });
    return { ok: false, error };
  };

  // Asked before writing, like every action that writes (see `registrarVenta`). The database
  // asks again (`owner_puede_escribir` inside `create_layaway`).
  if (!(await puedeEscribir(supabase, ctx.ownerId))) return fallo(MENSAJE_CUENTA_PAUSADA, "paused_account");

  // Same two questions as `registrarVenta`: an order is registered only with its own box, and the
  // photo has to be this business's, because the path comes from the browser.
  if (entrada.pedidoId && !can(ctx, "orders.register")) return { ok: false, error: notAllowed("orders.register") };
  const foto = entrada.photoPath?.trim() || null;
  if (foto && !foto.startsWith(`${ctx.ownerId}/`)) return { ok: false, error: "No pudimos guardar la foto." };

  // THE ASSISTANT'S DOOR (V17): a typed price, only from the owner's chat and never with an order.
  // Any other field of `canal` is refused: a layaway has no cost, commission or colleague of its own.
  const pideCanal = entrada.lineas.some((l) => l.canal != null);
  if ((pideCanal || entrada.canal != null) && (entrada.canal !== "assistant" || !ctx.isOwner || entrada.pedidoId)) {
    return { ok: false, error: "Este apartado no se puede registrar así." };
  }
  for (const l of entrada.lineas) {
    if (!l.canal) continue;
    const { precio, ...resto } = l.canal;
    if (Object.values(resto).some((x) => x != null && x !== false)) return { ok: false, error: "Este apartado no se puede registrar así." };
    if (precio != null && !(Number.isFinite(precio) && precio > 0 && precio <= 1e11)) return fallo("Revisa el precio del apartado.", "invalid_amount");
  }

  if (entrada.lineas.length === 0) return fallo(ERRORES_DEL_APARTADO.productos_no_validos, "empty_layaway");
  if (entrada.lineas.length > 60) return fallo("Son demasiados productos para un solo apartado.", "too_many_lines");

  // THE CUSTOMER, explicitly against the session's owner (CLAUDE.md), and never the walk-in
  // one: a layaway needs someone to give the money back to (frame 1b, «sin Mostrador»).
  const { data: cliente } = await supabase
    .from("clients")
    .select("id, is_walk_in")
    .eq("id", entrada.clientId)
    .eq("owner_id", ctx.ownerId)
    .is("trashed_at", null)
    .maybeSingle();
  if (!cliente || cliente.is_walk_in) return fallo(ERRORES_DEL_APARTADO.cliente_no_valido, "client_invalid");

  // THE DEADLINE, in the business's own day. Whole days, 1 to 365 like the fiado's «Otro».
  const plazo = Number(entrada.plazoDias);
  if (!Number.isInteger(plazo) || plazo < 1 || plazo > 365) return fallo(ERRORES_DEL_APARTADO.fecha_limite_no_valida, "term_invalid");
  const cuotas = Number(entrada.cuotas);
  // Never more installments than days: two on the same date would read as a mistake.
  if (!Number.isInteger(cuotas) || cuotas < 1 || cuotas > 36 || cuotas > plazo) {
    return fallo("Revisa las cuotas: no pueden ser más que los días del plazo.", "installments_invalid");
  }
  const { data: owner } = await supabase.from("owners").select("country").eq("id", ctx.ownerId).maybeSingle();
  const today = businessToday((owner?.country as string | null) ?? null);
  const deadline = addDays(today, plazo);

  const contexto = await contextoDeVenta(supabase, ctx.ownerId);
  if (!contexto.ok) return fallo(contexto.error, "context_unavailable");
  const { rates, monedasDelLibro } = contexto;

  // ── THE PRICES: the sale's own code ──
  const resueltas = await resolverLineasDeVenta(supabase, ctx.ownerId, {
    lineas: entrada.lineas,
    montosSinProducto: [],
    descripcionSinProducto: null,
    // With an order, the resolver reads its sealed prices and refuses a currency the order
    // already sold or set aside, the hard stop against a double tap.
    pedidoId: entrada.pedidoId,
    rates,
    monedasDelLibro,
  }, usdEur);
  if (!resueltas.ok) return fallo(resueltas.error.replace("la venta", "el apartado"), "lines_refused");
  const { lineas, ids } = resueltas;

  // V17: the price typed in the chat replaces the catalogue's for this layaway, and a promotion
  // goes with it (no struck price for a discount nobody gave), as `registrarVenta` does (D74).
  for (const l of lineas) {
    if (l.canal?.precio == null) continue;
    const precio = redondear(l.canal.precio, l.currency, usdEur);
    if (precio === l.unitPrice) continue;
    l.unitPrice = precio;
    l.listPrice = null;
    l.promoPercent = null;
  }

  // THE PROMOTION, THROUGH ITS LAYAWAY CHANNEL (migration 238): a line keeps its discount only
  // if the promotion reaches «Ventas en apartado»; otherwise it goes at its list price and
  // carries no promotion, so no screen draws a struck price that was not given. Unlike a sale
  // there is no de-contado / a-fiado question: the chip «Apartado» decides the mode.
  for (const l of lineas) {
    if (l.listPrice == null) continue;
    if (l.promoLayaway !== true) {
      l.unitPrice = l.listPrice;
      l.listPrice = null;
      l.promoPercent = null;
    }
  }

  const totales = new Map<PriceCurrency, number>();
  for (const l of lineas) totales.set(l.currency, redondear((totales.get(l.currency) ?? 0) + redondear(l.quantity * l.unitPrice, l.currency, usdEur), l.currency, usdEur));
  for (const [currency, total] of totales) {
    // A layaway of nothing has nothing to give back or to deliver: a cart of free items is
    // refused rather than stored as a promise of zero.
    if (!(total > 0)) return fallo(`El total en ${currency === "EUR" ? "euros" : currency === "COP" ? "pesos" : "dólares"} es cero.`, "zero_total");
  }

  // THE RATE FOR BOLÍVARES, sealed by the server like a sale's payment: «Aplicar tasa BCV
  // prevista» is a flag, never a figure from the browser.
  const tasaPara = async (currency: PriceCurrency, usarPrevista: boolean): Promise<number | null> => {
    if (!rates || (currency !== "USD" && currency !== "EUR")) return null;
    let tasa = currency === "USD" ? rates.usd : rates.eur;
    if (usarPrevista) {
      const sello = await resolveMovementRateSnapshot(supabase, ctx.ownerId, libroDeMoneda(currency), true);
      if (sello.ok && sello.snapshot.rateModeUsed === "BCV_PREVISTA" && sello.snapshot.exchangeRateUsed) {
        tasa = sello.snapshot.exchangeRateUsed;
      }
    }
    return tasa && tasa > 0 ? tasa : null;
  };

  // ── THE INITIAL PAYMENT: one currency, at most its total ──
  let abono: Record<string, unknown> | null = null;
  const pagado = new Map<PriceCurrency, number>();
  const inicial = entrada.abonoInicial;
  if (inicial && Number.isFinite(inicial.amount) && inicial.amount > 0) {
    if (!totales.has(inicial.currency)) return fallo(ERRORES_DEL_APARTADO.moneda_sin_productos, "currency_not_in_layaway");
    if (inicial.paymentMethod != null && !isMethodForBook(inicial.paymentMethod, inicial.currency)) return fallo("Elige el método de pago otra vez.", "payment_method_invalid");
    let rateUsed: number | null = null;
    if (inicial.entryCurrency === "VES") {
      if (!inicial.entryAmount || !Number.isFinite(inicial.entryAmount) || inicial.entryAmount <= 0) return fallo("Revisa el monto en bolívares.", "invalid_amount");
      rateUsed = await tasaPara(inicial.currency, inicial.usarPrevista === true);
      if (!rateUsed) return fallo("Ahora mismo no tenemos la tasa del BCV para convertir los bolívares.", "rate_missing");
    }
    const amount = redondear(inicial.amount, inicial.currency, usdEur);
    // The trigger refuses it too; asked here so the message names the case.
    if (amount - (totales.get(inicial.currency) ?? 0) > HOLGURA(inicial.currency)) return fallo(ERRORES_DEL_APARTADO.abono_excede_lo_que_falta, "exceeds_remaining");
    pagado.set(inicial.currency, amount);
    abono = {
      currency: inicial.currency,
      amount,
      // THE TYPED FIGURE, stored as typed (CLAUDE.md, «SIEMPRE MANDA EL MONTO QUE TECLEÓ EL
      // TENDERO»): bolívares as bolívares, a currency amount as itself.
      entry_currency: inicial.entryCurrency === "VES" ? "VES" : inicial.currency,
      entry_amount: inicial.entryCurrency === "VES" ? inicial.entryAmount : amount,
      rate_used: rateUsed,
      payment_method: inicial.paymentMethod ?? null,
      photo_path: null,
      description: null,
    };
  }

  // ── THE RETENTION, one per currency (migration 238, decision B: a % of the TOTAL) ──
  const retenciones: Record<string, unknown>[] = [];
  const r = entrada.retencion;
  if (!r || !["ninguna", "porcentaje", "montos"].includes(r.tipo)) return fallo(ERRORES_DEL_APARTADO.falta_la_retencion, "retention_missing");
  // A preset or a typed one («Otro porcentaje», 2026-12-11): whole, from 1 to 100. It was «one of
  // the presets» until then, when «Otro monto» was the way to agree anything else.
  if (r.tipo === "porcentaje" && !isRetentionPercent(r.porcentaje)) {
    return fallo(ERRORES_DEL_APARTADO.retencion_no_valida, "retention_invalid");
  }
  for (const [currency, total] of totales) {
    if (r.tipo === "ninguna") {
      retenciones.push({ currency, percent: 0, amount: 0, entry_currency: null, entry_amount: null, rate_used: null });
    } else if (r.tipo === "porcentaje") {
      // Exact, never rounded to cents (owner's decision of 2026-12-10, `retentionAmountOfPercent`).
      retenciones.push({ currency, percent: r.porcentaje, amount: retentionAmountOfPercent(total, r.porcentaje, currency), entry_currency: null, entry_amount: null, rate_used: null });
    } else {
      const m = r.montos.find((x) => x.currency === currency);
      if (!m) return fallo(ERRORES_DEL_APARTADO.falta_la_retencion, "retention_missing");
      let amount: number;
      let entry: { entry_currency: string | null; entry_amount: number | null; rate_used: number | null } = {
        entry_currency: null,
        entry_amount: null,
        rate_used: null,
      };
      if (m.entryCurrency === "VES") {
        if (!m.entryAmount || !Number.isFinite(m.entryAmount) || m.entryAmount < 0) return fallo(ERRORES_DEL_APARTADO.retencion_no_valida, "retention_invalid");
        const tasa = await tasaPara(currency, false);
        if (!tasa) return fallo("Ahora mismo no tenemos la tasa del BCV para convertir los bolívares.", "rate_missing");
        amount = redondear(m.entryAmount / tasa, currency, usdEur);
        entry = { entry_currency: "VES", entry_amount: m.entryAmount, rate_used: tasa };
      } else {
        amount = redondear(Number(m.amount), currency, usdEur);
      }
      if (!Number.isFinite(amount) || amount < 0) return fallo(ERRORES_DEL_APARTADO.retencion_no_valida, "retention_invalid");
      if (amount - total > HOLGURA(currency)) return fallo("Lo que retienes no puede pasar del total de esa moneda.", "retention_invalid");
      retenciones.push({ currency, percent: percentOfTotal(amount, total), amount, ...entry });
    }
  }
  if (r.tipo === "montos" && r.montos.length !== totales.size) return fallo(ERRORES_DEL_APARTADO.falta_la_retencion, "retention_missing");

  // ── THE CALENDAR: what is left per currency, in equal installments up to the deadline ──
  const falta: Record<string, number> = {};
  for (const [currency, total] of totales) falta[currency] = tidyMoney(total - (pagado.get(currency) ?? 0), currency);
  const calendario = layawayInstallments({ today, days: plazo, count: cuotas, remaining: falta });

  // ── THE COST OF THE DAY, frozen on the line (CLAUDE.md, «UNA CIFRA DEL PASADO…»): delivering
  // the layaway copies it to the sale line, so Reportes reads the cost of the day it was set
  // aside. A failure here does not stop the layaway, like a sale.
  // bounded: the products on the lines of ONE layaway.
  const { data: costos, error: errorCostos } = await supabase
    .from("products")
    .select("id, cost, cost_currency, supplier")
    .eq("owner_id", ctx.ownerId)
    .in("id", ids);
  if (errorCostos) console.error("crearApartado costos:", errorCostos.message);
  const costoPorId = new Map(
    (costos ?? []).map((c) => [
      c.id as string,
      {
        costo: c.cost == null ? null : Number(c.cost),
        monedaCosto: (c.cost_currency as string | null) ?? null,
        proveedor: ((c.supplier as string | null) ?? "").trim() || null,
      },
    ]),
  );

  const { data, error } = await supabase.rpc("create_layaway", {
    p_client_id: cliente.id,
    p_deadline: deadline,
    p_installments: cuotas,
    p_retentions: retenciones,
    p_description: entrada.descripcion?.trim() ? entrada.descripcion.trim().slice(0, 500) : null,
    p_photo_path: foto,
    // `create_layaway` checks again that the order is this owner's (`pedido_no_valido`).
    p_catalog_order_id: entrada.pedidoId ?? null,
    p_lines: lineas.map((l) => {
      const costo = l.productId ? costoPorId.get(l.productId) : undefined;
      return {
        product_id: l.productId,
        name: l.name,
        quantity: l.quantity,
        unit_price: l.unitPrice,
        currency: l.currency,
        tier: l.tier,
        list_price: l.listPrice ?? null,
        promo_percent: l.promoPercent ?? null,
        unit_cost: costo ? costoParaCongelar(costo, l.currency, rates, usdEur) : null,
        supplier: costo?.proveedor ?? null,
        catalog_order_item_id: l.orderItemId ?? null,
      };
    }),
    p_installment_rows: calendario,
    p_initial_payment: abono,
  });
  if (error) {
    if (error.message.includes("sin_permiso")) return { ok: false, error: NOT_ALLOWED_BY_DB };
    const codigo = Object.keys(ERRORES_DEL_APARTADO).find((k) => error.message.includes(k));
    if (!codigo) console.error("crearApartado create_layaway:", error.message);
    return fallo(
      codigo ? ERRORES_DEL_APARTADO[codigo] : "No pudimos guardar el apartado. Vuelve a intentarlo.",
      codigo ? (MOTIVO_DEL_APARTADO[codigo] ?? "db_error") : "db_error",
    );
  }
  const creado = (data as { layaway_id: string; transaction_code: string | null }[] | null)?.[0];
  if (!creado?.layaway_id) return fallo("No pudimos guardar el apartado. Vuelve a intentarlo.", "db_error");

  // HOW MUCH IS SET ASIDE, AND ON WHAT TERMS. The owner's request of 2026-11-04, «Todas las
  // transacciones deben tener eventos», applied to the layaway (CT-186). What it decides: next to
  // «Sale Completed», how much of a business's selling goes through a layaway; with its term,
  // installments and retention, which defaults of the form shopkeepers keep and which they change;
  // with «Layaway Delivered» and «Layaway Cancelled», how many layaways end in a sale. Once per
  // layaway, here and not on the success screen, which can be reloaded. Filed under the owner;
  // Supabase stays the source of truth for money.
  trackAs(
    a,
    "Layaway Created",
    {
      ...flujo,
      layaway_id: creado.layaway_id,
      client_id: cliente.id,
      origin,
      lines: lineas.length,
      units: lineas.reduce((t, l) => t + l.quantity, 0),
      currencies_count: totales.size,
      ...moneyProps("total", totales),
      ...moneyProps("initial_payment", pagado),
      has_initial_payment: pagado.size > 0,
      initial_payment_entry: abono ? String(abono.entry_currency) : null,
      term_days: plazo,
      installments: cuotas,
      retention: r.tipo === "ninguna" ? "none" : r.tipo === "porcentaje" ? "percent" : "amounts",
      retention_percent: r.tipo === "porcentaje" ? r.porcentaje : null,
    },
  );

  // T1, THE CLIENT'S PROOF OF THE AGREEMENT (CT-186, stage 7): after the response, like the
  // receipt of an abono, so the shopkeeper never waits on WhatsApp and a failed send never costs
  // the layaway. Whether it goes out at all -- consent, plan, the shopkeeper's switch -- is the
  // database's answer (`layaway_notice_target`, migration 243), not this action's.
  after(async () => {
    const r = await sendLayawayCreated(creado.layaway_id);
    if (r.estado === "fallido") console.error("[crearApartado] layaway_created:", r.error);
  });

  revalidatePath("/dashboard");
  revalidatePath(`/clients/${cliente.id}`);
  revalidatePath("/productos");
  return {
    ok: true,
    layawayId: creado.layaway_id,
    transactionCode: creado.transaction_code,
    deadline,
    totales: [...totales].map(([currency, amount]) => ({ currency, amount })),
  };
}

export type BloqueDelResumen = {
  currency: PriceCurrency;
  // THE DECIMALS THIS CURRENCY OF THE SALE IS WRITTEN WITH: the sale's own, never the business's of
  // today (`recordDecimals`). Per currency because an order in two currencies is two sales, and the
  // business can change the option between registering one and the other. The screen, the shared
  // picture and the text all read it from here.
  usdEur: UsdEurDecimals;
  // CT-184: `listTotal` and `promoPercent` when the line carried the promotion (migration 231).
  // `entryBs`: the bolívares typed for a sale with no product (migration 271).
  lineas: { name: string; quantity: number; total: number; listTotal?: number | null; promoPercent?: number | null; entryBs?: number | null }[];
  total: number;
  // Lo que el cliente entregó hoy en este libro.
  cobrado: number;
  // Lo que quedó debiendo de ESTA venta.
  debe: number;
  // THE BOLÍVARES OF `total` AND `cobrado`, «al día de la venta» (owner's request of
  // 2026-12-17). `typed` when the shopkeeper wrote that very figure in bolívares, which is shown
  // as typed; otherwise the amount at the rate the sale sealed. `null` when the sale sealed no
  // rate (a dollar sale before 2026-12-17, a Colombian business): no line, rather than today's.
  totalBs: { amount: number; typed: boolean } | null;
  cobradoBs: { amount: number; typed: boolean } | null;
  // What the client's saldo a favor covered of this sale. Read from the book
  // before the sale, so a plain fiado that absorbed a saldo says it too.
  saldoUsado: number;
  // Lo que ya debía ANTES de esta venta, en este mismo libro. `null` cuando no
  // hay cuenta que mirar: una venta de mostrador no es de nadie.
  deudaAntigua: number | null;
};

// QUIÉN SE LLEVÓ LA COMPRA, tal y como lo enseña la tarjeta «Datos del
// comprador» de los frames `1414:12447` y `1414:12570`. Ya formateado: el
// documento con sus puntos y el teléfono separado en operadora y número, que
// es como se comprueba de un vistazo.
//
// `null` ENTERO EN EL MOSTRADOR, y por eso es un objeto y no tres campos
// sueltos: una venta sin cliente no tiene estos datos a medias, no los tiene.
// Con tres campos nullables la pantalla tendría que decidir cuántos huecos
// hacen falta para no dibujar la tarjeta, y ahí es donde aparece una tarjeta
// con tres rayas.
export type CompradorDelResumen = {
  // EL ID VA DENTRO DEL COMPRADOR, y no suelto en `ResumenDeVenta`, porque el
  // botón «Ver ‹nombre›» tiene exactamente la misma condición que la tarjeta
  // «Datos del comprador»: existe cuando hay alguien a quien nombrar. En una
  // venta de mostrador `comprador` es `null` y las dos cosas desaparecen
  // juntas, sin que haya que acordarse de repetir la condición.
  id: string;
  nombre: string;
  documento: string;
  telefono: string;
};

export type ResumenDeVenta =
  | {
      ok: true;
      saleId: string;
      // Cuándo se hizo, ya formateada y en la zona del negocio. Ver dónde se
      // calcula, al final de `resumenDeVenta`.
      fecha: string;
      // EL CÓDIGO CORTO DE ESTA TRANSACCIÓN — migración `147`.
      //
      // Encargo del dueño el 2026-10-24, con dos capturas: *«Ni en las
      // pantallas de ¡Transacción registrada con éxito! ni en los png que se
      // comparten incluiste los códigos de transacción»*. El flujo del abono
      // ya lo llevaba desde el día anterior; el de una venta no, ni fiada ni
      // de contado, porque las dos terminan en esta misma pantalla.
      //
      // `null` CUANDO LA FILA ES ANTERIOR A LA MIGRACIÓN y nadie la rellenó.
      // La pantalla no dibuja nada en ese caso, igual que `CodigoDeTransaccion`:
      // un «Código: —» promete algo que buscar que ninguna búsqueda encuentra.
      codigo: string | null;
      comprador: CompradorDelResumen | null;
      bloques: BloqueDelResumen[];
      rates: BolivarRates | null;
    }
  | { ok: false; error: string };

// LO QUE LA VENTA DEJÓ, RECONSTRUIDO DESDE LA BASE Y NO DESDE LA PANTALLA.
//
// `registrarVenta` ya devuelve `cobrado` y `fiado`, así que el asistente
// podría pintar este resumen con lo que tiene en memoria y ahorrarse esta
// consulta. No se hace, por dos razones que no son de estilo:
//
//   · ESTA PANTALLA TIENE URL. El tendero puede recargarla, volver a ella o
//     compartirla con el teléfono en la mano media hora después; un resumen
//     que vive en el estado de React se queda en blanco en cuanto eso pasa.
//   · Y LO QUE SE ENSEÑA ES LO QUE SE GUARDÓ. Un resumen dibujado con las
//     cifras del navegador diría que todo salió bien aunque el servidor
//     hubiera redondeado distinto o topado un pago. Esta pantalla es lo que
//     el tendero le enseña a su cliente: tiene que salir del mismo sitio del
//     que sale su saldo.
export async function resumenDeVenta(saleId: string): Promise<ResumenDeVenta> {
  const a = await actionContext("member");
  if (!a.ok) return { ok: false, error: a.error };
  const { supabase, ctx } = a;
  const ajuste = await ownerUsdEurDecimals(supabase, ctx.ownerId);

  // LA VENTA SE COMPRUEBA CONTRA EL DUEÑO DE LA SESIÓN, explícitamente y no
  // solo por RLS -- la regla de `CLAUDE.md` para toda fila leída por un id que
  // llega del navegador. Aquí se leería la compra de un cliente de otro
  // negocio, con sus productos y su deuda.
  const { data: venta } = await supabase
    .from("sales")
    // `transaction_code` SALE DE AQUI, de la venta, y no de sus movimientos.
    // Es lo unico que funciona en una venta de contado: pagada entera no
    // escribe ni un movimiento (migracion `124`), asi que su codigo solo vive
    // en esta fila. Es la razon por la que la migracion `147` puso la columna
    // en `sales` ademas de en `movements`.
    .select("id, client_id, created_at, created_by, transaction_code, catalog_order_id, usd_eur_decimals")
    .eq("id", saleId)
    .eq("owner_id", ctx.ownerId)
    .is("deleted_at", null)
    .maybeSingle();
  // THE RECEIPT OF A SALE YOU MADE IS YOURS; anybody else's is a client's history (PL-52).
  const esSuya = venta?.created_by === ctx.userId;
  if (!venta || (!esSuya && !can(ctx, "clients.transactions"))) {
    return { ok: false, error: "No encontramos esa venta." };
  }
  const veSaldo = can(ctx, "clients.balance");

  // THE DECIMALS EACH SALE WAS MADE WITH (`sales.usd_eur_decimals`, migration 278). Until
  // 2026-12-18 this worked the past out with today's option: three sweets at $0,125 sold at two
  // decimals read «Total $0,38» that day and «Total $0,375 · Pago $0,380» once the business moved
  // to three, and its bolívares «al día de la venta» moved with it.
  const hechaCon = new Map<string, UsdEurDecimals>();
  const sellar = (id: string, sealed: number | null) => hechaCon.set(id, sealed == null ? ajuste : asUsdEurDecimals(sealed));
  sellar(venta.id as string, venta.usd_eur_decimals as number | null);

  // ── UN PEDIDO DE DOS MONEDAS SON DOS VENTAS, Y UNA SOLA COMPRA ──────
  //
  // Encargo del dueño el 2026-10-26, con la captura: *«en la pantalla de
  // "Transacción registrada con éxito" debe aparecer el registro de venta de
  // ambas monedas»*. Y su razón, que es la que manda: *«el registrar una
  // moneda primero que otra realmente es un pre-registro de venta, no el
  // registro de la venta como tal»*.
  //
  // QUÉ SE VEÍA ANTES: la pantalla leía UNA fila de `sales`, así que de un
  // pedido con dólares y euros enseñaba el bloque de una moneda y se callaba
  // el otro. El tendero acababa el flujo creyendo que había cobrado la mitad.
  //
  // SE AGRUPA POR `catalog_order_id` --migración `158`-- y no por cliente ni
  // por fecha: es la única columna que dice «estas ventas salieron del mismo
  // pedido». Una venta tecleada en el mostrador no lo tiene, así que no
  // arrastra nada y esta pantalla se comporta igual que siempre.
  //
  // FILTRADO POR `owner_id`, como la de arriba: el id llega de la URL y sus
  // hermanas se buscan por una columna que ese id eligió.
  const idsDeLaCompra = [venta.id as string];
  let fechaMasTemprana = venta.created_at as string;
  if (venta.catalog_order_id) {
    const { data: hermanas } = await supabase
      .from("sales")
      .select("id, created_at, usd_eur_decimals")
      .eq("catalog_order_id", venta.catalog_order_id)
      .eq("owner_id", ctx.ownerId)
      .is("deleted_at", null);
    for (const h of hermanas ?? []) {
      sellar(h.id as string, h.usd_eur_decimals as number | null);
      if ((h.id as string) !== venta.id) idsDeLaCompra.push(h.id as string);
      if ((h.created_at as string) < fechaMasTemprana) {
        fechaMasTemprana = h.created_at as string;
      }
    }
  }

  const [{ data: lineas }, { data: pagos }, { data: cliente }, contexto] = await Promise.all([
    // bounded: the lines of ONE purchase.
    supabase
      .from("sale_lines")
      .select("sale_id, name, quantity, unit_price, currency, list_price, promo_percent")
      .in("sale_id", idsDeLaCompra),
    // bounded: the payments of ONE purchase.
    supabase
      .from("sale_payments")
      .select("currency, amount, entry_currency, entry_amount, rate_used")
      .in("sale_id", idsDeLaCompra),
    supabase
      .from("clients")
      // `id` LO LLEVA EL COMPRADOR desde el 2026-10-19, para el botón «Ver
      // ‹nombre›» del resumen. Sale de aquí y no del navegador: la página ya
      // comprobó que la venta es del dueño de la sesión, así que este id es el
      // del cliente de ESA venta y no uno que alguien pueda cambiar en la URL.
      .select("id, name, document_id, document_type, whatsapp, is_walk_in")
      .eq("id", venta.client_id)
      .maybeSingle(),
    contextoDeVenta(supabase, ctx.ownerId),
  ]);

  // LO QUE DEBÍA ANTES, Y «ANTES» ES UNA FECHA, no «el saldo de hoy menos esta
  // venta». La resta parece equivalente y solo lo es en el instante justo
  // después de guardar: el día que el tendero vuelva a abrir este enlace —o
  // simplemente registre un abono y use el botón de atrás— el saldo ya no es
  // el mismo y la resta empieza a inventar una cifra que nunca existió.
  //
  // Con la fecha, «Deuda antigua» es un hecho histórico y dice lo mismo hoy
  // que dentro de un año, que es lo que una pantalla compartible necesita.
  //
  // `sale_id` se descarta además de la fecha: los cargos de esta venta se
  // escriben inmediatamente después de la fila de `sales` y dos marcas de
  // tiempo iguales harían que su propia deuda se contara como antigua.
  //
  // Y DESDE EL 2026-10-26, «ANTES» ES LA FECHA DE LA PRIMERA DE LAS DOS
  // VENTAS, no la de la que se abrió. Las dos se escriben con segundos de
  // diferencia: con la fecha de la segunda, los cargos de la PRIMERA caen
  // dentro del «antes» y la pantalla contaría como deuda antigua una deuda
  // que acaba de crear ella misma. Por eso se excluyen además TODAS las
  // ventas de la compra, no solo la de la URL.
  const { data: previos } = venta.client_id
    ? await supabase
        .from("movements")
        .select("type, amount, currency, sale_id")
        .eq("client_id", venta.client_id)
        .is("deleted_at", null)
        .lte("created_at", fechaMasTemprana)
    : { data: [] };

  const deudaPrevia = new Map<PriceCurrency, number>();
  for (const m of previos ?? []) {
    if (m.sale_id && idsDeLaCompra.includes(m.sale_id as string)) continue;
    // `currency` nulo es el libro de un negocio colombiano, que es una
    // respuesta y no una ausencia -- el mismo criterio que `libroDeMoneda`.
    const libro = (m.currency ?? "COP") as PriceCurrency;
    const signo = m.type === "charge" ? 1 : -1;
    deudaPrevia.set(libro, (deudaPrevia.get(libro) ?? 0) + signo * Number(m.amount));
  }

  const totales = new Map<PriceCurrency, number>();
  const sumas = new Map<PriceCurrency, Map<string, number>>();
  // THE BOLÍVARES TYPED FOR A SALE WITH NO PRODUCT (migration 271), read apart from the lines:
  // before 271 runs this query fails on its own and the summary keeps every line. Such a sale has
  // exactly one line per currency, so the figure belongs to the line of its currency.
  // bounded: the lines of ONE purchase.
  const { data: tecleados } = await supabase
    .from("sale_lines")
    .select("currency, entry_amount")
    .in("sale_id", idsDeLaCompra)
    .eq("entry_currency", "VES");
  const bsPorMoneda = new Map<PriceCurrency, number>();
  for (const t of tecleados ?? []) {
    const n = Number(t.entry_amount);
    if (Number.isFinite(n) && n > 0) bsPorMoneda.set(t.currency as PriceCurrency, n);
  }
  const lineasPorMoneda = new Map<PriceCurrency, number>();
  for (const l of lineas ?? []) {
    const c = l.currency as PriceCurrency;
    lineasPorMoneda.set(c, (lineasPorMoneda.get(c) ?? 0) + 1);
  }

  const porMoneda = new Map<
    PriceCurrency,
    { name: string; quantity: number; total: number; listTotal?: number | null; promoPercent?: number | null; entryBs?: number | null }[]
  >();
  for (const l of lineas ?? []) {
    const moneda = l.currency as PriceCurrency;
    const suya = l.sale_id as string;
    const usdEur = hechaCon.get(suya) ?? ajuste;
    const total = redondear(Number(l.quantity) * Number(l.unit_price), moneda, usdEur);
    porMoneda.set(moneda, [
      ...(porMoneda.get(moneda) ?? []),
      {
        name: l.name as string,
        quantity: Number(l.quantity),
        total,
        ...(l.promo_percent != null && l.list_price != null
          ? { listTotal: redondear(Number(l.quantity) * Number(l.list_price), moneda, usdEur), promoPercent: Number(l.promo_percent) }
          : {}),
        ...(bsPorMoneda.has(moneda) && lineasPorMoneda.get(moneda) === 1 ? { entryBs: bsPorMoneda.get(moneda) } : {}),
      },
    ]);
    // THE SUM IS ROUNDED ONCE, AT THE END, as `registrarVenta` charged it. Adding lines already
    // rounded, three sweets at $0,125 on three lines read $0,39 for a sale charged at $0,38.
    // Once PER SALE, because each one was charged on its own, with its own decimals.
    const suma = sumas.get(moneda) ?? new Map<string, number>();
    suma.set(suya, (suma.get(suya) ?? 0) + Number(l.quantity) * Number(l.unit_price));
    sumas.set(moneda, suma);
  }
  for (const [moneda, suma] of sumas) {
    let t = 0;
    for (const [id, n] of suma) t = tidyMoney(t + redondear(n, moneda, hechaCon.get(id) ?? ajuste), moneda);
    totales.set(moneda, t);
  }

  const cobrados = new Map<PriceCurrency, number>();
  for (const p of pagos ?? []) {
    const moneda = p.currency as PriceCurrency;
    cobrados.set(moneda, tidyMoney((cobrados.get(moneda) ?? 0) + Number(p.amount), moneda));
  }

  // ── THE RATE THE SALE SEALED, per currency ──────────────────────────
  //
  // A payment's own rate first (every currency payment seals one since 2026-12-17), then the
  // rate the sale's fiado sealed, for a sale that took no payment in that currency. Never
  // today's: this screen can be reopened next month, and its bolívares must still say what the
  // sale was worth that day (CLAUDE.md, «UNA CIFRA DEL PASADO NO SE CALCULA CON DATOS DE HOY»).
  const tasaSellada = new Map<PriceCurrency, number>();
  for (const p of pagos ?? []) {
    const c = p.currency as PriceCurrency;
    if (!tasaSellada.has(c) && p.rate_used != null && Number(p.rate_used) > 0) tasaSellada.set(c, Number(p.rate_used));
  }
  // bounded: the charges of ONE purchase.
  const { data: cargosDeLaVenta } = await supabase
    .from("movements")
    .select("currency, exchange_rate_used")
    .in("sale_id", idsDeLaCompra)
    .not("exchange_rate_used", "is", null);
  for (const m of cargosDeLaVenta ?? []) {
    const c = m.currency as PriceCurrency;
    if (!tasaSellada.has(c) && Number(m.exchange_rate_used) > 0) tasaSellada.set(c, Number(m.exchange_rate_used));
  }
  // The payments of a currency count as typed only when EVERY one of them was typed in
  // bolívares: with one in bolívares and one in dollars, no typed figure describes the sum.
  const bsCobradoTecleado = (currency: PriceCurrency): number | null => {
    const deEsa = (pagos ?? []).filter((p) => p.currency === currency);
    if (deEsa.length === 0 || !deEsa.every((p) => p.entry_currency === "VES" && p.entry_amount != null)) return null;
    return roundBs(deEsa.reduce((s, p) => s + Number(p.entry_amount), 0));
  };
  const enBsDeLaVenta = (
    currency: PriceCurrency,
    amount: number,
    tecleado: number | null,
  ): { amount: number; typed: boolean } | null => {
    if (amount <= 0) return null;
    if (tecleado != null) return { amount: tecleado, typed: true };
    const tasa = tasaSellada.get(currency);
    return tasa ? { amount: roundBs(amount * tasa), typed: false } : null;
  };

  // EL ORDEN ES EL DEL FRAME —dólares, euros, pesos—, no el de llegada de las
  // filas: dos ventas con los mismos libros tienen que enseñar sus tarjetas en
  // el mismo orden, o el tendero las compara mal.
  const ORDEN: PriceCurrency[] = ["USD", "EUR", "COP"];
  const monedas = ORDEN.filter((c) => totales.has(c) || cobrados.has(c));

  const esMostrador = cliente?.is_walk_in === true;
  const bloques: BloqueDelResumen[] = monedas.map((currency) => {
    const total = totales.get(currency) ?? 0;
    const cobrado = cobrados.get(currency) ?? 0;
    const sinCobrar = tidyMoney(Math.max(0, total - cobrado), currency);
    const ventasDeEsta = [...(sumas.get(currency)?.keys() ?? [])].map((id) => hechaCon.get(id) ?? ajuste);
    const hecha: UsdEurDecimals = ventasDeEsta.length === 0 ? hechaCon.get(venta.id as string)! : ventasDeEsta.includes(3) ? 3 : 2;
    const saldoUsado = esMostrador
      ? 0
      : floorMoney(Math.min(Math.max(0, -(deudaPrevia.get(currency) ?? 0)), sinCobrar), currency, hecha);
    const debe = tidyMoney(sinCobrar - saldoUsado, currency);
    return {
      currency,
      usdEur: recordDecimals(
        hecha,
        ajuste,
        (lineas ?? []).filter((l) => l.currency === currency).map((l) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unit_price) })),
      ),
      lineas: porMoneda.get(currency) ?? [],
      total,
      cobrado,
      debe,
      totalBs: enBsDeLaVenta(
        currency,
        total,
        bsPorMoneda.has(currency) && lineasPorMoneda.get(currency) === 1 ? bsPorMoneda.get(currency)! : null,
      ),
      cobradoBs: enBsDeLaVenta(currency, cobrado, bsCobradoTecleado(currency)),
      saldoUsado,
      // Una deuda previa negativa es un cliente con saldo a favor. Se enseña
      // como cero y no en negativo: la fila dice «Deuda antigua», y un número
      // rojo con signo menos debajo de esa palabra se lee al revés de lo que
      // significa.
      // What he owed from before is his balance, with its own permission.
      deudaAntigua: esMostrador || !veSaldo ? null : tidyMoney(Math.max(0, deudaPrevia.get(currency) ?? 0), currency),
    };
  });

  // ── CUÁNDO SE HIZO LA VENTA ──────────────────────────────────────────
  //
  // Encargo del dueño el 2026-10-22: la pantalla de éxito y el PNG que se
  // comparte desde ella no llevaban fecha.
  //
  // SE FORMATEA AQUÍ, EN EL SERVIDOR, Y EN LA ZONA DEL NEGOCIO, por la misma
  // razón que el documento dos líneas más abajo —lo leen la pantalla y el
  // canvas— y por una más que solo aplica a una fecha: `Intl` sin zona usa la
  // de quien ejecuta. En el servidor eso es UTC, así que una venta de las
  // nueve de la noche en Caracas saldría fechada al día siguiente.
  //
  // EL PAÍS SALE DE `monedasDelLibro` y no de otra consulta: un negocio
  // colombiano tiene un solo libro y es COP. `contextoDeVenta` ya resolvió el
  // país para saberlo, y volver a preguntarlo sería una lectura más para un
  // dato que ya está aquí.
  const esColombiano = contexto.ok && contexto.monedasDelLibro[0] === "COP";

  return {
    ok: true,
    saleId: venta.id,
    fecha: formatReceiptDateTime(venta.created_at as string, esColombiano ? "CO" : "VE"),
    codigo: (venta.transaction_code as string | null) ?? null,
    // SE FORMATEA AQUÍ Y NO EN CADA PANTALLA. Esto lo leen dos sitios —la
    // pantalla y el canvas de la imagen— y un documento con puntos en una y
    // sin ellos en la otra es la misma venta contando dos cosas distintas.
    //
    // `formatDocumentId` ya devuelve «—» cuando no hay, que es la regla de
    // `DESIGN-SYSTEM.md`: la fila se queda y el hueco se ve, en vez de que un
    // dato que falta desaparezca sin dejar rastro.
    comprador:
      esMostrador || !cliente
        ? null
        : {
            id: cliente.id as string,
            nombre: cliente.name as string,
            documento: formatDocumentId(
              (cliente.document_id as string | null) ?? null,
              (cliente.document_type as string | null) ?? null,
            ),
            telefono: cliente.whatsapp ? telefonoLegible(cliente.whatsapp as string) : "—",
          },
    bloques,
    rates: contexto.ok ? contexto.rates : null,
  };
}

// ===========================================================================
// RESTAURAR UNA VENTA ELIMINADA QUE NO DEJÓ MOVIMIENTOS
// ===========================================================================
//
// CT-105, owner's request of 2026-12-10: «Ajústalo para que notifique», for a cash sale deleted
// without a word in the bell. Its notice (`sale_deletions`, migration 252) carries «Restaurar», and
// this is what that button runs. A sale that left a fiado comes back through `restoreMovement`.
//
// WHAT COMES BACK. The sale, which is one update: its lines and payments were never deleted. The
// stock is taken off the shelf again by the trigger of migration 163, clamped at zero. If the sale
// came from an order, the order is sealed again, the half that `restoreMovement` explains: without
// it the order would read «pendiente» with its sale alive and could be charged twice.
//
// WHAT REFUSES IT, mirroring `restoreMovement`: a paused account, a client deleted or in the trash,
// and an order registered again in the meantime (`ventaChocaConElPedido`).
export async function restaurarVenta(
  avisoId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const a = await actionContext("transactions.delete");
  if (!a.ok) return { ok: false, error: a.error };
  const { supabase, ctx } = a;

  const rechazar = (reason: RestoreRejectionReason, error: string) => {
    trackAs(a, "Transaction Restore Rejected", { reason });
    return { ok: false as const, error };
  };

  if (!(await puedeEscribir(supabase, ctx.ownerId))) return rechazar("paused_account", MENSAJE_CUENTA_PAUSADA);

  // OWNERSHIP IN CODE, not only RLS: `avisoId` comes from the browser.
  const { data: aviso } = await supabase
    .from("sale_deletions")
    .select("id, sale_id, restored_at")
    .eq("id", avisoId)
    .eq("owner_id", ctx.ownerId)
    .maybeSingle();
  if (!aviso) return rechazar("not_found", "No encontramos esa venta eliminada.");

  const { data: venta } = await supabase
    .from("sales")
    .select("id, client_id, catalog_order_id, deleted_at, clients!inner(trashed_at, deleted_at)")
    .eq("id", aviso.sale_id as string)
    .eq("owner_id", ctx.ownerId)
    .maybeSingle();
  if (!venta) return rechazar("not_found", "No encontramos esa venta eliminada.");

  // A SECOND TAP, or a restore from another tab: the sale is already alive. The notice is closed
  // and the answer is success, because what the shopkeeper asked for is true.
  if (aviso.restored_at || !venta.deleted_at) {
    await supabase
      .from("sale_deletions")
      .update({ restored_at: new Date().toISOString() })
      .eq("id", avisoId)
      .is("restored_at", null);
    return { ok: true };
  }

  const cliente = venta.clients as unknown as { trashed_at: string | null; deleted_at: string | null };
  if (cliente.deleted_at) {
    return rechazar("client_deleted", "Ese cliente se eliminó, así que esta venta no se puede restaurar.");
  }
  if (cliente.trashed_at) {
    return rechazar(
      "client_trashed",
      "Este cliente está en la papelera. Restáuralo primero y vuelve a restaurar esta venta.",
    );
  }

  if (
    venta.catalog_order_id &&
    (await ventaChocaConElPedido(supabase, venta.id as string, venta.catalog_order_id as string))
  ) {
    return rechazar(
      "order_registered_again",
      "Ese pedido ya se volvió a registrar, así que esta venta no se puede restaurar.",
    );
  }

  // A FILTER THAT MATCHES NOTHING IS NOT A SUCCESS: `.select` says how many rows came back.
  const { data: revividas, error: errorVenta } = await supabase
    .from("sales")
    .update({ deleted_at: null })
    .eq("id", venta.id as string)
    .eq("owner_id", ctx.ownerId)
    .not("deleted_at", "is", null)
    .select("id");
  if (errorVenta) return rechazar("db_error", mensajeDeError("restaurar la venta", errorVenta, "restaurarVenta"));
  if (!revividas || revividas.length === 0) {
    return rechazar("db_error", "No pudimos restaurar esa venta. Inténtalo de nuevo.");
  }

  if (venta.catalog_order_id) {
    // The order's seal is not a table an employee writes; see `undoAsServer` in `registrarVenta`.
    await recalcularSelloDelPedido(supabase, venta.catalog_order_id as string, ctx.isOwner ? undefined : { ownerId: ctx.ownerId, server: createServiceClient() });
    revalidatePath(`/productos/ordenes/${venta.catalog_order_id}`);
    revalidatePath("/productos/ordenes");
  }

  await supabase
    .from("sale_deletions")
    .update({ restored_at: new Date().toISOString() })
    .eq("id", avisoId)
    .is("restored_at", null);

  revalidatePath("/dashboard");
  revalidatePath(`/clients/${venta.client_id}`);

  // BUSINESS QUESTION (CT-105, 2026-12-11): «¿Los tenderos restauran las ventas de contado que
  // eliminan?». Paired with `Sale Deleted` where `charges_deleted = 0`: if almost none come back,
  // deleting is deliberate and the notice is mainly an audit trail (the reason it exists for
  // employees, PL-52); if many come back, deleting by mistake is common and the delete
  // confirmation needs to slow the shopkeeper down. Filed under the owner.
  trackAs(
    a,
    "Sale Restored",
    {
      sale_id: venta.id as string,
      client_id: venta.client_id as string,
      from_order: Boolean(venta.catalog_order_id),
      source: "notification",
    },
  );
  return { ok: true };
}

// ===========================================================================
// ELIMINAR UNA VENTA
// ===========================================================================
//
// Encargo del dueño el 2026-10-20, al pedir el «⋮» del detalle de una venta de
// contado: *«Agreguemos de una vez "⋮" en el detalle de la venta para
// eliminarla»*.
//
// NO EXISTÍA NINGÚN CAMINO QUE BORRARA UNA VENTA. El único `delete` sobre
// `sales` en todo el repo era el rollback interno de cuando falla el registro.
// El dinero cobrado de contado no tenía ficha ni forma de deshacerse.
//
// ===========================================================================
// BORRA LA VENTA ENTERA, NO LA PARTE DE UNA MONEDA, Y ESO ES DELIBERADO
//
// El menú vive en la pantalla de UNA moneda, así que la tentación es borrar
// solo esa parte. No se puede, y la razón es de datos:
//
//   · Quitar los pagos de una moneda y dejar sus líneas deja una venta que
//     `registrarVenta` nunca habría guardado: productos vendidos, nada
//     cobrado y ningún cargo que lo represente.
//   · Quitar las dos cosas sería un borrado DURO: `sale_lines` y
//     `sale_payments` no tienen `deleted_at`, así que no habría vuelta atrás.
//     Todo lo demás de esta app se borra en blando y se puede restaurar.
//
// Así que «Eliminar venta» borra la venta y los fiados que nacieron de ella.
// La confirmación lo dice con sus cifras: lo que no se puede evitar es que el
// tendero no sepa lo que se lleva por delante.
//
// POR ESO SE LLAMA DISTINTO QUE EL DEL FIADO. «Eliminar transacción», en la
// ficha de un fiado, sigue borrando SOLO ese movimiento. Dos alcances, dos
// nombres; no es una inconsistencia, es la distinción dicha en voz alta.
//
// THAT LAST PARAGRAPH STOPPED BEING TRUE ON 2026-12-19, by the owner's decision
// («Arréglalo»): a fiado born in a sale now goes with its sale, from its own
// detail too. Deleting only the debt left the client at zero while the day's
// close still counted the sale and the units never came back to the shelf, with
// no row anywhere to undo it from. «Eliminar transacción» is now what a fiado
// WITHOUT a sale says (an old debt, a notebook import), and a layaway's delivery.
//
// `withPayments`: the abonos that point at its fiados, asked with the same words
// and the same default (they stay) as the owner's decision of 2026-10-23, written
// in `deleteMovement`. Each keeps its own notice, and comes back on its own.
export async function eliminarVenta(
  saleId: string,
  options?: { withPayments?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const a = await actionContext("transactions.delete");
  if (!a.ok) return { ok: false, error: a.error };
  const { supabase, ctx } = a;

  const rechazar = (reason: DeleteRejectionReason, error: string) => {
    trackAs(a, "Transaction Delete Rejected", { target: "sale", reason });
    return { ok: false as const, error };
  };

  if (!(await puedeEscribir(supabase, ctx.ownerId))) return rechazar("paused_account", MENSAJE_CUENTA_PAUSADA);

  // LA PROPIEDAD, EN CÓDIGO. `sales` lleva `owner_id` directo y aun así se
  // compara aquí: es la regla de `CLAUDE.md` para toda fila que se toca por un
  // id que llega del navegador.
  const { data: venta } = await supabase
    .from("sales")
    // `catalog_order_id` SE PIDE AQUÍ PORQUE EL PEDIDO HAY QUE DESSELLARLO.
    // Ver abajo, al final de la función: `PR-F7`.
    .select("id, owner_id, client_id, catalog_order_id")
    .eq("id", saleId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!venta || venta.owner_id !== ctx.ownerId) {
    return rechazar("not_found", "No encontramos esa venta.");
  }

  // A SALE WITH A LIVE RETURN STAYS until the return goes. Deleting it gives
  // back `stock_taken` whole (migration 163), so returned units would land on
  // the shelf twice. The database refuses too (185); this is the sentence.
  const { count: devoluciones } = await supabase
    .from("sale_returns")
    .select("id", { count: "exact", head: true })
    .eq("sale_id", saleId)
    .is("deleted_at", null);
  if ((devoluciones ?? 0) > 0) {
    return rechazar("has_returns", "Esta venta tiene devoluciones. Elimínalas primero.");
  }

  // AND ITS FIADOS, which may have received money from another return (188). The
  // database refuses that too, with no sentence to show.
  const { data: susCargos } = await supabase
    .from("movements")
    .select("id")
    .eq("sale_id", saleId)
    .eq("type", "charge")
    .is("deleted_at", null);
  if ((susCargos ?? []).length > 0) {
    const { count: recibidas } = await supabase
      .from("movements")
      .select("id", { count: "exact", head: true })
      .in("applies_to_movement_id", (susCargos ?? []).map((c) => c.id as string))
      .eq("type", "return")
      .is("deleted_at", null);
    if ((recibidas ?? 0) > 0) {
      return rechazar("has_returns", "Esta venta tiene devoluciones. Elimínalas primero.");
    }
  }

  // Los movimientos que nacieron de ella, para borrarlos con ella y para
  // dejar su rastro restaurable.
  const { data: movimientos } = await supabase
    .from("movements")
    .select("id, client_id")
    .eq("sale_id", saleId)
    .is("deleted_at", null);

  const ahora = new Date().toISOString();
  // FOR AN EMPLOYEE THE NOTICE IS WRITTEN BY THE DATABASE (migration 280, D12), as the rows go:
  // he has no right to write it, or to skip it. Here it would only be written twice.
  const avisaLaBase = !ctx.isOwner;

  // ═══════════════════════════════════════════════════════════════════════
  // THE MOVEMENTS GO FIRST AND THE SALE LAST, AND EVERY FAILURE RETURNS.
  //
  // Both halves of that sentence are the fix for `CT-122`, found reading this
  // function during the launch-A regression on 2026-10-21. It had the sale
  // deleted first, a `continue` when a movement failed, and `ok: true` at the
  // end whatever happened -- so a single failed update left the customer owing
  // money for a sale that no longer appeared anywhere, and the screen said it
  // had worked.
  //
  // WHY THE ORDER MATTERS AND NOT JUST THE RETURN. Any failure here leaves a
  // half-done state; what the order decides is WHICH half, and whether the
  // owner can try again:
  //
  //   · Sale first (the old way): a failed movement leaves the sale gone from
  //     the list and the debt alive. There is nothing left to tap, so the
  //     retry is impossible and the money stays wrong.
  //   · Movements first (this way): a failure leaves the sale still listed,
  //     so «Eliminar venta» is right there to press again -- and the second
  //     run skips what it already deleted, because the query above filters on
  //     `deleted_at is null`. It converges.
  //
  // The control that made this a finding rather than an opinion is
  // `deleteMovement` in `dashboard/actions.ts`: it has been in production for
  // months doing this for a single transaction, and it returns an error both
  // when the delete fails and when the recalc does. This now matches it.
  // ═══════════════════════════════════════════════════════════════════════

  // THE ABONOS BEFORE ANYTHING, for the reason `deleteMovement` gives: if they
  // fail, the sale is still whole and «Eliminar venta» can be tapped again.
  // `client_id` explicit because the pointer is a loose key to `movements`.
  let paymentsDeleted: { id: string; transaction_code: string | null }[] = [];
  if (options?.withPayments && (susCargos ?? []).length > 0) {
    const { data: directed, error } = await supabase
      .from("movements")
      .update({ deleted_at: ahora })
      .in("applies_to_movement_id", (susCargos ?? []).map((c) => c.id as string))
      .eq("client_id", venta.client_id)
      .eq("type", "payment")
      .is("deleted_at", null)
      .select("id, transaction_code");
    if (error) {
      return rechazar("db_error", mensajeDeError("eliminar los abonos", error, "eliminarVenta"));
    }
    // ONE NOTICE PER ABONO, not per line: one abono split over the two fiados of
    // this sale went in one act, and `restoreMovement` brings its lines back
    // together by code and instant.
    const seen = new Set<string>();
    paymentsDeleted = ((directed ?? []) as typeof paymentsDeleted).filter((d) => {
      const key = d.transaction_code ?? d.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (paymentsDeleted.length > 0 && !avisaLaBase) {
      const { error: noticeError } = await supabase.from("movement_deletions").insert(
        paymentsDeleted.map((d) => ({ movement_id: d.id, owner_id: ctx.ownerId, client_id: venta.client_id })),
      );
      if (noticeError) console.error("[venta] aviso de los abonos eliminados:", noticeError.message);
    }
  }

  for (const m of movimientos ?? []) {
    const { error } = await supabase
      .from("movements")
      .update({ deleted_at: ahora })
      .eq("id", m.id);
    if (error) {
      return rechazar("db_error", mensajeDeError("eliminar la venta", error, "eliminarVenta"));
    }
    // EL RASTRO QUE HACE QUE SE PUEDA RESTAURAR. Es la misma tabla que usa
    // `deleteMovement`, así que el fiado sale en la misma notificación de
    // siempre y `restoreMovement` lo devuelve — y con él la venta, porque esa
    // función revive también la venta de la que nació.
    //
    // THIS ONE DOES NOT RETURN, and that is the one deliberate exception. The
    // movement is already deleted and the ledger is already right; what is
    // missing is only the notification offering to undo it. Failing the whole
    // action here would tell the owner the sale was not deleted when it was,
    // which is the very lie this fix exists to remove.
    if (avisaLaBase) continue;
    const { error: errorAviso } = await supabase.from("movement_deletions").insert({
      movement_id: m.id,
      owner_id: ctx.ownerId,
      client_id: m.client_id,
    });
    if (errorAviso) console.error("[venta] aviso de borrado:", errorAviso.message);
  }

  const { error: errorVenta } = await supabase
    .from("sales")
    .update({ deleted_at: ahora })
    .eq("id", saleId)
    .eq("owner_id", ctx.ownerId);

  if (errorVenta) {
    return rechazar("db_error", mensajeDeError("eliminar la venta", errorVenta, "eliminarVenta"));
  }

  // A SALE THAT LEFT NO MOVEMENT LEAVES ITS OWN NOTICE (CT-105, migration 252). Owner's request of
  // 2026-12-10, «Ajústalo para que notifique». Before this, deleting a cash sale left nothing in the
  // bell and nothing to restore it from. A sale WITH movements is already noticed above, one row per
  // movement, and that notice revives the sale; writing this one too would show the deletion twice.
  //
  // AFTER the sale update, because the table's insert policy only accepts a sale that is already
  // deleted. And it does not fail the action, for the same reason as `movement_deletions` above: the
  // sale is gone and the books are right; only the way back would be missing.
  let avisoGuardado = avisaLaBase;
  if (!avisaLaBase && (movimientos ?? []).length === 0) {
    const { error: errorAvisoVenta } = await supabase.from("sale_deletions").insert({
      sale_id: saleId,
      owner_id: ctx.ownerId,
      client_id: venta.client_id,
    });
    if (errorAvisoVenta) console.error("[venta] aviso de venta eliminada:", errorAvisoVenta.message);
    else avisoGuardado = true;
  }

  // UN RECÁLCULO FALLIDO TAMBIÉN DEVUELVE ERROR. Si esto no corre, el saldo
  // del cliente sigue contando lo que acaba de borrarse: la pantalla diría
  // que la venta se eliminó y el cliente seguiría debiendo por ella. Es el
  // mismo descuadre silencioso de más arriba, entrando por otra puerta.
  const { error: errorRecalc } = await supabase.rpc("recalc_client_running_balance", {
    p_client_id: venta.client_id,
  });
  if (errorRecalc) {
    return rechazar("db_error", mensajeDeError("recalcular el saldo", errorRecalc, "recalc"));
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SI ESTA VENTA NACIÓ DE UN PEDIDO, EL PEDIDO VUELVE A ESTAR PENDIENTE
  //
  // `PR-F7`, medido en dev el 2026-10-26. Esta función hacía tres cosas bien
  // --borraba los movimientos, borraba la venta, recalculaba el saldo-- y NO
  // SABÍA QUE EXISTÍAN LOS PEDIDOS. Así que el pedido se quedaba sellado como
  // «Registrado», apuntando a una venta borrada, y el flujo se negaba a volver
  // a entrar: el cliente quedaba con «Todavía no hay transacciones
  // registradas» y el pedido afirmando lo contrario, sin un solo aviso.
  //
  // LO QUE COSTABA: el tendero que borra una venta mal hecha para repetirla
  // descubre que el pedido ya no le deja, y tiene que apuntarla a mano --SIN
  // los precios sellados que el cliente vio en el catálogo--. O sea que puede
  // cobrarle un precio distinto al que el cliente aceptó.
  //
  // SE RECALCULA, NO SE «DESSELLA». Un pedido de dos monedas tiene DOS ventas:
  // borrar la de dólares tiene que dejar pendientes los dólares y NADA más.
  // Eso solo se sabe volviendo a preguntar, que es lo que hace esa función.
  //
  // VA DESPUÉS DEL RECÁLCULO DEL SALDO Y NO FALLA LA ACCIÓN. El borrado ya
  // ocurrió y es lo que el tendero pidió; si esto no corriera, lo que queda es
  // el estado viejo del pedido, que es exactamente el defecto de antes. Se
  // registra en el log para poder encontrarlo, no se convierte en un error que
  // le haga creer que la venta sigue ahí.
  if (venta.catalog_order_id) {
    await recalcularSelloDelPedido(supabase, venta.catalog_order_id as string, ctx.isOwner ? undefined : { ownerId: ctx.ownerId, server: createServiceClient() });
    revalidatePath(`/productos/ordenes/${venta.catalog_order_id}`);
    revalidatePath("/productos/ordenes");
  }

  revalidatePath("/dashboard");
  revalidatePath(`/clients/${venta.client_id}`);

  // HOW MANY SALES ARE DELETED, and how many of those cannot come back. Since CT-105 (2026-12-11)
  // a sale with no fiado leaves its own notice, so `restorable` is false only when that notice
  // failed to save: it now measures a fault, not a missing feature. Filed under the owner.
  const cuantos = (movimientos ?? []).length;
  trackAs(
    a,
    "Sale Deleted",
    {
      sale_id: saleId,
      client_id: venta.client_id as string,
      charges_deleted: cuantos,
      payments_deleted: paymentsDeleted.length,
      from_order: Boolean(venta.catalog_order_id),
      restorable: cuantos > 0 || avisoGuardado,
    },
  );
  return { ok: true };
}
