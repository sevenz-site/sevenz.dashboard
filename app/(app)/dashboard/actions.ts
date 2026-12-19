"use server";

import { actionContext, trackAs } from "@/lib/auth/action-context";
import type {
  DeleteRejectionReason,
  RestoreRejectionReason,
  TransactionType,
} from "@/lib/analytics/events";
import { revalidatePath } from "next/cache";
import { createServiceClient } from "@/lib/supabase/service";
import { eliminarVenta } from "@/app/(app)/ventas/actions";
import { recalcularSelloDelPedido, ventaChocaConElPedido } from "@/lib/orders/monedas-pendientes";
import { MENSAJE_CUENTA_PAUSADA } from "@/lib/cuenta-pausada";
import { puedeEscribir } from "@/lib/cuenta-pausada-server";
import { mensajeDeError } from "@/lib/errores-legibles";
import { withLogoVersion } from "@/lib/catalog/link-version";
// ═══════════════════════════════════════════════════════════════════════
// AQUÍ VIVÍAN `createClientWithMovement` Y `addMovement`, Y SE BORRARON
// EL 2026-10-24 POR ORDEN DEL DUEÑO
//
// Eran las dos acciones del diálogo «Agregar transacción»: la primera daba de
// alta un cliente con su primer movimiento, la segunda añadía un movimiento a
// uno que ya existía. Ninguna de las dos tenía ya pantalla que las llamara.
//
// QUÉ LAS SUSTITUYE, que es lo que hay que saber para no reescribirlas:
//
//   · Un cliente nuevo  → `/clients/nuevo` y `crearCliente`, desde el
//                          2026-10-18. Da de alta SIN movimiento; la venta
//                          viene después, si viene.
//   · Un fiado o venta  → `/ventas/nueva` y `registrarVenta`, el asistente de
//                          cuatro pasos. Un fiado es una venta sin pago desde
//                          la migración `124`.
//   · Un abono          → `/abonos/nuevo` y `registrarAbonoRepartido`, que
//                          empieza por elegir QUÉ fiado se paga. Un abono
//                          dirigido no se puede expresar con el monto suelto
//                          que estas dos escribían.
//
// POR QUÉ NO BASTABA CON DEJARLAS: las tres acciones nuevas guardan cosas que
// estas no — el fiado al que apunta un abono, las líneas de producto de una
// venta, los bolívares tecleados por línea de un reparto. Una puerta vieja que
// escribe movimientos sin nada de eso no es una alternativa más: es una forma
// de meter en la base filas que el resto de la app ya no sabe explicar.


// `path` IS THE LINK'S PATH, `/s/<token>` plus `?v=` and the tag of the business's logo
// when it has one (2026-11-26, the same rule as the catalogue link,
// `lib/catalog/link-version.ts`): WhatsApp keeps a card per address, so a logo uploaded
// after a client's link was shared would never show on it. The page ignores `v`, so
// every link already sent keeps opening. `token` stays for the callers that build a deeper
// link (a transaction), which keeps the plain address.
export async function getOrCreateShareLink(
  clientId: string,
): Promise<{ token: string; path: string } | { error: string }> {
  const a = await actionContext("clients.balance");
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;

  const { data: client } = await supabase
    .from("clients")
    .select("id")
    .eq("id", clientId)
    .eq("owner_id", ctx.ownerId)
    .maybeSingle();
  if (!client) return { error: "Cliente inválido." };

  const { data: existing } = await supabase
    .from("share_links")
    .select("token")
    .eq("client_id", clientId)
    .maybeSingle();

  // A failed read of the logo is not a failed link: it gives the plain address.
  const { data: owner } = await supabase.from("owners").select("logo_path").eq("id", ctx.ownerId).maybeSingle();
  const conVersion = (token: string) => ({
    token,
    path: withLogoVersion(`/s/${token}`, (owner?.logo_path as string | null | undefined) ?? null),
  });

  if (existing) return conVersion(existing.token);

  const { data: created, error } = await supabase
    .from("share_links")
    .insert({ client_id: clientId })
    .select("token")
    .single();

  if (error || !created) return { error: "No pudimos generar el link." };

  return conVersion(created.token);
}

