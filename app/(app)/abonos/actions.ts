"use server";

import { tidyMoney, moneyTolerance, type UsdEurDecimals } from "@/lib/money/decimals";
import { ownerUsdEurDecimals } from "@/lib/money/owner-decimals";
import { after } from "next/server";
import { trackServer } from "@/lib/mixpanel-server";
import { flowContext, moneyProps, settlesDebt, type FlowInput } from "@/lib/analytics/amounts";
import type { PaymentRejectionReason } from "@/lib/analytics/events";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { enviarReciboAlCliente, enviarReciboDeGrupo } from "@/lib/whatsapp/recibo-cliente";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import {
  resolveMovementRateSnapshot,
  type MovementRateSnapshot,
} from "@/lib/exchange-rate/resolve-movement-rate";
import { convertirDesdeBolivares } from "@/lib/exchange-rate/monto-en-bolivares";
import { guardarPermisoDeclarado } from "@/lib/whatsapp/declared-consent";
import { formatPriceAmount, type PriceCurrency } from "@/lib/products/price";
import { isMethodForBook, type PaymentMethod } from "@/lib/payments/methods";
import type { LedgerCurrency } from "@/lib/types";
import {
  repartir,
  deudaDelLibro,
  repartirEnBolivares,
  deudaEnBolivares,
  absorbPinnedCents,
  type FiadoParaRepartir,
  type FiadoParaRepartirMulti,
} from "@/lib/abonos/reparto";
import { formatBs, roundBs } from "@/lib/exchange-rate/format";

// EL ABONO DIRIGIDO — paso 3/3 del flujo, frame `1389:9381`.
//
// Decisión del dueño el 2026-10-19: *«el abono debería SIEMPRE dirigirse»*. Lo
// que esta acción escribe y `addMovement` no es `applies_to_movement_id`: a qué
// fiado concreto va este pago.
//
//
// `addMovement` SE BORRÓ EL 2026-10-24 y lo que sigue lo menciona en pasado a
// propósito: esta acción nació explicando en qué se diferenciaba de ella, y esa
// comparación sigue siendo la razón por la que es una acción aparte. Lo que ya
// no se puede hacer es ir a leerla.
// ===========================================================================
// POR QUÉ UNA ACCIÓN APARTE Y NO UN CAMPO MÁS EN `addMovement`
//
// Las dos escriben un `payment`, pero su TOPE es distinto y eso no es un
// parámetro, es otra regla:
//
//   · `addMovement` topa el abono contra **lo que el cliente debe en esa
//     moneda**, que es la suma de todos sus fiados.
//   · Esta topa contra **lo que ESE fiado todavía debe**, que es la regla que
//     el dueño pidió el 2026-10-19: *«no debe permitir abonar más de lo que
//     debe»* de ese fiado, *«pero sí puede abonar parcial»*.
//
// Meter las dos en la misma función obligaría a un `if` sobre el tope dentro
// del camino del dinero, y el día que alguien toque ese `if` mueve las dos.
//
// LO QUE SÍ SE COMPARTE ES LO QUE NO PUEDE DIVERGIR: la resolución de la tasa
// (`resolveMovementRateSnapshot`), la conversión desde bolívares
// (`convertirDesdeBolivares`) y el permiso de WhatsApp
// (`guardarPermisoDeclarado`) son los mismos helpers que usa `addMovement`. Lo
// copiado sería lo peligroso; esto es lo que queda.

export type AbonoDirigidoEntrada = {
  // Which attempt this is and where it started. Only for the funnels.
  analitica?: FlowInput;
  // El fiado al que va. Llega del navegador, así que se comprueba entero.
  fiadoId: string;
  // Lo que el tendero escribió, en la moneda que eligió.
  monto: number;
  monedaTecleada: "VES" | PriceCurrency;
  usarPrevista?: boolean;
  photoPath?: string | null;
  descripcion?: string | null;
  // How the money arrived (migration 214, owner's request of 2026-11-17). Optional: a browser
  // still on the code from before it sends none, and the abono is stored without one.
  paymentMethod?: PaymentMethod | null;
  // Si la casilla del permiso llegó a estar en pantalla. Va aparte de
  // `avisarPorWhatsapp` porque un «no» también se anota: sin eso, el cliente
  // nunca queda marcado como preguntado y la casilla reaparece en cada
  // movimiento. Es la misma pareja de banderas que manda `addMovement`.
  permisoMostrado?: boolean;
  // La casilla de encima del botón: enciende los avisos de WhatsApp para este
  // cliente si no los tenía.
  avisarPorWhatsapp?: boolean;
};

export type AbonoDirigidoResultado =
  | { ok: true; movementId: string; clientId: string }
  | { ok: false; error: string };

// Medio céntimo, el mismo que usa `registrarVenta` al comparar lo cobrado con
// el total. Sin él, un abono convertido desde bolívares que da 5,8399 contra un
// pendiente de 5,84 se rechazaría por una diezmilésima.
//
// SINCE 2026-12-17 ONLY FOR BOLÍVARES (the note and its parts). An amount in a ledger compares
// against `moneyTolerance(currency)`, half a unit of its own currency: dollars and euros carry
// three decimals since the owner's decision of 2026-12-17, so half a cent would let $0,004 over
// a fiado through, and the screen (which uses the same helper) would disagree with this file.
const HOLGURA = 0.005;

