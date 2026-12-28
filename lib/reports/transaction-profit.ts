import type { UsdEurDecimals } from "@/lib/money/decimals";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BolivarRates } from "@/lib/products/price";
import type { ProductoDeLaLinea } from "@/components/dashboard/foto-de-la-linea";
import { cuentasPorProducto, sumarCuentas, type CostoDeProducto, type LineaVendida } from "@/lib/reports/ganancia";
import { lineasDe } from "@/lib/returns/read";
import { readAllByIds } from "@/lib/supabase/read-all";

// EL COSTO Y LA GANANCIA DE UNA FICHA DE TRANSACCIÓN, Y LA FICHA DE CADA PRODUCTO.
//
// Encargo del dueño el 2026-12-10: *«los detalles de transacción del lado del dueño
// deben mostrar: costo del producto y ganancia por producto y ganancia total»*.
//
// ===========================================================================
// TRES DECISIONES SUYAS, ESCRITAS AQUÍ PORQUE SON LAS QUE DECIDEN LAS CIFRAS
//
// 1. LA GANANCIA ES LA DE LO QUE SE QUEDÓ, NO LA DE LO QUE COMPRÓ. Opción B,
//    preguntada con el caso de María: 3 camisetas a $10 que costaron $6, una
//    devuelta -> la línea dice $8, no $12. Por eso cada línea entra con
//    `quantity - devuelto`.
//
//    Y NO CONTRADICE A REPORTES, que ya lo hacía: `cierre-del-mes.ts` dice
//    «Σ (price − frozen cost) × quantity, minus the same for returned lines».
//    Comprobado antes de elegir, porque dos pantallas que discrepan sobre el
//    mismo producto es el fallo que no avisa.
//
// 2. EL TOTAL ES DE LA VENTA ENTERA, POR MONEDA. Sus palabras: *«Ganancia total
//    de la venta entera por libro/moneda. Muestra solo la moneda de la venta,
//    ambas monedas si la venta incluyó ambas monedas»*.
//
//    ESO OBLIGA A LEER LA VENTA COMPLETA Y NO EL LIBRO. La ficha de un fiado
//    enseña UN libro --los dólares, o los euros-- y `lineasDe` filtra por él.
//    Para el total se leen todas las líneas de la venta, sin filtro, y se
//    agrupan por moneda. Consecuencia que el dueño eligió sabiéndolo: en un
//    fiado en euros de una venta mixta, el total enseña también la fila en
//    dólares, que no es del libro que se está mirando.
//
// 3. NUNCA SE SUMAN DOS MONEDAS. Es la regla de toda la app, y aquí sale sola:
//    `cuentasPorProducto` ya devuelve todo por moneda de venta.
//
// ===========================================================================
// POR QUÉ PASA POR `cuentasPorProducto` Y NO POR UNA RESTA AQUÍ
//
// Restar precio menos costo es una línea, y por eso es tentador. Esa función
// es la única puerta de lectura de la ganancia (`CLAUDE.md`: «Una sola puerta
// para cada lado»), y lo que resuelve no es la resta: es el costo congelado
// frente al de hoy, las líneas que no se pueden valorar --cuyo ingreso cuenta
// y cuya ganancia no-- y el reparto por moneda. Una segunda implementación
// aquí acabaría enseñando una ganancia distinta de la de Reportes para el
// mismo producto, y las dos parecerían correctas.

/** Lo que de una línea hace falta para pintarla. Números, no texto: formatea la página. */
export type CuentaDeLinea = {
  currency: string;
  /** Costo de UNA unidad. `null` cuando no se pudo valorar. */
  costoUnitario: number | null;
  /** Lo que dejó la línea, ya descontadas las devoluciones. `null` si no se pudo valorar. */
  ganancia: number | null;
  /** El costo salió de la ficha de HOY: la venta es anterior a las migraciones `194`/`195`. */
  costoDeHoy: boolean;
};

export type TotalDeMoneda = {
  currency: string;
  ganancia: number;
  costo: number;
  /** Cuántas líneas no se pudieron valorar: el total de esa moneda está incompleto. */
  lineasSinCosto: number;
};

export type GananciaDeLaTransaccion = {
  /** Por `id` de línea, solo las del libro que la ficha enseña. */
  porLinea: Record<string, CuentaDeLinea>;
  /** De la VENTA entera, una fila por moneda presente. Ver la decisión 2. */
  totales: TotalDeMoneda[];
  /** Por `productId`, para la hoja que abre la foto. */
  fichas: Record<string, ProductoDeLaLinea>;
};

type FilaDeProducto = {
  id: string;
  name: string;
  unit: string | null;
  description: string | null;
  stock_opening: number | null;
  photo_path: string | null;
  cost: number | string | null;
  cost_currency: string | null;
};

/** `quantity − devuelto`, nunca negativo. Ver la decisión 1. */
function unidadesQueSeQuedo(l: { quantity: number; devuelto?: number }): number {
  return Math.max(0, l.quantity - (l.devuelto ?? 0));
}

/**
 * SOLO PARA LA CARA DEL DUEÑO. Pide el costo explícitamente (`conCosto`), así que
 * una pantalla del cliente que llamara a esto tendría que pedirlo a propósito.
 */
