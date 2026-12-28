import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { Suspense } from "react";
import { ordenarHistorial } from "@/lib/orden-del-historial";
import { notFound } from "next/navigation";
import { getOwnerShellRow, getRequestClient } from "@/lib/supabase/current-user";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientActionsRow } from "@/components/dashboard/client-actions-row";
import { ClientDetailHeader } from "@/components/dashboard/client-detail-header";
import { ClientFlagControl } from "@/components/dashboard/client-flag-control";
import { CreditScoreRadialChart } from "@/components/dashboard/credit-score-radial-chart";
import { MovementHistoryList } from "@/components/dashboard/movement-history-list";
import { claveDeFila, filasDeContado, type VentaDeContado } from "@/lib/ventas-de-contado";
import {
  estadoDeCliente,
  estadoPorLibro,
  libroDe,
  type CargoAbierto,
  type LibroJuzgado,
} from "@/lib/estado-del-plazo";
import { ExchangeRateBalanceDisplay } from "@/components/exchange-rate-balance-display";
import { CurrencyFlagIcon } from "@/components/dashboard/currency-flag-icon";
import type { PriceCurrency } from "@/lib/products/price";
import { OwnerUnavailableDialog } from "@/components/owner-unavailable-dialog";
import { readOwnerCountry } from "@/lib/owner-country";
import { computeCreditScore } from "@/lib/credit-score";
import { CLIENT_ORIGINS, clientOriginFrom } from "@/lib/client-origin";
import { Fecha } from "@/components/fecha";
import { getOwnerRateContext } from "@/lib/exchange-rate/owner-rate";
import { combinedBalanceUsd } from "@/lib/exchange-rate/convert";
import { formatBalanceSummary, type LedgerDisplay } from "@/lib/exchange-rate/movement-display";
import type { MovementRateContext } from "@/lib/exchange-rate/convert";
import { withReturns } from "@/lib/returns/read";
import { ApartadoTarjeta } from "@/components/dashboard/apartado-tarjeta";
import { loadLiveLayawayCards } from "@/lib/layaways/load-cards";
import { layawayWords } from "@/lib/layaways/naming";
import type { LayawayCard } from "@/lib/layaways/cards";
import { claveDeLibro } from "@/lib/sale-lines";
import {
  CLIENT_STATUS_BADGE_CLASS,
  clientStatusLabel,
  CREDIT_SCORE_TIER_BADGE_CLASS,
  MALA_PAGA_BADGE_CLASS,
  type Client,
  type ClientFlag,
  type ClientStatus,
  type ClientSummary,
  type Movement,
  type OwnerCountry,
} from "@/lib/types";
import { requirePageContext } from "@/lib/auth/session-context";


