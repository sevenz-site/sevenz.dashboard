import { MoneyDecimalsProvider } from "@/components/money-decimals";
import { asUsdEurDecimals, roundMoney, recordDecimals } from "@/lib/money/decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import Link from "next/link";
import { CodigoDeTransaccion } from "@/components/dashboard/codigo-de-transaccion";
import { DatosDelComprador } from "@/components/dashboard/datos-del-comprador";
import { backOf, transactionOriginFrom } from "@/lib/transaction-origin";
import type { SegmentoDeVenta } from "@/lib/product-origin";
import { formatDocumentId } from "@/lib/format";
import { telefonoLegible } from "@/lib/phone";
import { MetodoDePagoFila, metodoUnico } from "@/components/dashboard/metodo-de-pago-fila";
import { redirect, notFound } from "next/navigation";
import { Check } from "lucide-react";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { Button } from "@/components/ui/button";
import { CatalogOrderTrace } from "@/components/dashboard/catalog-order-trace";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import { FilaDeTotal } from "@/components/dashboard/fila-de-total";
import { FilasDeGanancia } from "@/components/dashboard/filas-de-ganancia";
import { Fila, Grupo, NOMBRE_DE_MONEDA, TARJETA } from "@/components/dashboard/detail-rows";
import { ProductosDelMovimiento } from "@/components/dashboard/productos-del-movimiento";
import { saleDeletionSummary } from "@/lib/sales/deletion-summary";
import { VentaAcciones } from "@/components/dashboard/venta-acciones";
import { DetalleBotones } from "@/components/dashboard/detalle-acciones";
import type { DatosParaCompartir } from "@/lib/share-balance";
import { getOwnerRateContextResult } from "@/lib/exchange-rate/owner-rate";
import { alDiaDelPago, formatBs, roundBs } from "@/lib/exchange-rate/format";
import { Fecha } from "@/components/fecha";
import { formatLedgerAmount, type LedgerDisplay } from "@/lib/exchange-rate/movement-display";
import { bookBalance, ceilingOfBook, lineasDe, otherFiadosOf } from "@/lib/returns/read";
import { libroDeVenta } from "@/lib/ventas-de-contado";
import { getBolivarRates } from "@/lib/products/catalog";
import { DEFAULT_LOW_STOCK_THRESHOLD } from "@/lib/products/availability";
import { gananciaDeLaTransaccion } from "@/lib/reports/transaction-profit";
import { layawayDeliveredLabel } from "@/lib/layaways/naming";
import type { ReturnMenuContext } from "@/components/dashboard/producto-mas-menu";
import type { LedgerCurrency, MovementCurrencyCode } from "@/lib/types";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { IconoVolver } from "@/components/dashboard/screen-chrome";
import { requirePageContext } from "@/lib/auth/session-context";
import { notaYFotosDeLaVenta } from "@/lib/sales/nota-y-fotos";
import { NotaYFotosDeLaVenta } from "@/components/dashboard/nota-y-fotos-de-la-venta";

export const metadata = { title: "Detalle de transacción — Sevenz" };

// LA PARTE DE UNA VENTA QUE SE PAGÓ DE CONTADO — frame `1487:9875`.
//
// ===========================================================================
// POR QUÉ ESTA PANTALLA NO EXISTÍA
//
// Una venta pagada entera **no escribe nada en `movements`**, y eso es
// deliberado: el saldo, el puntaje de crédito y las gráficas leen esa tabla, y
// un cobro de contado no es una deuda. La consecuencia era que ese dinero no
// tenía ficha ninguna — salía como una fila gris en el historial que no se
// podía tocar.
//
// ===========================================================================
// SE IDENTIFICA POR (VENTA, MONEDA), no por un id
//
// Decisión del dueño el 2026-10-20: una venta mixta produce **dos filas
// independientes**, una por moneda, y *«no se muestra ninguna dentro de la
// otra»*. Así que lo que esta pantalla enseña no es «una venta»: es la parte
// de una venta que se pagó en UNA moneda. De ahí la ruta.
//
// `cop` en la ruta es el libro de un negocio colombiano, donde `currency` es
// nulo en las filas. Un segmento vacío no vale como URL, así que el código va
// escrito y se traduce aquí.
const DEL_SEGMENTO: Record<string, LedgerCurrency | null> = {
  usd: "USD",
  eur: "EUR",
  cop: null,
};