export async function registrarAbonoDirigido(
  entrada: AbonoDirigidoEntrada,
): Promise<AbonoDirigidoResultado> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Tu sesión se cerró. Vuelve a entrar." };
  const usdEur = await ownerUsdEurDecimals(supabase, user.id);

  const flujo = flowContext(entrada.analitica);
  // WHY A PAYMENT DID NOT SAVE. See `Sale Rejected` in `ventas/actions.ts`: same
  // question, same reasons to ask it.
  const rechazar = (reason: PaymentRejectionReason, error: string): AbonoDirigidoResultado => {
    trackServer("Payment Rejected", user.id, { ...flujo, mode: "directed", reason }, user.email);
    return { ok: false, error };
  };

  // La cuenta pausada se para aquí, antes de tocar nada. Un insert rechazado
  // por la política vuelve como «new row violates row-level security policy»,
  // que no se le puede enseñar a nadie.
  if (!(await puedeEscribir(supabase, user.id))) return rechazar("paused_account", MENSAJE_CUENTA_PAUSADA);

  // ── EL FIADO, Y LA PROPIEDAD COMPROBADA A TRAVÉS DEL CLIENTE ────────
  const { data: fiado } = await supabase
    .from("movements")
    .select("id, client_id, type, currency, clients!inner(id, name, owner_id)")
    .eq("id", entrada.fiadoId)
    .is("deleted_at", null)
    .maybeSingle();

  const cliente = fiado?.clients as unknown as { id: string; name: string; owner_id: string } | null;
  if (!fiado || !cliente || cliente.owner_id !== user.id) {
    return rechazar("fiado_not_found", "No encontramos ese fiado.");
  }
  // Un abono no tiene a qué abonar. Llegar aquí con el id de uno solo puede ser
  // una petición escrita a mano.
  if (fiado.type !== "charge") return rechazar("fiado_not_found", "No encontramos ese fiado.");

  // ── CUÁNTO LE QUEDA A ESE FIADO ─────────────────────────────────────
  //
  // De la MISMA función que alimenta las pantallas 1/3 y 2/3. No se recalcula
  // aquí: el tope que rechaza el dinero y la cifra que la pantalla enseñó
  // tienen que salir del mismo sitio, o el tendero verá «Debe 70» y la acción
  // le dirá que son 50.
  const { data: abiertos } = await supabase.rpc("get_open_charges_for_client", {
    p_client_id: cliente.id,
  });
  const abierto = (abiertos ?? []).find(
    (c: { movement_id: string }) => c.movement_id === fiado.id,
  ) as { pending: number } | undefined;

  // REGLA DEL DUEÑO, 2026-10-19: *«se permite solo si ese fiado aún tiene saldo
  // pendiente por abonar, si no, no se permite»*.
  if (!abierto || Number(abierto.pending) <= moneyTolerance(fiado.currency ?? null)) {
    return rechazar("fiado_settled", "Ese fiado ya está saldado.");
  }
  const pendiente = Number(abierto.pending);

  const libro = (fiado.currency ?? null) as LedgerCurrency | null;

  // ── LA TASA, SELLADA ANTES DE CONVERTIR NADA ────────────────────────
  const resolucion = await resolveMovementRateSnapshot(
    supabase,
    user.id,
    libro,
    entrada.usarPrevista === true,
  );
  if (!resolucion.ok) return rechazar("rate_missing", resolucion.error);
  const sello = resolucion.snapshot;

  // Los bolívares se convierten con la MISMA tasa que se acaba de sellar —la
  // prevista incluida si el tendero marcó la casilla— para que el respaldo y la
  // cifra guardada no puedan discrepar.
  let monto = entrada.monto;
  let entryAmount: number | null = null;
  let entryCurrency: "VES" | LedgerCurrency | null = sello.entryCurrency;
  if (entrada.monedaTecleada === "VES" && libro) {
    const convertido = convertirDesdeBolivares(monto, libro, sello, usdEur, pendiente);
    if ("error" in convertido) return rechazar("conversion_failed", convertido.error);
    monto = convertido.monto;
    entryAmount = convertido.entryAmount;
    entryCurrency = "VES";
  } else {
    // A typed dollar or euro amount is kept as typed, at the three decimals the column holds and
    // not at the business's two: that is how a debt of $5,006 gets paid whole. The field accepts four, because it also takes bolívares,
    // and a fourth decimal stored here would show on no screen and break every sum by a fraction.
    monto = tidyMoney(monto, libro);
  }

  if (!(monto > 0)) return rechazar("invalid_amount", "Escribe cuánto te pagó.");

  // THE METHOD MUST BELONG TO THIS FIADO'S BOOK: `libro` is null for a Colombian one.
  if (entrada.paymentMethod != null && !isMethodForBook(entrada.paymentMethod, libro)) {
    return rechazar("payment_method_invalid", "Elige el método de pago otra vez.");
  }

  // REGLA DEL DUEÑO, 2026-10-19: *«no debe permitir abonar más de lo que debe,
  // pero sí puede abonar parcial»*. El tope es ESE fiado, no la deuda total.
  //
  // SE COMPRUEBA DESPUÉS DE CONVERTIR, que es el único orden correcto: el
  // tendero escribe bolívares y el fiado debe dólares, así que comparar antes
  // sería comparar dos monedas.
  if (monto - pendiente > moneyTolerance(libro)) {
    return rechazar(
      "exceeds_fiado",
      `Ese fiado solo debe ${formatPriceAmount(pendiente, (libro ?? "COP") as PriceCurrency, usdEur)}. Escribe esa cantidad o menos.`,
    );
  }

  // ONLY A PHOTO OF THIS OWNER (owner's request of 2026-11-22, after the split abono got the
  // same check). The path comes from the browser; without this a payment could point at another
  // business's receipt. Same rule as the client's profile picture (`clients/[id]/actions.ts`).
  // Filed as `split_invalid` for the reason given in `registrarAbonoRepartido`.
  const foto = entrada.photoPath?.trim() || null;
  if (foto && !foto.startsWith(`${user.id}/`)) return rechazar("split_invalid", "No pudimos guardar la foto.");

  const { data: creado, error: errorInsert } = await supabase
    .from("movements")
    .insert({
      client_id: cliente.id,
      created_by: user.id,
      type: "payment",
      amount: monto,
      currency: libro,
      description: entrada.descripcion?.trim() || null,
      source: "manual",
      photo_path: foto,
      payment_method: entrada.paymentMethod ?? null,
      // LO QUE HACE QUE ESTE ABONO SEA DIRIGIDO. Todo lo demás de esta fila es
      // igual que el de un abono normal.
      applies_to_movement_id: fiado.id,
      rate_mode_used: sello.rateModeUsed,
      exchange_rate_used: sello.exchangeRateUsed,
      official_bcv_rate_at_time: sello.officialBcvRateAtTime,
      entry_currency: entryCurrency,
      entry_amount: entryAmount ?? (entryCurrency ? monto : null),
      rate_usd_at_time: sello.rateUsdAtTime,
      rate_eur_at_time: sello.rateEurAtTime,
    })
    .select("id")
    .single();

  if (errorInsert || !creado) {
    console.error("[abono] insert:", errorInsert?.message);
    return rechazar("db_error", "No pudimos guardar el abono. Vuelve a intentarlo.");
  }

  // ── EL PERMISO DE WHATSAPP, SI LO PIDIÓ ─────────────────────────────
  //
  // DESPUÉS DEL ABONO Y SIN PODER TUMBARLO: el permiso es un extra, y perder un
  // pago registrado porque una tabla de consentimientos falló sería cambiar un
  // problema pequeño por el peor que tiene esta app. `guardarPermisoDeclarado`
  // es append-only, así que volver a concederlo cuando ya estaba no rompe nada
  // — deja otra fila, que es justo el rastro que Meta pide.
  if (entrada.permisoMostrado || entrada.avisarPorWhatsapp) {
    try {
      await guardarPermisoDeclarado(supabase, {
        clientId: cliente.id,
        ownerId: user.id,
        clientName: cliente.name,
        source: "owner_movement_form",
        flow: "payment",
        seMostro: entrada.permisoMostrado !== false,
        acepta: entrada.avisarPorWhatsapp === true,
      });
    } catch (e) {
      console.error("[abono] permiso de whatsapp:", e instanceof Error ? e.message : e);
    }
  }

  // ── EL RECIBO AL CLIENTE ────────────────────────────────────────────
  //
  // ESTO FALTABA, Y ES EL FALLO QUE ESTA PUERTA TRAÍA DE NACIMIENTO. El recibo
  // de WhatsApp lo disparaba solo `addMovement`, en `dashboard/actions.ts`. Con
  // la decisión del dueño del 2026-10-19 —*«el abono debería SIEMPRE
  // dirigirse»*— esta acción pasa a ser POR DONDE SE REGISTRAN LOS ABONOS, así
  // que sin esta llamada `abono_confirmation_v3` habría dejado de enviarse para
  // todos, cuatro días después de arreglarla (`MS-39`).
  //
  // Es el caso de la regla de `CLAUDE.md` «un campo nuevo entra por TODAS las
  // puertas de su acción», leída al revés: una puerta nueva hacia el mismo
  // resultado que se salta un efecto que la vieja sí tenía. Y no avisa — el
  // abono se guarda, la pantalla dice que todo bien, y el cliente simplemente
  // no recibe nada. Igual que los 12 de 12 rechazados de `MS-39`.
  //
  // DESPUÉS DE LA RESPUESTA Y SIN PODER TUMBARLA, por las razones que
  // `dispararRecibo` tiene escritas en `dashboard/actions.ts`: dentro va una
  // llamada a Kapso por internet, y el tendero vino a registrar un abono, no a
  // esperar a un proveedor externo. Si falla, el abono ya está guardado y el
  // error queda en `whatsapp_sends`.
  const idDelAbono = creado.id as string;
  after(async () => {
    const r = await enviarReciboAlCliente(idDelAbono, usdEur);
    // Un «omitido» normal —sin permiso, sin número, desactivado— no es un error
    // y no ensucia el log. Un «fallido» sí: el cliente esperaba su comprobante.
    if (r.estado === "fallido") console.error("[recibo]", idDelAbono, r.error);
  });

  revalidatePath("/dashboard");
  revalidatePath(`/clients/${cliente.id}`);

  // HOW MANY PAYMENTS EACH BUSINESS RECORDS AND FOR HOW MUCH. With `Sale
  // Completed` it answers whether a business collects more than it lends. Owner's
  // request of 2026-11-04: *«Todas las transacciones deben tener eventos»*. Once
  // per payment, here and not on the success screen, which can be reloaded. Filed
  // under the owner.
  trackServer(
    "Payment Recorded",
    user.id,
    {
      ...flujo,
      movement_id: idDelAbono,
      client_id: cliente.id,
      mode: "directed",
      lines: 1,
      ...moneyProps("amount", [[libro, monto]]),
      entry_currency: entryCurrency,
      crosses_books: false,
      settles_debt: settlesDebt(
        (abiertos ?? []) as { currency?: string | null; pending?: number }[],
        new Map([[libro, monto]]),
      ),
      consent_declared: entrada.avisarPorWhatsapp === true,
    },
    user.email,
  );

  return { ok: true, movementId: idDelAbono, clientId: cliente.id };
}

