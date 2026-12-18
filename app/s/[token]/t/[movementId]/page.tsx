import { MoneyDecimalsProvider } from "@/components/money-decimals";
import { recordDecimals } from "@/lib/money/decimals";
import { linkUsdEurDecimals } from "@/lib/money/owner-decimals";
import { PublicEventOnMount } from "@/components/public/public-event";
import { ZonaDelNegocioProvider } from "@/components/fecha";
import Link from "next/link";
import { CodigoDeTransaccion } from "@/components/dashboard/codigo-de-transaccion";
import { DatosDelComprador } from "@/components/dashboard/datos-del-comprador";
import { notFound } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { SetupNotice } from "@/components/setup-notice";
import { Button } from "@/components/ui/button";
import { DetalleDeTransaccion } from "@/components/dashboard/detalle-de-transaccion";
import type { LedgerDisplay } from "@/lib/exchange-rate/movement-display";
import type { FiadoAbierto } from "@/components/dashboard/tarjeta-de-fiado";
import type { AbonoDirigido } from "@/components/dashboard/tarjeta-de-abono";
import type { PaymentLine } from "@/components/dashboard/payment-summary";
import { paymentGroupKey } from "@/lib/history/group-payments";
import { DetalleDeDevolucion } from "@/components/dashboard/detalle-de-devolucion";
import { bookSegment } from "@/lib/returns/read";
import type { ReturnSummary } from "@/lib/returns/read";
import type { ExchangeRateMode, LedgerCurrency, MovementCurrencyCode } from "@/lib/types";
import { ScreenTitle } from "@/components/dashboard/screen-chrome";
import { IconoVolver } from "@/components/dashboard/screen-chrome";
import { bolivaresTecleadosDe } from "@/lib/sale-lines";

export const metadata = { title: "Detalle de transacción — Sevenz" };

type SharedMovement = {
  id: string;
  type: "charge" | "payment" | "return";
  // Migration 185, built by `get_shared_balance`. Optional like the others:
  // while code and database are out of step the keys are simply absent.
  devolucion?: ReturnSummary | null;
  paid_with_credit?: boolean;
  // LOS BOLÍVARES TECLEADOS AL COMPRAR — migración `152`. Opcional: sin ella
  // la tarjeta de la compra cae en la conversión, como hasta hoy.
  abono_inicial_bs?: number | null;
  // El código de su transacción — migración 148. Opcional: sin ella la ficha
  // sale sin esa línea, como salía hasta hoy.
  transaction_code?: string | null;
  // The decimals of the sale it came from (migration 278); null with no sale.
  usd_eur_decimals?: number | null;
  amount: number;
  currency: LedgerCurrency | null;
  description: string | null;
  running_balance: number;
  plazo_dias: number | null;
  cuotas: number | null;
  cuota_days?: number[] | null;
  // Migration 167. Optional for the same reason as the others: while code
  // and database are out of step it is absent, and the fiado is drawn as an
  // ordinary one.
  is_old_debt?: boolean;
  // Y el de la `132`: lo que ESTE fiado todavía debe. Opcional por lo mismo
  // que `abono_inicial` más abajo — durante un despliegue el código y la base
  // no coinciden— y ausente cae al `running_balance`, que es lo que esta
  // pantalla enseñaba antes.
  pending?: number | null;
  exchange_rate_used: number | null;
  entry_currency: MovementCurrencyCode | null;
  entry_amount: number | null;
  created_at: string;
  // Los dos que trae la migración `127`.
  applies_to_movement_id: string | null;
  photo_path: string | null;
  // Migration 214. Optional: absent while code and database are out of step.
  payment_method?: string | null;
  // Y el de la `129`: lo que se abonó EN EL MOMENTO de registrar el fiado.
  // Opcional porque durante un despliegue el código y la base no coinciden en
  // un sentido o en el otro; ausente cae a 0, que es también lo que vale para
  // todo lo que no tiene venta detrás.
  abono_inicial?: number | null;
  // QUÉ SE LLEVÓ — migración `139`. Las líneas de la venta de la que nació este
  // movimiento, solo las de SU moneda. Opcional porque durante un despliegue
  // el código y la base no coinciden; ausente cae en `[]` y la tabla no se
  // dibuja, que es exactamente como estaba antes.
  // `list_price` and `promo_percent` since migration 232 (absent before it).
  productos?: { name: string; quantity: number; unit_price: number; devuelto?: number; list_price?: number | null; promo_percent?: number | null; /* 249 */ photo_path?: string | null; /* 271 */ entry_currency?: string | null; entry_amount?: number | string | null; }[] | null;
};