// Soft-deletes a movement the owner registered by mistake. The row stays in
// place (deleted_at set) so it can be restored later from a notification;
// every movement after it gets its running_balance rewritten to match.
//
// ===========================================================================
// `conAbonos`: QUÉ PASA CON LO QUE YA SE LE ABONÓ A ESTE FIADO
//
// Encargo del dueño el 2026-10-23: *«al eliminar el fiado pregunta en la modal
// de confirmación si quiere eliminar también el abono o solo el fiado»*.
//
// POR QUÉ HACÍA FALTA PREGUNTAR Y NO DECIDIRLO AQUÍ: las dos respuestas son
// correctas y describen dos cosas distintas que pasan en un mostrador.
//
//   * «Me equivoqué al anotar el fiado» — el fiado no existió, pero el
//     cliente SÍ le dio ese dinero. El abono se queda y sigue descontando del
//     saldo. Es el valor por defecto porque es el caso que no pierde dinero
//     de nadie.
//   * «Esto nunca pasó» — se anuló la venta entera. Entonces el abono tampoco
//     existió y se va con el fiado.
//
// Borrar siempre los abonos le quitaría al cliente un pago que hizo de verdad.
// No borrarlos nunca deja un abono suelto descontando de un saldo que ya no
// tiene a qué aplicarse. Por eso lo decide quien estaba en el mostrador.
//
// SOLO LOS DIRIGIDOS A ESTE FIADO (`applies_to_movement_id`). Un abono que la
// cola FIFO repartió sobre el saldo total no es «de» este fiado y no se toca:
// no hay forma de saber qué parte le correspondía.
//
// LOS DOS SE PUEDEN RESTAURAR: cada fila borrada entra en `movement_deletions`
// por separado, así que en Notificaciones salen como dos avisos. Restaurar el
// fiado NO devuelve sus abonos solo, y eso es a propósito: devolverlos juntos
// exigiría recordar que se borraron juntos, que es un dato que esta tabla no
// guarda. Dos avisos dicen la verdad; uno que restaura dos cosas, no.
const transactionType = (type: string, isOldDebt: boolean): TransactionType =>
  type === "payment" ? "payment" : type === "return" ? "return" : isOldDebt ? "old_debt" : "fiado";