// `editarAbonoDirigido` VIVÍA AQUÍ y se fue el 2026-10-23, con la opción
// «Editar abono» del menú de la tarjeta. Decisión del dueño: un abono mal
// registrado se corrige borrándolo y volviéndolo a crear, no cambiándole el
// importe en su sitio. El porqué entero está en `abono-acciones.tsx`,
// incluido lo que cuesta: el cliente recibe un segundo recibo.

// ===========================================================================
// EL ABONO REPARTIDO — «1/2 fiados», frame `1526:11182`.
//
// Un billete que cubre varios fiados se registra UNA vez. Encargo del dueño
// tras un reporte de producción: hoy el tendero tiene que registrar tres
// abonos, eligiendo un fiado cada vez.
//
// ===========================================================================
// EL REPARTO LO CALCULA ESTE SERVIDOR, NO EL NAVEGADOR
//
// La entrada trae lo que el tendero TECLEÓ y lo que ajustó a mano, nunca las
// líneas ya repartidas. Si viajaran repartidas, cualquiera podría mandar un
// reparto que no sigue la gravedad, o que le mete a un fiado más de lo que
// debe, y la pantalla no tendría forma de notarlo.
//
// La pantalla llama a `repartir()` también, para enseñarlo antes de guardar.
// Es la MISMA función con las MISMAS entradas, así que no pueden discrepar —
// que es distinto de copiarla, y es lo que permite que el tendero vea
// exactamente lo que se va a escribir.
//
// ===========================================================================
// UNA TASA, UN INSTANTE, PARA TODAS LAS LÍNEAS
//
// El sello se resuelve UNA vez y se repite en cada fila, y eso no es ahorro:
// es un solo pago. Sellar cada línea por separado abriría la puerta a que tres
// filas del mismo billete queden con tres tasas distintas si la del BCV cambia
// a mitad del guardado — y el tendero vería en el historial tres equivalencias
// que no suman lo que él recibió.
//
// Es lo contrario del bucle por moneda de `confirmImport`, y por la razón
// opuesta: allí son movimientos de días distintos que casualmente se guardan
// juntos; aquí es un movimiento que casualmente ocupa varias filas.

export type AbonoRepartidoEntrada = {
  // Which attempt this is and where it started. Only for the funnels.
  analitica?: FlowInput;
  clienteId: string;
  // El libro en el que se reparte. `null` es el de pesos: un negocio
  // colombiano. Una sola moneda por reparto — decisión del dueño del
  // 2026-10-22, y la migración `137` la vuelve a exigir al escribir.
  libro: LedgerCurrency | null;
  // ── ¿CRUZA LIBROS? ────────────────────────────────────────────────
  //
  // `true` cuando el tendero eligió «Bolívares» y el cliente debe en más de
  // un libro: el billete cae sobre los fiados más críticos sin importar la
  // moneda. Encargo del dueño del 2026-10-23, que desplaza la decisión del
  // 2026-10-22 de que un reparto no mezcla monedas; la migración `141` lo
  // acepta al escribir y `armarRepartoCruzandoLibros` lo arma.
  //
  // SOLO VALE CON `monedaTecleada === "VES"`, y se comprueba en el servidor:
  // cruzar libros exige una moneda que convierta a los dos, y unos dólares en
  // la mano no convierten a euros sin una tasa que nadie acordó.
  //
  // CON `false` O AUSENTE NADA CAMBIA: el camino de un solo libro es el mismo
  // de siempre, línea por línea.
  cruzaLibros?: boolean;
  // Lo que el tendero escribió, en la moneda que eligió para escribirlo.
  montoTecleado: number;
  monedaTecleada: "VES" | PriceCurrency;
  usarPrevista?: boolean;
  // Lo que ajustó a mano, por fiado. Lo que no está aquí lo decide la
  // gravedad.
  aMano?: Record<string, number>;
  // LOS BOLÍVARES QUE EL TENDERO TECLEÓ EN CADA FIADO, cuando los tecleó así.
  //
  // Llega del navegador y por eso se limpia abajo antes de usarse. No decide
  // el reparto —eso lo sigue haciendo el servidor con `aMano`— sino lo que se
  // GUARDA como `entry_amount`: su cifra exacta en vez de la reconversión que
  // se enseñaba hasta el 2026-10-24.
  aManoBs?: Record<string, number>;
  // How the money arrived, ONE for the whole payment: it is one bill, split across fiados
  // (migration 214, owner's request of 2026-11-17). Every line carries it.
  paymentMethod?: PaymentMethod | null;
  // The note of the whole bill, put on every line. Owner's request of 2026-11-22.
  descripcion?: string | null;
  // And its photo, the same way. Only a path in this owner's folder is accepted.
  photoPath?: string | null;
  // La misma pareja de banderas que mandan las otras puertas: un «no» también
  // se anota, o el cliente nunca queda marcado como preguntado.
  permisoMostrado?: boolean;
  avisarPorWhatsapp?: boolean;
};

