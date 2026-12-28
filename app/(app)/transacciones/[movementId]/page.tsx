import { MoneyDecimalsProvider } from "@/components/money-decimals";
import { asUsdEurDecimals, roundMoney, moneyTolerance, recordDecimals } from "@/lib/money/decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { CatalogOrderTrace } from "@/components/dashboard/catalog-order-trace";
import { redirect, notFound } from "next/navigation";
import { CodigoDeTransaccion } from "@/components/dashboard/codigo-de-transaccion";
import { DatosDelComprador } from "@/components/dashboard/datos-del-comprador";
import { backOf, transactionOriginFrom, withOrigin } from "@/lib/transaction-origin";
import { formatDocumentId } from "@/lib/format";
import { telefonoLegible } from "@/lib/phone";
import { getCurrentUser, getRequestClient } from "@/lib/supabase/current-user";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { DetalleDeTransaccion } from "@/components/dashboard/detalle-de-transaccion";
import { notaYFotosDeLaVenta } from "@/lib/sales/nota-y-fotos";
import { metodoUnico } from "@/components/dashboard/metodo-de-pago-fila";
import { DetalleAcciones, DetalleBotones } from "@/components/dashboard/detalle-acciones";
import { saleDeletionSummary } from "@/lib/sales/deletion-summary";
import { VentaAcciones } from "@/components/dashboard/venta-acciones";
import { libroDeVenta } from "@/lib/ventas-de-contado";
import { formatLedgerAmount } from "@/lib/exchange-rate/movement-display";
import { getBolivarRates } from "@/lib/products/catalog";
import { DEFAULT_LOW_STOCK_THRESHOLD } from "@/lib/products/availability";
import { gananciaDeLaTransaccion } from "@/lib/reports/transaction-profit";
import { DetalleDeDevolucion } from "@/components/dashboard/detalle-de-devolucion";
import { bookBalance, bookSegment, ceilingOfBook, lineasDe, otherFiadosOf, withReturns } from "@/lib/returns/read";
import type { ReturnMenuContext } from "@/components/dashboard/producto-mas-menu";
import { getOwnerRateContextResult } from "@/lib/exchange-rate/owner-rate";
import type { LedgerDisplay } from "@/lib/exchange-rate/movement-display";
import type { DatosParaCompartir } from "@/lib/share-balance";
import type { FiadoAbierto } from "@/components/dashboard/tarjeta-de-fiado";
import type { AbonoDirigido } from "@/components/dashboard/tarjeta-de-abono";
import type { PaymentLine } from "@/components/dashboard/payment-summary";
import type { LedgerCurrency, Movement } from "@/lib/types";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { IconoVolver } from "@/components/dashboard/screen-chrome";
import { roundBs } from "@/lib/exchange-rate/format";
import { requirePageContext } from "@/lib/auth/session-context";

export const metadata = { title: "Detalle de transacción — Sevenz" };