export async function deleteMovement(
  movementId: string,
  opciones?: { conAbonos?: boolean },
): Promise<{ error: string | null }> {
  const a = await actionContext("transactions.delete");
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;

  // WHAT STOPS A DELETE. The screen explains it to the shopkeeper; this says how
  // often each block is hit, and so which sentence needs another look.
  const rechazar = (reason: DeleteRejectionReason, error: string) => {
    trackAs(a, "Transaction Delete Rejected", { target: "movement", reason });
    return { error };
  };

  // Borrar un movimiento es un update — el borrado es blando — y un update
  // que la política rechaza no da error: afecta a cero filas y se vería como
  // un borrado que funcionó. Por eso se pregunta antes.
  if (!(await puedeEscribir(supabase, ctx.ownerId))) {
    return rechazar("paused_account", MENSAJE_CUENTA_PAUSADA);
  }

  // THE OWNERSHIP CHECK, EXPLICIT AND NOT JUST RLS. `movementId` arrives from
  // the browser and `movements` carries no `owner_id`, so the check goes
  // through the client, exactly as `app/(app)/clients/[id]/actions.ts` does it.
  //
  // Added 2026-10-16, while verifying that a deletion reaches Notificaciones.
  // It was not exploitable -- RLS held -- but it was the single point of
  // failure CLAUDE.md's rule exists for, in the one action that erases money.
  // The 2026-08-28 audit found the same shape in `getOrCreateShareLink` and
  // `confirmImport` and fixed both; this one was missed.
  const { data: movement, error: fetchError } = await supabase
    .from("movements")
    .select("id, client_id, type, transaction_code, is_old_debt, sale_id, paid_with_credit, clients!inner(owner_id)")
    .eq("id", movementId)
    .eq("clients.owner_id", ctx.ownerId)
    .is("deleted_at", null)
    .maybeSingle();

  if (fetchError || !movement) {
    return rechazar("not_found", "No encontramos esa transacción.");
  }

  // A RETURN GOES THROUGH ITS OWN FUNCTION (migration 185): its ledger lines,
  // the event and the shelf have to move together.
  // HOW MUCH GETS DELETED AND OF WHAT KIND. Owner's request of 2026-11-04:
  // *«Todas las transacciones deben tener eventos»*. Many deletes of one kind point
  // at a mistake the screen keeps inviting. Filed under the owner.
  const registrarBorrado = (abonos: number) =>
    trackAs(
      a,
      "Transaction Deleted",
      {
        movement_id: movementId,
        client_id: movement.client_id as string,
        transaction_type: transactionType(movement.type as string, movement.is_old_debt as boolean),
        payments_deleted: abonos,
      },
    );

  if (movement.type === "return") {
    const { data, error } = await supabase.rpc("eliminar_devolucion", { p_movement_id: movementId });
    if (error) return rechazar("db_error", mensajeDeError("eliminar la devolución", error, "deleteMovement"));
    if (!(data as { ok: boolean }).ok) {
      // The page already says this with its button; this is for a saldo spent
      // after the page was opened.
      return (data as { code?: string }).code === "saldo_usado"
        ? rechazar("credit_spent", "Este saldo a favor ya se usó. Elimina primero la venta que lo gastó.")
        : rechazar("db_error", "No pudimos eliminar la devolución.");
    }
    revalidatePath("/dashboard");
    revalidatePath(`/clients/${movement.client_id}`);
    registrarBorrado(0);
    return { error: null };
  }

  // A FIADO BORN IN A SALE GOES WITH ITS SALE (owner's decision of 2026-12-19, written in
  // `eliminarVenta`). The screen already calls that action; this is for the tab that was open
  // before the deploy, which would go on leaving a sale nobody owes and nobody can undo.
  //
  // NOT A LAYAWAY'S DELIVERY, nor a sale already deleted: those keep the old path.
  if (movement.type === "charge" && movement.sale_id) {
    const { data: sale } = await supabase
      .from("sales")
      .select("layaway_id")
      .eq("id", movement.sale_id)
      .eq("owner_id", ctx.ownerId)
      .is("deleted_at", null)
      .maybeSingle();
    if (sale && (!sale.layaway_id || movement.paid_with_credit === true)) {
      const result = await eliminarVenta(movement.sale_id as string, { withPayments: opciones?.conAbonos });
      return { error: result.ok ? null : result.error };
    }
  }

  // A FIADO WITH A LIVE RETURN STAYS until the return goes. Deleting the sale
  // behind it would put the same units on the shelf twice: see migration 185.
  // The database refuses too; this is the sentence.
  //
  // BY THE LEDGER AND NOT BY `sale_returns` since 188: a fiado that received
  // money from another return has to stay too, or that money ends as a saldo no
  // sale can spend. Its own return always writes a line, even at zero.
  if (movement.type === "charge") {
    const { count } = await supabase
      .from("movements")
      .select("id", { count: "exact", head: true })
      .eq("applies_to_movement_id", movementId)
      .eq("client_id", movement.client_id)
      .eq("type", "return")
      .is("deleted_at", null);
    if ((count ?? 0) > 0) return rechazar("has_returns", "Este fiado tiene devoluciones. Elimínalas primero.");
  }

  const borradoEn = new Date().toISOString();

  // LOS ABONOS PRIMERO, y el fiado después. Si el borrado de los abonos falla,
  // el fiado sigue vivo y la pantalla no ha cambiado: el tendero vuelve a
  // intentarlo. Al revés —fiado primero— un fallo dejaría exactamente lo que
  // este encargo existe para evitar: un abono apuntando a un fiado que ya no
  // está, que es el 404 que el dueño reportó el 2026-10-23.
  //
  // `.eq("client_id", movement.client_id)` NO SOBRA aunque ya sepamos de quién
  // es el fiado: `applies_to_movement_id` es una FK suelta a `movements (id)`
  // y nada obliga a que apunte dentro del mismo cliente. Es la misma cautela
  // que ya lleva la consulta de abonos de `transacciones/[movementId]`.
  let abonosBorrados: string[] = [];
  if (opciones?.conAbonos) {
    const { data: abonos, error: abonosError } = await supabase
      .from("movements")
      .update({ deleted_at: borradoEn })
      .eq("applies_to_movement_id", movementId)
      .eq("client_id", movement.client_id)
      .eq("type", "payment")
      .is("deleted_at", null)
      .select("id");
    if (abonosError) {
      return rechazar("db_error", mensajeDeError("eliminar los abonos", abonosError, "deleteMovement"));
    }
    abonosBorrados = (abonos ?? []).map((a) => a.id as string);
  }

  // ── UN ABONO REPARTIDO SE BORRA ENTERO ─────────────────────────────
  //
  // Decisión del dueño el 2026-10-30: un reparto de USD 20 en cuatro fiados es
  // UNA transacción —el historial lo enseña como una tarjeta y su ficha como un
  // reparto— así que borrarla borra las cuatro líneas, de los dos libros si
  // cruzó monedas. Borrar solo la línea por la que se entró dejaría la tarjeta
  // en $15 sin que nada dijera cuál se fue.
  //
  // LAS LÍNEAS SON LAS DEL MISMO CÓDIGO, que es la regla con la que el
  // historial las junta (`lib/history/group-payments.ts`). Con
  // `client_id` explícito y solo abonos, por lo mismo que arriba.
  //
  // Y TODAS CON EL MISMO `deleted_at`, a propósito: es lo que
  // `restoreMovement` usa para devolver juntas las que se fueron juntas.
  let borrar = supabase.from("movements").update({ deleted_at: borradoEn });
  borrar =
    movement.type === "payment" && movement.transaction_code
      ? borrar
          .eq("client_id", movement.client_id)
          .eq("type", "payment")
          .eq("transaction_code", movement.transaction_code as string)
          .is("deleted_at", null)
      : borrar.eq("id", movementId);
  const { error: deleteError } = await borrar;

  if (deleteError) {
    return rechazar("db_error", mensajeDeError("eliminar la transacción", deleteError, "deleteMovement"));
  }

  const { error: recalcError } = await supabase.rpc("recalc_client_running_balance", {
    p_client_id: movement.client_id,
  });
  if (recalcError) {
    return rechazar("db_error", mensajeDeError("recalcular el saldo", recalcError, "recalc"));
  }

  // UNA FILA POR MOVIMIENTO BORRADO. Ver la cabecera: dos avisos separados en
  // Notificaciones, porque restaurar los dos juntos exigiría guardar que se
  // borraron juntos y esta tabla no lo guarda.
  //
  // UN REPARTO ES LA EXCEPCIÓN Y LLEVA UNA SOLA FILA, la de la línea por la que
  // se borró. Pedido por el dueño el 2026-10-30: *«debería aparecer
  // notificación de restaurar de una única transacción a restaurar porque el
  // dueño realizó solo una transacción, no 4»*. Lo que aquí no se guarda —que
  // se borraron juntas— lo dice el `deleted_at` compartido, y
  // `getNotifications` suma sus líneas para que el aviso diga el total.
  // AN EMPLOYEE'S NOTICE IS WRITTEN BY THE DATABASE (migration 280, D12), as the rows go: he has no
  // right to write it, or to skip it. Same rule: one per thing deleted, a split abono counts once.
  const { error: notifyError } = !ctx.isOwner ? { error: null } : await supabase.from("movement_deletions").insert(
    [movementId, ...abonosBorrados].map((id) => ({
      movement_id: id,
      owner_id: ctx.ownerId,
      client_id: movement.client_id,
    })),
  );
  if (notifyError) {
    console.error("deleteMovement: failed to record notification", notifyError);
  }

  revalidatePath("/dashboard");
  revalidatePath(`/clients/${movement.client_id}`);
  registrarBorrado(abonosBorrados.length);
  return { error: null };
}