export type AbonoRepartidoResultado =
  | {
      ok: true;
      groupId: string;
      clientId: string;
      movementId: string | null;
      lineas: number;
      // EN BOLÍVARES CUANDO `totalEnBolivares` ES `true`. Ver el comentario
      // del `return`: un reparto que cruza libros no tiene un total en
      // ninguno de los dos.
      total: number;
      totalEnBolivares: boolean;
    }
  | { ok: false; error: string };

// Los códigos que devuelve `registrar_abono_repartido`, en cristiano. Un
// código crudo en pantalla no le dice nada a un tendero, y la regla de
// `CLAUDE.md` sobre no filtrar detalle interno vale igual aunque esta puerta
// exija sesión: «fiado_ajeno» no es un mensaje, es una pista.
const REASON_OF_RPC_CODE: Record<string, PaymentRejectionReason> = {
  excede_el_fiado: "exceeds_fiado",
  fiado_saldado: "fiado_settled",
  monedas_mezcladas: "mixed_currencies",
  fiado_repetido: "duplicate_fiado",
  fiado_ajeno: "fiado_not_found",
  cuenta_pausada: "paused_account",
};

function mensajeDelCodigo(
  code: string | undefined,
  usdEur: UsdEurDecimals, pendiente?: number,
  libro?: LedgerCurrency | null,
): string {
  switch (code) {
    case "excede_el_fiado":
      return pendiente != null
        ? `Uno de los fiados solo debe ${formatPriceAmount(pendiente, (libro ?? "COP") as PriceCurrency, usdEur)}. Ajusta el reparto.`
        : "Uno de los fiados recibe más de lo que debe. Ajusta el reparto.";
    case "fiado_saldado":
      return "Uno de los fiados que ibas a pagar ya está saldado. Vuelve a abrir la pantalla.";
    case "monedas_mezcladas":
      return "Un abono se reparte dentro de una sola moneda.";
    case "fiado_repetido":
      return "Un mismo fiado aparece dos veces en el reparto.";
    case "fiado_ajeno":
      return "No encontramos uno de esos fiados.";
    case "sin_sesion":
      return "Tu sesión se cerró. Vuelve a entrar.";
    // Migration 170: `registrar_abono_repartido` now refuses a blocked
    // account. The same text as every other blocked write, so the screen opens
    // the paused-account dialog instead of a generic error.
    case "cuenta_pausada":
      return MENSAJE_CUENTA_PAUSADA;
    default:
      return "No pudimos guardar el abono. Vuelve a intentarlo.";
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// EL REPARTO QUE CRUZA LIBROS, ARMADO APARTE
//
// Encargo del dueño el 2026-10-23: con «Bolívares» elegido, el billete cae
// sobre los fiados más críticos SIN IMPORTAR LA MONEDA. La migración `141` lo
// acepta al escribir; esto es lo que decide qué se le manda.
//
// ===========================================================================
// UNA TASA POR LIBRO, UN SOLO INSTANTE
//
// La cabecera de `registrarAbonoRepartido` dice «una tasa, un instante, para
// todas las líneas», y esa frase se queda a medias aquí: un fiado en dólares y
// uno en euros NO pueden compartir tasa, porque son dos conversiones distintas
// del mismo billete.
//
// Lo que sí se conserva es lo que esa regla protegía: el INSTANTE. Los dos
// sellos se resuelven en la misma petición, antes de escribir nada, así que no
// puede pasar que la tasa del BCV cambie a mitad del guardado y tres filas del
// mismo billete queden con tasas de dos momentos.
//
// ===========================================================================
// SOLO CON BOLÍVARES, Y NO ES UNA RESTRICCIÓN ARBITRARIA
//
// Cruzar libros exige una moneda que convierta a los dos. Si el tendero teclea
// DÓLARES, lo que tiene en la mano son dólares: meterlos en un fiado en euros
// exigiría una tasa euro/dólar que nadie acordó — que es exactamente lo que la
// decisión del 2026-10-22 rechazaba, y lo que la del 2026-10-23 no cambia.
type ArmadoDelReparto =
  | { error: string }
  | {
      lineas: Record<string, unknown>[];
      // En bolívares, porque es la única moneda en la que este reparto tiene
      // un total. Ver el comentario de `totalEnBolivares` en el resultado.
      totalBs: number;
    };

async function armarRepartoCruzandoLibros(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ownerId: string,
  entrada: AbonoRepartidoEntrada,
  abiertos: Record<string, unknown>[], usdEur: UsdEurDecimals,
): Promise<ArmadoDelReparto> {
  if (entrada.monedaTecleada !== "VES") {
    // No debería llegar: la pantalla solo ofrece cruzar libros con bolívares.
    // Se comprueba igual porque esto es un server action y la entrada viene
    // del navegador.
    return { error: "Para repartir entre varias monedas, escribe el monto en bolívares." };
  }

  const fiados: FiadoParaRepartirMulti[] = abiertos.map((c) => ({
    movementId: c.movement_id as string,
    createdAt: c.charge_at as string,
    plazoDias: (c.plazo_dias as number | null) ?? null,
    cuotas: (c.cuotas as number | null) ?? null,
    // Dates set by hand (migration 257), so the split orders fiados by their real due dates.
    cuotaDays: (c.cuota_days as number[] | null) ?? null,
    amount: Number(c.amount ?? 0),
    pendiente: Number(c.pending ?? 0),
    currency: ((c.currency as LedgerCurrency | null) ?? null) as LedgerCurrency | null,
  }));

  if (fiados.length === 0) return { error: "Este cliente no tiene fiados abiertos." };

  // UN SELLO POR CADA LIBRO QUE DE VERDAD APARECE, y no por cada libro que
  // existe: resolver la tasa del euro para un cliente que solo debe dólares
  // es una lectura de más y un modo de fallo de más.
  const libros = [...new Set(fiados.map((f) => f.currency))].filter(
    (l): l is LedgerCurrency => l != null,
  );
  if (libros.length === 0) {
    // Todos sin moneda = negocio colombiano, que no tiene bolívares. La
    // pantalla no le ofrece esta opción; si llegara, lo honesto es decirlo.
    return { error: "Este negocio no maneja bolívares." };
  }

  const sellos = new Map<LedgerCurrency, MovementRateSnapshot>();
  for (const libro of libros) {
    const r = await resolveMovementRateSnapshot(
      supabase,
      ownerId,
      libro,
      entrada.usarPrevista === true,
    );
    if (!r.ok) return { error: r.error };
    sellos.set(libro, r.snapshot);
  }

  // LAS DOS CONVERSIONES SALEN DEL SELLO, no de la tasa de hoy leída otra vez.
  // Es la misma cifra que se va a guardar en `exchange_rate_used` de cada
  // línea, así que lo que la pantalla sumó y lo que la base guarda no pueden
  // separarse.
  const tasaDe = (moneda: LedgerCurrency | null): number | null => {
    if (moneda == null) return null;
    const t = sellos.get(moneda)?.exchangeRateUsed ?? null;
    return t != null && t > 0 ? t : null;
  };
  const aBolivares = (monto: number, moneda: LedgerCurrency | null) => {
    const t = tasaDe(moneda);
    return t == null ? null : roundBs(monto * t);
  };
  const desdeBolivares = (bs: number, moneda: LedgerCurrency | null) => {
    const t = tasaDe(moneda);
    // Unrounded: `repartirEnBolivares` rounds it, knowing what each fiado owes.
    return t == null ? null : bs / t;
  };

  const montoBs = entrada.montoTecleado;
  if (!(montoBs > 0)) return { error: "Escribe cuánto te pagó." };

  // EL TOPE, EN BOLÍVARES Y DE LA MISMA LISTA QUE EL REPARTO. Decisión del
  // dueño del 2026-10-21: el abono no puede exceder lo que ese cliente debe.
  const deuda = deudaEnBolivares(fiados, aBolivares);
  if (montoBs - deuda > HOLGURA) {
    return { error: `Te debe ${formatBs(deuda)} en total. Escribe esa cantidad o menos.` };
  }

  const reparto = repartirEnBolivares({
    montoBs,
    fiados,
    aMano: entrada.aMano ?? {},
    // LOS BOLÍVARES TECLEADOS POR LÍNEA, como tope de esa línea (R-1.2,
    // 2026-10-30): sin ellos, la vuelta al libro redondeada dejaba bolívares
    // sin asignar y el abono se rechazaba la mitad de las veces. Llegan del
    // navegador, así que solo pasan números positivos; la función además
    // descarta los que ya no corresponden a la cifra fijada.
    aManoBs: Object.fromEntries(
      Object.entries(entrada.aManoBs ?? {}).filter(
        ([, v]) => typeof v === "number" && Number.isFinite(v) && v > 0,
      ),
    ),
    aBolivares,
    desdeBolivares,
  }, usdEur);
  const conImporte = reparto.lineas.filter((l) => l.asignado > moneyTolerance(l.currency));
  if (conImporte.length === 0) return { error: "Escribe cuánto te pagó." };

  // No debería pasar: el tope de arriba lo impide. Se comprueba igual porque
  // si pasara se guardaría MENOS de lo que el tendero escribió y la pantalla
  // le diría que todo bien.
  if (reparto.sinAsignarBs > HOLGURA) {
    return { error: "No pudimos repartir todo el abono. Revisa las cantidades." };
  }

  // ══════════════════════════════════════════════════════════════════════
  // LOS BOLÍVARES DE CADA LÍNEA SON UN TROZO DE LO QUE EL TENDERO TECLEÓ
  //
  // ESTO ERA `l.asignadoBs` Y ESTABA MAL. Reportado por el dueño el
  // 2026-10-24 con una captura: tecleó Bs. 100.000 y la fila decía
  // Bs. 100.001,87. Sus palabras: *«Eso es crítico y escandalosamente mal»*.
  //
  // DE DÓNDE SALÍAN ESOS CÉNTIMOS. El reparto convierte los bolívares a la
  // moneda del libro y REDONDEA AL CÉNTIMO, que a veces redondea hacia
  // arriba: Bs. 100.000 ÷ 886,2271 = $112,8381, que guardado son $112,84 — y
  // esos $112,84 valen Bs. 100.001,87. `asignadoBs` era esa reconversión, así
  // que cada línea enseñaba una cifra que nadie escribió y, medido en dev, un
  // reparto de Bs. 200.000 entre dos libros guardaba 100.004,00 + 100.001,87
  // = Bs. 200.005,87. Casi seis bolívares salidos de la nada.
  //
  // EL IMPORTE DEL LIBRO NO SE TOCA: $112,84 es lo que de verdad baja de ese
  // fiado y redondear al céntimo no es opcional. Lo que se arregla es la
  // cifra que se ENSEÑA en bolívares, que a partir de ahora es siempre un
  // trozo del billete.
  //
  // MISMO PATRÓN QUE EL CAMINO DE UN SOLO LIBRO, unas líneas más abajo, y
  // ahora por fin la misma cuenta en los dos: proporcional a lo que cada
  // línea consumió del billete, y la ÚLTIMA ABSORBE EL RESTO para que la suma
  // dé exactamente lo tecleado. Un céntimo repartido a la baja en tres líneas
  // deja al tendero buscando un bolívar que nunca faltó.
  // PRIMERO SU CIFRA, SI LA HAY. `aManoBs` trae lo que el tendero escribió
  // para ese fiado en la pantalla del monto. Llega del navegador, así que se
  // limpia aquí igual que el borrador limpia lo suyo.
  const suyos: Record<string, number> = {};
  for (const [k, v] of Object.entries(entrada.aManoBs ?? {})) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) suyos[k] = v;
  }

  const bsDeCadaLinea: number[] = [];
  const sinCifraPropia = conImporte.filter((l) => suyos[l.movementId] == null);
  const yaPuesto = conImporte.reduce((acc, l) => acc + (suyos[l.movementId] ?? 0), 0);
  // Lo que queda del billete para las líneas que NO tienen cifra propia. Si
  // las suyas ya suman el billete entero, aquí queda cero y las demás —que no
  // las hay, porque el reparto no les dejó bolívares— tampoco piden nada.
  const porRepartir = roundBs(montoBs - yaPuesto);
  const pesoTotal = sinCifraPropia.reduce((acc, l) => acc + (l.asignadoBs ?? 0), 0);

  let repartidoHastaAqui = 0;
  let vistasSinCifra = 0;
  conImporte.forEach((l) => {
    const propia = suyos[l.movementId];
    if (propia != null) {
      bsDeCadaLinea.push(propia);
      return;
    }
    vistasSinCifra += 1;
    // LA ÚLTIMA DE LAS QUE NO TIENEN CIFRA PROPIA ABSORBE EL RESTO, para que
    // la suma dé exactamente el billete. Un céntimo repartido a la baja entre
    // tres líneas deja al tendero buscando un bolívar que nunca faltó.
    if (vistasSinCifra === sinCifraPropia.length) {
      bsDeCadaLinea.push(roundBs(porRepartir - repartidoHastaAqui));
      return;
    }
    const v =
      pesoTotal > 0
        ? roundBs(porRepartir * ((l.asignadoBs ?? 0) / pesoTotal))
        : 0;
    bsDeCadaLinea.push(v);
    repartidoHastaAqui = roundBs(repartidoHastaAqui + v);
  });

  // ── LA PARADA DURA: LAS PARTES SUMAN EL BILLETE ─────────────────────
  //
  // No es defensa contra el navegador —`bsDeCadaLinea` se calcula aquí— sino
  // contra el próximo cambio en este archivo. El fallo del 2026-10-24 no
  // reventó nada: guardó Bs. 200.005,87 de un billete de 200.000 y la
  // pantalla lo enseñó con total normalidad durante un día. Un descuadre de
  // céntimos en dinero de gente no puede volver a pasar en silencio.
  //
  // CON LA HOLGURA DEL REPO (medio céntimo) y no con `===`: las cifras vienen
  // de redondeos sucesivos y una igualdad exacta sobre flotantes fallaría por
  // la aritmética, no por el reparto.
  const sumaDeLasPartes = bsDeCadaLinea.reduce((acc, v) => acc + v, 0);
  if (Math.abs(sumaDeLasPartes - montoBs) > HOLGURA) {
    console.error(
      `[abono repartido] las partes no suman el billete: ${sumaDeLasPartes} vs ${montoBs}`,
    );
    return { error: "No pudimos repartir todo el abono. Revisa las cantidades." };
  }

  return {
    // LO TECLEADO, no lo repartido: son la misma cifra cuando todo cuadra, y
    // cuando no, la que el tendero escribió es la que manda.
    totalBs: montoBs,
    lineas: conImporte.map((l, i) => {
      const sello = l.currency ? sellos.get(l.currency) : undefined;
      return {
        fiado_id: l.movementId,
        amount: l.asignado,
        rate_mode_used: sello?.rateModeUsed ?? null,
        // LA TASA DE SU LIBRO, no una común. Es la mitad del encargo que no se
        // ve en la pantalla y la que haría la cuenta falsa si se copiara.
        exchange_rate_used: sello?.exchangeRateUsed ?? null,
        official_bcv_rate_at_time: sello?.officialBcvRateAtTime ?? null,
        entry_currency: "VES",
        // UN TROZO DEL BILLETE, nunca una reconversión. Ver el bloque de
        // arriba y lo que costó.
        entry_amount: bsDeCadaLinea[i],
        rate_usd_at_time: sello?.rateUsdAtTime ?? null,
        rate_eur_at_time: sello?.rateEurAtTime ?? null,
      };
    }),
  };
}

