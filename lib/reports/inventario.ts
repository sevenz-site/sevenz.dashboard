import { roundMoney, type UsdEurDecimals } from "@/lib/money/decimals";
import { cargarDevoluciones, lineasDevueltas, rankingDeDevueltos } from "@/lib/reports/devoluciones";
import type { createClient } from "@/lib/supabase/server";
import { readAllByIds, readAllPages } from "@/lib/supabase/read-all";
import type { Rango } from "@/lib/reports/rango";
import type { BolivarRates, CostCurrency, PriceCurrency } from "@/lib/products/price";
import { margenesPorMoneda, type MargenDeMoneda } from "@/lib/products/margin-price";
import {
  cuentasPorProducto,
  esMonedaConocida,
  monedaPrincipal,
  type CostoDeProducto,
  type Dinero,
  type LineaVendida,
} from "@/lib/reports/ganancia";

// ═══════════════════════════════════════════════════════════════════════
// LOS DATOS DE LA PESTAÑA «INVENTARIO» — frame `1667:19321`
//
// Tres bloques, en el orden del frame: «Métricas del inventario», «Margen por
// producto» y «Más vendidos».
//
// ───────────────────────────────────────────────────────────────────────
// LO QUE HIZO FALTA ANTES DE QUE ESTA PANTALLA PUDIERA EXISTIR
//
// La migración `163`, del 2026-10-27. Hasta ella `products.stock_opening` era
// el asiento de apertura --lo que el tendero tecleó el día que creó el
// producto-- y nada lo mantenía, así que «Productos disponibles» habría
// descrito el catálogo del día de su alta, no la estantería de hoy.
//
// Decisión del dueño ese día, preguntada con el caso delante: *«Actualicemos
// para que la cantidad de productos se descuenta con cada venta y sacamos la
// data de allí»*. Desde esa migración cada venta la descuenta y cada borrado
// la devuelve, así que la cifra es de hoy.
//
// ───────────────────────────────────────────────────────────────────────
// «PRODUCTOS DISPONIBLES» CUENTA PRODUCTOS, NO UNIDADES. Y no es un matiz.
//
// El frame dibuja `1.245`, que parece una suma de unidades. **Sumarlas sería
// el mismo error que sumar dólares con euros**, que esta app no ha hecho
// nunca: `products.unit` es libre --kilos, docenas, sacos, unidades-- así que
// «1.245» sería tres kilos de harina más dos docenas de huevos más un saco de
// arroz, y ese número no significa nada.
//
// Así que las tres tarjetas cuentan REFERENCIAS, que es además lo que dice la
// tercera por su nombre: «Referencias agotadas».
//
// ───────────────────────────────────────────────────────────────────────
// LOS QUE NO TIENEN CANTIDAD CONTADA NO SE ESCONDEN
//
// Es el borde que hace mentir a esta pantalla si se calla. Medido en dev el
// 2026-10-27: de 21 productos vivos, **solo el 52% tiene cantidad escrita**.
// Un negocio con 11 contados y 10 sin contar vería «Disponibles: 11» y lo
// leería como su catálogo entero.
//
// No son una cuarta tarjeta --el frame dibuja tres-- pero sí una línea debajo
// que dice cuántos quedan fuera de la cuenta. Sin ella, tres cifras correctas
// componen una respuesta falsa.
// ═══════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════
// LAS FÓRMULAS DE «INVENTARIO», UNA POR UNA
//
// Encargo del dueño el 2026-10-29, para poder auditarlas sin leer el archivo
// entero. Dice lo que el código HACE.
//
//   El umbral es `owners.low_stock_threshold` (5 por defecto), y el tendero
//   lo cambia en la propia pantalla.
//
//   Productos disponibles     productos vivos con cantidad > 0
//   Por agotarse              0 < cantidad <= umbral  -> SUBCONJUNTO del
//                             anterior: el mismo producto cuenta en las dos
//                             tarjetas, así que NO se suman entre sí
//   Referencias agotadas      cantidad === 0
//   (sin cantidad anotada)    cantidad NULL -> NO cuenta en ninguna de las
//                             tres. Es el aviso «N productos no tienen
//                             cantidad». Un NULL no es un cero: ver la
//                             migración 163.
//
//   «$X en mercancía» (Disponibles)
//     Σ costo × cantidad de todo lo que tiene existencias, agrupado por
//     `cost_currency`, enseñando la moneda mayor. Solo cuenta lo que tiene
//     costo escrito -- un producto sin costo no suma nada aunque tenga
//     existencias, que es por qué la cifra puede parecer corta.
//   «$X en mercancía» (Por agotarse)
//     Lo mismo, restringido a 0 < cantidad <= umbral.
//   Referencias agotadas
//     SIN cifra de dinero, a propósito: con cantidad cero, cualquier valor
//     de ese inventario es cero.
//
//   Ventas proyectadas (only in the «Descargar» spreadsheet since 2026-12-09,
//   when the owner removed its cards from the «Productos disponibles» sheet)
//     Σ price_retail × cantidad, por la moneda BASE del precio. Es decir, lo
//     que entraría si se vendiera todo lo que hay -- la definición que el
//     dueño dio por su cuenta el 2026-10-29: *«número de productos en
//     inventario × precio de venta»*.
//
//     VA EN SU PROPIA FILA DE TARJETAS, separada del capital, y eso es una
//     decisión suya del mismo día. El capital se agrupa por la moneda del
//     COSTO y la proyección por la del PRECIO, y no tienen por qué coincidir:
//     su alicate cuesta en dólares y se vende en euros, así que emparejarlas
//     dejaba la tarjeta de dólares diciendo «—» con €17,52 sin enseñar.
//     En filas separadas cada cifra sale en su moneda y ninguna se pierde.
//
//   Dinero en inventario (first card of «Métricas del inventario», 2026-12-09)
//     Per product with stock: cost × units, in the cost's currency -- the
//     same sum as «Capital en inventario», shown for every currency that has
//     any. Estimated profit: that amount × the margin written on the sheet.
//     Not the period's: today's stock at today's cost. See `DineroDeProducto`.
//
//   Margen por producto
//     `products.margin_retail_pct` -- EL PORCENTAJE QUE EL TENDERO ESCRIBIÓ,
//     no uno calculado de las ventas. Es el único que existe para un producto
//     que aún no se ha vendido. Top 6, de mayor a menor.
//
//   Más vendidos
//     Σ `sale_lines.quantity` por producto, de las ventas del rango. Top 6.
//     UNIDADES, no dinero.
//
//   «N productos de este ranking ya no están en tu catálogo»
//     Los ids del tramo dibujado que no están entre los productos vivos --o
//     sea, los que están en la papelera--.
//
//   Total vendido (hojas de Por agotarse y Agotadas)
//     Σ unit_price × quantity de las líneas de ESOS productos, por la moneda
//     de la línea.
//
//   «$X de ganancia» (en las tarjetas de producto de las hojas)
//     Σ (unit_price − costo convertido a la moneda de la línea) × quantity,
//     enseñado en la moneda donde más vendió. La conversión y sus tres casos
//     de `null` están en `lib/reports/ganancia.ts`.
// ═══════════════════════════════════════════════════════════════════════

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