// EL DETALLE DE UNA TRANSACCIÓN, PARA EL DUEÑO — frames `1465:18349` (abono) y
// `1463:18100` (fiado).
//
// Era un diálogo hasta el 2026-10-19; el cuerpo y el porqué del cambio están en
// `detalle-de-transaccion.tsx`. Aquí viven solo las dos cosas que son de esta
// superficie: de dónde salen los datos, y qué acciones hay arriba.
// Las líneas de la venta de la que nació un movimiento, SOLO LAS DE SU MONEDA.
//
// ===========================================================================
// EL FILTRO POR MONEDA ES EL ARREGLO DE UN FALLO REPORTADO, no una precaución
//
// Esta función seleccionaba `name, quantity, unit_price` y **dejaba fuera
// `currency`**, que la columna sí tiene desde la `124`. Luego la pantalla
// formateaba cada línea con la moneda del MOVIMIENTO, así que una venta mixta
// --unos productos en dólares, otros en euros-- salía entera como si fuera de
// una sola.
//
// Lo reportó el dueño el 2026-10-20 con una captura. Confirmado contra dev:
// guardado estaban «Casco 2 × 40,57 EUR» y «Lapicero 10 × 1,00 USD», y la
// pantalla enseñaba «Lapicero 10 × €1,00» y sumaba los diez dólares a lo
// abonado en euros. El total final salía bien por casualidad: esa cifra viene
// del movimiento, no de la suma de arriba.
//
// UNA VENTA MIXTA SON DOS FILAS INDEPENDIENTES en el historial --decisión del
// dueño el 2026-10-20-- así que la ficha de un movimiento enseña SOLO su
// moneda. La parte en la otra moneda tiene su propia fila y su propia
// pantalla; aquí no se anida ni se menciona.
//
// `moneda` nula es un negocio colombiano: un solo libro, y las líneas se
// guardan con `currency` nulo. El filtro lo respeta.
export default async function TransaccionPage({
  params,
  searchParams,
}: {
  params: Promise<{ movementId: string }>;
  // `?abono=<id>` — cuál de las tarjetas de abono se vino a ver. Lo manda la
  // fila del historial desde el 2026-10-22, porque esa fila abre el FIADO.
  // `?registrada=1` — recién registrada una devolución: la ficha es su pantalla
  // de éxito, y solo cambia el título.
  // `?volver=` — where it was opened from, for the back arrow (`lib/transaction-origin.ts`).
  searchParams: Promise<{ abono?: string; registrada?: string; volver?: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { movementId } = await params;
  // `?abono=` YA NO MARCA NADA: desde el 2026-10-23 la fila de un abono
  // abre su propia ficha, así que nadie llega aquí con ese parámetro. Se
  // sigue aceptando en la URL —hay enlaces compartidos con él— y se
  // ignora, que es lo que hace que no rompan.
  const { registrada, volver } = await searchParams;
  const supabase = await getRequestClient();
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ctx = await requirePageContext();

  // LA PROPIEDAD SE COMPROBA A TRAVÉS DEL CLIENTE, en código y no solo por RLS.
  // Es la regla de `CLAUDE.md` para toda fila que se toca por un id que llega
  // del navegador, y aquí ese id es toda la dirección de la página.
  const { data: fila } = await supabase
    .from("movements")
    .select("*, clients!inner(id, name, owner_id, is_walk_in, document_id, document_type, whatsapp)")
    .eq("id", movementId)
    .is("deleted_at", null)
    .maybeSingle();

  const cliente = fila?.clients as unknown as {
    id: string;
    name: string;
    owner_id: string;
    is_walk_in: boolean;
    document_id: string | null;
    document_type: string | null;
    whatsapp: string | null;
  } | null;
  if (!fila || !cliente || cliente.owner_id !== ctx.ownerId) notFound();
  const origen = transactionOriginFrom(volver);
  const volverA = backOf(origen, cliente);
  // WHO BOUGHT, owner's request of 2026-12-11 (`datos-del-comprador.tsx`). Not for the counter
  // («mostrador»): nobody is behind it, the same reason the sale's success screen shows no card.
  const comprador = cliente.is_walk_in ? null : (
    <DatosDelComprador
      nombre={cliente.name}
      documento={formatDocumentId(cliente.document_id, cliente.document_type)}
      telefono={cliente.whatsapp ? telefonoLegible(cliente.whatsapp) : "—"}
    />
  );
  const m = fila as unknown as Movement;

  // ── LA TASA DEL NEGOCIO ──────────────────────────────────────────────
  // Display only: never waits for the BCV fetch (RefreshWait in ensure-fresh.ts).
  const resultado = await getOwnerRateContextResult(supabase, ctx.ownerId, { refresh: "background" });
  const ledger: LedgerDisplay | null =
    resultado.kind === "ve" ? { rate: resultado.context.effectiveRate } : null;

  // ── LA FOTO, FIRMADA ─────────────────────────────────────────────────
  let photoUrl: string | null = null;
  if (m.photo_path) {
    const { data: firmada } = await supabase.storage
      .from("attachments")
      .createSignedUrl(m.photo_path, 60 * 60);
    photoUrl = firmada?.signedUrl ?? null;
  }

  // ── QUÉ SE LLEVÓ EL CLIENTE, si este movimiento nació de una venta ───
  //
  // `conCosto` PORQUE ESTA ES LA CARA DEL DUEÑO. La del cliente monta el mismo
  // componente y no lo pide, así que de su lado el costo no existe ni en la
  // carga RSC. Ver `lineasDe` y `SaleLineRow`.
  const [productos, { data: ventaSellada }, ajuste] = await Promise.all([
    lineasDe(supabase, m.sale_id, m.currency, { conCosto: true }),
    m.sale_id
      ? supabase.from("sales").select("usd_eur_decimals, layaway_id, deleted_at, note, photos").eq("id", m.sale_id).eq("owner_id", ctx.ownerId).maybeSingle()
      : Promise.resolve({ data: null }),
    ownerUsdEurDecimals(supabase, ctx.ownerId),
  ]);
  // THE DECIMALS THE SALE WAS MADE WITH, so its lines keep adding up to what was charged
  // (`recordDecimals`). `hechoCon` goes to the returns, which the database works out with it.
  const usdEur = recordDecimals(ventaSellada?.usd_eur_decimals, ajuste, productos);
  const hechoCon = ventaSellada ? asUsdEurDecimals(ventaSellada.usd_eur_decimals) : ajuste;

  // ── EL COSTO, LA GANANCIA Y LA FICHA DE CADA PRODUCTO ────────────────
  //
  // Encargo del dueño del 2026-12-10. Las tres decisiones que fijan las cifras
  // --devoluciones descontadas, total de la venta entera por moneda, y la
  // aritmética saliendo de `cuentasPorProducto`-- están escritas en
  // `lib/reports/transaction-profit.ts`.
  //
  // El umbral viaja con el nombre del negocio en vez de pedir su propia
  // consulta, igual que hace la ficha de un producto.
  const { data: duenoDelUmbral } = await supabase
    .from("owners")
    .select("low_stock_threshold")
    .eq("id", ctx.ownerId)
    .maybeSingle();
  const umbralDeStock = duenoDelUmbral?.low_stock_threshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
  // La tasa solo hace falta para valorar una línea SIN costo congelado, cuyo
  // producto guarda su costo en otra moneda. Con el costo del día no se usa.
  const ratesParaCosto = ledger ? await getBolivarRates(ledger.rate) : null;
  const ganancia = await gananciaDeLaTransaccion(
    supabase,
    m.sale_id,
    m.currency,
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

  // ── EL PEDIDO DEL QUE NACIÓ ESTE FIADO, SI NACIÓ DE UNO ─────────────
  //
  // Dos saltos: el movimiento lleva su venta, y la venta lleva su pedido
  // desde la migración `158`. Sin `sale_id` --un fiado tecleado a mano-- no
  // se consulta nada.
  const pedidoDelCatalogo = await (async () => {
    if (!m.sale_id) return null;
    const { data: v } = await supabase
      .from("sales")
      .select("catalog_order_id")
      .eq("id", m.sale_id)
      .eq("owner_id", ctx.ownerId)
      .maybeSingle();
    if (!v?.catalog_order_id) return null;
    const { data: o } = await supabase
      .from("catalog_orders")
      .select("created_at, registered_at")
      .eq("id", v.catalog_order_id)
      .eq("owner_id", ctx.ownerId)
      .maybeSingle();
    return o ?? null;
  })();

  // ── EL FIADO AL QUE FUE ESTE ABONO ───────────────────────────────────
  //
  // Una sola lectura más, y solo cuando hace falta: un cargo no abona a nada, y
  // un abono de antes de la migración `126` no apunta a ninguno.
  let fiadoAplicado: FiadoAbierto | null = null;
  if (m.type === "payment" && m.applies_to_movement_id) {
    const { data: f } = await supabase
      .from("movements")
      .select("id, sale_id, created_at, currency, amount, plazo_dias, cuotas, cuota_days, description, transaction_code")
      .eq("id", m.applies_to_movement_id)
      .eq("client_id", cliente.id)
      .is("deleted_at", null)
      .maybeSingle();

    if (f) {
      // «Debe $X» sale de la MISMA función que alimenta el flujo de abonar. Una
      // cuenta propia aquí acabaría enseñando una cifra distinta de la que el
      // tope del abono acepta.
      const { data: abiertos } = await supabase.rpc("get_open_charges_for_client", {
        p_client_id: cliente.id,
      });
      const abierto = ((abiertos ?? []) as { movement_id: string; pending: number }[]).find(
        (c) => c.movement_id === f.id,
      );
      const lineas = await lineasDe(supabase, f.sale_id as string | null, f.currency as LedgerCurrency | null);
      fiadoAplicado = {
        movementId: f.id as string,
        saleId: (f.sale_id as string | null) ?? null,
        fecha: f.created_at as string,
        currency: f.currency as FiadoAbierto["currency"],
        amount: Number(f.amount),
        pending: abierto ? Number(abierto.pending) : 0,
        plazoDias: (f.plazo_dias as number | null) ?? null,
        cuotas: (f.cuotas as number | null) ?? null,
        cuotaDays: (f.cuota_days as number[] | null) ?? null,
        productos: lineas.map((l) => l.name),
        descripcion: (f.description as string | null) ?? null,
        // Su código, para el pie de la tarjeta con el botón de copiar. Solo
        // lo lleva esta tarjeta —la «relacionada»—; la de la hoja de repartir
        // no, ver `transactionCode` en `tarjeta-de-fiado.tsx`.
        transactionCode: (f.transaction_code as string | null) ?? null,
      };
    }
  }

  // ── PUEDE PAGARSE ESTE FIADO, Y QUÉ SE LE HA ABONADO ─────────────────
  //
  // Las dos preguntas son del mismo movimiento y solo tienen sentido en un
  // cargo, así que comparten el `if`.
  let puedePagar = false;
  let abonoInicial = 0;
  let abonoInicialBs: number | null = null;
  let pendienteDelFiado: number | null = null;
  let abonosRecibidos: AbonoDirigido[] | undefined;
  let contextoDeDevolucion: ReturnMenuContext | null = null;
  if (m.type === "charge") {
    const { data: abiertos } = await supabase.rpc("get_open_charges_for_client", {
      p_client_id: cliente.id,
    });
    const filasAbiertas = (abiertos ?? []) as {
      movement_id: string;
      pending: number;
      charge_at: string;
      currency: LedgerCurrency | null;
      description: string | null;
    }[];
    const abierto = filasAbiertas.find((c) => c.movement_id === m.id);
    puedePagar = abierto != null && Number(abierto.pending) > moneyTolerance(abierto.currency);

    // WHAT THE RETURN MODAL NEEDS. Only a fiado that came from a sale has
    // products, and an old debt has no purchase. `otherFiados` is the SAME
    // CURRENCY only: see the table in `lib/returns/options.ts`.
    if (m.sale_id && m.is_old_debt !== true && productos.length > 0) {
      contextoDeDevolucion = {
        source: { kind: "fiado", movementId: m.id },
        pendingOfFiado: abierto == null ? 0 : Number(abierto.pending),
        bookBalance: await bookBalance(supabase, cliente.id, m.currency),
        ceiling: await ceilingOfBook(supabase, m.sale_id, m.currency, Number(m.amount)),
        otherFiados: otherFiadosOf(filasAbiertas, m.currency, m.id),
        currency: m.currency,
        ledger,
      };
    }

    // ── «TOTAL POR COBRAR» DE UN FIADO ES LO QUE ESE FIADO DEBE ─────────
    //
    // DISPLACED ON 2026-11-03, and both decisions stay written. The owner
    // asked for «Total por cobrar» to be the BOOK's debt -- the same figure as
    // the history card's «Por cobrar» (`running_balance`) -- and for THIS
    // figure to move to a new «Total» row under the products. The problem
    // described below does not come back: the fiado's own remainder is still
    // on the card, next to its abonos, only under its own label.
    //
    // No `running_balance`, que es el saldo del CLIENTE justo después de este
    // movimiento y no se mueve cuando llegan abonos posteriores.
    //
    // SE VIO EL 2026-10-20, en cuanto la tarjeta empezó a listar los abonos:
    // un fiado de $85 con un abono de $42,50 listado encima decía «Total por
    // cobrar $85.00». La tarjeta se contradecía a sí misma, y quien rehiciera
    // la cuenta a mano creería que el abono no se guardó.
    //
    // Sale de `get_open_charges_for_client`, la MISMA función que alimenta el
    // tope del abono y la tarjeta «Abonó a». Un fiado saldado no sale de esa
    // lista y su pendiente es cero, que es lo correcto.
    pendienteDelFiado = abierto == null ? 0 : Number(abierto.pending);

    // EL ABONO PARCIAL DEL MOMENTO DE LA VENTA, que es lo que el frame llama
    // «Abonó» en un fiado (`1463:18100`, nodo `1463:18127`).
    //
    // VIVE EN `sale_payments` Y NO EN `movements`: la migración `124` escribe
    // el cargo por LO QUE QUEDA y nunca por el total --«una compra por 10 USD
    // puede abonar 5 y quedar debiendo 5», palabras del dueño--, así que lo
    // que pagó en el momento no está en el movimiento.
    //
    // CERO CUANDO NO HUBO NINGUNO, y se dibuja: instrucción del dueño el
    // 2026-10-20. Un fiado sin venta detrás --todo lo anterior a la `124` y lo
    // que entra por la libreta-- también da cero, que es la verdad.
    if (m.sale_id) {
      // POR MONEDA TAMBIÉN, por lo mismo que las líneas: en la venta mixta
      // del 2026-10-20 esto sumaba los 40 dólares de contado al «Abonó» del
      // fiado en euros y lo enseñaba como «€40,00».
      //
      // NORMALIZANDO LOS DOS LADOS, y eso no es cosmética. Hasta el 2026-10-22
      // la comparación era `(p.currency ?? null) === m.currency`, que para un
      // negocio COLOMBIANO compara `'COP'` contra `null` y no casa nunca:
      // `sale_payments` escribe el libro colombiano como 'COP' y `movements`
      // lo escribe NULL. Resultado medido en dev: un fiado de 16.000 con
      // 8.000 entregados al comprar enseñaba «Abonó $0» al tendero, mientras
      // su cliente veía los 8.000 en el enlace compartido. Dinero real
      // contradiciéndose entre las dos pantallas del mismo fiado.
      //
      // `?? "COP"` es la misma normalización que usa `get_shared_balance`
      // para las líneas de la venta (migración 139) y que `qa:currency`
      // vigila desde el 2026-09-11. Y conserva intacto el arreglo del
      // 2026-10-20: en Venezuela 'USD' y 'EUR' siguen sin casar entre sí.
      //
      // Lo vigila `qa:colombia`, filas 5 y 6.
      const { data: pagos } = await supabase
        .from("sale_payments")
        // `entry_*` PARA ENSEÑAR LOS BOLÍVARES TECLEADOS. Regla crítica del
        // 2026-10-24, en CLAUDE.md. Sin ellos esta tarjeta convertía
        // `amount × tasa` y devolvía una cifra que nadie escribió: Bs. 1.000
        // entregados al comprar salían como «Bs. 1.003,02».
        .select("amount, currency, entry_currency, entry_amount, payment_method")
        .eq("sale_id", m.sale_id);
      const delLibro = (pagos ?? []).filter(
        (p) => (p.currency ?? "COP") === (m.currency ?? "COP"),
      );
      abonoInicial = delLibro.reduce((suma, p) => suma + Number(p.amount), 0);
      // The return's cash question opens on the method of what was paid at the sale in this
      // book («El de la venta», owner's decision of 2026-11-17). A fiado taken entirely on
      // credit has none and opens on «Efectivo».
      if (contextoDeDevolucion) {
        contextoDeDevolucion.saleMethod = metodoUnico(
          delLibro.map((p) => p.payment_method as string | null),
        );
      }
      // LOS BOLÍVARES TECLEADOS DE ESE LIBRO, y solo si TODOS sus pagos se
      // tecletaron así: con uno en bolívares y otro en divisa no hay una cifra
      // tecleada que describa la suma, y entonces manda la conversión, que al
      // menos es coherente. Misma regla que la fila de contado.
      abonoInicialBs =
        delLibro.length > 0 &&
        delLibro.every((p) => p.entry_currency === "VES" && p.entry_amount != null)
          ? // Four decimals, as the client's view sums them (`get_shared_balance`, migration
            // 216). Rounded to two until the v0.10.0 checklist, so a typed Bs. 1.000,1234 read
            // «Bs. 1.000,1200» here and «Bs. 1.000,1234» on the client's link.
            roundBs(delLibro.reduce((suma, p) => suma + Number(p.entry_amount), 0))
          : null;
    }

    // LOS ABONOS DIRIGIDOS A ESTE FIADO. Encargo del dueño el 2026-10-20.
    //
    // `eq("client_id", cliente.id)` NO SOBRA aunque ya sepamos de quién es el
    // movimiento: `applies_to_movement_id` es una FK suelta a `movements (id)`
    // (migración `124`) y nada la obliga a apuntar dentro del mismo cliente,
    // así que sin este filtro una fila cruzada traería aquí el abono de otra
    // persona. Es la regla de `CLAUDE.md`: la RLS es el respaldo, no la única
    // defensa.
    //
    // DEL MÁS NUEVO AL MÁS VIEJO: aquí la pregunta es «qué se ha pagado
    // últimamente», y el último abono es el que se viene a comprobar.
    const { data: pagos } = await supabase
      .from("movements")
      .select("id, type, created_at, currency, amount, description, exchange_rate_used, entry_currency, entry_amount, transaction_code")
      .eq("client_id", cliente.id)
      .eq("applies_to_movement_id", m.id)
      // A return that reached this fiado is listed here too, under its own
      // name. `gt` because its line can be zero (migration 185).
      .in("type", ["payment", "return"])
      .gt("amount", 0)
      .is("deleted_at", null)
      .order("created_at", { ascending: false });

    abonosRecibidos = (pagos ?? []).map((p) => ({
      esDevolucion: p.type === "return",
      movementId: p.id as string,
      fecha: p.created_at as string,
      currency: p.currency as AbonoDirigido["currency"],
      // La tasa que ESE abono selló, para su línea «Bs. … al día del abono».
      tasaSellada: p.exchange_rate_used == null ? null : Number(p.exchange_rate_used),
      // `transactionCode` YA NO VIAJA: la fila dejó de dibujarlo el
      // 2026-10-24 por decisión del dueño. La consulta sigue pidiendo la
      // columna, que cuesta lo mismo y deja la vuelta atrás en una línea.
      // En qué moneda se tecleó y cuánto. El diálogo de editar que los pedía
      // se quitó el 2026-10-23, pero siguen haciendo falta: el menú del «⋮»
      // los usa para decir «la deuda vuelve a subir Bs. 900» en la moneda en
      // que el tendero escribió, no en la del libro.
      entryCurrency: (p.entry_currency ?? null) as AbonoDirigido["entryCurrency"],
      entryAmount: p.entry_amount == null ? null : Number(p.entry_amount),
      amount: Number(p.amount),
      descripcion: (p.description as string | null) ?? null,
    }));
  }

  // ── TODAS LAS LÍNEAS DE ESTE ABONO ───────────────────────────────────
  //
  // Encargo del dueño el 2026-10-30: un abono repartido es UNA transacción, y
  // su ficha enseña a qué fiados fue. Las líneas se buscan por el CÓDIGO de
  // transacción y la moneda, que es la misma regla con la que el historial las
  // junta en una tarjeta (`lib/history/group-payments.ts`): la tarjeta y la
  // ficha no pueden discrepar sobre qué es «este abono».
  //
  // POR LIBRO: un reparto en bolívares que cruzó dólares y euros tiene una
  // tarjeta por libro, y cada una abre su parte. Igual que una venta mixta.
  //
  // `client_id` EXPLÍCITO, la regla de CLAUDE.md: el código no es de nadie en
  // particular, y sin ese filtro la RLS sería lo único entre esta ficha y las
  // líneas de otro cliente.
  let lineasDelAbono: PaymentLine[] | undefined;
  let lineasDelReparto = 1;
  // «TOTAL POR COBRAR» OF AN ABONO: the book after the WHOLE abono. A split
  // writes its lines in one transaction and the chain is recalculated (142),
  // each line only lowers the balance, so the last one is the lowest.
  let saldoTrasElAbono: number | null = null;
  if (m.type === "payment") {
    const consulta = supabase
      .from("movements")
      .select(
        "id, amount, created_at, entry_currency, entry_amount, exchange_rate_used, applies_to_movement_id, running_balance",
      )
      .eq("client_id", cliente.id)
      .eq("type", "payment")
      .is("deleted_at", null);
    const conCodigo = m.transaction_code
      ? consulta.eq("transaction_code", m.transaction_code as string)
      : consulta.eq("id", m.id);
    const { data: filas } = await (m.currency == null
      ? conCodigo.is("currency", null)
      : conCodigo.eq("currency", m.currency)
    )
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    const lineas = filas ?? [];
    if (lineas.length > 0) {
      saldoTrasElAbono = Math.min(...lineas.map((l) => Number(l.running_balance)));
    }
    // EL BORRADO SE LLEVA TODAS LAS LÍNEAS DEL CÓDIGO, de los dos libros si
    // cruzó monedas: fue UN pago. Por eso este recuento no filtra la moneda.
    if (m.transaction_code) {
      const { count } = await supabase
        .from("movements")
        .select("id", { count: "exact", head: true })
        .eq("client_id", cliente.id)
        .eq("type", "payment")
        .eq("transaction_code", m.transaction_code as string)
        .is("deleted_at", null);
      lineasDelReparto = Math.max(1, count ?? lineas.length);
    }

    const idsDeFiados = [
      ...new Set(lineas.map((l) => l.applies_to_movement_id as string | null).filter((x): x is string => !!x)),
    ];
    const fiados = new Map<
      string,
      { created_at: string; plazo_dias: number | null; cuotas: number | null; cuota_days: number[] | null; amount: number }
    >();
    if (idsDeFiados.length > 0) {
      const { data: fs } = await supabase
        .from("movements")
        .select("id, created_at, plazo_dias, cuotas, cuota_days, amount")
        .in("id", idsDeFiados)
        .eq("client_id", cliente.id)
        .is("deleted_at", null);
      for (const f of fs ?? []) {
        fiados.set(f.id as string, {
          created_at: f.created_at as string,
          plazo_dias: (f.plazo_dias as number | null) ?? null,
          cuotas: (f.cuotas as number | null) ?? null,
          cuota_days: (f.cuota_days as number[] | null) ?? null,
          amount: Number(f.amount),
        });
      }
    }

    lineasDelAbono = lineas.map((l): PaymentLine => {
      const aplicaA = (l.applies_to_movement_id as string | null) ?? null;
      const f = aplicaA ? fiados.get(aplicaA) : undefined;
      return {
        movementId: l.id as string,
        amount: Number(l.amount),
        entryCurrency: (l.entry_currency ?? null) as PaymentLine["entryCurrency"],
        entryAmount: l.entry_amount == null ? null : Number(l.entry_amount),
        exchangeRateUsed: l.exchange_rate_used == null ? null : Number(l.exchange_rate_used),
        fiado: f
          ? { fecha: f.created_at, plazoDias: f.plazo_dias, cuotas: f.cuotas, cuotaDays: f.cuota_days, amount: f.amount }
          : null,
        fiadoDeleted: aplicaA != null && f == null,
        hrefDelFiado: f && aplicaA ? withOrigin(`/transacciones/${aplicaA}`, origen) : null,
      };
    });
  }

  // ── CON QUÉ SE COMPARTE ──────────────────────────────────────────────
  //
  // EL SALDO YA NO VIAJA. Hasta el 2026-10-30 el mensaje decía «tu saldo
  // actual es …» porque el enlace llevaba al perfil del cliente; ahora lleva a
  // ESTA transacción y el mensaje habla de ella (ver `mensajeDeTransaccion`).
  // La consulta a `client_summary` que armaba ese texto se fue con él.
  const compartir: DatosParaCompartir = {
    clientName: cliente.name,
    transactionCode: (m.transaction_code as string | null) ?? null,
    enlace: { de: "dueño", clientId: cliente.id },
  };

  // ── UNA DEVOLUCIÓN TIENE SU PROPIA FICHA ───────────────────────────────
  //
  // All her ledger lines, to know where the money went: they share
  // `payment_group_id`, which is the id of the event (migration 185).
  if (m.type === "return") {
    const { data: filas } = await supabase
      .from("movements")
      .select("id, type, amount, running_balance, applies_to_movement_id, payment_group_id")
      .eq("client_id", cliente.id)
      .eq("type", "return")
      .eq("payment_group_id", m.payment_group_id as string)
      .is("deleted_at", null);
    const lineas = await withReturns(supabase, filas ?? []);
    const devolucion = lineas[0]?.devolucion;
    if (!devolucion) notFound();

    const aOtros = lineas.filter(
      (l) =>
        l.applies_to_movement_id &&
        l.applies_to_movement_id !== devolucion.charge_movement_id &&
        Number(l.amount) > 0,
    );
    const { data: fiadosDestino } = aOtros.length
      ? await supabase
          .from("movements")
          .select("id, transaction_code")
          .in("id", aOtros.map((l) => l.applies_to_movement_id as string))
          .eq("client_id", cliente.id)
          .is("deleted_at", null)
      : { data: [] };
    const codigos = new Map((fiadosDestino ?? []).map((f) => [f.id as string, f.transaction_code as string]));

    const aviso = [
      devolucion.charge_movement_id
        ? "Se elimina la devolución: la deuda vuelve a como estaba y las unidades salen otra vez del inventario."
        : "Se elimina la devolución: las unidades salen otra vez del inventario.",
      devolucion.to_credit > 0 ? "El saldo a favor que dejó desaparece." : null,
      devolucion.to_cash > 0 ? "El efectivo devuelto deja de restarse en Reportes." : null,
      "Podrás restaurarla desde Notificaciones.",
    ]
      .filter(Boolean)
      .join(" ");

    // THE MOSTRADOR HAS NO LINK TO SEND: nobody is behind it.
    const compartirDevolucion = cliente.is_walk_in ? null : compartir;

    // ITS SALDO ALREADY PAID FOR SOMETHING: migration 189 refuses, and this is
    // the way out. A charge marked as paid with saldo is a sale; a plain charge
    // may be a fiado typed by hand.
    const { data: gastadoEn } = await supabase.rpc("return_credit_spent_on", {
      p_return_id: m.payment_group_id,
    });
    const { data: cargoQueLoGasto } = gastadoEn
      ? await supabase
          .from("movements")
          .select("sale_id")
          .eq("id", gastadoEn as string)
          .eq("client_id", cliente.id)
          .maybeSingle()
      : { data: null };
    const destino = cargoQueLoGasto?.sale_id ? "venta" : "fiado";
    const bloqueo = gastadoEn
      ? {
          texto: `Este saldo a favor ya se usó. Elimina primero ${destino === "venta" ? "la venta" : "el fiado"} que lo gastó y después podrás eliminar esta devolución.`,
          href: withOrigin(`/transacciones/${gastadoEn as string}`, origen),
          boton: `Ir ${destino === "venta" ? "a la venta" : "al fiado"}`,
        }
      : null;

    return (
      <div className="flex flex-1 flex-col gap-4">
        <div className="sticky top-0 z-20 -mx-4 -mt-4 flex items-center justify-between border-b bg-background px-4 py-2">
          <Button variant="ghost" size="icon" asChild className="-ml-2">
            <Link href={volverA.href} aria-label={volverA.label}>
              <IconoVolver className="text-primary" />
            </Link>
          </Button>
          <DetalleAcciones
            movementId={m.id}
            clientId={cliente.id}
            compartir={compartirDevolucion}
            puedePagar={false}
            avisoDeBorrado={aviso}
            bloqueoDeBorrado={bloqueo}
          />
        </div>

        <ScreenTitle>{registrada ? "Devolución registrada" : "Detalle de transacción"}</ScreenTitle>
        <CodigoDeTransaccion codigo={(m.transaction_code as string | null) ?? null} />
        {comprador}

        <DetalleDeDevolucion usdEur={usdEur}
          createdAt={m.created_at}
          devolucion={devolucion}
          currency={m.currency}
          ledger={ledger}
          runningBalance={Math.min(...lineas.map((l) => Number(l.running_balance)))}
          fiadoHref={devolucion.charge_movement_id ? withOrigin(`/transacciones/${devolucion.charge_movement_id}`, origen) : null}
          ventaHref={
            devolucion.charge_movement_id
              ? null
              : withOrigin(`/transacciones/venta/${devolucion.sale_id}/${bookSegment(m.currency)}`, origen)
          }
          otherFiados={aOtros.map((l) => ({
            movementId: l.id,
            amount: Number(l.amount),
            title: `fiado ${codigos.get(l.applies_to_movement_id as string) ?? ""}`.trim(),
            href: codigos.has(l.applies_to_movement_id as string)
              ? withOrigin(`/transacciones/${l.applies_to_movement_id}`, origen)
              : null,
          }))}
        />

        <DetalleBotones movementId={m.id} compartir={compartirDevolucion} puedePagar={false} />
      </div>
    );
  }


  // A FIADO BORN IN A SALE IS DELETED WITH ITS SALE. Owner's decision of 2026-12-19, «Arréglalo»,
  // and it DISPLACES his split of 2026-10-20 («Eliminar transacción» took only the movement,
  // «Eliminar venta» the whole sale). Taking out the charge alone left the sale alive: the client
  // owed nothing, and the day's close still counted the sale and the shelf stayed short, with no
  // row anywhere to undo it from. Sales paid with saldo a favor already went whole (migration 189).
  //
  // NOT A LAYAWAY'S DELIVERY: a layaway that delivered cannot be deleted, and taking its sale would
  // leave it «Entregado» with nothing behind. Its fiado keeps the old menu, and the server agrees
  // (`deleteMovement`).
  const ventaQueSeElimina =
    m.type === "charge" &&
    m.sale_id &&
    ventaSellada &&
    !ventaSellada.deleted_at &&
    (!ventaSellada.layaway_id || m.paid_with_credit === true)
      ? await saleDeletionSummary(supabase, { saleId: m.sale_id, clientId: cliente.id }, (n, c) =>
          formatLedgerAmount(n, libroDeVenta(c as string), ledger, usdEur).primary,
        )
      : null;

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* LA BARRA DE ARRIBA DEL FRAME: flecha a la izquierda, «⋮» a la derecha.
          NO ES `ScreenBackRow`: ese componente usa `children` para SUSTITUIR la
          flecha, no para poner algo a su lado, así que no sabe dibujar una fila
          con dos extremos. Se escribe aquí con sus mismas clases.

          Sin `sm:hidden`, y es deliberado: `app-header.tsx` esconde la barra de
          la app en todo `/transacciones` a TODAS las anchuras, así que si esta
          se escondiera a partir de `sm` la pantalla se quedaría sin ninguna
          salida. */}
      <div className="sticky top-0 z-20 -mx-4 -mt-4 flex items-center justify-between border-b bg-background px-4 py-3">
        <Button variant="ghost" size="icon" asChild className="-ml-2">
          <Link href={volverA.href} aria-label={volverA.label}>
            <IconoVolver className="text-primary" />
          </Link>
        </Button>
        {ventaQueSeElimina ? (
          <VentaAcciones
            saleId={m.sale_id as string}
            clientId={cliente.id}
            loQueSeLleva={ventaQueSeElimina.items}
            directedPayments={ventaQueSeElimina.payments}
            compartir={compartir}
            rutaPublica={`t/${m.id}`}
            payHref={puedePagar ? `/abonos/nuevo/${m.id}/monto?desde=detalle` : null}
          />
        ) : (
        <DetalleAcciones
          movementId={m.id}
          clientId={cliente.id}
          compartir={compartir}
          puedePagar={puedePagar}
          // CUÁNTOS ABONOS COLGARÍAN DE ESTE FIADO AL BORRARLO. Decide si el
          // diálogo de confirmación pregunta qué hacer con ellos. Ya está
          // calculado arriba para la propia ficha, así que no cuesta otra
          // consulta; `?? []` cubre el caso de un abono, donde no se pide.
          abonosDirigidos={(abonosRecibidos ?? []).filter((a) => !a.esDevolucion).length}
          // CUÁNTAS LÍNEAS SE VAN SI SE BORRA ESTE ABONO: un reparto se borra
          // entero (decisión del dueño el 2026-10-30), y el diálogo lo dice.
          lineasDelReparto={lineasDelReparto}
        />
        )}
      </div>

      <ScreenTitle>Detalle de transacción</ScreenTitle>
      <CodigoDeTransaccion codigo={(m.transaction_code as string | null) ?? null} />
      {comprador}

      <MoneyDecimalsProvider value={usdEur} madeWith={hechoCon}>
      <DetalleDeTransaccion usdEur={usdEur}
        // Cada tarjeta de «Abonos relacionados» abre la ficha de ese abono.
        hrefDeUnAbono={(id) => withOrigin(`/transacciones/${id}`, origen)}
        // De dónde se entra a la ficha de un producto, para que su flecha
        // devuelva aquí (encargo del dueño del 2026-12-27). Lleva `origen`
        // pegado: al volver, la flecha de ESTA pantalla sigue sabiendo que se
        // entró desde Reportes o desde Inicio.
        desdeLaTransaccion={{ kind: "transaccion", movementId, tx: origen }}
        type={m.type}
        amount={Number(m.amount)}
        currency={m.currency}
        description={m.description}
        paymentMethod={m.payment_method ?? null}
        ownerNote={m.owner_note}
        // The sale's note and photos, from the assistant's form (MS-58). Owner's face only.
        notaYFotos={await notaYFotosDeLaVenta(ctx.ownerId, ventaSellada as { note?: unknown; photos?: unknown } | null)}
        plazoDias={m.plazo_dias}
        cuotas={m.cuotas}
        cuotaDays={m.cuota_days ?? null}
        // Migration 167. `=== true` so a database without the column yet
        // draws an ordinary fiado instead of guessing.
        deudaAntigua={m.is_old_debt === true}
        productos={productos}
        devolucion={contextoDeDevolucion}
        numerosDeLinea={numerosDeLinea}
        fichasDeProducto={ganancia.fichas}
        // NOT MAPPED HERE: `FilasDeGanancia` does it, the same component the
        // cash-sale screen mounts. The mapping used to live in this page, which
        // is precisely why the other screen never had it.
        gananciaTotal={ganancia.totales}
        pagadoConSaldo={m.paid_with_credit === true}
        createdAt={m.created_at}
        runningBalance={saldoTrasElAbono ?? Number(m.running_balance)}
        pendienteDelFiado={m.type === "charge" ? pendienteDelFiado : null}
        photoUrl={photoUrl}
        entryCurrency={m.entry_currency}
        entryAmount={m.entry_amount == null ? null : Number(m.entry_amount)}
        exchangeRateUsed={m.exchange_rate_used == null ? null : Number(m.exchange_rate_used)}
        ledger={ledger}
        fiadoAplicado={fiadoAplicado}
        // APUNTABA A UNO Y NO SE ENCONTRÓ = se borró. La consulta de arriba
        // filtra por `deleted_at is null`, así que «no está» y «está borrado»
        // son lo mismo aquí.
        fiadoBorrado={m.type === "payment" && m.applies_to_movement_id != null && fiadoAplicado == null}
        hrefDelFiado={fiadoAplicado ? withOrigin(`/transacciones/${fiadoAplicado.movementId}`, origen) : null}
        abonosRecibidos={abonosRecibidos}
        lineasDelAbono={lineasDelAbono}
        abonoInicial={abonoInicial}
        abonoInicialBs={abonoInicialBs}
        // ESTA PANTALLA ES DEL DUEÑO: sus tarjetas de abono llevan el «⋮» con
        // «Editar abono» y «Eliminar abono». La del cliente pasa `false`.
      />
      </MoneyDecimalsProvider>

      {/* LOS BOTONES DEL FRAME, FUERA DEL «⋮» Y REPETIDOS A PROPÓSITO.
          Instrucción del dueño el 2026-10-20: *«te dije que se redundaban, en
          el caso del fiado se ven los botones "Compartir" y "Pagar" también
          fuera del botón more y en el caso de abono solo se ve el botón
          "Compartir"»*.

          O SEA QUE LA REDUNDANCIA ES LA DECISIÓN, no un descuido: las mismas
          acciones están arriba en el menú y abajo como botones. Frames
          `1463:18100` (fiado: los dos) y `1465:18349` (abono: solo
          «Compartir»).

          «Pagar» SOLO SI QUEDA ALGO QUE PAGAR, igual que en el menú: el flujo
          rechazaría un fiado saldado con «ese fiado ya está saldado», y
          ofrecerlo sería mandar al tendero a un callejón sin salida. */}
      {/* DE DÓNDE VINO, cuando el fiado nació de un pedido del catálogo. Va
          antes de los botones y no después: es contexto para decidir, no una
          acción. Dibuja `null` en un fiado tecleado en el mostrador. */}
      <CatalogOrderTrace
        recibidoEl={pedidoDelCatalogo?.created_at ?? null}
        registradoEl={pedidoDelCatalogo?.registered_at ?? null}
      />

      <DetalleBotones
        movementId={m.id}
        compartir={compartir}
        puedePagar={puedePagar}
      />
    </div>
  );
}