export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { id } = await params;
  // `?movimiento=` YA NO EXISTE Y POR ESO NO SE LEE. Lo ponía la barra del
  // teléfono cuando llevaba «Agregar fiado» / «Agregar abono» en esta ruta, y
  // abría el diálogo «Agregar transacción». La barra dejó de llevarlos —la
  // propia barra explica por qué: el navegador del teléfono tapaba esa tira—
  // y el diálogo se borró el 2026-10-24. Leer un marcador que nadie pone era
  // lo único que quedaba de ese camino.
  const { from } = await searchParams;
  const supabase = await getRequestClient();
  const ctx = await requirePageContext();
  const usdEur = await ownerUsdEurDecimals(supabase, ctx.ownerId);

  const [
    { data: client },
    { data: summary },
    ownerRate,
    { data: ownerRow },
    { count: movementCount },
    { data: aceptaAvisos },
    { data: cargosAbiertos, error: cargosError },
  ] =
    await Promise.all([
      supabase.from("clients").select("*").eq("id", id).eq("owner_id", ctx.ownerId).maybeSingle(),
      // client_summary_all, not client_summary: this page is reached by id,
      // including from the Papelera, and a hidden client whose balance
      // silently rendered as $0 here would be worse than not opening at all.
      // The filtered view stays the default everywhere a client is *listed*.
      supabase.from("client_summary_all").select("*").eq("client_id", id).maybeSingle(),
      // Display only: never waits for the BCV fetch (RefreshWait in ensure-fresh.ts).
      getOwnerRateContext(supabase, ctx.ownerId, { refresh: "background" }),
      // getOwnerRateContext reads owners.country too, but discards it for a CO
      // owner. Asking again here is cheaper than widening its contract.
      getOwnerShellRow(supabase, ctx.ownerId),
      // Si el TELEFONO de este cliente ya acepta avisos -- no la ficha. Decide
      // si el formulario de movimiento ensena la casilla del permiso o solo la
      // linea de estado (MS-34).
      //
      // Es `client_accepts_whatsapp` y no una consulta propia a proposito: es
      // la misma funcion que usara la puerta de envio, y dos predicados que
      // responden "casi" lo mismo acaban discrepando -- y la discrepancia
      // seria mensajes a quien no acepto, o silencio hacia quien si.
      //
      // La 095 le dio `execute` a `authenticated` y le metio dentro la
      // comprobacion de dueno, porque hasta entonces era solo para
      // `service_role` y esta pagina habla con la sesion del tendero.
      // Only ever compared against zero — it decides which of the three
      // "mover a papelera" confirmations the owner sees. head:true so Postgres
      // returns the count without the rows.
      supabase
        .from("movements")
        .select("id", { count: "exact", head: true })
        .eq("client_id", id)
        .is("deleted_at", null),
      supabase.rpc("client_accepts_whatsapp", { p_client_id: id }),
      // LOS FIADOS ABIERTOS, para el chip de cada tarjeta de «Por cobrar».
      //
      // `MovementHistory`, más abajo, pide esta misma función por su cuenta, y
      // la duplicación es deliberada: ese bloque vive dentro de un `Suspense`
      // y se dibuja cuando puede. Hacerle esperar aquí para ahorrar una
      // llamada le quitaría el streaming a la mitad más lenta de la pantalla,
      // y esta llamada va en paralelo con las otras seis.
      supabase.rpc("get_open_charges_for_client", { p_client_id: id }),
    ]);

  if (!client) notFound();

  // Aquí había un `?? "CO"`. Parecía inofensivo desde que el servidor rechaza
  // en vez de adivinar, pero el efecto era peor de lo que decía su comentario:
  // la pantalla se dibujaba como un negocio colombiano —sin selector de moneda,
  // sin el equivalente en bolívares, con los saldos en formato COP— y el dueño
  // venezolano solo se enteraba al pulsar Guardar, con un mensaje que le pedía
  // elegir una moneda que no estaba en pantalla. Reintentar no lo arreglaba;
  // solo recargar, y eso no se lo decíamos.
  //
  // No saber el país no es saber que es CO. Sin él no se dibuja nada.
  // Si la primera lectura no trajo país, readOwnerCountry lo reintenta antes de
  // rendirse: un parpadeo de red no debería taparle la pantalla a nadie. Y si
  // tampoco así, deja constancia de que este aviso apareció.
  const ownerCountry =
    (ownerRow?.country as OwnerCountry | undefined) ?? (await readOwnerCountry(supabase, ctx.ownerId));
  if (!ownerCountry) return <OwnerUnavailableDialog />;

  const rateContext: MovementRateContext | null = ownerRate
    ? {
        rateMode: ownerRate.rateMode,
        effectiveRate: ownerRate.effectiveRate,
        officialRateUsd: ownerRate.officialRate.usd,
        prevista: ownerRate.prevista,
      }
    : null;
  const ledger: LedgerDisplay | null = ownerRate ? { rate: ownerRate.effectiveRate } : null;

  // Where "back" goes, and what a screen reader calls it.
  //
  // Every list links here with `?from=`, so the arrow returns to the screen the
  // owner actually came from — Clientes, Malas pagas, Papelera or Cartera —
  // rather than always dumping them on Cartera. Without it, an owner working
  // through Malas pagas lost their place on every single client they opened.
  //
  // The fallback covers the routes that arrive with no marker: a notification,
  // a shared URL, the search dialog. A client in the Papelera defaults there,
  // since that is the only list they are on; everyone else defaults to Cartera.
  const inPapelera = Boolean(client.trashed_at) && !client.deleted_at;
  const back =
    clientOriginFrom(from) ?? (inPapelera ? CLIENT_ORIGINS.papelera : CLIENT_ORIGINS.cartera);
  const backHref = back.href;
  const backLabel = back.label;

  const clientSummary = summary as ClientSummary | null;
  const balance = clientSummary?.balance ?? 0;
  const balanceUsd = clientSummary?.balance_usd ?? 0;
  const balanceEur = clientSummary?.balance_eur ?? 0;
  // Status/mora/score are one combined judgement per client even when a VE
  // owner tracks two independent balances — converted to USD so they're
  // comparable, per the "uno solo, combinado" decision.
  // El mensaje de «Compartir enlace» del perfil. Lo mandaba también el
  // «Compartir» de la ficha de cada movimiento, que desde el 2026-10-19 vive en
  // la pantalla del detalle y lo arma allí con los mismos datos.
  const balanceText = formatBalanceSummary(balance, balanceUsd, balanceEur, ledger, usdEur);

  const judgementBalance = ownerRate ? combinedBalanceUsd(balanceUsd, balanceEur, ownerRate.effectiveRate) : balance;

  // UN ESTADO POR LIBRO, Y EL GENERAL ES EL PEOR DE ELLOS (2026-10-23).
  //
  // Antes esto era un solo `getClientStatus` sobre `judgementBalance`, el
  // saldo de los dos libros convertido a dólares. Con eso, una clienta con
  // 158,50 $ a favor y 3,50 € en deuda salía «A favor» y la deuda en euros
  // no se veía en ninguna parte. El porqué largo está en `estadoPorLibro`.
  //
  // `judgementBalance` SE QUEDA, y no es un resto: el puntaje de crédito es
  // deliberadamente un juicio único y combinado por cliente, decisión que no
  // se toca aquí. Lo que deja de ser combinado es el chip.
  //
  // UNA LECTURA FALLIDA NO ES UNA LISTA VACÍA. Vacía significa «este cliente
  // no tiene ningún fiado abierto», y con eso un saldo en deuda saldría «Sin
  // plazo»: un chip inventado con cara de correcto. Si la lectura falla, las
  // tarjetas se quedan sin chip y el badge de la sección vuelve al juicio
  // combinado de siempre — la pantalla de ayer, que al menos no miente.
  const abiertos: CargoAbierto[] | null = cargosError
    ? null
    : ((cargosAbiertos ?? []) as {
        charge_at: string;
        currency: string | null;
        amount: number;
        pending: number;
        plazo_dias: number | null;
        cuotas: number | null;
        cuota_days?: number[] | null;
      }[]).map((c) => ({
        createdAt: c.charge_at,
        currency: c.currency,
        amount: Number(c.amount),
        pendiente: Number(c.pending),
        plazoDias: c.plazo_dias,
        cuotas: c.cuotas,
        cuotaDays: c.cuota_days ?? null,
      }));

  const estadosDeLibro: Partial<Record<string, LibroJuzgado>> = abiertos
    ? estadoPorLibro({
        saldos: rateContext ? { USD: balanceUsd, EUR: balanceEur } : { COP: balance },
        abiertos,
        daysSincePayment: clientSummary?.days_since_payment ?? 0,
      })
    : {};
  // EL CHIP DE LA SECCIÓN SALE DE DONDE SALE EL DE LA LISTA, no de los
  // fiados abiertos de aquí arriba. Encontrado verificando `CT-137`: la ficha
  // decía «Crítico (2)» y la fila de la misma clienta en Clientes decía
  // «Crítico» a secas, porque el contador de la ficha sumaba los vencidos de
  // los DOS libros mientras el chip hablaba de uno. Son la misma clienta en
  // dos pantallas, y era justo lo que esta ficha estaba arreglando.
  //
  // LAS TARJETAS DE ABAJO SIGUEN CON `estadoPorLibro`, que lee los fiados
  // abiertos: esa necesita un estado POR libro y `estadoDeCliente` devuelve
  // solo el que gana. Las dos comparten quien juzga —`getClientStatus`— y el
  // orden de gravedad, así que no pueden discrepar sobre cuál es el peor.
  const { status, overdueCount } = estadoDeCliente({
    fila: {
      days_since_payment: clientSummary?.days_since_payment ?? 0,
      worst_unpaid_charge_at: clientSummary?.worst_unpaid_charge_at,
      worst_unpaid_charge_plazo_dias: clientSummary?.worst_unpaid_charge_plazo_dias,
      worst_unpaid_charge_due_at: clientSummary?.worst_unpaid_charge_due_at,
      overdue_charge_count: clientSummary?.overdue_charge_count,
      worst_unpaid_charge_at_cop: clientSummary?.worst_unpaid_charge_at_cop,
      worst_unpaid_charge_plazo_dias_cop: clientSummary?.worst_unpaid_charge_plazo_dias_cop,
      worst_unpaid_charge_due_at_cop: clientSummary?.worst_unpaid_charge_due_at_cop,
      overdue_charge_count_cop: clientSummary?.overdue_charge_count_cop,
      worst_unpaid_charge_at_usd: clientSummary?.worst_unpaid_charge_at_usd,
      worst_unpaid_charge_plazo_dias_usd: clientSummary?.worst_unpaid_charge_plazo_dias_usd,
      worst_unpaid_charge_due_at_usd: clientSummary?.worst_unpaid_charge_due_at_usd,
      overdue_charge_count_usd: clientSummary?.overdue_charge_count_usd,
      worst_unpaid_charge_at_eur: clientSummary?.worst_unpaid_charge_at_eur,
      worst_unpaid_charge_plazo_dias_eur: clientSummary?.worst_unpaid_charge_plazo_dias_eur,
      worst_unpaid_charge_due_at_eur: clientSummary?.worst_unpaid_charge_due_at_eur,
      overdue_charge_count_eur: clientSummary?.overdue_charge_count_eur,
    },
    saldos: { cop: balance, usd: balanceUsd, eur: balanceEur },
    saldoCombinado: judgementBalance,
    dosLibros: rateContext !== null,
  });

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* LA CABECERA OSCURA, desde el spec del 2026-10-04 (`1082:6047`).

          Se come lo que antes eran dos cosas pegadas: la barra de volver —
          sticky en teléfono, estática desde sm— y la columna centrada con la
          foto, el nombre y los datos de contacto. Ahora es una superficie
          sola, y por eso `app-header.tsx` esconde la barra de la app en esta
          ruta a TODOS los anchos, como ya hacía con las otras cuatro
          pantallas de cabecera oscura.

          El aviso de papelera y el botón de registrar movimiento se quedan
          fuera, debajo: el frame los dibuja fuera del nodo `header`. */}
      <ClientDetailHeader
        aceptaAvisos={aceptaAvisos === true}
        client={client as Client}
        ownerCountry={ownerCountry}
        backHref={backHref}
        backLabel={backLabel}
        balanceText={balanceText}
        // A VE client owes money if either independent balance is positive.
        // The two are never summed — that is what rateContext being non-null
        // means on this page.
        owesMoney={rateContext ? balanceUsd > 0 || balanceEur > 0 : balance > 0}
        hasMovements={(movementCount ?? 0) > 0}
        ownerId={ctx.ownerId}
        // LOS DOS BOTONES VIAJAN A LA CABECERA (2026-10-18, mockup del dueño):
        // «cuando se haga scrolldown solo se vea el header oscuro más los
        // botones de registrar abono y fiado». Debajo no se podían pegar — un
        // `sticky` hermano se despega en cuanto la cabecera pasa de largo— así
        // que entran dentro del único elemento sticky de la pantalla.
        //
        // Un cliente en la papelera no acepta movimientos nuevos —addMovement
        // los rechaza en el servidor—, y ofrecer un botón que siempre falla es
        // peor que no ofrecerlo. El aviso de abajo dice cómo recuperarlo.
        // NOT FOR THE MOSTRADOR EITHER: it never owes (a walk-in sale cannot be fiado or apartado)
        // and a sale to it starts from «Registrar», not from here. Owner's request of 2026-12-27: «el cliente mostrador no debe tener las opciones de
        // "Abonar", "Vender", compartir saldo vía whatsapp ni notificaciones», and, asked the same day,
        // the other two ways of sending its balance link go too («Quitarlas también»).
        acciones={
          client.trashed_at || client.is_walk_in ? null : (
            // LOS DOS BOTONES, Y YA NO UN DIÁLOGO DETRÁS. Hasta el
            // 2026-10-24 esto montaba `AddMovementDialog` entero —formulario,
            // acción de servidor y todo— solo para que dibujara sus dos
            // enlaces: hacía meses que ninguno de los dos lo abría. El dueño
            // mandó borrar ese diálogo ese día.
            <ClientActionsRow
              hrefAbono={`/abonos/nuevo?cliente=${client.id}&desde=cliente`}
              hrefVentaOFiado={`/ventas/nueva?cliente=${client.id}&desde=perfil`}
              puedeAbonar={
                ownerCountry === "VE" ? balanceUsd > 0 || balanceEur > 0 : balance > 0
              }
              className="w-full"
            />
          )
        }
      />

      {/* THE BODY IN A 560 PX COLUMN, CENTRED, FROM `md` UP (owner's choice of 2026-11-29: option
          A of the web proposal, frame `2363:29749`). Full width, each balance sat 900 px from its
          label. The dark header above stays full width; on the phone nothing changes, the column
          is the screen. 560 is the width of «Crear producto» (frame 37) and of the abono and order
          steps, so the owner's screens share one column on the web. */}
      <div className="flex flex-col gap-4 md:mx-auto md:w-full md:max-w-[560px]">
      {/* A client reached from the Papelera looks identical to a live one
          otherwise — same name, same balance, same history — and an owner who
          records a payment here would be writing to a client no list shows.
          The banner is the only thing on the page that says which it is. */}
      {client.trashed_at ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <p className="font-medium">Este cliente está en la papelera</p>
          <p className="text-muted-foreground">
            No aparece en tu Cartera y su saldo no cuenta en los totales. Restáuralo desde el menú
            &ldquo;Más&rdquo; para volver a trabajarlo.
          </p>
        </div>
      ) : null}

      {/* El estado va junto al título de la sección y no dentro de una tarjeta
          de saldo: juzga la cuenta entera, y abajo hay una tarjeta por moneda. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">Por cobrar</h2>
        <div className="flex flex-wrap items-center gap-1">
          <Badge variant="outline" className={CLIENT_STATUS_BADGE_CLASS[status]}>
            {clientStatusLabel(status, overdueCount)}
          </Badge>
          {clientSummary?.has_pending_review ? <Badge variant="outline">transacciones por revisar</Badge> : null}
          {client.is_flagged ? (
            <Badge variant="outline" className={MALA_PAGA_BADGE_CLASS}>
              Mala paga
            </Badge>
          ) : null}
        </div>
      </div>

      {/* CADA TARJETA LLEVA SU PROPIO CHIP, y su cifra va en absoluto.
          Encargo del dueño el 2026-10-23: un saldo a favor salía con un menos
          delante —«-$158,50», y su equivalencia también— y el único chip de
          la pantalla juzgaba los dos libros juntos. Ahora el signo lo dice el
          chip, que es lo que la lista de movimientos ya hacía desde el mismo
          día, y cada libro responde por el suyo. */}
      {rateContext ? (
        <>
          <BalanceRowCard label="Por cobrar Dólares" currency="USD" libro={estadosDeLibro[libroDe("USD")]}>
            <ExchangeRateBalanceDisplay
              balance={Math.abs(balanceUsd)}
              currency="USD"
              ledger={ledger}
              align="end"
            />
          </BalanceRowCard>
          <BalanceRowCard label="Por cobrar Euros" currency="EUR" libro={estadosDeLibro[libroDe("EUR")]}>
            <ExchangeRateBalanceDisplay
              balance={Math.abs(balanceEur)}
              currency="EUR"
              ledger={ledger}
              align="end"
            />
          </BalanceRowCard>
        </>
      ) : (
        <BalanceRowCard label="Por cobrar" libro={estadosDeLibro[libroDe(null)]}>
          <ExchangeRateBalanceDisplay balance={Math.abs(balance)} currency={null} ledger={null} align="end" />
        </BalanceRowCard>
      )}

      {/* «APARTADOS», UNDER THE BALANCE CARDS (frame 5, CT-186 stage 5). Streamed: the rest of
          the profile does not wait for it. Draws nothing when the client has no live layaway. */}
      <Suspense fallback={null}>
        <ApartadosDelCliente clientId={id} ownerId={ctx.ownerId} country={ownerCountry} />
      </Suspense>

      {/* NEITHER THE MALA PAGA CONTROL NOR THE CREDIT SCORE FOR THE MOSTRADOR. Owner's request of
          2026-12-27: «Cliente Mostrador no debe poder marcarse como mala paga, mostrar puntaje de
          crédito, editar o mover a papelera». It is nobody: there is no one to distrust, and it
          never owes (a walk-in sale cannot be fiado), so a score would only ever say «excelente».
          A Mostrador flagged BEFORE that day keeps the control, which then only offers to take the
          mark off: hiding it would leave a «Mala paga» chip nobody can remove. flagClient refuses
          the Mostrador in the server too. */}
      {client.is_walk_in && !client.is_flagged ? null : (
      <div className="rounded-lg border bg-muted/30 px-3 py-2">
        <ClientFlagControl
          clientId={client.id}
          clientName={client.name}
          isFlagged={client.is_flagged}
          spread
        />
      </div>
      )}

      {client.is_walk_in ? null : (
      <Suspense fallback={<CreditScoreSkeleton />}>
        <CreditScoreSection
          clientId={id}
          // SOLO PARA EL RÓTULO «Estado actual» de esa tarjeta. El puntaje
          // sigue saliendo de `judgementBalance`, el saldo combinado, que es
          // una decisión vieja y a propósito.
          statusParaMostrar={status}
          balance={judgementBalance}
          daysSincePayment={clientSummary?.days_since_payment ?? 0}
          worstChargeAt={clientSummary?.worst_unpaid_charge_at ?? null}
          worstChargePlazoDias={clientSummary?.worst_unpaid_charge_plazo_dias ?? null}
          worstChargeDueAt={clientSummary?.worst_unpaid_charge_due_at ?? null}
          isFlagged={client.is_flagged}
        />
      </Suspense>
      )}

      <Suspense fallback={<MovementsSkeleton />}>
        <MovementHistory
          clientId={id}
          ledger={ledger}
          // PARA QUE LA FILA PUEDA DECIR «Crítico». Es un dato del CLIENTE
          // —cuántos días lleva sin abonar nada—, así que no cabe en una
          // consulta de movimientos: baja de aquí, donde ya está leído.
          diasSinPagar={clientSummary?.days_since_payment ?? 0}
          country={ownerCountry}
          isWalkIn={client.is_walk_in === true}
        />
      </Suspense>

      <Suspense fallback={null}>
        <ClientFlagHistory clientId={id} />
      </Suspense>
      </div>
    </div>
  );
}

