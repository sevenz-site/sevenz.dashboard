"use client";

import { useUsdEurDecimals } from "@/components/money-decimals";
import { useMemo, useState } from "react";
import { useHojaDesdeLaUrl } from "@/components/dashboard/use-hoja-desde-la-url";
import { track } from "@/lib/mixpanel";
import { useSearchEvent } from "@/lib/analytics/use-search-event";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { EmptyState } from "@/components/dashboard/empty-state";
import { SearchField } from "@/components/dashboard/client-search-sheet";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { ProductThumbnail } from "@/components/product-thumbnail";
import { formatBsHoy } from "@/lib/exchange-rate/format";
import { StockBadge } from "@/components/stock-badge";
import { formatCantidad } from "@/lib/products/cantidad";
import type { DineroDeProducto, ProductoDeHoja } from "@/lib/reports/inventario";
import { esMonedaConocida, formatDinero, type Dinero } from "@/lib/reports/ganancia";
import { forgivingFilter } from "@/lib/search/forgiving";
import { ProductInitials } from "@/components/product-initials";
import { productHref } from "@/lib/product-origin";
import type { Seccion } from "@/lib/reports/secciones";

// ═══════════════════════════════════════════════════════════════════════
// LA HOJA DE UNA TARJETA DE INVENTARIO — frames `1673:22429`,
// `1748:14380` y `1673:22895`
//
// Encargo del dueño el 2026-10-28: *«les falta el botón "Ver más", al
// seleccionar esos botones deben abrir sheet con los productos acordes a cada
// card. Mismo patrón de las sheets que se abren desde las cards en el tab
// "Facturación"»*.
//
// UNA SOLA HOJA PARA LAS TRES, y para la de cada proveedor. Los cuatro frames
// dibujan la misma tarjeta de producto; cuatro copias de ella se separan en
// cuanto alguien retoca una, que es la razón escrita en `order-line-stepper`
// para reusar el «−» del carrito en vez de copiar sus clases.
//
// ───────────────────────────────────────────────────────────────────────
// EL RÓTULO ES «VER TODO» Y NO «VER MÁS»
//
// Él escribió «Ver más» en el encargo, y los frames --`1667:19350` y sus dos
// hermanas-- dibujan «Ver todo», que además es lo que ya dicen las cuatro
// tarjetas de Facturación a las que él mismo mandó parecerse. Dos rótulos
// para el mismo gesto en la misma pantalla se leen como dos cosas distintas.
//
// ───────────────────────────────────────────────────────────────────────
// LA FRANJA DE LA IZQUIERDA: `border-l-4`, NO LA CAJA DOBLE
//
// El frame la dibuja como `client-card.tsx`: una caja exterior con 4px de
// trazo SOLO a la izquierda y una interior blanca. Esa forma tiene una
// trampa ya documentada ahí --*«un `border-left: 4px` junto a un
// `border-top: 0` no puede doblar el radio (…) la franja termina en punta y
// por el hueco se ve el fondo»*-- y su arreglo es relleno + padding con dos
// cajas.
//
// AQUÍ SE USA LA OTRA FORMA, la que ya usa `reportes-facturacion.tsx` en esta
// misma pantalla: borde en los cuatro lados y el izquierdo más grueso. La
// trampa no aplica --no hay un lado con grosor cero del que degradar-- y
// evita meter una segunda caja en una tarjeta que no la necesita.
//
// ───────────────────────────────────────────────────────────────────────
// LOS CHIPS SALEN DE LA PALETA QUE YA EXISTE
//
// Verde `a_favor` para «Disponible», rojo `critico` para «Agotado». Los
// hexadecimales del frame (#fff2f2 / #c40003) no se copian, por la razón que
// `chip-de-estado.tsx` dejó escrita: *«SE IMPORTAN LAS CLASES, NO SE COPIAN
// LOS VALORES (…) aquí había tres hexadecimales escritos a mano con sus
// contrastes medidos al lado, todo correcto por separado y desalineado del
// resto de la app»*.
// ═══════════════════════════════════════════════════════════════════════