// ═══════════════════════════════════════════════════════════════════════
// LOS PRODUCTOS QUE UN AVISO NOMBRA
//
// Hasta el 2026-10-28 los avisos solo decían CUÁNTOS eran. El dueño pidió ese
// dia que su «Ver productos» abriera una hoja con las tarjetas: *«debe mostrar
// sheet de respectiva alerta con los cards de los productos mencionados»*.
//
// Un aviso que dice «6 productos no tienen costo» y no dice CUÁLES obliga a
// salir al catálogo y cotejar de memoria -- que es el mismo fallo que
// `order-client-card.tsx` ya documenta: *«mandaba al tendero FUERA del flujo,
// a cotejar de memoria»*.
export type ProductoEnAviso = {
  id: string;
  nombre: string;
  fotoPath: string | null;
  unidad: string | null;
  precio: number | null;
  moneda: string | null;
};

// ═══════════════════════════════════════════════════════════════════════
// UNA FILA DE LAS HOJAS DE LAS TRES TARJETAS
//
// Frames `1673:22429` (Productos disponibles), `1748:14380` (Por agotarse) y
// `1673:22895` (Referencias agotadas). Encargo del dueño el 2026-10-28:
// *«les falta el botón "Ver más", al seleccionar esos botones deben abrir
// sheet con los productos acordes a cada card»*.
//
// Las tres dibujan la misma tarjeta: foto de 48, nombre, la línea de la
// ganancia con su bandera, y un chip que cambia --«Disponible: 000» en verde,
// «Agotado» en rojo-- más la flecha a la ficha.
export type ProductoDeHoja = {
  id: string;
  nombre: string;
  fotoPath: string | null;
  /**
   * The «Más devueltos» sheet: units that came back. With it the row says that
   * instead of its profit, which is not what this list is about.
   */
  devueltas?: number;
  /** Its `unit`, for that line. */
  unidad?: string | null;
  /** In the bin: its page would answer 404, so the row does not link there. */
  sinFicha?: boolean;
  /**
   * The «Dinero en inventario» sheet: what the stock on the shelf cost, and the
   * profit its written margin would leave. With it the row says that instead of
   * the period's profit. See `DineroDeProducto`.
   */
  enInventario?: DineroDeProducto;
  /**
   * Existencias vivas, o `null` si el tendero no las ha anotado.
   *
   * NO SE APLANA A CERO, y es la misma regla que la migración `163` dejó
   * escrita para la columna: un 0 pinta el producto en rojo y «No
   * disponible» en el catálogo del cliente, y «no lo he contado» no es «no
   * me queda». En las tres hojas de Inventario nunca es `null` --sus cubos
   * excluyen lo no contado-- pero la de un proveedor trae TODOS sus
   * productos, los contados y los que no.
   *
   * Salió al probarlo en dev el 2026-10-28: cuatro productos sin cantidad
   * anotada aparecían como «Agotado» en la hoja de «Sin proveedor».
   */
  cantidad: number | null;
  /**
   * Lo que dejó en el periodo, en la moneda en la que más se vendió.
   *
   * `null` cuando no se puede calcular --sin costo escrito, costo en moneda
   * «Otra», o sin tasa para cruzarlas--. Se dibuja «—», nunca 0: ver la
   * cabecera de `ganancia.ts`.
   */
  ganancia: Dinero | null;
};

// ═══════════════════════════════════════════════════════════════════════
// «DINERO EN INVENTARIO» — owner's request of 2026-12-09, no frame
//
// *«El tab de inventario en reportes debe mostrar el monto total de dinero en
// inventario (dólares y eur), al abrir el card debe mostrar en componente sheet
// el monto por producto sumando la cantidad por producto, ejemplo: 5 zapatos
// costo 10USD = 50 USD, ganancia estimada XX»*.
//
// The decisions he took that day, asked with a named case:
//
//   · Monto = cost × units left, in the COST's currency. It is the same sum as
//     `capitalPorMoneda` (the «$X en mercancía» chip and the «Capital en
//     inventario» line of «Descargar»), computed in the same loop, so they can
//     never disagree. The Disponibles sheet showed it too until the owner took
//     it out the same day, as a duplicate of this card.
//   · Ganancia estimada = monto × `margin_retail_pct` / 100, «igual que margen
//     por producto». The margin is on cost (`suggestedPrice` in
//     `lib/products/price.ts`), so this is exactly (price − cost) × units when
//     the price was typed in the cost's currency, and it stays in that currency
//     (his rule of 2026-11-16). No margin written -> `null`, drawn «—», never 0.
//   · Only the currencies that hold stock: «Solo las que tienen mercancía».
//   · A product with stock and no cost goes at the END of the sheet, marked as
//     not adding to the total. Hiding it would leave a total that does not match
//     the shelf with nothing saying why.
//
// IT IS TODAY'S FIGURE, NOT THE PERIOD'S. Stock and cost are what the product
// sheet says now; the date filter at the top does not move it, and the card
// says so. That is correct by the «UNA CIFRA DEL PASADO» table in CLAUDE.md:
// this speaks of what there is today.
export type DineroDeProducto = {
  /** Units left. Never `null` here: products nobody counted are not in this list. */
  cantidad: number;
  unidad: string | null;
  /** Cost of one unit, in its own currency. `null` = no cost written. */
  costoUnitario: Dinero | null;
  /** `costoUnitario × cantidad`. `null` with no cost. */
  monto: Dinero | null;
  /** The margin written on the product sheet, in %. */
  margenPct: number | null;
  /** `monto × margenPct / 100`, same currency. `null` with no cost or no margin. */
  ganancia: Dinero | null;
};