// One currency's balance as its own outlined card, label left and figure
// right. One card per currency rather than both in one: they're independent
// debts, and a phone reads them faster as two rows than as two columns.
// LA BANDERA VA PEGADA AL RÓTULO, no a la cifra. Instrucción del dueño,
// 2026-10-16: *«todo lo que muestre moneda debe contener el ícono (flag)»*.
//
// Delante del rótulo y no detrás del número porque la fila ya tiene la cifra
// en el extremo derecho con su equivalente en bolívares debajo; meter ahí un
// icono más empuja los dos renglones y, a 375px, es justo donde menos sitio
// hay. El rótulo, en cambio, tiene el flanco izquierdo libre.
//
// Y no reemplaza a la palabra: "Dólares" se queda. La bandera es lo que se ve
// de un vistazo y la palabra lo que lo deja sin ambigüedad para quien no
// distingue dos banderas pequeñas —o no las ve.
function BalanceRowCard({
  label,
  currency,
  libro,
  children,
}: {
  label: string;
  // null para un negocio colombiano: allí no hay dos libros que distinguir.
  currency?: PriceCurrency | null;
  // EL JUICIO DE ESTE LIBRO: su estado y cuántos fiados suyos están vencidos.
  //
  // El chip va debajo de la equivalencia y no al lado del rótulo: ahí es donde
  // el dueño lo pidió, y es donde ya está el chip de las filas del historial,
  // así que las dos pantallas se leen igual.
  //
  // Y LLEVA SU PROPIO CONTADOR, por encargo del dueño el 2026-10-23: *«las
  // cards por cobrar por cada moneda debería contar los plazos vencidos por
  // cada moneda»*. El chip de arriba, el del cliente entero, cuenta los de
  // todos los libros — son dos preguntas distintas y cada una tiene su sitio.
  libro?: LibroJuzgado;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-muted/30 px-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
          {currency ? <CurrencyFlagIcon currency={currency} /> : null}
          <span className="truncate">{label}</span>
        </p>
        {children}
      </div>
      {libro ? (
        <div className="flex justify-end pt-1">
          <Badge variant="outline" className={CLIENT_STATUS_BADGE_CLASS[libro.status]}>
            {clientStatusLabel(libro.status, libro.vencidos, true)}
          </Badge>
        </div>
      ) : null}
    </div>
  );
}