export async function registrarAbonoRepartido(
  entrada: AbonoRepartidoEntrada,
): Promise<AbonoRepartidoResultado> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Tu sesión se cerró. Vuelve a entrar." };
  const usdEur = await ownerUsdEurDecimals(supabase, user.id);

  const flujo = flowContext(entrada.analitica);
  // WHY A PAYMENT DID NOT SAVE. See `Sale Rejected` in `ventas/actions.ts`.
  const rechazar = (reason: PaymentRejectionReason, error: string): AbonoRepartidoResultado => {
    trackServer("Payment Rejected", user.id, { ...flujo, mode: "split", reason }, user.email);
    return { ok: false, error };
  };

  if (!(await puedeEscribir(supabase, user.id))) return rechazar("paused_account", MENSAJE_CUENTA_PAUSADA);

  // LA PROPIEDAD, EXPLÍCITA. El id llega del navegador; la regla de
  // `CLAUDE.md` es que la política es el respaldo y esto es el candado. La
  // `137` lo vuelve a comprobar por su cuenta, y las dos cosas están bien.
  const { data: cliente } = await supabase
    .from("clients")
    .select("id, name")
    .eq("id", entrada.clienteId)
    .eq("owner_id", user.id)
    .is("trashed_at", null)
    .maybeSingle();
  if (!cliente) return rechazar("client_not_found", "No encontramos ese cliente.");

  // ── LOS FIADOS ABIERTOS, DE LA MISMA FUNCIÓN QUE LA PANTALLA ────────
  const { data: abiertos, error: errorAbiertos } = await supabase.rpc(
    "get_open_charges_for_client",
    { p_client_id: cliente.id },
  );
  if (errorAbiertos) {
    console.error("[abono repartido] get_open_charges_for_client:", errorAbiertos.message);
    return rechazar("fiados_unreadable", "No pudimos leer los fiados de este cliente.");
  }

  // ═══════════════════════════════════════════════════════════════════
  // DOS CAMINOS A PARTIR DE AQUÍ, Y EL DE SIEMPRE NO SE TOCA
  //
  // Lo que comparten es todo lo que ya pasó —sesión, cuenta pausada,
  // propiedad del cliente, los fiados abiertos— y todo lo que viene después:
  // la llamada a la `141`, el permiso de WhatsApp, el recibo y la
  // revalidación. Lo único que cambia es cómo se arman las líneas.
  //
  // Se separa así y no con un `if` dentro del cálculo porque las dos
  // aritméticas son distintas de verdad: una reparte en la moneda del libro,
  // la otra en bolívares y convierte. Mezclarlas habría metido una rama de
  // conversión en el camino que lleva meses en producción.
  let lineasRpc: Record<string, unknown>[];
  let totalDelResultado: number;
  let totalEnBolivares = false;

  if (entrada.cruzaLibros) {
    const armado = await armarRepartoCruzandoLibros(
      supabase,
      user.id,
      entrada,
      (abiertos ?? []) as Record<string, unknown>[], usdEur,
    );
    if ("error" in armado) return rechazar("split_invalid", armado.error);
    lineasRpc = armado.lineas;
    totalDelResultado = armado.totalBs;
    totalEnBolivares = true;
  } else {
  const delLibro: FiadoParaRepartir[] = (abiertos ?? [])
    .filter((c: Record<string, unknown>) => ((c.currency as string | null) ?? null) === entrada.libro)
    .map((c: Record<string, unknown>) => ({
      movementId: c.movement_id as string,
      createdAt: c.charge_at as string,
      plazoDias: (c.plazo_dias as number | null) ?? null,
      cuotas: (c.cuotas as number | null) ?? null,
      cuotaDays: (c.cuota_days as number[] | null) ?? null,
      amount: Number(c.amount ?? 0),
      pendiente: Number(c.pending ?? 0),
      // So the cuota split behind the order rounds at this ledger's precision (2026-12-17).
      currency: entrada.libro,
    }));

  if (delLibro.length === 0) {
    return rechazar("no_open_fiados", "Este cliente no tiene fiados abiertos en esa moneda.");
  }

  // ── LA TASA, SELLADA ANTES DE CONVERTIR NADA ────────────────────────
  const resolucion = await resolveMovementRateSnapshot(
    supabase,
    user.id,
    entrada.libro,
    entrada.usarPrevista === true,
  );
  if (!resolucion.ok) return rechazar("rate_missing", resolucion.error);
  const sello = resolucion.snapshot;

  let total = entrada.montoTecleado;
  let tecleadoEnBs: number | null = null;
  let entryCurrency: "VES" | LedgerCurrency | null = sello.entryCurrency;
  if (entrada.monedaTecleada === "VES" && entrada.libro) {
    const convertido = convertirDesdeBolivares(total, entrada.libro, sello, usdEur, deudaDelLibro(delLibro, entrada.libro));
    if ("error" in convertido) return rechazar("conversion_failed", convertido.error);
    total = convertido.monto;
    tecleadoEnBs = convertido.entryAmount;
    entryCurrency = "VES";
  }

  if (!(total > 0)) return rechazar("invalid_amount", "Escribe cuánto te pagó.");

  // EL TOPE DEL TOTAL. Decisión del dueño del 2026-10-21: *«El abono no puede
  // exceder el saldo total de lo que ese cliente debe»*. Se comprueba DESPUÉS
  // de convertir, que es el único orden correcto: el tendero escribe bolívares
  // y los fiados deben dólares.
  const deuda = deudaDelLibro(delLibro, entrada.libro);
  if (total - deuda > moneyTolerance(entrada.libro)) {
    return rechazar(
      "exceeds_debt",
      `Te debe ${formatPriceAmount(deuda, (entrada.libro ?? "COP") as PriceCurrency, usdEur)} en esta moneda. Escribe esa cantidad o menos.`,
    );
  }

  // ── EL REPARTO ──────────────────────────────────────────────────────
  // WHAT HE TYPED IN BOLIVARS PER FIADO, cleaned here because it comes from
  // the browser. Read before splitting now, not after: the pinned figures are
  // adjusted with it first. See the longer note further down.
  const suyosPorFiado: Record<string, number> = {};
  for (const [k, v] of Object.entries(entrada.aManoBs ?? {})) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) suyosPorFiado[k] = v;
  }

  // THE NOTE DECIDES THE TOTAL (owner's decision of 2026-10-30): pinned lines
  // typed in bolivars add up to the conversion of their bolivars together,
  // not to the sum of each line converted alone. The screen runs the same
  // function before sending, so `total` already carries the adjusted sum.
  const libroDelReparto = entrada.libro;
  const aManoAjustado = libroDelReparto
    ? absorbPinnedCents({
        fiados: delLibro.map((d) => ({ ...d, currency: libroDelReparto })),
        aMano: entrada.aMano ?? {},
        aManoBs: suyosPorFiado,
        fromBolivars: (bs) => {
          // Unrounded, like the screen's: `absorbPinnedCents` rounds it.
          const rate = sello.ledger?.rate;
          const perUnit = libroDelReparto === "USD" ? rate?.usd : rate?.eur;
          return perUnit && perUnit > 0 ? bs / perUnit : null;
        },
      }, usdEur)
    : (entrada.aMano ?? {});

  const reparto = repartir({ monto: total, fiados: delLibro, aMano: aManoAjustado, currency: entrada.libro });
  const lineas = reparto.lineas.filter((l) => l.asignado > moneyTolerance(entrada.libro));

  if (lineas.length === 0) return rechazar("invalid_amount", "Escribe cuánto te pagó.");

  // No debería pasar: el tope de arriba lo impide. Se comprueba igual porque
  // si pasara, se guardaría MENOS de lo que el tendero escribió y la pantalla
  // le diría que todo bien.
  if (reparto.sinAsignar > moneyTolerance(entrada.libro)) {
    return rechazar("split_incomplete", "No pudimos repartir todo el abono. Revisa las cantidades.");
  }

  // LOS BOLÍVARES DE CADA LÍNEA, CON LA ÚLTIMA ABSORBIENDO EL RESTO.
  //
  // Es el mismo patrón que `calcularCuotas` usa para los importes, y por la
  // misma razón escrita allí: tres líneas redondeadas a la baja suman un
  // céntimo menos que lo tecleado y dejan al tendero buscando un bolívar que
  // nunca faltó. Repartirlos proporcionalmente es lo único honesto que se
  // puede hacer con una cifra que él escribió UNA vez.
  // ── Y ANTES QUE NADA, LO QUE TECLEÓ EN CADA FIADO ────────────────────
  //
  // `aManoBs` trae, por fiado, la cifra EXACTA que el tendero escribió en la
  // pantalla del monto cuando la escribió en bolívares. Llega del navegador,
  // así que se limpia aquí igual que el borrador limpia lo suyo.
  //
  // POR QUÉ ESTE CAMINO LA NECESITA, aunque el abono no cruce libros: la
  // moneda tecleada viajaba UNA SOLA para todo el abono, y la pone la
  // pantalla del reparto. Fijando un fiado en bolívares dentro de un reparto
  // que va en dólares, el servidor guardaba `entry_currency: 'USD'` y los
  // bolívares no se convertían mal: DESAPARECÍAN. La fila del historial salía
  // sin su línea de bolívares, como si el tendero nunca hubiera escrito una.
  //
  // Encontrado el 2026-10-24 probando el arreglo del reparto que sí cruza
  // libros, y es el mismo fallo visto desde el otro lado: allí la cifra
  // volvía cambiada, aquí no vuelve.
  const bsPorLinea: number[] = [];
  if (tecleadoEnBs != null) {
    let acumulado = 0;
    lineas.forEach((l, i) => {
      if (i === lineas.length - 1) {
        bsPorLinea.push(roundBs(tecleadoEnBs - acumulado));
      } else {
        const v = roundBs(tecleadoEnBs * (l.asignado / total));
        bsPorLinea.push(v);
        acumulado = roundBs(acumulado + v);
      }
    });
  }

    // Su cifra solo vale mientras la línea abone exactamente lo que él fijó.
    const sigueEnteraLaSuya = (l: { movementId: string; asignado: number }) =>
      suyosPorFiado[l.movementId] != null &&
      Math.abs((aManoAjustado[l.movementId] ?? 0) - l.asignado) <= moneyTolerance(entrada.libro);

    lineasRpc = lineas.map((l, i) => ({
      fiado_id: l.movementId,
      amount: l.asignado,
      rate_mode_used: sello.rateModeUsed,
      exchange_rate_used: sello.exchangeRateUsed,
      official_bcv_rate_at_time: sello.officialBcvRateAtTime,
      // ── EN QUÉ SE TECLEÓ ESTA LÍNEA, Y CUÁNTO ────────────────────
      //
      // SU CIFRA MANDA SOBRE LA DEL ABONO. Si fijó ESTE fiado escribiendo
      // bolívares, la línea se guarda en bolívares con la cantidad que
      // escribió, aunque el resto del abono vaya en la moneda del libro.
      //
      // Y SOLO SI LA LÍNEA SIGUE VALIENDO LO QUE ÉL PUSO: en cuanto el
      // reparto la recorta —porque el billete no llega— su cifra deja de
      // describir lo que esta línea abona, y entonces manda lo del abono.
      // Guardar los Bs. 100.000 de una línea recortada a la mitad sería
      // escribir un recibo por el doble de lo que bajó del fiado.
      entry_currency: sigueEnteraLaSuya(l) ? "VES" : entryCurrency,
      entry_amount: sigueEnteraLaSuya(l)
        ? suyosPorFiado[l.movementId]
        : tecleadoEnBs != null
          ? bsPorLinea[i]
          : entryCurrency
            ? l.asignado
            : null,
      rate_usd_at_time: sello.rateUsdAtTime,
      rate_eur_at_time: sello.rateEurAtTime,
    }));
    totalDelResultado = reparto.repartido;
  }

  // THE METHOD, ON EVERY LINE OF BOTH PATHS. A split that crosses books is always paid in
  // bolívares, so both books are Venezuelan and one list fits; `libro` is null for a Colombian one.
  if (entrada.paymentMethod != null) {
    if (!isMethodForBook(entrada.paymentMethod, entrada.libro)) {
      return rechazar("payment_method_invalid", "Elige el método de pago otra vez.");
    }
    lineasRpc = lineasRpc.map((l) => ({ ...l, payment_method: entrada.paymentMethod }));
  }

  // THE DESCRIPTION, ON EVERY LINE OF BOTH PATHS (owner's request of 2026-11-22): one bill, one
  // note. `registrar_abono_repartido` already read `description` per line and trims it to null;
  // nobody sent it. Trimmed here too, so blank text never travels.
  const descripcion = entrada.descripcion?.trim() || null;
  if (descripcion) lineasRpc = lineasRpc.map((l) => ({ ...l, description: descripcion }));

  // THE PHOTO, ON EVERY LINE TOO («arregla la foto», 2026-11-22). The path comes from the
  // browser, so it must sit in this owner's folder: otherwise a payment could point at another
  // business's receipt. Same rule as the client's profile picture (`clients/[id]/actions.ts`).
  const foto = entrada.photoPath?.trim() || null;
  if (foto) {
    // Filed as `split_invalid`: only a hand-made request gets here, and a new reason would be a
    // new value of `Payment Rejected` for a case the screen cannot produce.
    if (!foto.startsWith(`${user.id}/`)) return rechazar("split_invalid", "No pudimos guardar la foto.");
    lineasRpc = lineasRpc.map((l) => ({ ...l, photo_path: foto }));
  }

  const { data: escrito, error: errorRpc } = await supabase.rpc("registrar_abono_repartido", {
    p_lineas: lineasRpc,
  });

  if (errorRpc) {
    console.error("[abono repartido] rpc:", errorRpc.message);
    return rechazar("db_error", "No pudimos guardar el abono. Vuelve a intentarlo.");
  }

  const r = escrito as { ok?: boolean; code?: string; group_id?: string; pendiente?: number } | null;
  if (!r?.ok) {
    return rechazar(REASON_OF_RPC_CODE[r?.code ?? ""] ?? "db_error", mensajeDelCodigo(r?.code, usdEur, r?.pendiente, entrada.libro));
  }

  // ── EL PERMISO DE WHATSAPP, DESPUÉS Y SIN PODER TUMBAR EL PAGO ──────
  if (entrada.permisoMostrado || entrada.avisarPorWhatsapp) {
    try {
      await guardarPermisoDeclarado(supabase, {
        clientId: cliente.id,
        ownerId: user.id,
        clientName: cliente.name,
        source: "owner_movement_form",
        flow: "payment",
        seMostro: entrada.permisoMostrado !== false,
        acepta: entrada.avisarPorWhatsapp === true,
      });
    } catch (e) {
      console.error("[abono repartido] permiso de whatsapp:", e instanceof Error ? e.message : e);
    }
  }

  // ── EL RECIBO: UNO, POR EL TOTAL ────────────────────────────────────
  //
  // `enviarReciboDeGrupo` y no `enviarReciboAlCliente` por línea: es la mitad
  // de la `137` que protege al cliente. Tres mensajes por un billete es lo
  // que esto existe para evitar.
  const grupo = r.group_id as string;
  after(async () => {
    const res = await enviarReciboDeGrupo(grupo, usdEur);
    if (res.estado === "fallido") console.error("[recibo grupo]", grupo, res.error);
  });

  revalidatePath("/dashboard");
  revalidatePath(`/clients/${cliente.id}`);

  // The same question as the directed payment above, once per payment and never
  // once per line of the split. What it adds is `lines`, and the amounts read
  // from what was written: a split that crosses books reports each book on its
  // own, because `totalDelResultado` is in bolívares there.
  const abiertosDelCliente = (abiertos ?? []) as {
    movement_id: string;
    currency?: string | null;
    pending?: number;
  }[];
  const pagadoPorLibro = new Map<string | null, number>();
  for (const linea of lineasRpc) {
    const fiado = abiertosDelCliente.find((c) => c.movement_id === linea.fiado_id);
    const libro = fiado?.currency ?? null;
    pagadoPorLibro.set(libro, (pagadoPorLibro.get(libro) ?? 0) + Number(linea.amount ?? 0));
  }
  trackServer(
    "Payment Recorded",
    user.id,
    {
      ...flujo,
      movement_id: (r as { movement_ids?: string[] }).movement_ids?.[0] ?? null,
      group_id: grupo,
      client_id: cliente.id,
      mode: "split",
      lines: lineasRpc.length,
      ...moneyProps("amount", pagadoPorLibro),
      entry_currency: (lineasRpc[0]?.entry_currency as string | null | undefined) ?? null,
      crosses_books: entrada.cruzaLibros === true,
      settles_debt: settlesDebt(abiertosDelCliente, pagadoPorLibro),
      consent_declared: entrada.avisarPorWhatsapp === true,
    },
    user.email,
  );

  return {
    ok: true,
    groupId: grupo,
    clientId: cliente.id,
    // CUALQUIERA DE SUS LÍNEAS SIRVE PARA ABRIR EL RESUMEN: esa pantalla lee
    // el grupo y enseña el total, no la fila por la que se entró. Se devuelve
    // la primera porque es la del fiado más grave, la que el tendero vio
    // arriba del reparto.
    movementId: (r as { movement_ids?: string[] }).movement_ids?.[0] ?? null,
    lineas: lineasRpc.length,
    total: totalDelResultado,
    // EN QUÉ MONEDA ESTÁ `total`. Un reparto que cruza libros no tiene un
    // total en ninguno de los dos, así que el suyo va en bolívares, que es la
    // única moneda en la que ese billete existe entero. La bandera está aquí
    // para que nadie lo lea como dólares más adelante: hoy la pantalla solo
    // usa `movementId`, y ese «hoy» es justamente lo que caduca.
    totalEnBolivares,
  };
}