// Restores a movement previously deleted via deleteMovement, recalculating
// balances the same way. Triggered from the "movimiento eliminado" notification.
export async function restoreMovement(movementId: string): Promise<{ error: string | null }> {
  const a = await actionContext("transactions.delete");
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;

  // WHAT STOPS A RESTORE. Since v0.2.0 a client in the bin refuses it, so
  // `client_trashed` says how often that new rule gets in the way.
  const rechazar = (reason: RestoreRejectionReason, error: string) => {
    trackAs(a, "Transaction Restore Rejected", { reason });
    return { error };
  };

  // Borrar un movimiento es un update — el borrado es blando — y un update
  // que la política rechaza no da error: afecta a cero filas y se vería como
  // un borrado que funcionó. Por eso se pregunta antes.
  if (!(await puedeEscribir(supabase, ctx.ownerId))) {
    return rechazar("paused_account", MENSAJE_CUENTA_PAUSADA);
  }

  // Same explicit ownership check as `deleteMovement` above, and for the same
  // reason: restoring puts an amount back into somebody's balance, so it moves
  // money exactly as deleting does.
  const { data: movement, error: fetchError } = await supabase
    .from("movements")
    .select("id, client_id, sale_id, type, transaction_code, is_old_debt, deleted_at, clients!inner(owner_id, trashed_at, deleted_at)")
    .eq("id", movementId)
    .eq("clients.owner_id", ctx.ownerId)
    .not("deleted_at", "is", null)
    .maybeSingle();

  if (fetchError || !movement) {
    return rechazar("not_found", "No encontramos esa transacción eliminada.");
  }

  // NOTHING OF A CLIENT IN THE TRASH COMES BACK ON ITS OWN, finding B6 of the
  // 2026-11-04 audit, fixed at the owner's request that day, first for returns
  // and then for fiados and abonos too. It came back without a word, moving
  // money in a ledger nobody can see, and units onto the shelf.
  //
  // HERE AND NOT IN `restaurar_devolucion`: nothing in the books goes wrong, the
  // balance stays right. What it breaks is the shopkeeper's view, and only this
  // screen has one, so it costs no migration.
  const dueno = movement.clients as unknown as { trashed_at: string | null; deleted_at: string | null };
  const queEs = movement.type === "return" ? "devolución" : "transacción";
  if (dueno.deleted_at) {
    return rechazar("client_deleted", `Ese cliente se eliminó, así que esta ${queEs} no se puede restaurar.`);
  }
  if (dueno.trashed_at) {
    return rechazar("client_trashed", `Este cliente está en la papelera. Restáuralo primero y vuelve a restaurar esta ${queEs}.`);
  }

  // A RETURN COMES BACK THROUGH ITS OWN FUNCTION, and it can refuse: the same
  // units may have been returned again in the meantime.
  // DO RESTORES GET USED? The notification is the only way back, so this decides
  // whether it is enough. Filed under the owner.
  const registrarRestauracion = () =>
    trackAs(
      a,
      "Transaction Restored",
      {
        movement_id: movementId,
        client_id: movement.client_id as string,
        transaction_type: transactionType(movement.type as string, movement.is_old_debt as boolean),
        revived_sale: movement.type !== "return" && Boolean(movement.sale_id),
        source: "notification",
      },
    );

  // AN ORDER REGISTERED AGAIN BLOCKS THE REVIVAL OF ITS OLD SALE (CT-105, 2026-12-11). Found
  // building the cash-sale restore: this door had the same hole. Deleting the sale of an order leaves
  // it pending, the shopkeeper registers it again, and restoring the old fiado brought its sale back
  // too: two live sales for one order, the customer charged twice. Asked only when the sale is
  // deleted, since only then does this function revive it.
  if (movement.type !== "return" && movement.sale_id) {
    const { data: suVenta } = await supabase
      .from("sales")
      .select("catalog_order_id, deleted_at")
      .eq("id", movement.sale_id)
      .eq("owner_id", ctx.ownerId)
      .maybeSingle();
    if (
      suVenta?.deleted_at &&
      suVenta.catalog_order_id &&
      (await ventaChocaConElPedido(supabase, movement.sale_id as string, suVenta.catalog_order_id as string))
    ) {
      return rechazar(
        "order_registered_again",
        "Ese pedido ya se volvió a registrar, así que esta transacción no se puede restaurar.",
      );
    }
  }

  if (movement.type === "return") {
    const { data, error } = await supabase.rpc("restaurar_devolucion", { p_movement_id: movementId });
    if (error) return rechazar("db_error", mensajeDeError("restaurar la devolución", error, "restoreMovement"));
    const result = data as { ok: boolean; code?: string };
    if (!result.ok) {
      if (result.code === "ya_devuelto") {
        return rechazar("already_returned", "Esas unidades ya se devolvieron otra vez, así que esta devolución no se puede restaurar.");
      }
      if (result.code === "fiado_eliminado") {
        return rechazar("fiado_deleted", "Su fiado ya no existe, así que esta devolución no se puede restaurar.");
      }
      if (result.code === "ya_no_cabe") {
        return rechazar("no_longer_fits", "Sus fiados ya no deben eso, así que esta devolución no se puede restaurar. Regístrala de nuevo.");
      }
      return rechazar("db_error", "No pudimos restaurar la devolución.");
    }
    revalidatePath("/dashboard");
    revalidatePath(`/clients/${movement.client_id}`);
    registrarRestauracion();
    return { error: null };
  }

  // LA VENTA DE LA QUE NACIÓ VUELVE CON ÉL, si también estaba borrada.
  //
  // Desde el 2026-10-20 hay una forma de borrar una venta entera
  // (`eliminarVenta`), y borra la venta Y sus fiados. Sin esta línea, restaurar
  // el fiado desde su notificación lo devolvería al saldo mientras su venta
  // sigue borrada: el movimiento existiría sin los productos que lo explican, y
  // su parte de contado seguiría sin aparecer. Un restaurado a medias es peor
  // que no poder restaurar, porque nadie se entera de que falta la mitad.
  if (movement.sale_id) {
    const { error: errorVenta } = await supabase
      .from("sales")
      .update({ deleted_at: null })
      .eq("id", movement.sale_id)
      .eq("owner_id", ctx.ownerId)
      .not("deleted_at", "is", null);
    if (errorVenta) console.error("restoreMovement: no se pudo revivir la venta", errorVenta.message);

    // ── Y SI ESA VENTA ERA DE UN PEDIDO, EL PEDIDO SE VUELVE A SELLAR ──
    //
    // ESTA ES LA MITAD QUE NO ES OPCIONAL DE `PR-F7`, y sin ella el arreglo
    // sería PEOR que el fallo: `eliminarVenta` deja ahora el pedido sin sellar
    // cuando se borra su venta, así que restaurar devolvería la venta a la
    // vida con el pedido todavía diciendo «pendiente» -- y el flujo lo dejaría
    // registrar OTRA VEZ, cobrándole al cliente dos veces el mismo pedido.
    //
    // Es la misma función que llama el borrado, y a propósito: las dos hacen
    // literalmente lo mismo --volver a preguntar qué queda por cobrar-- y
    // escribir eso dos veces es cómo una de las dos se queda atrás.
    const { data: ventaRestaurada } = await supabase
      .from("sales")
      .select("catalog_order_id")
      .eq("id", movement.sale_id)
      .maybeSingle();
    if (ventaRestaurada?.catalog_order_id) {
      // The order's seal is not a table an employee writes; the sale was just checked as this business's.
      await recalcularSelloDelPedido(supabase, ventaRestaurada.catalog_order_id as string, ctx.isOwner ? undefined : { ownerId: ctx.ownerId, server: createServiceClient() });
      revalidatePath(`/productos/ordenes/${ventaRestaurada.catalog_order_id}`);
      revalidatePath("/productos/ordenes");
    }
  }

  // A SALE COMES BACK WHOLE: the other fiados of the same sale that went in the same act
  // (2026-12-19). A sale in dollars and euros has one per book, and bringing back only the one of
  // this notice would revive the sale with the other debt missing: goods handed over, nothing owed.
  // Same instant and same sale is how `eliminarVenta` leaves them. A fiado that was deleted at some
  // other moment keeps its own notice.
  let siblings: string[] = [];
  if (movement.type === "charge" && movement.sale_id) {
    const { data: back, error: siblingsError } = await supabase
      .from("movements")
      .update({ deleted_at: null })
      .eq("sale_id", movement.sale_id)
      .eq("client_id", movement.client_id)
      .eq("type", "charge")
      .eq("deleted_at", movement.deleted_at as string)
      .neq("id", movementId)
      .select("id");
    if (siblingsError) {
      return rechazar("db_error", mensajeDeError("restaurar la venta", siblingsError, "restoreMovement"));
    }
    siblings = (back ?? []).map((b) => b.id as string);
  }

  // UN REPARTO VUELVE ENTERO: las líneas de su código que se borraron en el
  // MISMO acto, reconocidas por compartir `deleted_at` (ver `deleteMovement`).
  // Una línea que se borró en otro momento —con su fiado, por ejemplo— no
  // vuelve por este aviso: tiene el suyo.
  let restaurar = supabase.from("movements").update({ deleted_at: null });
  restaurar =
    movement.type === "payment" && movement.transaction_code
      ? restaurar
          .eq("client_id", movement.client_id)
          .eq("type", "payment")
          .eq("transaction_code", movement.transaction_code as string)
          .eq("deleted_at", movement.deleted_at as string)
      : restaurar.eq("id", movementId);
  const { data: restauradas, error: restoreError } = await restaurar.select("id");

  if (restoreError) {
    return rechazar("db_error", mensajeDeError("restaurar la transacción", restoreError, "restoreMovement"));
  }
  // UN UPDATE QUE NO TOCA NADA NO ES UN ÉXITO. Desde que este filtro es más que
  // un id —el reparto, 2026-10-30— puede dejar de casar, y entonces la pantalla
  // diría «Transacción restaurada» con el dinero todavía fuera del saldo.
  if (!restauradas || restauradas.length === 0) {
    return rechazar("db_error", "No pudimos restaurar esa transacción. Inténtalo de nuevo.");
  }

  const { error: recalcError } = await supabase.rpc("recalc_client_running_balance", {
    p_client_id: movement.client_id,
  });
  if (recalcError) {
    return rechazar("db_error", mensajeDeError("recalcular el saldo", recalcError, "recalc"));
  }

  // For an employee this matches nothing: the database closes the notice itself when the row comes
  // back (migration 280), so that nobody can close one without restoring.
  await supabase
    .from("movement_deletions")
    .update({ restored_at: new Date().toISOString() })
    .in("movement_id", [movementId, ...siblings])
    .is("restored_at", null);

  revalidatePath("/dashboard");
  revalidatePath(`/clients/${movement.client_id}`);
  registrarRestauracion();
  return { error: null };
}