// LA TARJETA DE UN FIADO, tal y como la entrega la migración `128`: todo lo
// que `TarjetaDeFiado` dibuja, más `pending` — lo que ese fiado TODAVÍA debe.
//
// `pending` SE CALCULA EN SQL Y NO AQUÍ porque la única implementación de «qué
// debe este fiado» es `get_open_charges_for_client`, que corre como quien la
// llama y por tanto es inalcanzable desde una página sin sesión. Rehacerla en
// TypeScript sería una tercera copia de la cola FIFO, y la cifra de esta
// tarjeta tiene que ser la misma que ve el dueño o los dos lados de la misma
// deuda no coinciden.
type FiadoAbonadoJson = {
  // El código de su transacción — migración `151`. Opcional porque durante un
  // despliegue el código y la base no coinciden; sin él la tarjeta sale sin
  // pie, que es como salía hasta hoy.
  transaction_code?: string | null;
  // The decimals of the sale it came from (migration 278); null with no sale.
  usd_eur_decimals?: number | null;
  movement_id: string;
  sale_id: string | null;
  fecha: string;
  currency: LedgerCurrency | null;
  amount: number;
  pending: number;
  plazo_dias: number | null;
  cuotas: number | null;
  cuota_days?: number[] | null;
  description: string | null;
};

// Un abono dirigido a un cargo. Lo mínimo que la tarjeta necesita: no lleva
// plazo ni cuotas porque un abono no tiene acuerdo propio — lo hereda del
// fiado, que es lo que se enseña en la ficha del abono.
type AbonoDirigidoJson = {
  // Migration 185: `return` for a return that reached this fiado.
  tipo?: string;
  movement_id: string;
  fecha: string;
  currency: LedgerCurrency | null;
  amount: number;
  description: string | null;
  // Llega con la migración `133`. Opcional porque durante un despliegue el
  // código y la base no coinciden; sin ella la tarjeta no dibuja su línea de
  // bolívares, que es exactamente como estaba antes.
  exchange_rate_used?: number | null;
  // Llega con la `148`, y opcional por lo mismo: sin ella la tarjeta sale sin
  // pie, como salía hasta hoy.
  transaction_code?: string | null;
  // The decimals of the sale it came from (migration 278); null with no sale.
  usd_eur_decimals?: number | null;
  // EN QUÉ SE TECLEÓ Y CUÁNTO — migración `149`. Con ellos la tarjeta enseña
  // los bolívares que el cliente entregó; sin ellos, la conversión a la tasa
  // sellada, que es lo que hacía que esta pantalla y la del tendero dieran
  // dos cifras distintas del mismo abono.
  entry_currency?: string | null;
  entry_amount?: number | null;
};

// EL DETALLE DE UNA TRANSACCIÓN, PARA EL CLIENTE — mismos frames que la del
// dueño, `1465:18349` y `1463:18100`.
//
// ===========================================================================
// LA MISMA PANTALLA, CON MENOS DENTRO
//
// El cuerpo es `DetalleDeTransaccion`, el mismo componente. Lo que cambia es de
// dónde salen los datos y qué NO se le enseña al cliente:
//
//   · NO hay «⋮». Decisión del dueño el 2026-10-18: *«Cliente no ve ninguna
//     opción ni el botón more»*. Ni compartir, ni borrar, ni pagar.
//   · NO hay nota del dueño. Ni podría: `get_shared_balance` no la devuelve, y
//     ese es justo el campo donde el tendero apunta algo que no debe llegar a
//     la otra parte.
//   · LOS PRODUCTOS SÍ SE ENSEÑAN desde el 2026-10-22, con la misma tabla que
//     el dueño. Aquí decía lo contrario --*<<quién se llevó qué es una
//     conversación entre los dos, pero el inventario del negocio no lo es>>*--
//     y queda escrito porque era el argumento de la migración `122`. Lo
//     desplaza el encargo del dueño de ese día: el cliente abre su enlace para
//     comprobar QUÉ le fiaron, y una ficha que dice «Fiado $44.36» sin decir
//     de qué no se puede comprobar contra nada. Viajan por la `139`.
//
// ===========================================================================
// ESTA PÁGINA NO LEE `movements`
//
// Lee `get_shared_balance(token)`, que es SECURITY DEFINER y comprueba el token
// ella misma. Un movimiento que no esté en lo que esa función devolvió NO se
// enseña — y ahí está toda la autorización: no hace falta comprobar de quién es
// la fila, porque la única forma de llegar a ella es que la función la haya
// entregado para ese token.
const LIMITE = 2000;