// THE CLIENT'S LIVE LAYAWAYS (frame 5, `2424:24240`; web 5w). Only the live ones: owner's decision
// of 2026-12-06, «Solo los vivos» -- a delivered one already shows as sales in the history and a
// cancelled one as returns. Newest first, as the frame orders them (1 dic above 20 nov).
//
// THE FOOTNOTE IS THE FRAME'S and it matters: the cards sit right under «Por cobrar», and a figure
// called «Falta para retirar» next to it reads as more debt unless something says it is not.
async function ApartadosDelCliente({
  clientId,
  ownerId,
  country,
}: {
  clientId: string;
  ownerId: string;
  country: OwnerCountry;
}) {
  const supabase = await getRequestClient();
  let cards: LayawayCard[];
  try {
    cards = await loadLiveLayawayCards(supabase, ownerId, { country, clientId });
  } catch (e) {
    console.error("[ficha] apartados:", e instanceof Error ? e.message : e);
    // Said, not hidden: an empty section would read as «no layaways», which may be false.
    return <p className="text-xs text-muted-foreground">No se pudieron cargar los apartados. Recarga la página.</p>;
  }
  if (cards.length === 0) return null;
  const words = layawayWords(country);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">{words.plural}</h2>
      {[...cards]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((c) => (
          <ApartadoTarjeta key={c.id} card={c} country={country} titulo="fecha" />
        ))}
      <p className="text-xs text-muted-foreground">No suma a «Por cobrar»: un {words.lower} no es deuda.</p>
    </section>
  );
}

function MovementsSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-16 w-full rounded-lg" />
      <Skeleton className="h-16 w-full rounded-lg" />
      <Skeleton className="h-16 w-full rounded-lg" />
    </div>
  );
}

function CreditScoreSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-28 w-full rounded-lg" />
    </div>
  );
}

async function CreditScoreSection({
  clientId,
  statusParaMostrar,
  balance,
  daysSincePayment,
  worstChargeAt,
  worstChargePlazoDias,
  worstChargeDueAt,
  isFlagged,
}: {
  clientId: string;
  // SOLO el rótulo «Estado actual» de la tarjeta. Ver el comentario de este
  // campo en `computeCreditScore`: el puntaje sigue saliendo del saldo
  // combinado de abajo, a propósito.
  statusParaMostrar: ClientStatus;
  // Ya convertido a dólares por quien llama, cuando el dueño es venezolano.
  //
  // ESTE COMPONENTE YA NO RECIBE LA TASA, desde `CT-124` (2026-10-23): estaba
  // aquí para convertir los movimientos antes de repartir los abonos, y ese
  // reparto ahora lleva un libro por moneda —igual que la base— así que cada
  // uno se mide en su propio dinero y no hay nada que convertir.
  balance: number;
  daysSincePayment: number;
  // Migración `134`: el fiado MÁS VENCIDO, no el más antiguo.
  worstChargeAt: string | null;
  worstChargePlazoDias: number | null;
  // Migración `118`: el vencimiento de la próxima cuota sin pagar.
  worstChargeDueAt: string | null;
  isFlagged: boolean;
}) {
  const supabase = await getRequestClient();

  const [{ data: movements }, { data: lastUnflag }] = await Promise.all([
    supabase
      .from("movements")
      .select("id, type, amount, currency, created_at, plazo_dias, applies_to_movement_id")
      .eq("client_id", clientId)
      .is("deleted_at", null),
    supabase
      .from("client_flags")
      .select("unflagged_at")
      .eq("client_id", clientId)
      .not("unflagged_at", "is", null)
      .order("unflagged_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  // SIN CONVERTIR A DÓLARES, desde `CT-124` (2026-10-23). `buildChargeLedger`
  // lleva ahora un libro por moneda, igual que `get_open_charges_for_client`,
  // así que cada uno se mide en su propio dinero. La conversión que había aquí
  // no separaba los libros —solo igualaba las cifras— y metía decimales que la
  // base no guarda: un fiado de 3 € pagado con tres abonos de 1 € se quedaba
  // en 0,01 y no cerraba nunca. `balance`, más arriba, sí sigue convertido:
  // ahí la pregunta es «cuánto debe en total», que es otra.
  const movementRows = (movements ?? []) as Pick<
    Movement,
    "id" | "type" | "amount" | "currency" | "created_at" | "plazo_dias" | "applies_to_movement_id"
  >[];

  const result = computeCreditScore({
    movements: movementRows,
    statusParaMostrar,
    balance,
    daysSincePayment,
    worstChargeAt,
    worstChargePlazoDias,
    worstChargeDueAt,
    isFlagged,
    mostRecentUnflaggedAt: lastUnflag?.unflagged_at ?? null,
  });

  return (
    <div className="flex flex-col gap-2">
      <h2 className="mt-1 text-xl font-semibold">Puntaje de crédito</h2>
      <div className="flex flex-col items-center gap-3 rounded-lg border p-4 sm:flex-row sm:items-start sm:gap-6">
        <div className="flex shrink-0 flex-col items-center gap-2">
          <CreditScoreRadialChart score={result.score} tier={result.tier} />
          <Badge variant="outline" className={CREDIT_SCORE_TIER_BADGE_CLASS[result.tier]}>
            {result.tier}
          </Badge>
        </div>
        <dl className="flex w-full flex-col gap-1.5 self-start text-xs sm:w-auto">
          {result.breakdown.map((line) => (
            <div key={line.label} className="flex flex-col">
              <dt className="text-muted-foreground">{line.label}</dt>
              <dd>{line.detail}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

// EL HISTORIAL YA NO CARGA LO QUE ERA DE LA FICHA.
//
// Hasta el 2026-10-19 cada fila montaba un diálogo, así que esta función tenía
// que traer de antemano todo lo que ese diálogo podía necesitar: una URL
// firmada por cada foto, el reparto de abonos por fiado, las líneas de venta de
// cada movimiento y con qué compartir. El detalle pasó a ser una pantalla con
// dirección propia, y ahora eso lo carga la página de destino — una vez, para
// el movimiento que se abrió, en vez de para los cincuenta de la lista.
async function MovementHistory({
  clientId,
  ledger,
  diasSinPagar,
  country,
  isWalkIn,
}: {
  clientId: string;
  ledger: LedgerDisplay | null;
  diasSinPagar: number;
  country: OwnerCountry;
  isWalkIn: boolean;
}) {
  const supabase = await getRequestClient();

  const { data: movements } = await supabase
    .from("movements")
    .select("*")
    .eq("client_id", clientId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  // EL MISMO ORDEN QUE EL ENLACE DEL CLIENTE, y por eso sale de una función
  // compartida: las líneas de un reparto empatan en `created_at` y sin
  // desempate cada pantalla las ordenaba a su manera. Ver
  // `lib/orden-del-historial.ts`.
  // `withReturns`: a return's row prints its product and its value (migration 185).
  const movementRows = ordenarHistorial(await withReturns(supabase, (movements ?? []) as Movement[]));

  // AQUÍ SE LEÍA EL SALDO DE CADA LIBRO, para que la fila del abono suelto
  // tuviera pie. Se fue el 2026-10-23: desde ese día el pie de TODAS las
  // filas es `running_balance`, que ya viaja en el propio movimiento, así
  // que esta consulta se quedó sin lector.

  // ── LAS VENTAS PAGADAS ENTERAS ──────────────────────────────────
  //
  // No son movimientos y por eso no vienen en la consulta de arriba: una
  // venta pagada no escribe nada en `movements` (migración `124`). Se traen
  // aparte y la lista las mezcla al pintar. Ver `lib/ventas-de-contado.ts`,
  // que explica por qué no se arregla metiéndolas en esa tabla.
  //
  // Lo reportó el dueño el 2026-10-18: «las transacciones como ventas
  // directas no están apareciendo en el historial de movimiento del cliente».
  const { data: ventasCrudas } = await supabase
    .from("sales")
    .select("id, created_at, transaction_code, layaway_id")
    .eq("client_id", clientId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  // LOS PARES (VENTA, LIBRO) QUE YA DEJARON UN CARGO, para que ESE libro no
  // saque además una fila de contado.
  //
  // POR MONEDA Y NO POR VENTA, desde el 2026-10-20. Antes era un conjunto de
  // ids de venta, y una venta mixta perdía su fila de contado en todas las
  // monedas por tener cargo en una sola: los dólares cobrados al momento no
  // salían en ninguna parte. Ver la cabecera de `lib/ventas-de-contado.ts`.
  const clavesConCargo = new Set<string>();
  for (const m of movementRows) {
    if (m.sale_id && m.type === "charge") {
      clavesConCargo.add(claveDeFila(m.sale_id, m.currency));
    }
  }

  let ventasDeContado: VentaDeContado[] = [];
  // CÓMO SE LLAMA CADA FILA DEL HISTORIAL: `sale_id` → nombres de productos.
  //
  // Hasta el 2026-10-22 el nombre salía de `description`, porque el guardado
  // copiaba ahí los productos cuando el tendero no escribía nada. El dueño
  // mandó quitar esa copia ese día, así que los nombres se resuelven aquí,
  // desde donde viven. NO CUESTA UNA LECTURA MÁS: `sale_lines` ya se consulta
  // justo debajo para las ventas de contado.
  const productosPorVenta: Record<string, string[]> = {};
  const idsDeVenta = (ventasCrudas ?? []).map((v) => v.id as string);
  if (idsDeVenta.length > 0) {
    const [{ data: pagos }, { data: lineasDeVenta }] = await Promise.all([
      // `rate_used` desde el 2026-10-21: la fila de una venta de contado enseña
      // los bolívares SELLADOS, no los de hoy (frame `1512:10061`).
      // bounded: the payments of ONE client's sales (PL-34 accepts the per-client bound).
      supabase
        .from("sale_payments")
        // `entry_*` PARA QUE LA FILA ENSEÑE LOS BOLÍVARES TECLEADOS y no una
        // reconversión. Regla crítica del 2026-10-24, en CLAUDE.md.
        .select("sale_id, currency, amount, rate_used, entry_currency, entry_amount")
        .in("sale_id", idsDeVenta),
      // bounded: the lines of ONE client's sales (PL-34 accepts the per-client bound).
      supabase.from("sale_lines").select("sale_id, name, quantity, unit_price, currency").in("sale_id", idsDeVenta),
    ]);
    // KEYED BY SALE AND BOOK since 2026-11-13: a fiado is one book of its sale, so a
    // mixed sale's euro fiado must not list what was paid cash in dollars. See
    // `lib/sale-lines.ts`, `claveDeLibro`.
    for (const l of lineasDeVenta ?? []) {
      const clave = claveDeLibro(l.sale_id as string, l.currency as string | null);
      (productosPorVenta[clave] ??= []).push(l.name as string);
    }
    ventasDeContado = filasDeContado(
      (ventasCrudas ?? []).map((v) => ({
        id: v.id as string,
        created_at: v.created_at as string,
        layaway_id: (v.layaway_id as string | null) ?? null,
      })),
      pagos ?? [],
      lineasDeVenta ?? [],
      clavesConCargo,
    );
  }

  // ── EL ESTADO DEL PLAZO DE CADA FIADO, para su chip en la lista ──────
  //
  // Pedido por el dueño el 2026-10-20. Se calcula aquí y no en la lista
  // porque hace falta lo que cada fiado TODAVÍA DEBE, y eso solo lo sabe
  // `get_open_charges_for_client` -- el `running_balance` de la fila es el
  // saldo del cliente en ese libro, que es otra cosa.
  //
  // UN FIADO QUE NO ESTÉ EN LA LISTA DE ABIERTOS ESTÁ SALDADO, y ese es el
  // estado «Pagado» que el dueño pidió como nuevo. No es una ausencia de
  // dato: es la respuesta. Por eso el bucle recorre los MOVIMIENTOS y busca
  // en el mapa, y no al revés -- recorrer los abiertos dejaría a los pagados
  // sin chip, que es justo el caso que se quería enseñar.
  // AQUÍ SE CALCULABA TAMBIÉN `estadosDeFiado`, el estado de cada fiado. Se
  // fue el 2026-10-23: la lista lo calcula ella sola desde que vuelve a
  // dibujar ese chip, porque lo único que le faltaba era el pendiente y ese
  // ya baja por `pendientePorFiado`. Tenerlo aquí era un segundo sitio donde
  // mantenerlo, y las otras dos pantallas que montan esa lista no lo pasaban.
  const pendientePorFiadoMapa: Record<string, number> = {};
  const hayFiados = movementRows.some((m) => m.type === "charge");
  if (hayFiados) {
    const { data: abiertos } = await supabase.rpc("get_open_charges_for_client", {
      p_client_id: clientId,
    });
    const pendientePorFiado = new Map<string, number>();
    for (const c of (abiertos ?? []) as { movement_id: string; pending: number }[]) {
      pendientePorFiado.set(c.movement_id, Number(c.pending));
    }
    for (const m of movementRows) {
      if (m.type !== "charge") continue;
      const pendiente = pendientePorFiado.get(m.id) ?? 0;
      pendientePorFiadoMapa[m.id] = pendiente;
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {/* El rótulo viaja DENTRO de la lista para que el filtro por tipo pueda
          ir a su derecha, en la misma fila. La tipografía se queda aquí: las
          dos pantallas que usan esa lista titulan distinto. */}
      <MovementHistoryList
        titulo={<h2 className="mt-1 text-xl font-semibold">Historial de transacciones</h2>}
        movements={movementRows}
        ledger={ledger}
        ventasDeContado={ventasDeContado}
        pendientePorFiado={pendientePorFiadoMapa}
        diasSinPagar={diasSinPagar}
        productosPorVenta={productosPorVenta}
        country={country}
        // The Mostrador has no «Abonar» or «Vender» to point at: its history fills only with the
        // sales made without picking a customer (they arrive in `ventasDeContado`).
        emptySubtitle={isWalkIn ? "Las ventas sin cliente aparecen aquí" : undefined}
      />
    </div>
  );
}

// Renders nothing when the client has never been flagged — most clients.
async function ClientFlagHistory({ clientId }: { clientId: string }) {
  const supabase = await getRequestClient();

  const { data: flags } = await supabase
    .from("client_flags")
    .select("*")
    .eq("client_id", clientId)
    .order("flagged_at", { ascending: false });

  const flagRows = (flags ?? []) as ClientFlag[];
  if (flagRows.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">Historial de mala paga</h2>
      <ul className="flex flex-col divide-y rounded-lg border">
        {flagRows.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="min-w-0">
              <p className="text-sm">{f.reason}</p>
              <p className="text-xs text-muted-foreground">Marcado: <Fecha iso={f.flagged_at} formato="hora" /></p>
            </div>
            {f.unflagged_at ? (
              <span className="text-xs text-muted-foreground">Desmarcado: <Fecha iso={f.unflagged_at} formato="hora" /></span>
            ) : (
              <Badge variant="outline" className={MALA_PAGA_BADGE_CLASS}>
                Activo
              </Badge>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