/** Una tarjeta de dinero de la cabecera de la hoja. */
export type TarjetaDeDinero = {
  rotulo: string;
  dinero: Dinero;
  /**
   * La línea pequeña que dice CÓMO sale esa cifra, dentro de la tarjeta.
   *
   * Encargo del dueño el 2026-10-29 para «Ventas proyectadas»: *«agrega
   * disclaimer de como la estás calculando DENTRO del card»*. Dentro y no
   * debajo: la tarjeta vive al lado de otra con otra fórmula, y una nota
   * suelta bajo las dos no dice a cuál se refiere.
   */
  nota?: string;
};

// ── UNA FILA POR CONCEPTO, NO DOS CIFRAS EN LA MISMA TARJETA ──────────
//
// Decisión del dueño el 2026-10-29. Antes «Capital en inventario» y «Ventas
// proyectadas» compartían tarjeta, emparejadas por moneda.
//
// Y ESO ESCONDÍA DINERO: el capital se agrupa por la moneda del COSTO y la
// proyección por la del PRECIO. Su alicate cuesta en dólares y se vende en
// euros, así que la tarjeta de dólares buscaba una proyección en dólares que
// no existe y escribía «—» -- con €17,52 de proyección real sin enseñar en
// ninguna parte. En filas separadas cada cifra sale en su propia moneda.
export type FilaDeDinero = { rotulo: string; tarjetas: TarjetaDeDinero[] };

// ═══════════════════════════════════════════════════════════════════════
// EL SUBTÍTULO DICE CÓMO SE CALCULA LA GANANCIA
//
// Encargo del dueño el 2026-10-28, con la captura de «Por agotarse» y el
// hueco rodeado en rojo: *«agrega descripción de como se calcula la ganancia
// de cada producto que se menciona en su card»*.
//
// POR QUÉ ESTA FRASE Y NO OTRA: «$672,00 de ganancia» es una cifra que el
// tendero no puede rehacer de cabeza. Podría ser lo que ganaría vendiendo lo
// que le queda, lo que ganó por unidad, o lo que ganó de verdad -- las tres
// son lecturas razonables, y de hecho fueron las tres opciones entre las que
// él eligió. Sin la frase, cada quien elige una distinta.
//
// EL TEXTO ES SUYO, PALABRA POR PALABRA, y lo dictó el 2026-10-29. Sustituye
// al que yo había escrito, que llevaba las fechas del periodo («lo que te
// dejó del 30 sep al 29 oct»).
//
// LO QUE SE PIERDE AL QUITARLAS, dicho para que conste y no para discutirlo:
// la frase ya no dice DE CUÁNDO es esa ganancia, así que la cifra no se puede
// contrastar contra nada sin mirar el selector de fechas de la cabecera. Sigue
// siendo del periodo elegido; simplemente la frase ya no lo repite.
/**
 * ¿USAN LAS HOJAS DE DETALLE, O SE QUEDAN EN LAS TARJETAS?
 *
 * Encargo del dueño el 2026-10-29. QUÉ DECIDE: estas cinco hojas son la mitad
 * del trabajo de Inventario. Si casi nadie las abre, las cifras que viven
 * dentro --el capital por moneda, la proyección, la ganancia por producto--
 * tienen que subir a la tarjeta o dejar de calcularse; y si se abren mucho,
 * entonces la tarjeta es solo una puerta y puede simplificarse.
 *
 * EL `titulo` IDENTIFICA LA HOJA porque es lo único estable que tienen: las
 * tres de las tarjetas y las dos de los bloques son el mismo componente, y
 * una hoja de proveedor lleva el nombre del proveedor. Por eso la propiedad
 * se llama `hoja` y no `tipo`: dice qué leyó el tendero en el título.
 */