export type ProductoDeMargen = {
  id: string;
  nombre: string;
  /**
   * The margin the bar is drawn and sorted by: the one in the cost's currency (owner's choice of
   * 2026-12-10), or the stored `margin_retail_pct` when no typed price gives one.
   */
  margenPct: number;
  /**
   * One margin per typed retail price, cost's currency first (`margenesPorMoneda`). With two or
   * more, the legend reads «400% en $ · 450% en €»: owner's request of 2026-12-10, «en reportes
   * también deben mostrarse ambas monedas». Empty when it falls back to the stored figure.
   */
  margenes: MargenDeMoneda[];
};

export type ProductoVendido = {
  id: string;
  nombre: string;
  /** Unidades vendidas en el rango. Su `unit` propio, nunca sumadas entre sí. */
  unidades: number;
  unidad: string | null;
};

/** Cuántos productos dibuja «Más devueltos». Es un top 5 por encargo del dueño. */
const EN_MAS_DEVUELTOS = 5;

export type Inventario = {
  /** Cuántas unidades quedan para que algo cuente como «por agotarse». */
  umbral: number;
  /** Referencias con cantidad mayor que el umbral. */
  disponibles: number;
  /** Referencias con cantidad entre 1 y el umbral. */
  porAgotarse: number;
  /** Referencias con cantidad exactamente 0. */
  agotadas: number;
  /** Referencias SIN cantidad contada. No entran en ninguna de las tres. */
  sinContar: number;
  totalProductos: number;
  /**
   * Lo que cuesta la mercancía que hay en la estantería, en la moneda con más
   * dinero dentro.
   *
   * UNA SOLA MONEDA Y NO UNA SUMA, por la misma razón de siempre: el costo de
   * un producto se guarda en su propia moneda y esta app no suma monedas. Es
   * el mismo criterio que `dineroPorAtender` ya usa para los pedidos.
   *
   * `null` cuando ningún producto con existencias tiene costo escrito, que
   * hoy es la mitad del catálogo.
   */
  capital: { currency: string; amount: number } | null;
  /** Igual, pero solo de lo que está por agotarse. */
  capitalPorAgotarse: { currency: string; amount: number } | null;
  /**
   * Cuántos productos vivos NO tienen costo escrito.
   *
   * TODOS, no solo los que tienen existencias. Cambió el 2026-10-28 con el
   * frame `1786:15280`, cuyo texto dice la consecuencia: *«Deben tener ese
   * dato para poder monitorear el margen»*. Y el margen aplica a cualquier
   * producto -- tenga existencias o no, se haya vendido o no--, así que
   * contar solo los que tienen stock daría un número más pequeño que la
   * frase que lo acompaña.
   */
  sinCosto: number;
  /**
   * En cuántas monedas distintas hay mercancía.
   *
   * SE DEVUELVE PARA PODER DECIRLO. `capital` enseña solo la moneda con más
   * dinero dentro --sumarlas está prohibido en esta app-- y callar que hay
   * otras convierte una cifra correcta en una impresión falsa: el tendero lee
   * «$35.070» como todo su inventario. Es el mismo problema que los productos
   * sin cantidad contada, resuelto igual: con una línea debajo.
   */
  monedasConMercancia: number;
  margen: ProductoDeMargen[];
  masVendidos: ProductoVendido[];
  /** Same shape, counting what came back in the range. */
  masDevueltos: ProductoVendido[];
  /** Cuántas líneas vendidas en el rango no apuntan a un producto del catálogo. */
  lineasSueltas: number;
  /** Los que no tienen cantidad anotada, para la hoja de su aviso. */
  sinContarLista: ProductoEnAviso[];
  /** Los que no tienen costo anotado, para la hoja de su aviso. */
  sinCostoLista: ProductoEnAviso[];
  /**
   * Los del ranking de «Más vendidos» que YA NO ESTÁN en el catálogo.
   *
   * Son productos en la papelera: conservan su id, así que sus ventas siguen
   * contando y aparecen en el ranking, pero no están en la lista de productos
   * vivos. Hasta hoy la pantalla los dibujaba como «Producto borrado» sin
   * decir por qué.
   */
  fueraDelCatalogo: ProductoEnAviso[];

  // ── LO QUE ENSEÑAN LAS TRES HOJAS ───────────────────────────────────
  /** Los productos de cada tarjeta, en el orden en que la lista los pinta. */
  disponiblesLista: ProductoDeHoja[];
  porAgotarseLista: ProductoDeHoja[];
  agotadasLista: ProductoDeHoja[];
  /**
   * Capital en inventario, TODAS las monedas.
   *
   * La tarjeta de la pestaña enseña solo la mayor --sumar monedas está
   * prohibido en esta app-- pero en una hoja hay sitio para las dos tarjetas
   * que el frame dibuja, una por moneda. Es la misma cifra, desglosada.
   */
  capitalPorMoneda: Dinero[];
  /** Lo que daría vender al detal lo que hay en la estantería, por moneda. */
  ventasProyectadas: Dinero[];
  /**
   * «Dinero en inventario» card and sheet header: `capitalPorMoneda`, the same
   * figures, with the currencies the app knows first. See
   * `monedasConocidasPrimero`.
   */
  dineroEnInventario: Dinero[];
  /**
   * «Dinero en inventario»: every product with stock, with what it cost and its
   * estimated profit. Costed ones first (biggest currency, then biggest amount),
   * uncosted ones last by name. See `DineroDeProducto`.
   */
  dineroEnInventarioLista: ProductoDeHoja[];
  /**
   * Estimated profit of the whole shelf, per cost currency. Only products with
   * both cost and margin add to it.
   */
  gananciaEstimadaPorMoneda: Dinero[];
  /**
   * Products with stock and a cost but no margin written, per cost currency:
   * their profit is «—» and they are missing from that currency's estimate.
   * PER CURRENCY because the note goes on that currency's card only; a single
   * count put «1 producto sin margen» under the euros for a dollar product.
   */
  sinMargenPorMoneda: Record<string, number>;
  /** «Total vendido» en el periodo de los de cada tarjeta, por moneda. */
  vendidoPorAgotarse: Dinero[];
  vendidoAgotadas: Dinero[];
  /**
   * Los productos con margen escrito, para la hoja de «Margen por producto»
   * (frame `1746:14845`). TODOS, no el tramo que el gráfico dibuja.
   */
  margenLista: ProductoDeHoja[];
  /**
   * Lo vendido en el rango, para la hoja de «Más vendidos» (frame
   * `1747:14327`). TODOS, y en el mismo orden que el gráfico: por unidades.
   *
   * INCLUYE LOS QUE YA NO ESTÁN EN EL CATÁLOGO, con su nombre resuelto. Un
   * producto en la papelera conserva sus ventas, y esconderlas haría que la
   * lista no cuadrara con el gráfico de al lado.
   */
  masVendidosLista: ProductoDeHoja[];
  /** All of them, in the chart's order, for the «Más devueltos» sheet. */
  masDevueltosLista: ProductoDeHoja[];
};