export default async function DetalleDelClientePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; movementId: string }>;
  // `?abono=<id>` — which abono card the visitor came in through. Sent by the
  // history row since 2026-10-22, because that row opens the FIADO.
  searchParams: Promise<{ abono?: string }>;
}) {
  if (!isSupabaseConfigured()) return <SetupNotice />;

  const { token, movementId } = await params;
  // `?abono=` YA NO MARCA NADA: desde el 2026-10-23 la fila de un abono
  // abre su propia ficha, así que nadie llega aquí con ese parámetro. Se
  // sigue aceptando en la URL —hay enlaces compartidos con él— y se
  // ignora, que es lo que hace que no rompan.
  await searchParams;
  const supabase = await createClient();

  // ── PIDE MÁS DE 50, Y DESDE EL 2026-10-30 ES UN BORDE QUE SE PISA ─────
  //
  // `get_shared_balance` acota a 50 movimientos por defecto, que es lo que
  // enseña la lista. Esta pantalla resuelve UNA fila, y la fila que busca puede
  // ser más vieja que esa ventana: antes solo se llegaba aquí desde la lista, o
  // desde «Ver todo el historial» con el mismo problema; ahora el tendero
  // comparte el enlace de CUALQUIER transacción, y una de hace seis meses daba
  // 404 sobre el enlace que él acababa de mandar.
  //
  // El mismo número y la misma razón que `v/[saleId]/[moneda]/page.tsx`, que ya
  // lo aprendió. `p_limit` existe desde la migración 036, así que esto no
  // necesita nada en la base.
  const { data } = await supabase.rpc("get_shared_balance", {
    p_token: token,
    p_limit: LIMITE,
  });
  if (!data) notFound();

  const shared = data as {
    client_name: string;
    movements: SharedMovement[];
    // LOS DOS MAPAS DE LA MIGRACIÓN `128`, los dos indexados por el id del
    // CARGO. Opcionales porque durante un despliegue el código y la base no
    // coinciden en un sentido o en el otro, y una clave ausente tiene que
    // degradar a «no se enseña» y no reventar la página.
    fiados_abonados?: Record<string, FiadoAbonadoJson>;
    abonos_por_fiado?: Record<string, AbonoDirigidoJson[]>;
    owner_country?: string | null;
    rate_mode?: ExchangeRateMode | null;
    current_bcv_usd?: number | null;
    current_bcv_eur?: number | null;
    custom_rate_usd?: number | null;
    custom_rate_eur?: number | null;
  };

  const movimientos = shared.movements ?? [];
  const m = movimientos.find((x) => x.id === movementId);
  if (!m) notFound();
  // The decimals its sale was made with, the same as on the owner's screen.
  const usdEur = recordDecimals(
    m.usd_eur_decimals,
    await linkUsdEurDecimals(supabase, token),
    (m.productos ?? []).map((l) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unit_price) })),
  );

  // ── LA TASA, armada igual que en la pantalla de la que se viene ──────
  const effectiveRate =
    shared.owner_country === "VE" && shared.current_bcv_usd != null && shared.current_bcv_eur != null
      ? shared.rate_mode === "CUSTOM" && shared.custom_rate_usd && shared.custom_rate_eur
        ? { usd: shared.custom_rate_usd, eur: shared.custom_rate_eur }
        : { usd: shared.current_bcv_usd, eur: shared.current_bcv_eur }
      : null;
  const ledger: LedgerDisplay | null = effectiveRate ? { rate: effectiveRate } : null;

  // ── LA FOTO ──────────────────────────────────────────────────────────
  //
  // HASTA HOY EL CLIENTE NO VEÍA NINGUNA, a propósito: un adjunto puede ser un
  // recibo, una factura o una cédula. Se le planteó así al dueño el 2026-10-19
  // y eligió que sí la vea.
  //
  // SE FIRMA CON LA CLAVE DE SERVICIO, Y ESO ES SEGURO AQUÍ POR UNA RAZÓN
  // CONCRETA: la ruta que se firma NO viene de la URL ni de nada que el
  // visitante controle. Viene de `get_shared_balance`, que ya comprobó el token
  // y solo devuelve los movimientos de ESE cliente. Firmar un `photo_path` que
  // llegara por parámetro sería otra cosa completamente, y no se hace.
  //
  // El bucket `attachments` es privado y esta página no tiene sesión, así que
  // no hay otra forma: la clave anon no puede firmar nada ahí.
  let photoUrl: string | null = null;
  if (m.photo_path) {
    const { data: firmada } = await createServiceClient()
      .storage.from("attachments")
      .createSignedUrl(m.photo_path, 60 * 60);
    photoUrl = firmada?.signedUrl ?? null;
  }

  // ── EL FIADO AL QUE FUE ESTE ABONO ───────────────────────────────────
  //
  // SALE DEL MAPA QUE ARMA `get_shared_balance`, no de buscar en la lista que
  // viajó. Esa búsqueda es lo que arreglan la migración `128` y `CT-110`: esta
  // página solo recibe 50 movimientos y la del dueño los carga todos, así que
  // un fiado más viejo que la ventana no aparecía y la ficha decía
  // «Repartidos al saldo total» — cierto para un abono sin dirigir, FALSO para
  // este. El mapa se resuelve en SQL contra la tabla entera.
  //
  // Y TRAE `pending`, que es `CT-109`: lo que ese fiado todavía debe. Hasta la
  // `128` llegaba a cero y la tarjeta se dibujaba sin esa línea, porque un
  // «Debe $0.00» de un fiado vivo es peor que no decir nada.
  let fiadoAplicado: FiadoAbierto | null = null;
  if (m.type === "payment" && m.applies_to_movement_id) {
    const f = (shared.fiados_abonados ?? {})[m.applies_to_movement_id];
    if (f) {
      fiadoAplicado = {
        movementId: f.movement_id,
        saleId: null,
        fecha: f.fecha,
        currency: f.currency,
        amount: Number(f.amount),
        pending: Number(f.pending),
        plazoDias: f.plazo_dias,
        cuotas: f.cuotas,
        cuotaDays: f.cuota_days ?? null,
        // Su código — migración `151`. Sin ella la tarjeta sale sin pie aquí
        // y con pie en la del tendero, que es la misma divergencia de siempre.
        transactionCode: f.transaction_code ?? null,
        // Sin nombres de producto, que conserva la decisión de la migración
        // `122`: el inventario del negocio no viaja a esta pantalla. La
        // tarjeta cae en la descripción del fiado, que es justo lo que el
        // cliente ya lee en la fila del historial de la que vino.
        productos: [],
        descripcion: f.description,
      };
    }
  }

  // ── LO QUE SE HA ABONADO A ESTE FIADO ────────────────────────────────
  //
  // El reflejo del bloque de arriba, encargo del dueño el 2026-10-20. También
  // del mapa y por la misma razón, que aquí pesa más: una lista de los propios
  // pagos a la que le falta uno no se lee como un detalle que falta, se lee
  // como dinero perdido.
  const abonosRecibidos: AbonoDirigido[] | undefined =
    m.type === "charge"
      ? ((shared.abonos_por_fiado ?? {})[m.id] ?? []).map((a) => ({
          movementId: a.movement_id,
          fecha: a.fecha,
          currency: a.currency,
          amount: Number(a.amount),
          descripcion: a.description,
          // LA TASA QUE ESE ABONO SELLÓ — migración `133`. Sin ella la
          // tarjeta no dibujaba su línea de bolívares, que es lo que el dueño
          // reportó el 2026-10-21 como si se hubieran borrado: nunca habían
          // estado en ESTA pantalla, porque esta clave no viajaba.
          tasaSellada:
            a.exchange_rate_used == null ? null : Number(a.exchange_rate_used),
          // `transactionCode` YA NO VIAJA, igual que en la pantalla del
          // tendero: la fila dejó de dibujarlo el 2026-10-24. La migración
          // `148` sigue mandándolo en el payload, así que volver a ponerlo no
          // necesita tocar la base.
          entryCurrency: (a.entry_currency ?? null) as "VES" | null,
          entryAmount: a.entry_amount == null ? null : Number(a.entry_amount),
          esDevolucion: a.tipo === "return",
        }))
      : undefined;

  // ── TODAS LAS LÍNEAS DE ESTE ABONO, IGUAL QUE EN LA DEL TENDERO ──────
  //
  // Encargo del dueño el 2026-10-30, preguntado para esta vista: igual en las
  // dos. Las líneas son las de la misma clave con la que el historial las
  // junta (`paymentGroupKey`: código de transacción y libro), sacadas del
  // mismo payload que ya autorizó `get_shared_balance` — aquí no se consulta
  // nada por un id de la URL.
  //
  // EL FIADO DE CADA LÍNEA sale del mapa `fiados_abonados` de la `128`, que
  // se resuelve en SQL contra la tabla entera; si no está, de la lista, y si
  // tampoco, es que se borró.
  const lineasDelAbono: PaymentLine[] | undefined =
    m.type === "payment"
      ? movimientos
          .filter(
            (x) =>
              x.type === "payment" &&
              paymentGroupKey({ ...x, transaction_code: x.transaction_code ?? null }) ===
                paymentGroupKey({ ...m, transaction_code: m.transaction_code ?? null }),
          )
          .sort((a, b) =>
            a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at.localeCompare(b.created_at),
          )
          .map((l): PaymentLine => {
            const aplicaA = l.applies_to_movement_id ?? null;
            const delMapa = aplicaA ? (shared.fiados_abonados ?? {})[aplicaA] : undefined;
            const deLaLista = aplicaA ? movimientos.find((x) => x.id === aplicaA && x.type === "charge") : undefined;
            const fiado = delMapa
              ? {
                  fecha: delMapa.fecha,
                  plazoDias: delMapa.plazo_dias,
                  cuotas: delMapa.cuotas,
                  cuotaDays: delMapa.cuota_days ?? null,
                  amount: Number(delMapa.amount),
                }
              : deLaLista
                ? {
                    fecha: deLaLista.created_at,
                    plazoDias: deLaLista.plazo_dias,
                    cuotas: deLaLista.cuotas,
                    cuotaDays: deLaLista.cuota_days ?? null,
                    amount: Number(deLaLista.amount),
                  }
                : null;
            return {
              movementId: l.id,
              amount: Number(l.amount),
              entryCurrency: l.entry_currency,
              entryAmount: l.entry_amount == null ? null : Number(l.entry_amount),
              exchangeRateUsed: l.exchange_rate_used == null ? null : Number(l.exchange_rate_used),
              fiado,
              fiadoDeleted: aplicaA != null && fiado == null,
              hrefDelFiado: fiado && aplicaA ? `/s/${token}/t/${aplicaA}` : null,
            };
          })
      : undefined;

  // «TOTAL POR COBRAR», THE BOOK'S AND NOT THE FIADO'S -- owner's decision of
  // 2026-11-03, asked for this view: «Igual» as the owner's. It is the
  // `running_balance` this payload already carries, the history row's «Por
  // cobrar»; for a split abono, its lowest line, which is the book after the
  // whole payment (each line only lowers it).
  const lineasDelGrupo =
    m.type === "payment"
      ? movimientos.filter(
          (x) =>
            x.type === "payment" &&
            paymentGroupKey({ ...x, transaction_code: x.transaction_code ?? null }) ===
              paymentGroupKey({ ...m, transaction_code: m.transaction_code ?? null }),
        )
      : [];
  const saldoDelLibro =
    lineasDelGrupo.length > 0
      ? Math.min(...lineasDelGrupo.map((x) => Number(x.running_balance)))
      : Number(m.running_balance);

  return (
    <ZonaDelNegocioProvider country={shared.owner_country}>
    <MoneyDecimalsProvider value={usdEur}>
    <PublicEventOnMount
      token={token}
      code="client_transaction_opened"
      onceKey={movementId}
      props={{
        transaction_type:
          m.type === "payment" ? "payment" : m.type === "return" ? "return" : m.is_old_debt ? "old_debt" : "fiado",
      }}
    />
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-4 px-4 pb-10">
      {/* LA BARRA DE ARRIBA, SOLO CON LA FLECHA. El «⋮» del frame es del dueño;
          aquí no hay ninguna acción que ofrecer. */}
      <div className="sticky top-0 z-20 -mx-4 flex items-center border-b bg-background px-4 py-3">
        <Button variant="ghost" size="icon" asChild className="-ml-2">
          <Link href={`/s/${token}`} aria-label="Volver a mi saldo">
            <IconoVolver className="text-primary" />
          </Link>
        </Button>
      </div>

      <ScreenTitle>Detalle de transacción</ScreenTitle>
      <CodigoDeTransaccion codigo={m.transaction_code ?? null} />
      {/* QUIÉN COMPRÓ, en la cara del cliente. Encargo del dueño el 2026-12-11: «En los
          detalles de transacciones de la vista del cliente, incluye en todos la sección
          "Datos del comprador" igual como está en el dueño». SOLO EL NOMBRE, elegido por
          él ese día: este enlace no pide contraseña, y la cédula no viaja en el payload
          desde la migración `043`. El porqué entero está en `datos-del-comprador.tsx`. */}
      <DatosDelComprador nombre={shared.client_name} />

      {/* A RETURN: the same screen as the owner's, with no actions (owner's
          decision of 2026-11-03, «Con variante»). Its lines come from the
          payload `get_shared_balance` already authorised: nothing here is
          queried by an id from the URL. */}
      {m.type === "return" && m.devolucion ? (
        (() => {
          const devolucion = m.devolucion;
          const lineas = movimientos.filter(
            (x) =>
              x.type === "return" &&
              x.transaction_code === m.transaction_code &&
              (x.currency ?? null) === (m.currency ?? null),
          );
          return (
            <DetalleDeDevolucion usdEur={usdEur}
              createdAt={m.created_at}
              devolucion={devolucion}
              currency={m.currency}
              ledger={ledger}
              runningBalance={Math.min(...lineas.map((l) => Number(l.running_balance)))}
              fiadoHref={devolucion.charge_movement_id ? `/s/${token}/t/${devolucion.charge_movement_id}` : null}
              ventaHref={
                devolucion.charge_movement_id
                  ? null
                  : `/s/${token}/v/${devolucion.sale_id}/${bookSegment(m.currency)}`
              }
              otherFiados={lineas
                .filter(
                  (l) =>
                    l.applies_to_movement_id &&
                    l.applies_to_movement_id !== devolucion.charge_movement_id &&
                    Number(l.amount) > 0,
                )
                .map((l) => {
                  const f = (shared.fiados_abonados ?? {})[l.applies_to_movement_id as string];
                  return {
                    movementId: l.id,
                    amount: Number(l.amount),
                    title: `fiado ${f?.transaction_code ?? ""}`.trim(),
                    href: f ? `/s/${token}/t/${l.applies_to_movement_id}` : null,
                  };
                })}
            />
          );
        })()
      ) : (
      <>

      {/* «Total por cobrar» TAMBIÉN EN LA PANTALLA DEL CLIENTE, igual que en
          la del dueño. Decisión del dueño el 2026-10-20, preguntada: los
          frames `1463:18100`, `1465:18349` y `1479:9456` son de SU pantalla,
          así que se le planteó si el cliente debía llevar el mismo rótulo.
          Dijo que sí, y por eso aquí no se pasa `balanceLabel`: el valor por
          defecto del componente ya es ese.

          Y DESPLAZA UNA DECISIÓN ANTERIOR, que queda escrita: esta pantalla
          usaba `getBalanceLabel`, que dice «Debe», «A favor» o «Sin deuda»
          según el signo del saldo. Era el rótulo del cliente desde que existe
          su enlace, y estaba pensado para no decirle «debes −$20.00» a quien
          ha pagado de más.

          LO QUE CUESTA, para quien se plantee devolverlo: un cliente con saldo
          a favor ahora lee «Total por cobrar −$20.00». `getBalanceLabel` sigue
          existiendo y la tarjeta de saldo de `/s/[token]` lo sigue usando, así
          que volver es pasar la prop otra vez. */}
      <DetalleDeTransaccion usdEur={usdEur}
        // Igual que en la del tendero, con la ruta del enlace. Decisión del
        // dueño el 2026-10-23, preguntada: la misma pantalla, sin acciones.
        hrefDeUnAbono={(id) => `/s/${token}/t/${id}`}
        type={m.type}
        amount={Number(m.amount)}
        currency={m.currency}
        description={m.description}
        paymentMethod={m.payment_method ?? null}
        // LA MISMA TABLA QUE LA DEL DUEÑO, y el mismo componente. La `139` ya
        // manda solo las líneas de la moneda de este movimiento, así que no
        // hay nada que filtrar aquí.
        productos={(m.productos ?? []).map((l) => ({
          name: l.name,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unit_price),
          listPrice: l.list_price == null ? null : Number(l.list_price),
          promoPercent: l.promo_percent == null ? null : Number(l.promo_percent),
          devuelto: Number(l.devuelto ?? 0),
          // LA FOTO, TAMBIÉN EN LA CARA DEL CLIENTE -- decisión del dueño el
          // 2026-12-10: *«Las fotos también la ve el cliente, pero sin abrir
          // el detalle del producto»*. Por eso viaja la foto y NO la ficha:
          // sin ella el cuadrado no se puede pulsar (ver `FotoDeLaLinea`).
          //
          // LLEGA `undefined` HASTA QUE CORRA LA MIGRACIÓN `249`, que es la
          // que añade este campo al JSON de `get_shared_balance`. Mientras
          // tanto el cuadrado dibuja su hueco: no hay error ni imagen rota.
          photoPath: l.photo_path ?? null,
          // Migration 271: the bolívares typed for a sale with no product. `undefined` until it runs.
          entryBs: bolivaresTecleadosDe(l),
        }))}
        pagadoConSaldo={m.paid_with_credit === true}
        plazoDias={m.plazo_dias}
        cuotas={m.cuotas}
        cuotaDays={m.cuota_days ?? null}
        deudaAntigua={m.is_old_debt === true}
        createdAt={m.created_at}
        // EL PENDIENTE DEL FIADO, NO EL SALDO CON EL QUE SE REGISTRÓ.
        // Reportado por el dueño el 2026-10-21: *«da la impresión de que no se
        // hizo abono o que Sevenz hace mal los cálculos»*.
        //
        // Medido en dev con el fiado del Casco: se registró por $44.36 —la
        // `124` escribe lo que queda tras el pago del momento—, lleva $21.13
        // en abonos dirigidos y debe $23.23. El tendero leía 23,23 y el
        // CLIENTE 44,36, en la misma pantalla y sobre el mismo fiado. Las dos
        // personas que esta app existe para poner de acuerdo, mirando cifras
        // distintas.
        //
        // La del tendero ya usaba su pendiente; aquí faltaba porque hasta la
        // migración `132` el cliente no recibía `pending`. Ya lo recibe.
        //
        // `?? running_balance` por si la `132` no ha corrido en el entorno:
        // degrada a lo de antes en vez de enseñar un cero.
        //
        // SINCE 2026-11-03 THAT FIGURE IS THE «Total» ROW under the products,
        // and «Total por cobrar» is the book's (see `saldoDelLibro` above).
        // Both sides agree because both pass the same two numbers. Without
        // `pending` (132 not run) the «Total» row is simply not drawn.
        runningBalance={saldoDelLibro}
        pendienteDelFiado={m.type === "charge" && m.pending != null ? Number(m.pending) : null}
        photoUrl={photoUrl}
        entryCurrency={m.entry_currency}
        entryAmount={m.entry_amount}
        exchangeRateUsed={m.exchange_rate_used}
        ledger={ledger}
        fiadoAplicado={fiadoAplicado}
        hrefDelFiado={fiadoAplicado ? `/s/${token}/t/${fiadoAplicado.movementId}` : null}
        abonosRecibidos={abonosRecibidos}
        lineasDelAbono={lineasDelAbono}
        abonoInicial={Number(m.abono_inicial ?? 0)}
        // Los bolívares que se teclearon al comprar — migración `152`. Sin
        // ellos la tarjeta enseñaría la reconversión, y el cliente vería una
        // cifra distinta de la del tendero por el mismo pago.
        abonoInicialBs={m.abono_inicial_bs == null ? null : Number(m.abono_inicial_bs)}
        // SIN «⋮»: el cliente no edita ni borra nada. Lo reportó el dueño el
        // 2026-10-21 con una captura de esta pantalla enseñando «Editar abono» y
        // «Eliminar abono». Las acciones le habrían contestado «Sesión expirada»
        // —piden sesión y comprueban el dueño— así que no era una fuga; era
        // ofrecerle una puerta que no abre.
      />
      </>
      )}
    </div>
    </MoneyDecimalsProvider>
    </ZonaDelNegocioProvider>
  );
}