export function ReportesProductosSheet({
  titulo,
  encabezado,
  filas,
  productos,
  conChip = false,
  umbral,
  explicacion = "La ganancia es la diferencia entre el precio de venta menos el precio de costo multiplicado por las unidades que vendiste",
  vacio,
  tasas,
  claveDeUrl,
  seccion,
  arriba,
  children,
}: {
  /** `?abrir=` value that opens this sheet on arrival (the assistant's links). */
  claveDeUrl?: string;
  /**
   * The block of Reportes this sheet belongs to, so a product opened from it comes back HERE and
   * not to the top of the screen (owner's request of 2026-12-27). Without it, to Reportes plain.
   */
  seccion?: Seccion;
  titulo: string;
  /** La banda gris bajo el buscador. Solo la dibuja «Productos disponibles». */
  encabezado?: { titulo: string; sub: string };
  /** Las filas de tarjetas de dinero. Vacío en la hoja de un proveedor. */
  filas: FilaDeDinero[];
  productos: ProductoDeHoja[];
  // ── ¿LA TARJETA LLEVA EL CHIP DE EXISTENCIAS? ─────────────────────
  //
  // SOLO DOS DE LOS CINCO FRAMES LO DIBUJAN: «Productos disponibles»
  // (`1673:22429`, chip verde «Disponible: 000») y «Referencias agotadas»
  // (`1673:22895`, chip rojo «Agotado»). «Por agotarse», «Margen por
  // producto» y «Más vendidos» llevan la tarjeta sin chip.
  //
  // Lo llevaban las cinco hasta el 2026-10-29, cuando el dueño pidió ceñirse
  // al Figma. LO QUE SE PIERDE, y se dice en voz alta: en «Por agotarse» el
  // chip era justo la cifra que esa hoja viene a contestar --cuántas
  // unidades quedan-- y ahora hay que entrar a la ficha para verla.
  conChip?: boolean;
  /** The line under the title. «Más devueltos» has no profit to explain. */
  explicacion?: string;
  /** `owners.low_stock_threshold`. Needed even when `conChip` is false: it costs nothing and keeps the two sheets that do draw it from being special-cased by their callers. */
  umbral: number;
  /** Qué decir cuando la lista está vacía. */
  vacio: { titulo: string; sub: string };
  /** Bs por dólar y por euro, para la línea pequeña. `null` en Colombia. */
  tasas: { usd: number; eur: number } | null;
  /** La tarjeta que abre la hoja. */
  children: React.ReactNode;
  /** A block above the search: a supplier's «Datos del proveedor» (2026-12-17). */
  arriba?: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [abierta, setAbierta] = useHojaDesdeLaUrl(claveDeUrl ?? "");

  const visibles = useMemo(() => {
    // The same search as every other product box, forgiving since 2026-12-17 (owner's
    // «Sí, a todos»): two different searches in one app is a bug nobody attributes to the
    // search. `forgivingFilter` keeps this sheet's own order for what the old rule found.
    return forgivingFilter(query, productos, (p) => p.nombre);
  }, [productos, query]);
  useSearchEvent("report_products_sheet", query, visibles.length);

  return (
    <Sheet
      open={abierta}
      onOpenChange={(abrir) => {
        if (abrir) track("Report Sheet Opened", { hoja: titulo });
        setAbierta(abrir);
      }}
    >
      <SheetTrigger asChild>{children}</SheetTrigger>
      {/* `max-h-[90svh]` Y NO `vh`: `vh` mide el viewport GRANDE --el que
          habría sin la barra del navegador-- así que en un teléfono con la
          barra a la vista ese porcentaje es más alto que la pantalla. */}
      <SheetContent side="bottom" className="flex max-h-[90svh] flex-col rounded-t-xl">
        <SheetHeader>
          <SheetTitle>{titulo}</SheetTitle>
          {/* VA EN LA CABECERA Y NO EN EL CUERPO para que se quede quieto
              cuando la lista se desplaza: explica lo que se está mirando, así
              que irse de pantalla al tercer producto es justo cuando deja de
              servir. */}
          <p className="text-sm font-normal text-muted-foreground">
            {explicacion}
          </p>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-6">
          {arriba}
          {/* EL BUSCADOR SOLO SI HAY A QUIÉN BUSCAR, con el mismo corte que
              `reportes-plazos-sheet.tsx`: *«con tres filas ocupa más de lo que
              ahorra, y con cero deja una hoja que pide filtrar una lista
              vacía»*. El frame lo dibuja siempre; esa decisión es de la misma
              pantalla y de la misma semana, así que manda. */}
          {productos.length > 5 ? (
            <SearchField value={query} onChange={setQuery} placeholder="Buscar producto" />
          ) : null}

          {encabezado ? (
            // `-mx-4 px-4` PARA QUE LA BANDA LLEGUE A LOS BORDES, como el
            // frame: su contenedor mide los 370 enteros, no los 338 del
            // contenido.
            <div className="-mx-4 flex flex-col gap-0.5 bg-muted/50 px-4 py-3">
              <p className="text-base font-medium">{encabezado.titulo}</p>
              <p className="text-sm text-muted-foreground">{encabezado.sub}</p>
            </div>
          ) : null}

          {filas.map((f) =>
            f.tarjetas.length ? (
              <div key={f.rotulo} className="flex gap-3">
                {f.tarjetas.map((t) => (
                  <TarjetaDinero key={`${t.rotulo}-${t.dinero.currency}`} t={t} tasas={tasas} />
                ))}
              </div>
            ) : null,
          )}

          {visibles.length === 0 ? (
            query.trim() ? (
              // EL BUSCADOR NO ENCONTRÓ NADA. No vale el texto de «no hay
              // productos aquí»: la lista tiene productos y lo que falla es
              // el nombre escrito.
              <EmptyState
                title={`No encontramos «${query.trim()}»`}
                subtitle="Revisa el nombre del producto."
              />
            ) : (
              <EmptyState title={vacio.titulo} subtitle={vacio.sub} />
            )
          ) : (
            // LA LISTA SE DESPLAZA DENTRO DE LA HOJA, no la hoja entera: con
            // veinte productos el título y el buscador se quedan a la vista.
            <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
              {visibles.map((p) => (
                <li key={p.id}>
                  <FilaDeProducto p={p} conChip={conChip} umbral={umbral} seccion={seccion} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function TarjetaDinero({
  t,
  tasas,
}: {
  t: TarjetaDeDinero;
  tasas: { usd: number; eur: number } | null;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-[10px] border p-3">
      <span className="text-xs text-muted-foreground">{t.rotulo}</span>
      <Importe d={t.dinero} grande />
      <LineaEnBs d={t.dinero} tasas={tasas} />
      {t.nota ? (
        // `leading-3.5` Y NO EL DE POR DEFECTO: a 165px de ancho esta nota cae
        // en dos o tres renglones, y con el interlineado normal la tarjeta
        // crecía lo bastante como para descolocar a su pareja de al lado.
        <span className="pt-0.5 text-[11px] leading-3.5 text-muted-foreground">{t.nota}</span>
      ) : null}
    </div>
  );
}

// ── A BIG AMOUNT SHRINKS TO FIT; IT NEVER SPLITS ─────────────────────────
//
// It was `break-all` at a fixed 24px. In a half-width card at 375px (about 117px
// for the figure, after the flag), «$34.386,70» does not fit, and the owner's
// screenshot of 2026-12-09 showed «$34.386,7» with the «0» alone on the next
// line -- an amount read as $34.386,7 and a stray zero.
//
// Now the line is a size container and the figure takes
// `min(24px, (width − flag) / (characters × 0.6))`: 24px whenever it fits, as
// the frame draws it, and only as small as it has to be otherwise. 0.6em is a
// safe width for a tabular digit; dots and commas are narrower. Floor of 12px;
// below that `overflow-wrap: anywhere` is the last resort, for amounts in the
// billions.
//
// A FREE-TEXT CURRENCY («230,00 pesos argentinos») keeps 24px and wraps between
// words instead: shrinking 25 characters into 117px would leave it unreadable.
function Importe({ d, grande = false }: { d: Dinero; grande?: boolean }) {
  const usdEur = useUsdEurDecimals();
  const texto = formatDinero(d, usdEur);
  const conocida = esMonedaConocida(d.currency);
  const ajusta = grande && conocida;
  return (
    <span
      className={`flex items-center gap-1.5 ${grande ? "text-2xl leading-8" : "text-sm"} tabular-nums`}
      style={ajusta ? { containerType: "inline-size" } : undefined}
    >
      {/* LA BANDERA SOLO SI EXISTE. Con una moneda libre --«pesos
          argentinos»-- `FLAG_SRC` da `undefined` y `next/image` pinta un
          `<img>` sin `src`, que su propia cabecera describe como el fallo que
          hace al navegador recargar la página entera. */}
      {esMonedaConocida(d.currency) ? (
        <CurrencyFlagIcon currency={d.currency} className="size-4 shrink-0" />
      ) : null}
      <span
        className={`min-w-0 ${ajusta ? "[overflow-wrap:anywhere]" : "break-words"}`}
        style={
          ajusta
            ? { fontSize: `max(0.75rem, min(1.5rem, calc((100cqw - 22px) / ${(texto.length * 0.6).toFixed(2)})))` }
            : undefined
        }
      >
        {texto}
      </span>
    </span>
  );
}

/**
 * La línea «Bs. 000.000.000» del frame.
 *
 * NO SE DIBUJA SIN TASA, en vez de salir en cero. Un negocio colombiano no
 * tiene bolívares, y uno venezolano con el BCV caído tampoco tiene una cifra
 * que enseñar -- `Bs. 0,00` sería un dato falso con pinta de dato, que es
 * exactamente lo que la tarjeta de «Referencias agotadas» ya evita no
 * dibujando su chip de dinero.
 *
 * «HOY» IS NOT IN THE FRAME AND GOES ANYWAY, owner's decision of 2026-11-06. This is a total
 * of the period at today's rate, so without the word it reads as what it was worth then, and
 * it changes every morning with nothing sold. `reportes-facturacion.tsx` says it the same way.
 */
function LineaEnBs({
  d,
  tasas,
}: {
  d: Dinero;
  tasas: { usd: number; eur: number } | null;
}) {
  if (!tasas) return null;
  const tasa = d.currency === "USD" ? tasas.usd : d.currency === "EUR" ? tasas.eur : null;
  if (tasa == null || !(tasa > 0)) return null;
  return (
    <span className="truncate text-xs text-muted-foreground tabular-nums">
      {formatBsHoy(d.amount * tasa)}
    </span>
  );
}

// ── THE «DINERO EN INVENTARIO» LINES — owner's request of 2026-12-09 ──────
//
// His own example sets the shape: *«5 zapatos costo 10USD = 50 USD, ganancia
// estimada XX»*. So the multiplication is written out, not just its result:
// the owner checks it against his shelf by counting, and a bare «$50,00» cannot
// be checked.
//
// WRAPS, DOES NOT TRUNCATE: at 375px «12,5 kg × $1.234,56 = $15.432,00» does not
// fit on one line, and cutting it eats the total, which is the figure the row
// is for. Same lesson as the «en mercancía» chip in `reportes-inventario.tsx`.
//
// No cost -> it says so and that it does not add up, instead of «$0,00», which
// would claim the stock is worth nothing (owner's choice of the same day).
function LineasDeInventario({ d }: { d: DineroDeProducto }) {
  const usdEur = useUsdEurDecimals();
  const unidades = `${formatCantidad(d.cantidad)}${d.unidad ? ` ${d.unidad}` : ""}`;
  if (!d.monto || !d.costoUnitario) {
    return (
      <span className="text-xs text-muted-foreground tabular-nums">
        {unidades} · Sin costo, no suma al total
      </span>
    );
  }
  return (
    <>
      <span className="flex items-start gap-1.5 text-xs tabular-nums">
        {esMonedaConocida(d.monto.currency) ? (
          <CurrencyFlagIcon currency={d.monto.currency} className="mt-px size-3.5 shrink-0" />
        ) : null}
        <span className="min-w-0">
          {unidades} × {formatDinero(d.costoUnitario, usdEur)} = {formatDinero(d.monto, usdEur)}
        </span>
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">
        {d.ganancia && d.margenPct != null
          ? `Ganancia estimada: ${formatDinero(d.ganancia, usdEur)} (${d.margenPct.toLocaleString("es-VE", { maximumFractionDigits: 1 })}%)`
          : "Ganancia estimada: — · sin margen anotado"}
      </span>
    </>
  );
}

function FilaDeProducto({
  p,
  conChip,
  umbral,
  seccion,
}: {
  p: ProductoDeHoja;
  conChip: boolean;
  /** `owners.low_stock_threshold`: what «running low» means for this shop. */
  umbral: number;
  /** The block to come back to from the product's sheet. See `lib/product-origin.ts`. */
  seccion?: Seccion;
}) {
  const usdEur = useUsdEurDecimals();
  const foto = p.fotoPath || null;
  // LOS ESTADOS SE DECIDEN EN `StockBadge` desde el 2026-10-29, y con ellos se
  // fue de aquí la razón que los separaba — que sigue siendo cierta y está
  // escrita en `lib/products/availability.ts`: «Sin cantidad anotada» es gris y
  // no rojo porque el rojo afirma algo sobre la estantería, y aquí lo que falta
  // es el DATO. Confundirlos manda al tendero a reponer algo que tiene de
  // sobra.

  const clases = "flex items-center gap-3 rounded-[10px] border border-l-4 border-l-foreground p-2";
  const cuerpo = (
    <>
      {/* `unoptimized` ES OBLIGATORIO. Sin él `next/image` exige el dominio de
          Supabase en `next.config.ts` y, como no está, LANZA al pintar: no
          sale una foto rota, se cae la pantalla entera. Pasó el 2026-10-28 en
          `reportes-aviso-sheet.tsx`. */}
      <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
        {foto ? (
          <ProductThumbnail path={foto} alt="" width={48} height={48} fit="list" className="size-12" />
        ) : (
          <ProductInitials name={p.nombre} className="text-base" />
        )}
      </span>

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-semibold">{p.nombre}</span>
        {p.enInventario ? (
          <LineasDeInventario d={p.enInventario} />
        ) : p.devueltas != null ? (
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            Devuelto: {formatCantidad(p.devueltas)}
            {p.unidad ? ` ${p.unidad}` : ""}
            {p.sinFicha ? " · En la papelera" : ""}
          </span>
        ) : p.ganancia ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            {esMonedaConocida(p.ganancia.currency) ? (
              <CurrencyFlagIcon currency={p.ganancia.currency} className="size-3.5 shrink-0" />
            ) : null}
            <span className="truncate">{formatDinero(p.ganancia, usdEur)} de ganancia</span>
          </span>
        ) : (
          // SE DICE POR QUÉ NO HAY CIFRA, y no se deja la línea en blanco ni
          // se escribe «$0,00 de ganancia», que sería afirmar que no dejó
          // nada. Las causas están en `ganancia.ts`: sin costo escrito, costo
          // en moneda «Otra», o sin tasa para cruzar las dos monedas.
          <span className="truncate text-xs text-muted-foreground">Sin ganancia calculable</span>
        )}
        {/* THE FOURTH STATE ARRIVED ON 2026-10-29 and the three written here
            by hand could not express it: at or below the owner's alert
            threshold the chip is amber with its figure. Naming the products
            nobody counted is half of what this sheet is for. */}
        {conChip ? (
          <StockBadge quantity={p.cantidad} threshold={umbral} />
        ) : null}
      </span>

      {p.sinFicha ? null : <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
    </>
  );

  if (p.sinFicha) return <div className={clases}>{cuerpo}</div>;
  return (
    <Link
      href={productHref(p.id, seccion ? { kind: "reportes", seccion } : { kind: "pantalla", key: "reportes" })}
      className={`${clases} transition-colors active:bg-accent`}
    >
      {cuerpo}
    </Link>
  );
}