export default async function VentaDeContadoPage({
  params,
  searchParams,
}: {
  params: Promise<{ saleId: string; moneda: string }>;
  // `?volver=` — where it was opened from, for the back arrow (`lib/transaction-origin.ts`).
  searchParams: Promise<{ volver?: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { saleId, moneda: segmento } = await params;
  if (!(segmento in DEL_SEGMENTO)) notFound();
  const moneda = DEL_SEGMENTO[segmento];

  const supabase = await getRequestClient();
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  // LA PROPIEDAD, EN CÓDIGO Y NO SOLO POR RLS. Es la regla de `CLAUDE.md` para
  // toda fila que se toca por un id del navegador. `sales` lleva `owner_id`
  // directo --la `124` lo decidió así-- y aun así se compara aquí.
  const { data: venta } = await supabase
    .from("sales")
    .select(
      "id, owner_id, created_at, client_id, transaction_code, catalog_order_id, layaway_id, usd_eur_decimals, note, photos, clients!inner(id, name, is_walk_in, document_id, document_type, whatsapp)",
    )
    .eq("id", saleId)
    .maybeSingle();

  const cliente = venta?.clients as unknown as {
    id: string;
    name: string;
    is_walk_in: boolean;
    document_id: string | null;
    document_type: string | null;
    whatsapp: string | null;
  } | null;
  if (!venta || !cliente || venta.owner_id !== ctx.ownerId) notFound();
  const origen = transactionOriginFrom((await searchParams).volver);
  const volverA = backOf(origen, cliente);

  const [lineas, { data: pagosCrudos }, ajuste, notaYFotos] = await Promise.all([
    // `conCosto` PORQUE ESTA ES LA CARA DEL DUEÑO. Ver `lineasDe`.
    lineasDe(supabase, saleId, moneda, { conCosto: true }),
    supabase
      .from("sale_payments")
      .select("amount, currency, entry_currency, entry_amount, rate_used, description, payment_method")
      .eq("sale_id", saleId),
    ownerUsdEurDecimals(supabase, ctx.ownerId),
    // The assistant's note and photos (MS-58): owner's face only, as the cost is.
    notaYFotosDeLaVenta(ctx.ownerId, venta),
  ]);
  // THE DECIMALS THE SALE WAS MADE WITH, so its lines keep adding up to what was charged
  // (`recordDecimals`). `hechoCon` goes to the returns, which the database works out with it.
  const usdEur = recordDecimals(venta.usd_eur_decimals, ajuste, lineas);
  const hechoCon = asUsdEurDecimals(venta.usd_eur_decimals);

  // NORMALISED: `sale_payments` spells the Colombian book 'COP' and `moneda` is
  // null for it. Compared raw, this screen answered 404 to every Colombian
  // cash sale until 2026-11-04.
  const pagos = (pagosCrudos ?? []).filter((p) => libroDeVenta(p.currency as string) === moneda);

  // SIN PAGOS EN ESTA MONEDA NO HAY NADA QUE ENSEÑAR. Pasa si alguien escribe
  // la ruta a mano con la moneda equivocada, y también si la parte de contado
  // se borró: en los dos casos la respuesta correcta es que no existe.
  if (pagos.length === 0) notFound();

  const total = pagos.reduce((suma, p) => suma + Number(p.amount), 0);

  // ── LO QUE EL CLIENTE ENTREGÓ, y en qué ──────────────────────────────
  //
  // No es lo mismo que el total: puede haber pagado en bolívares un libro en
  // dólares. Se suman los `entry_amount` solo si TODOS los pagos de esta
  // moneda se tecleraron igual; si se mezclaron formas --unos en bolívares y
  // otros en dólares-- no hay una sola cifra honesta que enseñar y la fila
  // «Pagó» cae a lo guardado, que siempre es cierto.
  const monedasTecleadas = new Set(pagos.map((p) => (p.entry_currency ?? moneda) as string));
  const unaSolaForma = monedasTecleadas.size === 1;
  const monedaTecleada = (unaSolaForma ? [...monedasTecleadas][0] : moneda) as MovementCurrencyCode | null;
  const entregado = unaSolaForma
    ? pagos.reduce((suma, p) => suma + Number(p.entry_amount ?? p.amount), 0)
    : total;

  // ── LA TASA SELLADA EL DÍA DEL PAGO ──────────────────────────────────
  //
  // «Al día de pago» y no «Hoy» — decisión del dueño el 2026-10-20, y va
  // contra lo que dibuja su propio frame, que dice «Hoy». Su razón: ese dinero
  // ya cambió de manos, así que su equivalente en bolívares es el del día en
  // que se pagó. El frame iba atrasado respecto a la decisión.
  //
  // Se toma la del primer pago que la tenga: los pagos de una misma venta son
  // del mismo momento, así que o la tienen todos igual o no la tiene ninguno.
  const tasaSellada = pagos.map((p) => p.rate_used).find((r) => r != null);
  // ── Y LOS BOLÍVARES TECLEADOS MANDAN SOBRE ESA CONVERSIÓN ───────────
  //
  // Regla crítica del 2026-10-24. Solo si TODOS los pagos de este libro se
  // teclearon en bolívares: con uno en bolívares y otro en divisa no hay una
  // cifra tecleada que describa el total, y entonces vale más la conversión,
  // que al menos es coherente.
  const tecleadoEnBs =
    pagos.length > 0 && pagos.every((p) => p.entry_currency === "VES" && p.entry_amount != null)
      ? roundBs(pagos.reduce((s, p) => s + Number(p.entry_amount), 0))
      : null;
  const enBs =
    tecleadoEnBs != null ? tecleadoEnBs : tasaSellada != null ? total * Number(tasaSellada) : null;

  // El libro, solo para formatear. Un negocio colombiano no lo necesita.
  // Display only: never waits for the BCV fetch (RefreshWait in ensure-fresh.ts).
  const resultado = await getOwnerRateContextResult(supabase, ctx.ownerId, { refresh: "background" });
  const ledger: LedgerDisplay | null =
    resultado.kind === "ve" ? { rate: resultado.context.effectiveRate } : null;
  const formatear = (n: number) => formatLedgerAmount(n, moneda, ledger, usdEur).primary;

  // ── EL COSTO, LA GANANCIA Y LA FICHA DE CADA PRODUCTO ────────────────
  //
  // La MISMA puerta que la ficha de un fiado (`/transacciones/[movementId]`).
  // Las dos son del dueño y las dos montan la misma lista, así que un campo
  // puesto sólo en una se guarda y se enseña a medias -- el fallo que la regla
  // «un campo nuevo entra por TODAS las puertas de su acción» describe, y que
  // no da ningún error.
  const { data: duenoDelUmbral } = await supabase
    .from("owners")
    .select("low_stock_threshold")
    .eq("id", ctx.ownerId)
    .maybeSingle();
  const umbralDeStock = duenoDelUmbral?.low_stock_threshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
  const ratesParaCosto = ledger ? await getBolivarRates(ledger.rate) : null;
  const ganancia = await gananciaDeLaTransaccion(
    supabase,
    saleId,
    moneda,
    ratesParaCosto,
    umbralDeStock, usdEur,
  );
  const numerosDeLinea = Object.fromEntries(
    Object.entries(ganancia.porLinea).map(([id, c]) => [
      id,
      {
        costo:
          c.costoUnitario == null
            ? null
            : formatLedgerAmount(roundMoney(c.costoUnitario, libroDeVenta(c.currency), usdEur), libroDeVenta(c.currency), ledger, usdEur).primary,
        // THE FIGURE GOES IN ABSOLUTE VALUE AND THE WORD CARRIES THE SIGN
        // (`ProductosDelMovimiento` turns `esPerdida` into «Pérdida» in red).
        // Owner's decision of 2026-12-17: *«deja la pérdida en rojo»*.
        ganancia:
          c.ganancia == null
            ? null
            : formatLedgerAmount(roundMoney(Math.abs(c.ganancia), libroDeVenta(c.currency), usdEur), libroDeVenta(c.currency), ledger, usdEur).primary,
        esPerdida: c.ganancia != null && c.ganancia < 0,
        costoDeHoy: c.costoDeHoy,
      },
    ]),
  );

  const descripcion = pagos.map((p) => p.description).find((d) => d != null && d !== "") ?? null;
  // How it was paid (migration 214): one method for every payment of this book, or none.
  const metodo = metodoUnico(pagos.map((p) => p.payment_method as string | null));

  // ── EL PEDIDO DEL QUE NACIÓ ESTA VENTA, SI NACIÓ DE UNO ─────────────
  //
  // `catalog_order_id` lo pone `registrarVenta` en el insert desde la
  // migración `158`. Una venta del mostrador lo tiene en `null` y aquí no se
  // consulta nada.
  //
  // `.eq("owner_id")` AUNQUE EL ID SALGA DE LA PROPIA VENTA: es la regla de
  // este repo, y el día que alguien mueva esta consulta de sitio el candado
  // viaja con ella.
  const pedidoDelCatalogo = venta.catalog_order_id
    ? ((
        await supabase
          .from("catalog_orders")
          .select("created_at, registered_at")
          .eq("id", venta.catalog_order_id as string)
          .eq("owner_id", ctx.ownerId)
          .maybeSingle()
      ).data ?? null)
    : null;

  // ── LO QUE SE LLEVA POR DELANTE «ELIMINAR VENTA» ─────────────────────
  //
  // El menú vive aquí, en UNA moneda, pero el borrado es de la venta entera
  // (ver `eliminarVenta`). Así que la confirmación tiene que nombrar todo lo
  // que desaparece, y eso se arma aquí porque aquí es donde se sabe de
  // monedas: cobros de contado de cada moneda y fiados que nacieron de ella.
  //
  // LOS FIADOS SON LO QUE DE VERDAD IMPORTA DE ESTA LISTA. Un tendero que
  // entra a quitar un cobro de contado y se lleva por delante una deuda viva
  // sin que nadie se lo dijera es el peor resultado de esta pantalla.
  const { data: fiados } = await supabase
    .from("movements")
    .select("amount, currency")
    .eq("sale_id", saleId)
    .eq("type", "charge")
    .is("deleted_at", null);

  // ── THE «⋮» OF EACH PRODUCT (migration 186) ─────────────────────────────
  //
  // A book that left a charge is not cash: its return belongs to that fiado.
  // The table of what is offered is at the top of `lib/returns/options.ts`.
  let contextoDeDevolucion: ReturnMenuContext | null = null;
  if (lineas.length > 0 && !(fiados ?? []).some((f) => (f.currency ?? null) === moneda)) {
    const { data: abiertos } = await supabase.rpc("get_open_charges_for_client", {
      p_client_id: cliente.id,
    });
    contextoDeDevolucion = {
      source: { kind: "contado", saleId, walkIn: cliente.is_walk_in },
      pendingOfFiado: 0,
      bookBalance: await bookBalance(supabase, cliente.id, moneda),
      ceiling: await ceilingOfBook(supabase, saleId, moneda, 0),
      otherFiados: otherFiadosOf(abiertos ?? [], moneda, null),
      saleMethod: metodo,
      currency: moneda,
      ledger,
    };
  }

  const { items: loQueSeLleva, payments: abonosDirigidos } = await saleDeletionSummary(
    supabase,
    { saleId, clientId: cliente.id },
    (n, c) => formatLedgerAmount(n, libroDeVenta(c as string), ledger, usdEur).primary,
  );

  // ── «COMPARTIR», LIKE A FIADO'S AND AN ABONO'S ──────────────────────
  //
  // Owner's request of 2026-11-09. The link goes to the client's own page for
  // THIS part of the sale, `/s/<token>/v/<sale>/<book>`, which exists since
  // `CT-104`; the message is the same `mensajeDeTransaccion` the other two use.
  //
  // NOT FOR THE MOSTRADOR: nobody is behind it, and minting a share link for
  // it would publish every walk-in sale of the business to whoever got the
  // link. Same rule as a return's detail.
  const compartir: DatosParaCompartir | null = cliente.is_walk_in
    ? null
    : {
        clientName: cliente.name,
        transactionCode: (venta.transaction_code as string | null) ?? null,
        enlace: { de: "dueño", clientId: cliente.id },
      };
  const rutaPublica = `v/${saleId}/${segmento}`;

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* LA BARRA DEL FRAME: flecha a la izquierda, «⋮» a la derecha. */}
      <div className="sticky top-0 z-20 -mx-4 -mt-4 flex items-center justify-between border-b bg-background px-4 py-3">
        <Button variant="ghost" size="icon" asChild className="-ml-2">
          <Link href={volverA.href} aria-label={volverA.label}>
            <IconoVolver className="text-primary" />
          </Link>
        </Button>
        <VentaAcciones
          saleId={venta.id as string}
          clientId={cliente.id}
          loQueSeLleva={loQueSeLleva}
          // A mixed sale has a fiado too, and its abonos were left behind without a word.
          directedPayments={abonosDirigidos}
          compartir={compartir}
          rutaPublica={rutaPublica}
        />
      </div>

      <ScreenTitle>Detalle de transacción</ScreenTitle>
      <CodigoDeTransaccion codigo={(venta.transaction_code as string | null) ?? null} />
      {/* WHO BOUGHT, owner's request of 2026-12-11 (`datos-del-comprador.tsx`). Not for the
          counter («mostrador»): nobody is behind it. */}
      {cliente.is_walk_in ? null : (
        <DatosDelComprador
          nombre={cliente.name}
          documento={formatDocumentId(cliente.document_id, cliente.document_type)}
          telefono={cliente.whatsapp ? telefonoLegible(cliente.whatsapp) : "—"}
        />
      )}

      <dl className="flex flex-col gap-4">
        {/* LA TARJETA ES UN RECUADRO desde el 2026-12-11 -- frame
            `2625:26628` («De contado V9»), que el dueño ajustó ese día junto
            con los del fiado y el abono, para que las tres fichas se lean
            igual.

            SE SEPARABA CON UNA LÍNEA, no con un recuadro, por el frame
            `1487:9948`, y así estuvo hasta ese día. Queda escrito por si
            alguien se plantea devolverlo: no fue un descuido, fue una decisión
            anterior que esta sustituye.

            Y FECHA Y TIPO ENTRARON AQUÍ, bajo el título: estaban sueltos
            encima de la tarjeta. Su título sigue en 16 semibold. */}
        <div className={`${TARJETA} gap-1.5`}>
          <p className="py-2 text-base leading-6 font-semibold">
            Resumen de compra{moneda ? ` en ${NOMBRE_DE_MONEDA[moneda]}` : ""}
          </p>

          <Grupo>
          <Fila nombre="Fecha"><Fecha iso={venta.created_at as string} /></Fila>
          {/* Under «Fecha», as in every transaction: owner's decision of 2026-11-04. */}
          <Fila nombre="Tipo">
            <span className="inline-flex items-center gap-1.5">
              {/* A layaway's delivery says so, as its history row does (owner's decision of
                  2026-12-08). A business whose country could not be read gets «Apartado». */}
              {venta.layaway_id
                ? layawayDeliveredLabel(resultado.kind === "co" ? "CO" : "VE")
                : "De contado"}
              {/* EL VISTO VERDE, no la flecha del fiado — frame `1487:9953`.
                  `emerald-700` y no el `600`: medido contra blanco, el 600 da
                  3,67:1 y el piso de `DESIGN-SYSTEM.md` son 4,5. Es la misma
                  corrección que ya lleva la fila de contado del historial. */}
              <Check className="size-4 text-emerald-700 dark:text-emerald-400" aria-hidden />
            </span>
          </Fila>
          </Grupo>

          {lineas.length > 0 ? (
            <MoneyDecimalsProvider value={usdEur} madeWith={hechoCon}>
            <ProductosDelMovimiento
              productos={lineas}
              formatearMonto={formatear}
              devolucion={contextoDeDevolucion}
              numeros={numerosDeLinea}
              fichas={ganancia.fichas}
              // De dónde se entra a la ficha de un producto, para que su flecha
              // devuelva aquí (encargo del dueño del 2026-12-27). El origen de
              // ESTA pantalla viaja pegado, así que al volver su propia flecha
              // sigue sabiendo que se entró desde Reportes o desde Inicio.
              // El `as` lo respalda la guarda de arriba: un segmento que no esté
              // en `DEL_SEGMENTO` ya salió por `notFound()`.
              desde={{ kind: "venta", saleId, segmento: segmento as SegmentoDeVenta, tx: origen }}
            />
            </MoneyDecimalsProvider>
          ) : null}

          {/* ── «PAGÓ», UNA SOLA FILA — frame `1580:11620` ──────────────
              Encargo del dueño el 2026-10-23. Eran DOS filas, «Pagó» con los
              bolívares entregados y «Equivalencia» con lo que valían en el
              libro, y el frame las funde en una.

              LO QUE CAMBIA DE VERDAD ES CUÁL MANDA. Antes la cifra grande era
              la de bolívares y el libro iba debajo; ahora es al revés: arriba
              lo que entra en el libro —que es lo que mueve la cuenta— y
              debajo, en gris, los bolívares que el cliente puso en la mano.

              LOS BOLÍVARES SOLO SI SE PAGÓ EN BOLÍVARES. Pagando en la moneda
              del libro serían la misma cifra dos veces; el frame dibuja el
              caso venezolano porque es el que tiene dos. */}
          <div className="border-t pt-1.5">
            <Fila nombre="Pagó">
              <span className="inline-flex flex-col items-end">
                <span className="inline-flex items-center gap-1 text-base font-semibold tabular-nums text-money-in">
                  +{formatear(total)}
                  {moneda ? <CurrencyFlagIcon currency={moneda} className="size-4" /> : null}
                </span>
                {/* «al día del pago» PEGADO A LA CIFRA, no en su propia línea.
                    Antes era un «Al día de pago» suelto debajo de la
                    equivalencia y se leía como un rótulo más; aquí califica a
                    los bolívares, que es lo único que esa fecha explica: esa
                    cantidad valió eso ESE día, no hoy. */}
                {monedaTecleada === "VES" ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {alDiaDelPago(formatBs(entregado))}
                  </span>
                ) : null}
              </span>
            </Fila>
          </div>

          {/* THE SALE'S PROFIT SITS RIGHT ABOVE «Total», the owner's choice of
              2026-12-17 between the two placements he was shown: *«B Ganancia
              abajo»*. It is the order the fiado frame (`2627:33490`) already
              draws, so the two transaction screens read the same way.

              The drawing lives in `FilasDeGanancia`, not here: it is a value
              that shows on more than one screen (`CLAUDE.md`, «Un valor visual
              que sale en más de una pantalla NACE en un componente»), and
              writing it inline inside `DetalleDeTransaccion` is exactly what
              left this screen without it. */}
          <FilasDeGanancia totales={ganancia.totales} ledger={ledger} usdEur={usdEur} />

          {/* «Total» Y NO «Total por cobrar»: aquí no queda nada por cobrar.
              Es la diferencia que el frame `1487:9972` marca contra el del
              fiado, y es la que importa de toda esta pantalla. */}
          <FilaDeTotal
            rotulo="Total"
            cifra={formatear(total)}
            bolivares={enBs != null ? alDiaDelPago(formatBs(enBs)) : null}
            moneda={moneda}
          />
        </div>

        <Grupo>
          <MetodoDePagoFila metodo={metodo} bookCurrency={moneda} />
          <dt className="text-xs leading-5 text-muted-foreground">Descripción</dt>
          <dd className="text-sm break-words">{descripcion || "—"}</dd>
          <NotaYFotosDeLaVenta {...notaYFotos} />
        </Grupo>
      </dl>

      {/* DE DÓNDE VINO Y CUÁNTO SE TARDÓ, cuando la venta nació de un pedido
          del catálogo. Dibuja `null` cuando no, que es el caso de cualquier
          venta tecleada en el mostrador. */}
      <CatalogOrderTrace
        recibidoEl={pedidoDelCatalogo?.created_at ?? null}
        registradoEl={pedidoDelCatalogo?.registered_at ?? null}
      />

      {/* THE BUTTON AT THE BOTTOM AS WELL AS IN THE MENU, as an abono has it
          (frame `1465:18349`: only «Compartir»). `app-main.tsx` lists this
          route in `conBarraDeBotones`, so `main` adds no air under the bar.
          The Mostrador draws no bar, and gets the 16px back from the spacer. */}
      {compartir ? (
        <DetalleBotones
          movementId={venta.id as string}
          compartir={compartir}
          puedePagar={false}
          rutaPublica={rutaPublica}
        />
      ) : (
        <div aria-hidden className="h-4 shrink-0" />
      )}
    </div>
  );
}