/** Cuántos productos caben en un gráfico de barras de 312px sin que sea una reja. */
const EN_EL_GRAFICO = 6;

export async function cargarInventario({
  supabase,
  ownerId,
  rango,
  rates,
  productId = null,
}: {
  supabase: SupabaseServerClient;
  ownerId: string;
  rango: Rango;
  /**
   * Acota TODO el apartado a un producto, igual que `?cliente=` acota
   * Facturación. Decisión del dueño el 2026-10-29 al pedir el buscador.
   *
   * CON UNO ELEGIDO LAS TRES TARJETAS DICEN 1 Y 0, y es lo que un filtro de
   * uno significa: son un recuento de productos. La pantalla lo explica con
   * su línea «Mostrando solo X».
   */
  productId?: string | null;
  /**
   * Las tasas del día, para poder restar un costo en dólares de una venta en
   * euros. `null` en un negocio colombiano o con el BCV sin responder: la
   * ganancia de las líneas cruzadas queda en `null` y se dibuja «—».
   */
  rates: BolivarRates | null;
}, usdEur: UsdEurDecimals): Promise<Inventario> {
  // EL FILTRO SE APLICA A LA CONSULTA, no al pintar: así todo lo que se
  // deriva de `productos` --los tres cubos, el capital, el margen, las
  // listas-- queda acotado sin un `if` repartido por la función.
  // PL-34: every row, not the first 1,000 (lib/supabase/read-all.ts).
  const leerProductos = () =>
    readAllPages<Record<string, unknown>>((from, to) => {
      let q = supabase
        .from("products")
        .select(
          "id, name, unit, stock_opening, cost, cost_currency, cost_currency_other, margin_retail_pct, photo_path, price_retail, base_currency_retail, base_currency",
          { count: "exact" },
        )
        .eq("owner_id", ownerId)
        .is("trashed_at", null);
      if (productId) q = q.eq("id", productId);
      return q.order("name").order("id").range(from, to);
    });

  // PL-34: every row, not the first 1,000 (lib/supabase/read-all.ts).
  const leerVentas = () =>
    readAllPages<Record<string, unknown>>((from, to) =>
      supabase
        .from("sales")
        .select("id", { count: "exact" })
        .eq("owner_id", ownerId)
        .is("deleted_at", null)
        .gte("created_at", rango.desde.toISOString())
        .lte("created_at", rango.hasta.toISOString())
        .order("id")
        .range(from, to),
    );

  // The paged reads throw on any page's error; same message as before.
  const conNombre = <T,>(que: string, p: Promise<T>) =>
    p.catch((e: Error) => {
      throw new Error(`inventario: ${que}: ${e.message}`);
    });

  const [productos, resDueno, ventas] = await Promise.all([
    conNombre("productos", leerProductos()),
    supabase.from("owners").select("low_stock_threshold").eq("id", ownerId).single(),
    conNombre("ventas", leerVentas()),
  ]);

  // SE MIRA EL ERROR DE LAS TRES. Es la lección que costó un día entero el
  // 2026-10-27: una consulta que fallaba con el error descartado dibujaba
  // ceros perfectamente creíbles en la pestaña de al lado.
  if (resDueno.error) throw new Error(`inventario: dueño: ${resDueno.error.message}`);
  const umbral = Number(resDueno.data?.low_stock_threshold ?? 5);

  // ── LAS TRES TARJETAS ────────────────────────────────────────────────
  let disponibles = 0;
  let porAgotarse = 0;
  let agotadas = 0;
  let sinContar = 0;
  let sinCosto = 0;
  const sinContarLista: ProductoEnAviso[] = [];
  const sinCostoLista: ProductoEnAviso[] = [];
  const comoAviso = (p: Record<string, unknown>): ProductoEnAviso => ({
    id: p.id as string,
    nombre: p.name as string,
    fotoPath: (p.photo_path as string | null) ?? null,
    unidad: (p.unit as string | null) ?? null,
    precio: p.price_retail == null ? null : Number(p.price_retail),
    moneda: (p.base_currency_retail as string | null) ?? (p.base_currency as string | null) ?? null,
  });
  const capitalPorMoneda: Record<string, number> = {};
  const porAgotarsePorMoneda: Record<string, number> = {};
  // ── LOS TRES CUBOS, CON SUS FILAS ────────────────────────────────────
  //
  // Se guardan las filas crudas y no `ProductoDeHoja` ya montado porque la
  // ganancia necesita las ventas, que todavía no se han leído aquí abajo.
  type Bruto = Record<string, unknown>;
  const brutos: Record<"disp" | "pocos" | "cero", Bruto[]> = { disp: [], pocos: [], cero: [] };
  // Lo que daría vender al detal lo que hay en la estantería, por la moneda
  // BASE de cada precio -- que no tiene por qué ser la del costo, y por eso
  // se cuenta en su propio montón en vez de mezclarse con el capital.
  const proyectadasPorMoneda: Record<string, number> = {};
  // «Dinero en inventario». Filled in the same branch that fills
  // `capitalPorMoneda`, so the card and «Capital en inventario» are one sum.
  const enInventario: { p: Bruto; d: DineroDeProducto }[] = [];
  const gananciaEstimada: Record<string, number> = {};
  const sinMargenPorMoneda: Record<string, number> = {};

  for (const p of productos) {
    // SOBRE TODOS LOS VIVOS y fuera del `if` de las existencias: ver la nota
    // del campo. Un producto sin existencias tampoco tiene margen que vigilar
    // si no lleva costo.
    if (p.cost == null) {
      sinCosto++;
      sinCostoLista.push(comoAviso(p));
    }

    const cantidad = p.stock_opening == null ? null : Number(p.stock_opening);
    if (cantidad == null) {
      sinContar++;
      sinContarLista.push(comoAviso(p));
      continue;
    }
    // CON EL UMBRAL EN CERO --«no me avises»-- «por agotarse» queda vacío y
    // todo lo que tenga existencias cuenta como disponible. Es justo lo que
    // esa opción promete, así que no hace falta un caso aparte.
    // ── «DISPONIBLES» ES TODO LO QUE TIENE EXISTENCIAS ─────────────────
    //
    // Decisión del dueño el 2026-10-29, con su caso delante: *«si un producto
    // está por debajo del umbral igual está listo para vender, debería contar
    // todo lo que está disponible en inventario»*.
    //
    // ERA `cantidad > umbral` HASTA HOY, y eso producía una pantalla que se
    // contradecía: su catálogo tenía un alicate con 3 unidades y un umbral de
    // 5, así que la tarjeta decía «Productos disponibles: 0» con «$15,00 en
    // mercancía» justo debajo. Cero productos y quince dólares de ellos.
    //
    // CONSECUENCIA QUE HAY QUE SABER PARA LEER LA PANTALLA: «Por agotarse» ya
    // NO es un grupo aparte, es un SUBCONJUNTO de «disponibles». Las dos
    // tarjetas cuentan el mismo alicate, y 1 + 1 no son dos productos. Por eso
    // hay una línea debajo que lo dice; sin ella las cifras se suman de cabeza
    // y dan un catálogo que no existe.
    //
    // Y LO QUE GANA, que es lo que él pedía: la cifra de dinero de esa tarjeta
    // --que siempre contó toda la mercancía en estantería-- por fin describe
    // exactamente a los productos que la tarjeta cuenta.
    if (cantidad === 0) {
      agotadas++;
      brutos.cero.push(p);
    } else {
      disponibles++;
      brutos.disp.push(p);
      if (cantidad <= umbral) {
        porAgotarse++;
        brutos.pocos.push(p);
      }
    }

    if (cantidad > 0 && p.price_retail != null) {
      const base =
        (p.base_currency_retail as string | null) ?? (p.base_currency as string | null) ?? "USD";
      proyectadasPorMoneda[base] =
        (proyectadasPorMoneda[base] ?? 0) + Number(p.price_retail) * cantidad;
    }

    if (cantidad > 0) {
      const costo = p.cost == null ? null : Number(p.cost);
      // `cost_currency_other` es texto libre para una moneda que no está en
      // la lista. Se respeta tal cual en vez de aplanarla a la de la casa:
      // mezclarla sería inventar una conversión que nadie pidió.
      const moneda = (p.cost_currency as string | null) ?? "USD";
      const clave = moneda === "OTHER" ? (p.cost_currency_other as string) || "OTRA" : moneda;
      // EACH PRODUCT IS ROUNDED (at its currency's precision since 2026-12-17) BEFORE IT IS ADDED. Since
      // 2026-12-09 the «Dinero en inventario» sheet lists every product's
      // amount next to the total, and the owner can add them up. Unrounded,
      // they did not match: three euro rows read €21,87 + €6,30 + €3,53 =
      // €31,70 under a card that said €31,69 (measured in dev that day). A
      // kilo-priced product (1,25 kg × $1,15) does the same to the capital.
      const monto = costo != null ? { currency: clave, amount: centavos(costo * cantidad, clave, usdEur) } : null;
      if (monto) {
        capitalPorMoneda[clave] = (capitalPorMoneda[clave] ?? 0) + monto.amount;
        if (cantidad <= umbral) {
          porAgotarsePorMoneda[clave] = (porAgotarsePorMoneda[clave] ?? 0) + monto.amount;
        }
      }

      const margenPct = p.margin_retail_pct == null ? null : Number(p.margin_retail_pct);
      const ganancia =
        monto != null && margenPct != null
          ? { currency: monto.currency, amount: centavos((monto.amount * margenPct) / 100, monto.currency, usdEur) }
          : null;
      if (ganancia) gananciaEstimada[ganancia.currency] = (gananciaEstimada[ganancia.currency] ?? 0) + ganancia.amount;
      if (monto && margenPct == null) sinMargenPorMoneda[clave] = (sinMargenPorMoneda[clave] ?? 0) + 1;
      enInventario.push({
        p,
        d: {
          cantidad,
          unidad: (p.unit as string | null) ?? null,
          costoUnitario: costo != null ? { currency: clave, amount: costo } : null,
          monto,
          margenPct,
          ganancia,
        },
      });
    }
  }

  // Costed first, grouped by currency in the order of its total (the same order
  // the header cards use), then by amount; the uncosted ones last, by name --
  // `productos` already comes ordered by name and `sort` is stable.
  const dineroEnInventario = monedasConocidasPrimero(enFilas(capitalPorMoneda));
  const ordenDeMoneda = new Map(dineroEnInventario.map((d, i) => [d.currency, i]));
  enInventario.sort((a, b) => {
    if (!a.d.monto || !b.d.monto) return (a.d.monto ? 0 : 1) - (b.d.monto ? 0 : 1);
    const m = (ordenDeMoneda.get(a.d.monto.currency) ?? 99) - (ordenDeMoneda.get(b.d.monto.currency) ?? 99);
    return m !== 0 ? m : b.d.monto.amount - a.d.monto.amount;
  });

  const mayor = (m: Record<string, number>) => {
    const filas = Object.entries(m).filter(([, v]) => v > 0);
    if (!filas.length) return null;
    filas.sort((a, b) => b[1] - a[1]);
    return { currency: filas[0][0], amount: filas[0][1] };
  };

  // ── MARGEN POR PRODUCTO ──────────────────────────────────────────────
  //
  // EL PORCENTAJE QUE EL TENDERO ESCRIBIÓ, no uno calculado de las ventas.
  // Es lo que dice el subtítulo del frame --«Dependen del registro del
  // margen»-- y es el único que existe para un producto que aún no se ha
  // vendido ninguna vez.
  //
  // SINCE 2026-12-10 EACH TYPED PRICE GIVES ITS OWN, read live from the product sheet with the
  // editor's own function, so a product priced $50 cash and €55 credit shows both. Which
  // products are in the chart has not moved: those with a margin stored. The chart and its
  // sheet («margenLista») keep the same order, sorted by `margenPct`.
  const conMargen = productos.filter((p) => p.margin_retail_pct != null);
  const fijados = conMargen.length
    ? await readAllByIds<{ product_id: string; currency: PriceCurrency; amount: number }>(
        conMargen.map((p) => p.id as string),
        (batch, from, to) =>
          supabase
            .from("product_price_overrides")
            .select("product_id, currency, amount", { count: "exact" })
            .eq("tier", "retail")
            .in("product_id", batch)
            .order("product_id")
            .order("currency")
            .range(from, to),
      ).catch((e: Error) => {
        // The bar still has its stored margin; only the second currency is lost.
        console.error("[reportes] precios fijados del margen:", e.message);
        return [];
      })
    : [];
  const margenDe = new Map<string, ProductoDeMargen>();
  for (const p of conMargen) {
    const id = p.id as string;
    const precios: Partial<Record<PriceCurrency, number | null>> = {};
    for (const f of fijados) if (f.product_id === id) precios[f.currency] = Number(f.amount);
    const base = ((p.base_currency_retail as string | null) ?? (p.base_currency as string | null)) as PriceCurrency | null;
    if (base && p.price_retail != null) precios[base] = Number(p.price_retail);
    const margenes = margenesPorMoneda(
      p.cost == null ? null : Number(p.cost),
      (p.cost_currency as CostCurrency | null) ?? null,
      precios,
      rates,
    );
    margenDe.set(id, {
      id,
      nombre: p.name as string,
      margenPct: margenes[0]?.pct ?? Number(p.margin_retail_pct),
      margenes,
    });
  }
  const margenOrdenado = [...margenDe.values()].sort((a, b) => b.margenPct - a.margenPct);
  const fichaConMargen = new Map(conMargen.map((p) => [p.id as string, p]));
  const margen: ProductoDeMargen[] = margenOrdenado.slice(0, EN_EL_GRAFICO);

  // ── MÁS VENDIDOS ─────────────────────────────────────────────────────
  const idsDeVenta = ventas.map((v) => v.id as string);
  let masVendidos: ProductoVendido[] = [];
  let lineasSueltas = 0;
  const fueraDelCatalogo: ProductoEnAviso[] = [];
  // Los que están en la papelera pero siguen teniendo ventas en el rango.
  const borrados = new Map<string, Record<string, unknown>>();
  /** El orden del gráfico: por unidades vendidas, de más a menos. */
  let idsPorUnidades: string[] = [];

  // LAS LÍNEAS SE LEEN UNA SOLA VEZ Y CON MONEDA Y PRECIO. Hasta hoy traían
  // solo `product_id, quantity`, que es lo que «Más vendidos» necesita; las
  // hojas necesitan además lo que se cobró por cada una para sacar la
  // ganancia. Una segunda consulta por lo mismo sería un segundo sitio desde
  // el que esas dos cifras pueden separarse.
  const vendidas: LineaVendida[] = [];
  // CON UN PRODUCTO ELEGIDO, sus líneas también. Sin esto «Más vendidos»
  // seguiría listando el catálogo entero bajo un rótulo que promete uno.
  const esDelFiltro = (id: string) => !productId || id === productId;

  // WHAT CAME BACK IN THE RANGE counts as sold lines with a negative quantity:
  // see `lib/reports/devoluciones.ts`. Outside the `if`, because a range can
  // hold returns of sales made before it.
  const devoluciones = await cargarDevoluciones(supabase, {
    ownerId,
    desdeIso: rango.desde.toISOString(),
    hastaIso: rango.hasta.toISOString(),
    productId,
  });
  const devueltas = lineasDevueltas(devoluciones);
  vendidas.push(...devueltas);

  // ── MÁS DEVUELTOS — encargo del dueño el 2026-11-03 ─────────────────────
  //
  // ONE QUERY FOR ALL OF THEM, binned ones too: a product in the bin keeps its
  // returns, and the list has to add up with the chart beside it.
  const rankingDevueltos = rankingDeDevueltos(devoluciones);
  const { data: fichasDevueltas, error: errorDevueltos } = rankingDevueltos.length
    ? // bounded: the top of the returns ranking, one row per id.
      await supabase
        .from("products")
        .select("id, name, unit, photo_path, stock_opening, trashed_at")
        .eq("owner_id", ownerId)
        .in("id", rankingDevueltos.map((r) => r.id))
    : { data: [], error: null };
  if (errorDevueltos) throw new Error(`inventario: devueltos: ${errorDevueltos.message}`);
  const fichaDevuelta = new Map((fichasDevueltas ?? []).map((p) => [p.id as string, p]));

  if (idsDeVenta.length) {
    // PL-34: every row, not the first 1,000 (lib/supabase/read-all.ts).
    const lineas = await conNombre(
      "líneas",
      readAllByIds<Record<string, unknown>>(idsDeVenta, (batch, from, to) =>
        supabase
          .from("sale_lines")
          .select("product_id, quantity, currency, unit_price, unit_cost, commission", { count: "exact" })
          .in("sale_id", batch)
          .order("id")
          .range(from, to),
      ),
    );

    const porProducto: Record<string, number> = {};
    for (const d of devueltas) porProducto[d.productId] = (porProducto[d.productId] ?? 0) + d.quantity;
    for (const l of lineas ?? []) {
      if (l.product_id && esDelFiltro(l.product_id as string)) {
        vendidas.push({
          productId: l.product_id as string,
          currency: l.currency as string,
          unitPrice: Number(l.unit_price),
          quantity: Number(l.quantity),
          unitCost: l.unit_cost == null ? null : Number(l.unit_cost),
          commission: l.commission == null ? null : Number(l.commission),
        });
      }
      // UNA LÍNEA SIN PRODUCTO NO SE PUEDE ATRIBUIR. Pasa con lo que el
      // tendero teclea a mano en una venta, y se cuenta aparte en vez de
      // desaparecer: si son muchas, «más vendidos» está describiendo una
      // parte pequeña de lo que de verdad se vendió.
      if (!l.product_id) {
        lineasSueltas++;
        continue;
      }
      if (!esDelFiltro(l.product_id as string)) continue;
      porProducto[l.product_id as string] =
        (porProducto[l.product_id as string] ?? 0) + Number(l.quantity);
    }

    const nombres = new Map(productos.map((p) => [p.id as string, p]));

    // ── LOS DEL RANKING QUE YA NO ESTÁN EN EL CATÁLOGO ─────────────────
    //
    // Un producto en la papelera CONSERVA SU ID, así que sus ventas siguen
    // contando y puede salir en el ranking -- pero no está en `productos`,
    // que filtra `trashed_at`. Hasta hoy la pantalla lo dibujaba como
    // «Producto borrado» sin decir por qué ni cuál era.
    //
    // SE PIDEN SUS NOMBRES EN UNA SEGUNDA CONSULTA, y solo los del tramo que
    // se dibuja: traer la papelera entera para nombrar uno o dos sería pagar
    // una lista larga en cada carga de esta pantalla.
    const idsDelRanking = Object.entries(porProducto)
      .sort((a, b) => b[1] - a[1])
      .slice(0, EN_EL_GRAFICO)
      .map(([id]) => id);
    // SE PIDEN TODOS LOS HUÉRFANOS, no solo los del tramo dibujado: la hoja
    // de «Más vendidos» los lista enteros y necesita sus nombres y sus fotos.
    // El aviso de debajo del gráfico sigue contando solo los del tramo.
    const huerfanos = [...new Set(Object.keys(porProducto))].filter((id) => !nombres.has(id));
    const delRanking = new Set(idsDelRanking);
    if (huerfanos.length) {
      // PL-34: in batches of 100 ids, read to the end (lib/supabase/read-all.ts). Every
      // product ever sold and since removed can be on this list, so it grows.
      const fuera = await readAllByIds<Record<string, unknown>>(huerfanos, (batch, from, to) =>
        supabase
          .from("products")
          .select("id, name, unit, photo_path, price_retail, base_currency_retail, base_currency, stock_opening", {
            count: "exact",
          })
          .eq("owner_id", ownerId)
          .in("id", batch)
          .order("id")
          .range(from, to),
      ).catch((e: Error) => {
        throw new Error(`inventario: fuera del catálogo: ${e.message}`);
      });
      for (const p of fuera) {
        borrados.set(p.id as string, p);
        if (delRanking.has(p.id as string)) fueraDelCatalogo.push(comoAviso(p));
      }
    }

    masVendidos = Object.entries(porProducto)
      .map(([id, unidades]) => {
        const p = nombres.get(id);
        return {
          id,
          // Un producto borrado sigue teniendo sus ventas, y esconderlas
          // haría que la suma no cuadrara con lo que el tendero recuerda.
          nombre: (p?.name as string) ?? "Producto borrado",
          unidades,
          unidad: (p?.unit as string | null) ?? null,
        };
      })
      .sort((a, b) => b.unidades - a.unidades)
      .slice(0, EN_EL_GRAFICO);

    idsPorUnidades = Object.entries(porProducto)
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id);
  }

  // ── LAS TRES HOJAS ───────────────────────────────────────────────────
  //
  // La ganancia sale de `ganancia.ts`, el mismo sitio del que la saca la
  // pestaña «Proveedores». Ver allí por qué el costo se convierte y por qué
  // un `null` no es un cero.
  // El índice de los vivos por id. `nombres` hace lo mismo pero vive dentro
  // del `if (idsDeVenta.length)`, así que no se puede usar aquí abajo.
  const vivos = new Map<string, Record<string, unknown>>(
    productos.map((p) => [p.id as string, p]),
  );

  const costos: Map<string, CostoDeProducto> = new Map(
    productos.map((p) => [
      p.id as string,
      {
        costo: p.cost == null ? null : Number(p.cost),
        monedaCosto: (p.cost_currency as string | null) ?? null,
      },
    ]),
  );
  const cuentas = cuentasPorProducto(vendidas, costos, rates, usdEur);

  const comoFila = (p: Record<string, unknown>): ProductoDeHoja => {
    const c = cuentas.get(p.id as string);
    const moneda = c ? monedaPrincipal(c.ingresos) : null;
    // `?? null` Y NO `?? 0`: si esa moneda no tiene ganancia calculada --su
    // costo falta o está en «Otra»-- la fila dice «—». Un 0 ahí se leería
    // como «no te dejó nada», que es otra afirmación y es falsa.
    const monto = c && moneda != null ? (c.ganancia[moneda] ?? null) : null;
    return {
      id: p.id as string,
      nombre: p.name as string,
      fotoPath: (p.photo_path as string | null) ?? null,
      cantidad: Number(p.stock_opening ?? 0),
      ganancia: moneda != null && monto != null ? { currency: moneda, amount: monto } : null,
    };
  };

  // LO VENDIDO DE UN GRUPO, por moneda de venta. Es la cifra de las tarjetas
  // «Total vendido» de las hojas de «Por agotarse» y «Referencias agotadas».
  const vendidoDe = (filas: Record<string, unknown>[]): Dinero[] => {
    const acc: Record<string, number> = {};
    for (const p of filas) {
      const c = cuentas.get(p.id as string);
      if (!c) continue;
      for (const [m, v] of Object.entries(c.ingresos)) acc[m] = (acc[m] ?? 0) + v;
    }
    return enFilas(acc);
  };

  return {
    umbral,
    disponibles,
    porAgotarse,
    agotadas,
    sinContar,
    totalProductos: productos.length,
    capital: mayor(capitalPorMoneda),
    monedasConMercancia: Object.values(capitalPorMoneda).filter((v) => v > 0).length,
    capitalPorAgotarse: mayor(porAgotarsePorMoneda),
    sinCosto,
    margen,
    masVendidos,
    masDevueltos: rankingDevueltos.slice(0, EN_MAS_DEVUELTOS).map((r) => {
      const p = fichaDevuelta.get(r.id);
      return {
        id: r.id,
        nombre: (p?.name as string | undefined) ?? r.nombre,
        unidades: r.unidades,
        unidad: (p?.unit as string | null | undefined) ?? null,
      };
    }),
    lineasSueltas,
    sinContarLista,
    sinCostoLista,
    fueraDelCatalogo,
    disponiblesLista: brutos.disp.map(comoFila),
    porAgotarseLista: brutos.pocos.map(comoFila),
    agotadasLista: brutos.cero.map(comoFila),
    capitalPorMoneda: enFilas(capitalPorMoneda),
    ventasProyectadas: enFilas(proyectadasPorMoneda),
    dineroEnInventario,
    dineroEnInventarioLista: enInventario.map(({ p, d }) => ({ ...comoFila(p), enInventario: d })),
    gananciaEstimadaPorMoneda: monedasConocidasPrimero(enFilas(gananciaEstimada)),
    sinMargenPorMoneda,
    vendidoPorAgotarse: vendidoDe(brutos.pocos),
    vendidoAgotadas: vendidoDe(brutos.cero),
    // ── LAS DOS LISTAS DE LAS HOJAS DE ABAJO ──────────────────────────
    //
    // Cada una en el MISMO orden que su gráfico --margen de mayor a menor,
    // ventas de más a menos unidades-- pero sin el corte de seis. Si la hoja
    // ordenara por su cuenta, el cuarto del gráfico podría no ser el cuarto
    // de la lista y nadie sabría cuál creer.
    margenLista: margenOrdenado
      .map((m) => fichaConMargen.get(m.id))
      .filter((p): p is Record<string, unknown> => p != null)
      .map(comoFila),
    masVendidosLista: idsPorUnidades
      .map((id) => vivos.get(id) ?? borrados.get(id))
      .filter((p): p is Record<string, unknown> => p != null)
      .map(comoFila),
    masDevueltosLista: rankingDevueltos.map((r) => {
      const p = fichaDevuelta.get(r.id);
      return {
        id: r.id,
        nombre: (p?.name as string | undefined) ?? r.nombre,
        fotoPath: (p?.photo_path as string | null | undefined) ?? null,
        cantidad: p?.stock_opening == null ? null : Number(p.stock_opening),
        ganancia: null,
        devueltas: r.unidades,
        unidad: (p?.unit as string | null | undefined) ?? null,
        sinFicha: !p || p.trashed_at != null,
      };
    }),
  };
}

