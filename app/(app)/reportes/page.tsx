import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { getOwnerShellRow, getRequestClient } from "@/lib/supabase/current-user";
import { readAllPages } from "@/lib/supabase/read-all";
import { OwnerUnavailableDialog } from "@/components/owner-unavailable-dialog";
import { ScreenHeader } from "@/components/dashboard/screen-header";
import { MarcarPantallaVacia } from "@/components/dashboard/pantalla-vacia-marcador";
import {
  ReportesClientSearch,
  ReportesEntitySearch,
} from "@/components/dashboard/reportes-controls";
import { ReportesAncla } from "@/components/dashboard/reportes-ancla";
import { ReportesAnalitica } from "@/components/dashboard/reportes-analitica";
import { ReportesDescargar } from "@/components/dashboard/reportes-descargar";
import { ReportesFechaFiltro } from "@/components/dashboard/reportes-fecha";
import { mensajeDelMotivo } from "@/lib/reports/exportar-movimientos";
import { ReportesTabs } from "@/components/dashboard/reportes-tabs";
import { ReportesAsistente } from "@/components/dashboard/reportes-asistente";
import { apartadoDe } from "@/lib/reports/apartados";
import { etiquetaDelRango, rangoDe, textoDelRango } from "@/lib/reports/rango";
import { ReportesFacturacion } from "@/components/dashboard/reportes-facturacion";
import { cargarFacturacion } from "@/lib/reports/facturacion";
import { cargarAbonosAApartados } from "@/lib/reports/abonos-a-apartados";
import { ReportesInventario } from "@/components/dashboard/reportes-inventario";
import { cargarInventario } from "@/lib/reports/inventario";
import {
  cargarCierreDelDia,
  cargarCierreDelMes,
  cargarVentasDelDia,
  hoyDelNegocio,
  ultimoMesCerrado,
} from "@/lib/reports/cierre-del-mes";
import {
  mesDelNegocio,
  mesDelSelector,
  mesesDelSelector,
  primerInstanteConMovimientos,
  semanaEnCurso,
} from "@/lib/reports/cierres-por-tramo";
import { redirect } from "next/navigation";
import { ALIAS_DE_SECCION, SECCIONES, type Seccion } from "@/lib/reports/secciones";
import { cargarProveedores } from "@/lib/reports/proveedores";
import { loadSupplierDetails } from "@/lib/reports/supplier-details";
import { loadInvoiceRows, type InvoiceRow } from "@/lib/suppliers/load";
import { loadLowStockThreshold } from "@/lib/products/low-stock-threshold";
import { ReportesProveedores } from "@/components/dashboard/reportes-proveedores";
import { getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import { readOwnerCountry } from "@/lib/owner-country";
import type { OwnerCountry } from "@/lib/types";
import { requirePageContext } from "@/lib/auth/session-context";

// ═══════════════════════════════════════════════════════════════════════
// REPORTES — reescrita al frame `1502:10283` el 2026-10-27
//
// Encargo del dueño: *«tendrá tres tabs en versión dark como la sección
// superior de reportes: Clientes, Inventario y Proveedores»*, con el primero
// renombrado a **Facturación** al pasar los frames.
//
// ───────────────────────────────────────────────────────────────────────
// QUÉ SE VA DE AQUÍ, DICHO EN VOZ ALTA
//
// La versión anterior (frame `1074:30167`, del 2026-10-04) era una tarjeta por
// libro con su gráfico de **Fiado contra Abono**. El frame nuevo no lo dibuja:
// en su lugar hay un gráfico de **Ventas** por moneda y otro de
// **Transacciones** por tipo. No es lo mismo, y conviene saber qué se pierde
// -- la comparación directa entre lo que se fía y lo que se cobra, que ahora
// hay que leer de las barras de Transacciones.
//
// ───────────────────────────────────────────────────────────────────────
// TRES CONTROLES EN LA URL, no en estado de cliente
//
// `?tab=`, `?periodo=` y `?cliente=`. Los dos últimos ya vivían ahí; el
// primero se suma por la misma razón que ellos: el servidor sabe qué pintar,
// así que no se cargan los datos de los tres apartados para enseñar uno.
//
// ───────────────────────────────────────────────────────────────────────
// «DESCARGAR» YA ESTÁ, Y A MEDIAS A PROPÓSITO
//
// Hasta el 2026-10-27 esta nota decía que el botón del frame `1502:10291` no
// estaba porque su nota suelta pide `.xlsx`, `.pdf` y envío por correo -- tres
// dependencias nuevas, cada una con `new-api-risk-review` obligatorio.
//
// LO QUE CAMBIÓ es una decisión del dueño ese mismo día: esta entrega es solo
// lo visible, con **descarga directa al teléfono en `.csv`** y sin correo. El
// envío, el `.xlsx`, el `.pdf` y el correo mensual por apartado quedan para
// una segunda entrega, con su propia reseña de dependencias.
//
// Y el menú dibuja **una sola fila**, no las dos del frame: Inventario y
// Proveedores son estado vacío, así que no hay nada que descargar de ellos.
// La razón entera está en `reportes-descargar.tsx`.
// ═══════════════════════════════════════════════════════════════════════

export default async function ReportesPage({
  searchParams,
}: {
  searchParams: Promise<{
    producto?: string;
    proveedor?: string;
    periodo?: string;
    desde?: string;
    hasta?: string;
    cliente?: string;
    tab?: string;
    // What a WhatsApp button carries instead of `#seccion` (see `ReportesAncla`).
    seccion?: string;
    // `1` when a transaction's back arrow brings the owner back to the close he opened it from
    // (`lib/transaction-origin.ts`): the sheet reopens at the level he left.
    vuelta?: string;
    // Opens a sheet on arrival (the assistant's links). Read by the sheets, through
    // `useHojaDesdeLaUrl`; listed so the redirect below carries it.
    abrir?: string;
    // Los pone la ruta de descarga al volver aquí tras un fallo. Ver
    // `app/api/reportes/movimientos/route.ts`.
    export?: string;
    motivo?: string;
  }>;
}) {
  const parametros = await searchParams;
  const { periodo, desde, hasta, cliente, producto, proveedor, tab, seccion, vuelta, export: exportado, motivo } =
    parametros;

  // A WHATSAPP ADDRESS WHOSE BLOCK MOVED is sent on to where the block is now, with the rest of
  // its query (`periodo=7d` above all). Before anything is loaded: the old tab would be read
  // for nothing. See `ALIAS_DE_SECCION`.
  const alias = seccion ? ALIAS_DE_SECCION[seccion as Seccion] : undefined;
  if (alias) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(parametros)) if (typeof v === "string") q.set(k, v);
    q.set("tab", SECCIONES[alias].tab);
    q.set("seccion", alias);
    redirect(`/reportes?${q.toString()}`);
  }
  // Cualquier valor desconocido cae en el de por defecto en vez de reventar:
  // estos parámetros van en una URL que el dueño puede compartir o teclear
  // mal, y un informe no vale una pantalla caída.
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const usdEur = await ownerUsdEurDecimals(supabase, ctx.ownerId);

  // THE FIRST MOVEMENT OR SALE, read before the range: with no date chosen the
  // range runs from it (owner's decision of 2026-12-08, `lib/reports/rango.ts`).
  // The month selector of the closes reads the same answer further down. A
  // failure starts the total range today, which reads as an empty period and
  // not as a broken screen.
  const primerInstante = await primerInstanteConMovimientos(supabase, ctx.ownerId).catch((e: Error) => {
    console.error("[reportes] primer movimiento:", e.message);
    return null;
  });
  const rango = rangoDe({ desde, hasta, periodo }, new Date(), primerInstante);
  // POR COBRAR, PEDIDOS, PLAZOS AND MEJORES PAGADORES FOLLOW A DATE THE OWNER
  // CHOSE (2026-12-08), and only that. The legacy `?periodo=7d` comes from
  // WhatsApp buttons Meta approved: `negocio_resumen` states «Plazos vencidos»
  // over every fiado and opens this screen with `periodo=7d`, so cutting Plazos
  // to those seven days would contradict the message on the screen it opens
  // (CLAUDE.md, «Cada cambio en Reportes se evalúa contra las plantillas»).
  const estadoEnRango = Boolean(desde || hasta) && !rango.total;
  const apartado = apartadoDe(tab);
  const periodoTexto = textoDelRango(rango);

  const [clients, { data: owner }, ownerRate] = await Promise.all([
    // PL-34: every row, not the first 1,000 (lib/supabase/read-all.ts).
    // A failed read still means «no list», as when the error was dropped.
    readAllPages<{ id: string; name: string; document_id: string | null; document_type: string | null }>(
      (from, to) =>
        supabase
          .from("clients")
          .select("id, name, document_id, document_type", { count: "exact" })
          .eq("owner_id", ctx.ownerId)
          .is("trashed_at", null)
          .is("deleted_at", null)
          .order("name")
          .order("id")
          .range(from, to),
    ).catch((e: unknown) => {
      console.error("[reportes] clients:", e instanceof Error ? e.message : e);
      return [];
    }),
    getOwnerShellRow(supabase, ctx.ownerId),
    // Display only: never waits for the BCV fetch (RefreshWait in ensure-fresh.ts).
    getOwnerRateContext(supabase, ctx.ownerId, { refresh: "background" }),
  ]);

  // La misma guarda que Inicio, y por la misma razón: no saber el país no es
  // saber que es CO. Adivinar aquí le dibujaría a un negocio venezolano el
  // informe colombiano -- que no es un mensaje de error, es un informe vacío
  // que parece «tuviste una semana floja».
  const ownerCountry =
    (owner?.country as OwnerCountry | undefined) ?? (await readOwnerCountry(supabase, ctx.ownerId));
  if (!ownerCountry) return <OwnerUnavailableDialog />;

  // Un id desconocido u oculto es simplemente «sin filtro». En silencio y a
  // propósito: la alternativa es un 404 en una pantalla cuyo trabajo es
  // enseñar números, por un parámetro que pudo llegar en un enlace compartido.
  const selected = (clients ?? []).find((c) => c.id === cliente) ?? null;

  // SOLO SE CARGA EL APARTADO QUE SE VA A PINTAR. Es la misma razón por la
  // que la pestaña vive en la URL: traer los datos de los tres para enseñar
  // uno es pagar tres consultas por pantalla.
  const facturacion =
    apartado === "facturacion"
      ? await cargarFacturacion({
          supabase,
          ownerId: ctx.ownerId,
          rango,
          dosLibros: ownerRate !== null,
          // PARA EL PUNTAJE de «Mejores pagadores», que necesita el saldo
          // combinado de un negocio con dos libros. `null` en Colombia.
          effectiveRate: ownerRate?.effectiveRate ?? null,
          clientId: selected?.id ?? null,
          estadoEnRango,
        })
      : null;

  // EL FILTRO POR CLIENTE NO SE LE PASA, y no es un olvido: Inventario habla
  // de productos, no de clientes. «Cuántas referencias te quedan» no cambia
  // porque estés mirando a una persona, y filtrarlo daría la cifra de todo el
  // negocio con un rótulo que promete lo contrario.
  // ── LAS TASAS DEL DÍA ────────────────────────────────────────────────
  //
  // Hacen falta para restar un costo en dólares de una venta en euros, que
  // **en dev es más de la mitad de las líneas vendidas** -- medido el
  // 2026-10-28. Ver la cabecera de `lib/reports/ganancia.ts`.
  //
  // SE ARMAN A MANO EN VEZ DE LLAMAR A `getBolivarRates`, y a propósito: esa
  // función además sale a CriptoYa a buscar el precio del USDT, y aquí no se
  // usa ninguna cifra en USDT --`sale_lines.currency` solo admite USD, EUR y
  // COP--. Es el mismo `usdt: null` deliberado de `app/c/[token]/page.tsx`:
  // una llamada de red por un dato que nadie va a pintar.
  const rates = ownerRate
    ? { usd: ownerRate.effectiveRate.usd, eur: ownerRate.effectiveRate.eur }
    : null;
  const tasas = rates ? { usd: rates.usd, eur: rates.eur } : null;

  // ── LAS LISTAS QUE ALIMENTAN LOS DOS BUSCADORES ──────────────────────
  //
  // Se piden solo en su apartado, igual que los datos: traer el catálogo
  // entero para pintar Facturación sería pagar una consulta por una pantalla
  // que no la usa.
  // PL-34: every row, not the first 1,000 (lib/supabase/read-all.ts).
  // A failed read still means «no list», as when the error was dropped.
  const productosParaBuscar =
    apartado === "inventario"
      ? await readAllPages<{ id: string; name: string }>((from, to) =>
          supabase
            .from("products")
            .select("id, name", { count: "exact" })
            .eq("owner_id", ctx.ownerId)
            .is("trashed_at", null)
            .order("name")
            .order("id")
            .range(from, to),
        ).catch((e: unknown) => {
          console.error("[reportes] products:", e instanceof Error ? e.message : e);
          return null;
        })
      : null;

  const inventario =
    apartado === "inventario"
      ? await cargarInventario({
          supabase,
          ownerId: ctx.ownerId,
          rango,
          rates,
          productId: producto ?? null,
        }, usdEur)
      : null;

  // «Cierre del día» and «Cierre de …», at the top of Facturación since the owner's request of
  // 2026-11-17 (the month was in Inventario until then), and the week between them since
  // 2026-12-07. The month is the same computation the `cierre_mensual` WhatsApp sends (which
  // month the card opens on is decided below); the day is today so far at the business. All
  // ignore the range picked above. A failure costs the card, never the tab.
  //
  // NOT WITH A CLIENT PICKED: both are the whole business, and under «Mostrando solo Ana» a
  // business-wide figure reads as hers.
  const ahora = new Date();
  const mesCerrado = ultimoMesCerrado(ahora, ownerCountry);
  const hoy = hoyDelNegocio(ahora, ownerCountry);
  const conCierres = apartado === "facturacion" && !selected;
  const fallaDelCierre = (que: string) => (e: unknown) => {
    console.error(`[reportes] ${que}:`, e instanceof Error ? e.message : e);
    return null;
  };
  // THE FOUR TYPES OF EACH CLOSE (owner's request of 2026-11-17) are the Facturación cards'
  // own arithmetic over the close's span, through the same loader with `soloTransacciones`:
  // one rule for «De contado», «Abonos», «Fiados» and «Devoluciones» everywhere on the screen.
  const desgloseDe = (desdeUtc: string, hastaExclusivoUtc: string) =>
    cargarFacturacion({
      supabase,
      ownerId: ctx.ownerId,
      rango: { desde: new Date(desdeUtc), hasta: new Date(new Date(hastaExclusivoUtc).getTime() - 1) },
      dosLibros: ownerRate !== null,
      soloTransacciones: true,
    });
  // THE WEEK AND THE MONTH OF THE CARDS (owner's request of 2026-12-07, section 2510:1206).
  // The week is Monday to today. The month is the CURRENT one («Con el mes corriente por
  // defecto»), ALWAYS since 2026-12-09. When the `cierre_mensual` WhatsApp sent him here
  // (`seccion=cierre-del-mes`, what its `margen` alias becomes above) the month's sheet opens by
  // itself and loads the last closed month, the one the message states (`ReportesCierreDelMes`):
  // the card stays on the current month, next to today's and this week's.
  const semana = semanaEnCurso(ahora, ownerCountry);
  const mesInicial = mesDelSelector(hoy.year, hoy.month, ahora, ownerCountry);
  const mesDelCierre = mesDelNegocio(mesInicial.year, mesInicial.month, ownerCountry);
  const [
    cierreDelMes,
    cierreDelDia,
    ventasDelDia,
    desgloseDelMes,
    desgloseDelDia,
    cierreDeLaSemana,
    desgloseDeLaSemana,
    primerMovimiento,
  ] = conCierres
    ? await Promise.all([
        cargarCierreDelMes(supabase, ctx.ownerId, ownerCountry, mesDelCierre, usdEur).catch(fallaDelCierre("cierre del mes")),
        cargarCierreDelDia(supabase, ctx.ownerId, ownerCountry, hoy, usdEur).catch(fallaDelCierre("cierre del día")),
        cargarVentasDelDia(supabase, ctx.ownerId, ownerCountry, hoy, usdEur).catch(fallaDelCierre("ventas del día")),
        desgloseDe(mesDelCierre.desdeUtc, mesDelCierre.hastaExclusivoUtc).catch(fallaDelCierre("desglose del mes")),
        desgloseDe(hoy.desdeUtc, hoy.hastaExclusivoUtc).catch(fallaDelCierre("desglose del día")),
        // The loader only reads the span's bounds; the month fields are filled so the type holds.
        cargarCierreDelMes(supabase, ctx.ownerId, ownerCountry, {
          year: hoy.year,
          month: hoy.month,
          monthName: "",
          desdeUtc: semana.desdeUtc,
          hastaExclusivoUtc: semana.hastaExclusivoUtc,
        }, usdEur).catch(fallaDelCierre("cierre de la semana")),
        desgloseDe(semana.desdeUtc, semana.hastaExclusivoUtc).catch(fallaDelCierre("desglose de la semana")),
        // Read once at the top, for the range. A failure (null) only shortens the selector.
        Promise.resolve(primerInstante),
      ])
    : [null, null, null, null, null, null, null, null];
  const mesesDelCierre = mesesDelSelector(primerMovimiento, ahora, ownerCountry);

  // «ABONOS A APARTADOS» (CT-186, stage 5): the period and the client filter apply, like every
  // Facturación block but the two closes. A failed read costs the block, never the tab.
  const abonosAApartados =
    apartado === "facturacion"
      ? await cargarAbonosAApartados({ usdEur, supabase, ownerId: ctx.ownerId, rango, clientId: selected?.id ?? null })
          .then((r) => (r.hayApartados ? r.porLibro : null))
          .catch((e: unknown) => {
            console.error("[reportes] abonos a apartados:", e instanceof Error ? e.message : e);
            return null;
          })
      : null;

  const productoElegido =
    (productosParaBuscar ?? []).find((p) => p.id === producto)?.name ?? null;

  // EL FILTRO POR CLIENTE TAMPOCO SE LE PASA, por la misma razón que a
  // Inventario: un proveedor no cambia porque estés mirando a una persona.
  // TODOS los proveedores alimentan el buscador, y la lista que se pinta
  // puede venir acotada a uno. Son dos llamadas a la misma función con el
  // mismo rango, así que la segunda sale de la caché de `fetch` de Next.
  const proveedoresTodos =
    apartado === "proveedores"
      ? await cargarProveedores({ supabase, ownerId: ctx.ownerId, rango, rates }, usdEur)
      : null;

  // EL UMBRAL, SOLO PARA PROVEEDORES. Inventario ya trae el suyo dentro de
  // `cargarInventario`; esta pestaña no carga nada de inventario y aun así sus
  // hojas listan productos, que desde el 2026-10-29 se gradúan con él. Las dos
  // leen la MISMA columna, así que no pueden discrepar: lo que se evita con el
  // condicional es una consulta por una pestaña que no la va a usar.
  const umbralDeStock =
    apartado === "proveedores" ? await loadLowStockThreshold(supabase, ctx.ownerId) : 0;
  // «Datos del proveedor» for each sheet (migration 272), only on this tab.
  const datosDeProveedores =
    apartado === "proveedores" ? await loadSupplierDetails(supabase, ctx.ownerId) : {};
  // Their invoices (CT-197). A failed read costs the list, never the tab.
  const facturasDeProveedores: Record<string, InvoiceRow[]> = {};
  if (apartado === "proveedores") {
    const filas = await loadInvoiceRows(supabase, ctx.ownerId).catch((e: unknown) => {
      console.error("[reportes] facturas de proveedores:", e instanceof Error ? e.message : e);
      return [];
    });
    for (const i of filas) if (i.supplier_key) (facturasDeProveedores[i.supplier_key] ??= []).push(i);
  }
  const proveedores = proveedor
    ? (proveedoresTodos ?? []).filter((f) => f.clave === proveedor)
    : proveedoresTodos;
  const proveedorElegido =
    proveedoresTodos?.find((f) => f.clave === proveedor)?.nombre ?? null;

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* UN ANCLA SOLA BASTA. Si la URL trae `#mas-vendidos` sin su
          `?tab=inventario`, esto corrige la pestaña -- el fragmento no llega
          al servidor, asi que no hay otra forma. Ver su propio fichero. */}
      <ReportesAncla apartado={apartado} />
      {/* ¿CUÁL DE LOS TRES APARTADOS MIRAN? Su pregunta de negocio entera
          está en el propio componente. No pinta nada. */}
      <ReportesAnalitica apartado={apartado} />
      <ScreenHeader
        title="Reportes"
        subtitle={`Comportamiento de clientes y productos ${periodoTexto}.`}
        action={<ReportesDescargar mesDelCierre={mesCerrado.monthName} primerInstante={primerInstante} />}
        search={
          // ── EL BUSCADOR SOLO EN FACTURACION ─────────────────────────
          //
          // Filtra por CLIENTE, y es el unico apartado al que eso le dice
          // algo. En Inventario la pregunta es «cuantas referencias me
          // quedan», que no cambia porque estes mirando a una persona: dejarlo
          // ahi ofrecia un filtro que la pantalla ignoraba en silencio, y
          // ademas pintaba el aviso «Mostrando solo <nombre>» sobre unas
          // cifras que eran las del negocio entero.
          //
          // EL FRAME DE INVENTARIO PIDE OTRA COSA: su barra dice «Buscar
          // producto». Es un buscador distinto, sobre otra tabla, y no entra
          // en esta entrega -- se dice en vez de dejar el de clientes
          // haciendose pasar por el.
          // ── UN BUSCADOR POR APARTADO — frames `1667:19336` y
          //    `1749:14598`, encargo del dueño el 2026-10-29 ──────────
          //
          // Los tres son la MISMA barra de la cabecera con otro texto. Lo que
          // cambia es sobre qué buscan y qué parámetro ponen en la URL.
          //
          // EL PÁRRAFO DE ABAJO SE QUEDA porque sigue siendo verdad para
          // Facturación: su buscador filtra por CLIENTE, y eso no le dice
          // nada a los otros dos apartados. Lo que ha cambiado es que ahora
          // cada uno tiene el suyo en vez de heredar un filtro que ignoraba.
          apartado === "facturacion" ? (
            <ReportesClientSearch clients={clients ?? []} selectedName={selected?.name ?? null} />
          ) : apartado === "inventario" ? (
            <ReportesEntitySearch
              items={(productosParaBuscar ?? []).map((p) => ({ id: p.id, nombre: p.name }))}
              clave="producto"
              placeholder="Buscar producto"
              seleccionado={productoElegido}
              etiquetaQuitar="Quitar el filtro de producto"
            />
          ) : (
            <ReportesEntitySearch
              items={(proveedoresTodos ?? []).map((f) => ({ id: f.clave, nombre: f.nombre }))}
              clave="proveedor"
              placeholder="Buscar proveedor"
              seleccionado={proveedorElegido}
              etiquetaQuitar="Quitar el filtro de proveedor"
            />
          )
        }
        filters={
          // LOS DOS EN EL MISMO HUECO porque `ScreenHeader` tiene UNA ranura de
          // filtros, y el frame los dibuja juntos dentro del bloque oscuro: los
          // apartados arriba y el periodo debajo.
          <div className="flex flex-col gap-3">
            <ReportesTabs activo={apartado} />
            <ReportesFechaFiltro rango={rango} texto={etiquetaDelRango(rango)} />
          </div>
        }
      />

      {/* LA DESCARGA QUE NO SALIÓ SE DICE AQUÍ, y en el sitio donde el tendero
          acaba de darle al botón. La ruta vuelve con `?export=error&motivo=`
          en vez de dejar un 500 pelado en una pestaña del teléfono, que no
          tiene reintento ni app alrededor. Los mensajes viven en un solo
          sitio -- `MENSAJE_DE_FALLO` -- para que la ruta y esta pantalla no
          puedan contar versiones distintas del mismo fallo. */}
      {exportado === "error" ? (
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-lg border border-destructive/50 bg-destructive/5 px-3 py-2"
        >
          <p className="text-sm font-medium">No se pudo descargar</p>
          <p className="text-sm text-muted-foreground">{mensajeDelMotivo(motivo)}</p>
        </div>
      ) : null}

      {/* EL ASISTENTE, ENCIMA DE TODO Y DEBAJO DEL AVISO DE DESCARGA.
          Resume los TRES apartados, así que no pertenece a ninguno y va fuera
          de ellos -- y se queda igual al cambiar de pestaña, que es lo que lo
          distingue de todo lo demás de esta pantalla.

          DEBAJO del aviso de «No se pudo descargar» a propósito: ese aviso es
          la respuesta a un botón que el tendero acaba de pulsar, y empujarlo
          150px hacia abajo con un bloque que no pidió haría que pareciera que
          no pasó nada.

          SE CARGA SOLO. No recibe props ni espera a los cargadores de la
          página: pide su resumen al montarse. Es lo que mantiene a Reportes
          abriendo tan rápido como antes de que existiera. */}
      <ReportesAsistente ownerId={ctx.ownerId} />

      {/* CON UN CLIENTE ELEGIDO, LA PANTALLA LO DICE. Sin esto el informe de
          una persona se lee como el del negocio entero, que es la clase de
          error que nadie detecta mirando. */}
      {/* UN FILTRO PUESTO SE DICE, en los tres apartados. Sin esto el informe
          de un solo producto se lee como el del negocio entero -- y en
          Inventario es peor que en Facturación, porque las tres tarjetas
          dicen «1» y «0» y eso parece un catálogo vacío. */}
      {(() => {
        const nombre =
          apartado === "facturacion"
            ? (selected?.name ?? null)
            : apartado === "inventario"
              ? productoElegido
              : proveedorElegido;
        return nombre ? (
          <p className="text-sm text-muted-foreground">
            Mostrando solo <span className="font-medium text-foreground">{nombre}</span>.
          </p>
        ) : null;
      })()}

      {apartado === "facturacion" && facturacion ? (
        <ReportesFacturacion
          datos={facturacion}
          periodoTexto={periodoTexto}
          rangoTotal={!estadoEnRango}
          tasas={tasas}
          cierreDelDia={cierreDelDia}
          desgloseDelDia={desgloseDelDia}
          ventasDelDia={ventasDelDia ?? []}
          cierreDelMes={cierreDelMes}
          desgloseDelMes={desgloseDelMes}
          mesInicial={mesInicial}
          meses={mesesDelCierre}
          mesDelWhatsapp={{ year: mesCerrado.year, month: mesCerrado.month }}
          semana={semana}
          cierreDeLaSemana={cierreDeLaSemana}
          desgloseDeLaSemana={desgloseDeLaSemana}
          // The closes are cards that open a sheet (2026-12-09): none opens by itself, unless a
          // link landed on a close (the `cierre_mensual` WhatsApp lands on the month).
          cierreDeVuelta={vuelta === "1"}
          cierreAbierto={
            seccion === "cierre-del-mes"
              ? "mes"
              : seccion === "cierre-de-la-semana"
                ? "semana"
                : seccion === "cierre-del-dia"
                  ? "dia"
                  : null
          }
          country={ownerCountry}
          abonosAApartados={abonosAApartados}
        />
      ) : null}

      {/* LOS OTROS DOS APARTADOS DICEN QUÉ VAN A ENSEÑAR, y no se dibujan
          vacíos ni a medias. Sus frames existen (`1667:19321` y `1749:14583`)
          y varios de sus bloques dependen de datos que la app todavía no
          lleva -- existencias vivas y órdenes de compra--, así que pintarlos
          con lo que hay sería enseñar cifras que describen el día que se
          registró el producto. */}
      {/* LAS DOS PESTAÑAS EN CONSTRUCCIÓN SON ESTADO VACÍO, así que el
          flotante también se aparta en ellas -- la instrucción del dueño del
          2026-10-27 habla del estado vacío, no de una pantalla concreta. */}
      {/* EL FLOTANTE SOLO SE APARTA SI DE VERDAD NO HAY NADA. Desde que
          «Proveedores» pinta su lista ya no es una pantalla vacía, así que
          marcarla como tal escondería el botón de registrar en una pantalla
          con contenido. Se deja la marca para el caso que SÍ lo es: un
          negocio sin un solo producto. */}
      {apartado === "proveedores" && proveedores && proveedores.length === 0 ? (
        <MarcarPantallaVacia />
      ) : null}
      {apartado === "inventario" && inventario ? (
        <ReportesInventario
          datos={inventario}
          periodoTexto={periodoTexto}
          tasas={tasas}
        />
      ) : null}
      {apartado === "proveedores" && proveedores ? (
        <ReportesProveedores
          filas={proveedores}
          periodoTexto={periodoTexto}
          tasas={tasas}
          umbral={umbralDeStock}
          country={ownerCountry}
          datos={datosDeProveedores}
          facturas={facturasDeProveedores}
        />
      ) : null}
    </div>
  );
}