// Guardar el WhatsApp de un cliente que no tenía, desde donde haga falta.
//
// Nació para el diálogo de "Compartir saldo vía WhatsApp": al hacerse opcional
// el número, compartir con un cliente que no lo tiene abre un campo ahí mismo
// en vez de mandar al dueño a "Editar cliente" y perder lo que estaba
// haciendo. Es el momento en que el dato de verdad le sirve, que es justo
// cuando vale la pena pedirlo.
//
// COMPROBACIÓN DE PROPIEDAD EXPLÍCITA, no solo RLS: `clientId` viene del
// navegador. Es la regla de CLAUDE.md, escrita después de encontrar dos
// funciones que se apoyaban solo en las políticas.
export async function guardarWhatsappDeCliente(
  clientId: string,
  whatsapp: string,
): Promise<{ ok: true } | { error: string }> {
  const a = await actionContext("clients.edit");
  if (!a.ok) return { error: a.error };
  const { supabase, ctx } = a;
  // Asked first because the update below does NOT fail for a paused account: the policy of
  // 061 hides the row, zero rows change, no error comes back, and the screen said «Guardamos
  // el WhatsApp de …» with nothing saved. Measured in dev, 2026-12-03.
  if (!(await puedeEscribir(supabase, ctx.ownerId))) return { error: MENSAJE_CUENTA_PAUSADA };

  const numero = whatsapp.trim();
  if (!numero) return { error: "Escribe el número de WhatsApp." };

  const { data: client } = await supabase
    .from("clients")
    .select("id")
    .eq("id", clientId)
    .eq("owner_id", ctx.ownerId)
    .maybeSingle();
  if (!client) return { error: "Cliente inválido." };

  const { error } = await supabase
    .from("clients")
    .update({ whatsapp: numero })
    .eq("id", clientId)
    .eq("owner_id", ctx.ownerId);
  if (error) return { error: "No pudimos guardar el número. Intenta de nuevo." };

  revalidatePath("/clients");
  revalidatePath(`/clients/${clientId}`);
  return { ok: true };
}