/**
 * Known currencies (dollar, euro, bolívar, peso) before free-text ones, each
 * group keeping `enFilas`'s order.
 *
 * `enFilas` compares raw amounts across currencies, so «3.000 pesos
 * argentinos» outranked «$156,23» and opened the «Dinero en inventario» card,
 * above the dollars the owner asked to see (measured in dev on 2026-12-09).
 * Only that card and its sheet use this; the «$X en mercancía» chip keeps its
 * own rule.
 */
function monedasConocidasPrimero(ds: Dinero[]): Dinero[] {
  return [...ds.filter((d) => esMonedaConocida(d.currency)), ...ds.filter((d) => !esMonedaConocida(d.currency))];
}

/**
 * Rounded at the currency's precision, the one every amount in these sheets is drawn with:
 * three decimals for USD and EUR, two for pesos and a free-text currency, four for bolívares
 * (owner's decision of 2026-12-17; it was a flat cent). The name is the old one.
 */
function centavos(n: number, currency: string, usdEur: UsdEurDecimals): number {
  return roundMoney(n, currency, usdEur);
}

/**
 * Un montón `{moneda: importe}` pasado a filas ordenadas de mayor a menor.
 *
 * ORDENADAS Y NO EN EL ORDEN DEL OBJETO: las claves de un objeto salen en el
 * orden en que se insertaron, o sea en el orden alfabético de los productos,
 * que no significa nada. Así la tarjeta de la izquierda es siempre la del
 * libro con más dinero, en las tres hojas y entre cargas.
 */
function enFilas(m: Record<string, number>): Dinero[] {
  return Object.entries(m)
    .filter(([, v]) => v !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([currency, amount]) => ({ currency, amount }));
}