export async function gananciaDeLaTransaccion(
  supabase: SupabaseClient,
  saleId: string | null,
  /** El libro que la ficha enseña: decide QUÉ LÍNEAS se detallan, no el total. */
  moneda: Parameters<typeof lineasDe>[2],
  rates: BolivarRates | null,
  umbralDeStock: number, usdEur: UsdEurDecimals,
): Promise<GananciaDeLaTransaccion> {
  const vacio: GananciaDeLaTransaccion = { porLinea: {}, totales: [], fichas: {} };
  if (!saleId) return vacio;

  // LAS DOS LECTURAS, y son distintas a propósito: las del libro para el detalle
  // de cada línea, y las de la venta entera para el total (decisión 2).
  const [delLibro, deLaVenta] = await Promise.all([
    lineasDe(supabase, saleId, moneda, { conCosto: true }),
    lineasDe(supabase, saleId, null, { conCosto: true, todasLasMonedas: true }),
  ]);
  if (deLaVenta.length === 0) return vacio;

  const ids = [...new Set(deLaVenta.map((l) => l.productId).filter((x): x is string => Boolean(x)))];
  // IN BATCHES AND PAGES, like every other read of `products` (`qa:lecturas-sin-tope`, PL-35): the
  // API cuts a read at 1,000 rows and a long `.in()` list at the URL's length, both without a
  // word. One sale never has that many products, but the rule has no «small enough» exception to
  // keep up to date. A failed read still leaves the detail standing, as before the v0.19.0
  // checklist moved it here: the frozen costs come from the lines, not from this table.
  const filas = ids.length
    ? await readAllByIds<FilaDeProducto>(ids, (batch, from, to) =>
        supabase
          .from("products")
          .select("id, name, unit, description, stock_opening, photo_path, cost, cost_currency", { count: "exact" })
          .in("id", batch)
          .order("id")
          .range(from, to),
      ).catch((e: unknown) => {
        console.error("[transaction profit] products:", e instanceof Error ? e.message : e);
        return [] as FilaDeProducto[];
      })
    : [];

  // UNA ENTRADA POR CADA PRODUCTO DE LAS LÍNEAS, exista o no su fila.
  //
  // `cuentasPorProducto` se salta la línea cuyo producto no está en este mapa, y
  // un producto BORRADO del catálogo no tiene fila. Sin esta entrada en vacío,
  // una línea con su costo YA CONGELADO se quedaría sin ganancia sólo porque
  // alguien borró el producto después -- y la pantalla diría «sin costo» de algo
  // que sí lo tiene guardado.
  const costos = new Map<string, CostoDeProducto>();
  for (const id of ids) costos.set(id, { costo: null, monedaCosto: null });
  for (const f of filas) {
    costos.set(f.id, {
      costo: f.cost == null ? null : Number(f.cost),
      monedaCosto: f.cost_currency,
    });
  }

  const comoVendida = (l: (typeof deLaVenta)[number]): LineaVendida => ({
    productId: l.productId ?? "",
    currency: l.currency ?? "COP",
    unitPrice: l.unitPrice,
    quantity: unidadesQueSeQuedo(l),
    unitCost: l.unitCost ?? null,
    commission: l.commission ?? null,
  });

  // ── EL DETALLE DE CADA LÍNEA ────────────────────────────────────────
  //
  // Una llamada por línea, con un array de una, para que la aritmética salga de
  // la misma puerta que el total. `cuentasPorProducto` agrupa POR PRODUCTO, y un
  // producto puede estar en dos líneas de la misma venta: pedírselo línea a línea
  // es la única forma de que cada fila enseñe lo suyo sin recalcular nada aparte.
  const porLinea: Record<string, CuentaDeLinea> = {};
  for (const l of delLibro) {
    if (!l.id || !l.productId) continue;
    const cuenta = cuentasPorProducto([comoVendida(l)], costos, rates, usdEur).get(l.productId);
    const moneda = l.currency ?? "COP";
    const unidades = unidadesQueSeQuedo(l);
    const costoTotal = cuenta?.costo[moneda];
    porLinea[l.id] = {
      currency: moneda,
      costoUnitario:
        costoTotal == null || unidades === 0 ? (l.unitCost ?? null) : costoTotal / unidades,
      ganancia: cuenta?.ganancia[moneda] ?? null,
      // Se congeló nada y aun así hubo costo: vino de la ficha de hoy.
      costoDeHoy: l.unitCost == null && costoTotal != null,
    };
  }

  // ── EL TOTAL DE LA VENTA, POR MONEDA ────────────────────────────────
  const total = sumarCuentas([...cuentasPorProducto(deLaVenta.map(comoVendida), costos, rates, usdEur).values()]);
  const monedas = [...new Set(deLaVenta.map((l) => l.currency ?? "COP"))];
  const totales: TotalDeMoneda[] = monedas
    .map((c) => ({
      currency: c,
      ganancia: total.ganancia[c] ?? 0,
      costo: total.costo[c] ?? 0,
      // Las que no se pudieron valorar, de esa moneda. `sumarCuentas` las cuenta
      // todas juntas, así que se recuentan aquí por moneda.
      lineasSinCosto: deLaVenta.filter(
        (l) => (l.currency ?? "COP") === c && l.unitCost == null && !costos.get(l.productId ?? "")?.costo,
      ).length,
    }))
    // Una moneda sin nada vendido no se dibuja: ver la decisión 2.
    .filter((t) => t.ganancia !== 0 || t.costo !== 0 || t.lineasSinCosto > 0);

  const fichas: Record<string, ProductoDeLaLinea> = {};
  for (const f of filas) {
    fichas[f.id] = {
      id: f.id,
      name: f.name,
      unit: f.unit,
      description: f.description,
      stock: f.stock_opening,
      photoPath: f.photo_path,
      umbralDeStock,
    };
  }

  return { porLinea, totales, fichas };
}
